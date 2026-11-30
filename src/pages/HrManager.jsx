/**
 * HrManager.jsx – Slirus Global Limited HR Control Center (Human Capital Management)
 *
 * HR Manager dashboard. Access is provisioned by the CEO Control Center
 * (CeoManager.jsx): a `teamUsers/{uid}` profile with department `HR` or an
 * explicit `permissions.hr.*` grant is required to enter. Sits alongside
 * CeoManager.jsx and Admin.jsx and reuses the same auth/session conventions.
 *
 * Modules:
 *  - Employee Master Directory: digital profiles (personal details, job
 *    grade, contract data, employment history timeline) with an ID Card
 *    creator — the photo is captured from the device camera/file picker and
 *    kept in the browser's localStorage (never uploaded), keyed per employee.
 *  - Automated Lifecycle Management: contract pipeline — Active ➔ Expiring
 *    Soon (auto-flagged, banner alert) ➔ Renewed / Terminated / Resigned /
 *    Expired. Every transition is written to the employee's history.
 *  - Automated Payroll Engine: each job grade is paid its basic salary (JOB_GRADES.baseSalary);
 *    PAYE (2026 bands) and NSSF (5% employee / 10% employer) are computed on total gross cash
 *    pay. Business running costs are NOT pay - they sit in Accounts' IT Operations budget.
 *    One-click monthly run that generates immutable digital pay slips (duplicate-run safe),
 *    hands the period's PAYE/NSSF liabilities to Accounts, and a branded Payroll Summary PDF.
 *  - Leave Management Workflow: HR logs/reviews requests; single-click
 *    Approve / Reject that automatically adjusts each employee's leave
 *    balance. Balances board included.
 *  - Performance & Appraisal: scored review matrix tied to system-driven
 *    Promote (bumps job grade + salary) / Demote actions.
 *  - Attendance (read-only): pulls clock in/out events written by the
 *    separate fingerprint/phone Attendance module (`attendance` collection)
 *    into each employee's profile — this file does not capture biometrics.
 *  - Background Record (button "Background"): per-employee confidential record
 *    (parents / guardian, next of kin, marital status + spouse, up to 2
 *    health-insurance beneficiaries, health & medical declaration, academic
 *    qualifications, security clearance and consent) kept in `employeeFamilyRecords/{employeeId}` — HR/Admin only
 *    by Firestore Rules — with a browser-side PDF export (jsPDF).
 *
 * Branding on generated documents (ID card, Contract, Appointment Letter,
 * Pay Slip, Certificate of Internship) uses the company logo at
 * `/Slirus.png` in the public folder (certificate also uses
 * `/Slirus-2.png` as watermark and `/sign.png` as the Executive Director's signature) —
 * place it there before generating real documents. The ID card's QR code
 * is rendered with the `qrcode` npm package (`npm install qrcode`).
 *
 * State lives at the top level and is passed down explicitly. All Firebase
 * calls are try/catch with user-facing error feedback, matching CeoManager.
 */

import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { db, auth } from '../firebase/firebase';
import {
  collection, doc, getDoc, setDoc, updateDoc, deleteDoc, addDoc,
  onSnapshot, query, where, orderBy, limit, serverTimestamp, Timestamp, writeBatch, getDocFromServer, getDocs,
} from 'firebase/firestore';
import { signInWithEmailAndPassword, signOut, onAuthStateChanged } from 'firebase/auth';
import Layout from '../components/Layout';
import QRCode from 'qrcode';
import {
  HIRING_COLLECTION, HIRING_STAGES, HIRING_STAGE_META, HIRING_STEPS, BACKGROUND_TODO,
  buildEmployeeDraft, buildBackgroundDraft,
} from '../utils/hiringPipeline';
// The Letter of Appointment is CREATED by Admin.jsx (CEO/Admin) after the in-person interview.
// HR can only DOWNLOAD it — the same PDF the applicant received by email. JOB_GRADES also lives in
// that shared file now, so Admin and HR always quote the same salary.
import { LETTER_COLLECTION, downloadAppointmentLetter, letterToEmployeeDraft } from '../utils/appointmentLetter';
// The Contract of Employment and the Service Agreement are now jsPDF documents (same letterhead/layout as the appointment letter);
// the termination-notice table is written as a statement.
import { downloadEmploymentContract, downloadServiceAgreement } from '../utils/employmentContract';
// Interns get a Placement Letter instead (created by Admin.jsx, emailed as a PDF; HR can only download it).
import { PLACEMENT_COLLECTION, downloadPlacementLetter, placementLetterToEmployeeDraft } from '../utils/placementLetter';
// Pay slips and payroll summaries use the shared Slirus letterhead (utils/pdfBrand.js) via financePdfs.js.
import { downloadPayslipPdf, downloadPayrollSummaryPdf } from '../utils/financePdfs';


// ── Permission diagnostics (used only when a save is refused) ──────────────
// The Firestore rules treat this UID as the single super-admin. Keep in sync with firestore.rules → isAdmin().
const RULES_ADMIN_UID = 'NmW09jvv9Wbdvs0h6QEh2HRH8On1';
const diagnosePermissionDenied = async (familyPayload = null) => {
  const lines = [];
  try {
    const u = auth.currentUser;
    if (!u) return 'DIAGNOSTIC: you are not signed in.';
    const tok = await u.getIdTokenResult(true);
    lines.push(`DIAGNOSTIC — signed in as ${u.email} (uid ${u.uid}), email verified: ${u.emailVerified ? 'yes' : 'NO'}.`);
    lines.push(u.uid === RULES_ADMIN_UID
      ? 'This uid IS the super-admin uid in the rules.'
      : `This uid is NOT the super-admin uid in the rules (${RULES_ADMIN_UID}) — the rules see you as an ordinary team user.`);
    let prof = null;
    try { const s = await getDoc(doc(db, 'teamUsers', u.uid)); prof = s.exists() ? s.data() : null; }
    catch (e) { lines.push('Could not read your teamUsers profile: ' + e.message); }
    lines.push(prof
      ? `teamUsers profile: department="${prof.department}", role="${prof.role}", status="${prof.status}", hr permissions=${JSON.stringify(prof.permissions?.hr || {})}.`
      : 'teamUsers profile: NOT FOUND for this uid.');
    // Probe: can this account create (and remove) a bare employees doc?
    const probeRef = doc(collection(db, 'employees'));
    try {
      await setDoc(probeRef, { probe: true, createdAt: serverTimestamp(), createdBy: u.email });
      lines.push('Probe: creating an employees document is ALLOWED — so the refusal is in the background record or the hiring-approval step.');
      try { await deleteDoc(probeRef); } catch (e) { lines.push(`(Probe doc employees/${probeRef.id} could not be deleted: delete it manually.)`); }
    } catch (e) {
      lines.push('Probe: creating an employees document is DENIED — your account is not recognised as HR/admin by the rules.');
    }
    // Probe 2: the REAL background record, written with a throw-away employee in one batch (as the real save does).
    if (familyPayload) {
      const pEmp = doc(collection(db, 'employees'));
      const pFam = doc(db, FAMILY_COLLECTION, pEmp.id);
      try {
        const b = writeBatch(db);
        b.set(pEmp, { probe: true, createdAt: serverTimestamp(), createdBy: u.email });
        b.set(pFam, {
          ...familyPayload,
          consent: { ...familyPayload.consent, recordedBy: u.email },
          employeeId: pEmp.id, employeeName: 'PROBE', employeeCode: 'PROBE',
          updatedAt: serverTimestamp(), updatedBy: u.email,
          createdAt: serverTimestamp(), createdBy: u.email,
        });
        await b.commit();
        lines.push('Probe 2: the background record, written exactly as you filled it, is ALLOWED — so the refusal is the hiring-approval step (stage change).');
        try { const d = writeBatch(db); d.delete(pFam); d.delete(pEmp); await d.commit(); }
        catch (e) { lines.push(`(Probe docs employees/${pEmp.id} and employeeFamilyRecords/${pEmp.id} could not be deleted: remove them manually.)`); }
      } catch (e) {
        lines.push('Probe 2: the background record, written exactly as you filled it, is DENIED — a field in the background form fails the rules.');
      }
    }
    void tok;
  } catch (e) {
    lines.push('Diagnostic failed: ' + e.message);
  }
  return lines.join('\n');
};

// ── Write safety helpers ────────────────────────────────────────────────────
// Firestore REJECTS any `undefined` field value ("Unsupported field value: undefined"), which
// silently killed saves when a CV-derived draft (hire pre-fill) left a key undefined. Strip them.
const stripUndefined = (v) => {
  if (Array.isArray(v)) return v.filter(x => x !== undefined).map(stripUndefined);
  if (v && typeof v === 'object' && v.constructor === Object) {
    return Object.fromEntries(Object.entries(v).filter(([, x]) => x !== undefined).map(([k, x]) => [k, stripUndefined(x)]));
  }
  return v; // primitives, Timestamps and serverTimestamp() sentinels pass through untouched
};
// When the browser can't reach Firestore, writes queue forever and the Save button spins for ever.
// Turn that into a visible error instead.
const TIMEOUT_MSG = 'Could not reach Firestore (no response after 25 seconds). Check your internet connection and any ad-blocker / firewall, then try again.';
const withTimeout = (promise, ms = 25000, msg = TIMEOUT_MSG) => Promise.race([
  promise,
  new Promise((_, reject) => setTimeout(() => reject(Object.assign(new Error(msg), { code: 'timeout' })), ms)),
]);
// Who does Firestore think I am? Appended to permission-denied errors so the cause is visible.
const identityReport = async () => {
  try {
    const u = auth.currentUser;
    if (!u) return 'DIAGNOSTIC: you are not signed in.';
    await u.getIdTokenResult(true);
    const lines = [`DIAGNOSTIC — signed in as ${u.email} (uid ${u.uid}), email verified: ${u.emailVerified ? 'yes' : 'NO'}.`];
    const ceoMail = (u.email || '').toLowerCase() === CEO_EMAIL;
    if (u.uid === RULES_ADMIN_UID) lines.push('Rules see you as the super admin (uid match).');
    else if (ceoMail && u.emailVerified) lines.push('Rules see you as the super admin by verified e-mail — this needs the UPDATED firestore.rules to be published.');
    else if (ceoMail) lines.push(`This is the CEO e-mail but it is NOT verified and the uid differs from the rules uid, so the rules treat you as an ordinary user. Verify the e-mail in Firebase Authentication, or set the admin uid in firestore.rules to ${u.uid}.`);
    else {
      try {
        const snap = await getDoc(doc(db, 'teamUsers', u.uid));
        const prof = snap.exists() ? snap.data() : null;
        lines.push(prof
          ? `teamUsers profile: department="${prof.department}", role="${prof.role}", status="${prof.status}".`
          : 'No teamUsers profile exists for this uid — the CEO must provision this account.');
      } catch (e) { lines.push('Could not read your teamUsers profile: ' + e.message); }
    }
    return lines.join('\n');
  } catch (e) { return 'Diagnostic failed: ' + e.message; }
};

// ─── Config ─────────────────────────────────────────────────────────────────
// NOTE: This is a UX gate only. The real authorization boundary must live in
// Firestore Security Rules (e.g. request.auth.token / teamUsers doc lookup)
// — never trust a client-side check alone.
const CEO_EMAIL = (import.meta.env.VITE_CEO_EMAIL || 'kaayamosesawal@gmail.com').toLowerCase();

const DEPARTMENTS = [
  'Sales', 'HR', 'Finance', 'Operations', 'Engineering', 'Marketing', 'Executive',
  // Business units / career tracks added for the Slirus Fashions, AgriSolutions,
  // trade and corporate-services teams (and their learning-based interns).
  'Fashions', 'AgriSolutions', 'Logistics', 'Customer Support', 'Administration',
];

// Official "Slirus Salary Structure" — kept in sync with the signed-off
// paper structure (Category / Raw Salary / Base Salary / NSSF / Welfare /
// Weekly Allowance / Bonuses / Net Salary). NSSF, PAYE, and Raw/Net Salary
// are derived below via gradeBreakdown() rather than hard-coded, so editing
// baseSalary, weeklyAllowance, welfare, or bonuses here automatically
// recalculates everything downstream.
const NSSF_EMPLOYEE_RATE = 0.05; // 5% of base salary, withheld from the employee
const NSSF_COMPANY_RATE  = 0.10; // 10% of base salary, matched by the company (employer cost)

// ── Salary bank account (Housing Finance Bank - HFB) ──────────────────────────
// Salaries are paid by bank transfer to each employee's HFB account. The account is captured on the
// employee record (bankName / bankAccountNumber / bankAccountName) and SNAPSHOTTED onto every pay slip
// when payroll runs, so an old slip always shows the account that month's salary was paid into.
const HFB_BANK_NAME = 'Housing Finance Bank (HFB)';
const cleanBankAccount = (v) => String(v || '').replace(/[\s-]+/g, '');
const isValidBankAccount = (v) => /^\d{6,20}$/.test(cleanBankAccount(v));
// A pay slip normally carries its own bank snapshot. Slips generated BEFORE bank details existed (or before the
// employee's account was added) have none, so fall back to the employee's current HFB account for display,
// exports and the payment schedule. "Sync bank details" below writes it onto the slip itself.
const slipWithBank = (p, employees) => {
  if (isValidBankAccount(p.bankAccountNumber)) return p;
  const e = (employees || []).find(x => x.id === p.employeeId);
  if (!e || !isValidBankAccount(e.bankAccountNumber)) return p;
  return {
    ...p, bankName: HFB_BANK_NAME, bankAccountNumber: cleanBankAccount(e.bankAccountNumber),
    bankAccountName: (e.bankAccountName || '').trim() || p.employeeName,
  };
};

// JOB_GRADES (the salary table) and OFFICIAL_POSITIONS (the job titles) mirror careerTracks.js — the single
// source of truth for the approved positions. KEEP IN SYNC with SALARIED_JOBS there (grade, title, salaryAmount)
// and with validJobGrade() in firestore.rules.
// Grade code families: SSD = Software, SID = IT, SAD = Accounts, SSO = Reception, SSE = Support.
// Within a family -1 is the lead / senior grade and -2 the junior grade (promotion = -2 -> -1).
const JOB_GRADES = [
  { code: 'SSD-1', title: 'Software Lead Engineer',  baseSalary: 800000, welfare: 0, weeklyAllowance: 0, bonuses: 0 },
  { code: 'SSD-2', title: 'Software Junior Officer', baseSalary: 630000, welfare: 0, weeklyAllowance: 0, bonuses: 0 },
  { code: 'SID-1', title: 'IT Lead Officer',         baseSalary: 750000, welfare: 0, weeklyAllowance: 0, bonuses: 0 },
  { code: 'SID-2', title: 'IT Junior Officer',       baseSalary: 610000, welfare: 0, weeklyAllowance: 0, bonuses: 0 },
  { code: 'SAD-1', title: 'Lead Accounts Officer',   baseSalary: 700000, welfare: 0, weeklyAllowance: 0, bonuses: 0 },
  { code: 'SAD-2', title: 'Junior Accounts Officer', baseSalary: 550000, welfare: 0, weeklyAllowance: 0, bonuses: 0 },
  { code: 'SSO-1', title: 'Receptionist',            baseSalary: 550000, welfare: 0, weeklyAllowance: 0, bonuses: 0 },
  { code: 'SSE-1', title: 'Support Officer',         baseSalary: 300000, welfare: 0, weeklyAllowance: 0, bonuses: 0 },
];
// Official job titles. The part-time Corporate Lawyer has no job grade or monthly salary (not on the payroll scale).
const OFFICIAL_POSITIONS = [
  ...JOB_GRADES.map(g => ({ title: g.title, grade: g.code })),
  { title: 'Corporate Lawyer (Part-time)', grade: '' },
];
const officialTitleForGrade = (code) => OFFICIAL_POSITIONS.find(p => p.grade && p.grade === code)?.title || '';

// Uganda monthly PAYE bands, in force from 1 July 2026 (Income Tax (Amendment) Act 2026):
//   0 - 335,000          nil
//   335,001 - 410,000    20% of the excess over 335,000
//   410,001 - 485,000    15,000 + 25% of the excess over 410,000
//   485,001 - 10M        33,750 + 30% of the excess over 485,000
//   above 10M            2,888,250 + 40% of the excess over 10M (30% + the 10% surcharge)
// The 335,001-410,000 band is 20%, not 10%: the 2026 Act lifted the tax-free threshold from 235,000
// to 335,000, which absorbed the OLD 10% band (235,000-335,000); it did not make the next band 10%.
// Using 10% (and the matching 7,500 / 26,250 bases) under-withholds PAYE by UGX 7,500 a month for
// every employee earning more than UGX 410,000 - i.e. every grade except SSE-1. PAYE is charged on TOTAL
// monthly cash pay (basic + every cash allowance); the employee's NSSF is NOT deductible for PAYE.
// Re-confirm the bands against the URA PAYE schedule before each financial year.
const computeTax = (gross) => {
  const g = Math.max(0, Number(gross) || 0);
  const bands = [
    { upTo: 335000,   rate: 0,    base: 0 },
    { upTo: 410000,   rate: 0.20, base: 0 },
    { upTo: 485000,   rate: 0.25, base: 15000 },
    { upTo: 10000000, rate: 0.30, base: 33750 },
    { upTo: Infinity, rate: 0.40, base: 2888250 },
  ];
  for (let i = 0; i < bands.length; i++) {
    const b = bands[i];
    if (g <= b.upTo) {
      const floor = i === 0 ? 0 : bands[i - 1].upTo;
      return Math.round(b.base + (g - floor) * b.rate);
    }
  }
  return 0;
};

// Full pay breakdown for a grade, matching the official salary structure:
//   PAYE            = progressive tax on base salary (0 while base ≤ 335,000)
//   NSSF Employee   = 5% of base salary (withheld from employee)
//   NSSF Company    = 10% of base salary (employer cost, not paid to employee)
//   Weekly Allowance is a weekly rate, paid out 4x per month.
//   Total Allowance = welfare + (weekly allowance × 4)
//   Raw Salary      = base + NSSF (company) + Total Allowance
//                     (total monthly cost to the company for this grade; bonuses are
//                     tracked separately and shown on their own line, not folded in)
//   Net Salary      = base − PAYE − NSSF (employee) + Total Allowance
//                     (what the employee actually takes home; bonuses excluded)
const gradeBreakdown = (grade) => {
  if (!grade) return null;
  const base = Number(grade.baseSalary) || 0;
  const welfare = Number(grade.welfare) || 0;
  const weeklyAllowance = Number(grade.weeklyAllowance) || 0;
  const weeklyAllowanceMonthly = weeklyAllowance * 4;
  const totalAllowance = welfare + weeklyAllowanceMonthly;
  const bonuses = Number(grade.bonuses) || 0;
  const payeTax = computeTax(base);
  const nssfEmployee = Math.round(base * NSSF_EMPLOYEE_RATE);
  const nssfCompany = Math.round(base * NSSF_COMPANY_RATE);
  const rawSalary = base + nssfCompany + totalAllowance;
  const netSalary = base - payeTax - nssfEmployee + totalAllowance;
  return {
    base, welfare, weeklyAllowance, weeklyAllowanceMonthly, totalAllowance, bonuses,
    payeTax, nssfEmployee, nssfCompany, rawSalary, netSalary,
  };
};

// ── Payroll policy (separates pay from business expenses) ──────────────────
// Employees are paid ONE thing through payroll: basic salary. Business running costs
// (internet, client-site transport, software, equipment, communication, supplies) are
// funded from the shared IT Operations budget (see Accounts → IT Operations Budget) and
// are paid to suppliers or reimbursed against receipts. They are never put on the payslip,
// because an unconditional monthly cash sum is "wages" for PAYE and NSSF whatever it is called.
// If a cash allowance IS ever contractually payable, set the flag below: it is then added
// to gross pay and attracts PAYE and NSSF like any other cash emolument.
// Basic salary follows the job grade (JOB_GRADES.baseSalary in utils/appointmentLetter.js:
// SSD-1 800,000 / SSD-2 630,000 / SID-1 750,000 / SID-2 610,000 / SAD-1 700,000 / SAD-2 550,000 /
// SSO-1 550,000 / SSE-1 300,000). SSE-1 is under the UGX 335,000 tax-free band (PAYE 0); every other
// grade is above it, so PAYE is withheld every month.
const PAYROLL_CASH_ALLOWANCES_ENABLED = false;

// Used by the payroll run, pay slips and the Salary Structure table. gradeBreakdown() above
// is left untouched because the contractor Service Agreement still reads its fee figures.
//   Gross pay      = basic + (cash allowances, only if enabled)          ← PAYE and NSSF base
//   NSSF employee  = 5% of gross pay (no ceiling)  |  NSSF employer = 10% of gross pay
//   PAYE           = computeTax(gross pay)
//   Net pay        = gross − PAYE − NSSF employee
//   Cost to company= gross + NSSF employer
const payrollBreakdown = (grade) => {
  if (!grade) return null;
  const base = Number(grade.baseSalary) || 0;
  const cashAllowances = PAYROLL_CASH_ALLOWANCES_ENABLED
    ? (Number(grade.welfare) || 0) + (Number(grade.weeklyAllowance) || 0) * 4
    : 0;
  const gross = base + cashAllowances;
  const payeTax = computeTax(gross);
  const nssfEmployee = Math.round(gross * NSSF_EMPLOYEE_RATE);
  const nssfCompany = Math.round(gross * NSSF_COMPANY_RATE);
  return {
    base, cashAllowances, gross, payeTax, nssfEmployee, nssfCompany,
    netSalary: gross - payeTax - nssfEmployee,
    costToCompany: gross + nssfCompany,
  };
};

// PAYE and NSSF are due to URA / NSSF by the 15th of the month after the pay period.
const remittanceDueDate = (period) => {
  const [y, m] = String(period).split('-').map(Number);
  if (!y || !m) return '';
  return new Date(Date.UTC(y, m, 15)).toISOString().slice(0, 10);
};

// Learning-based interns are NOT salaried staff: they are excluded from payroll
// and get a Placement Letter + Certificate of Completion instead of a Contract of
// Employment / Letter of Appointment. Older records saved as plain 'Intern' are
// still recognised via isInternContract().
const INTERN_CONTRACT_TYPE = 'Learning-Based Intern';
const CONTRACT_TYPES = ['Probation', 'Fixed-Term', 'Permanent', INTERN_CONTRACT_TYPE, 'Consultant'];
const isInternContract = (type) => type === INTERN_CONTRACT_TYPE || type === 'Intern';
const INTERNSHIP_DURATION_WEEKS = 10;
const INTERN_STATUSES = ['Currently enrolled', 'Recent graduate'];
// Mirrors the "Area you want to learn in" options on the careers Apply form.
// (careerTracks.js → INTERNSHIP.extraFields 'focusArea'; keep the two lists identical.)
const INTERNSHIP_FOCUS_AREAS = [
  'Software Development', 'IT Support & Networking', 'Cybersecurity & Cloud', 'Accounts & Finance',
];
const addWeeksISO = (isoDate, weeks) => {
  const d = new Date(isoDate);
  if (Number.isNaN(d.getTime())) return '';
  d.setDate(d.getDate() + weeks * 7);
  return d.toISOString().slice(0, 10);
};
const GENDERS = ['Female', 'Male', 'Other', 'Prefer not to say'];
const REPORTS_TO_OPTIONS = ['Manager', 'HoD'];

// Engagement type drives which document set (and which wording) is generated
// for a given person: a "Contract of Employment" + "Letter of Appointment"
// for payroll staff, or an "Independent Service and Task Execution
// Agreement" for engaged contractors. Keeping this a first-class field (not
// inferred from Contract Type) avoids accidentally mixing employee-only
// statutory language (leave, PAYE, NSSF) into a contractor's paperwork.
const ENGAGEMENT_TYPES = ['Employee', 'Independent Contractor'];
const SERVICE_TERM_MONTHS = 6; // fixed project-bound term, renewable only by written agreement

const CONTRACT_MANUAL_STATES = ['active', 'renewed', 'terminated', 'resigned'];
const EXPIRING_SOON_WINDOW_DAYS = 30;

const LEAVE_TYPES = ['Annual', 'Sick', 'Maternity', 'Paternity', 'Compassionate', 'Unpaid'];
const DEFAULT_LEAVE_BALANCES = { Annual: 21, Sick: 10, Compassionate: 5 };

const PERFORMANCE_CRITERIA = [
  { key: 'quality',       label: 'Quality of Work' },
  { key: 'productivity',  label: 'Productivity' },
  { key: 'teamwork',      label: 'Teamwork' },
  { key: 'communication', label: 'Communication' },
  { key: 'reliability',   label: 'Reliability & Punctuality' },
];

const RECOMMENDATIONS = ['None', 'Promote', 'Demote', 'Performance Improvement Plan'];

const IDLE_LIMIT_MS = 20 * 60 * 1000;
const IDLE_WARN_MS  = 18 * 60 * 1000;

// ─── Letterhead / statutory reference data for generated documents ─────────
// Edit these to match the company's registered details before issuing real
// contracts or appointment letters.
const COMPANY_INFO = {
  name: 'Slirus Global Limited',
  address: 'P.O Box 332485, Lira -Uganda',
  phone: '+256 776 079 495',
  email: 'hr@slirus.com',
  website: 'https://slirus.com',
  logo: '/Slirus.png', // served from the public folder
};

const ID_CARD_VALIDITY_YEARS = 1;

// Termination notice periods and DEFAULT_PROBATION_MONTHS now live in utils/employmentContract.js / appointmentLetter.js.

// ─── Helpers ────────────────────────────────────────────────────────────────
const fmtDate = (ts) => {
  if (!ts) return '—';
  if (ts?.toDate) return ts.toDate().toLocaleDateString('en-UG');
  const d = new Date(ts);
  return isNaN(d) ? '—' : d.toLocaleDateString('en-UG');
};
const fmtDateTime = (ts) => (ts?.toDate ? ts.toDate().toLocaleString('en-UG') : '—');

const fmtMoney = (n) =>
  'UGX ' + Math.round(Number(n) || 0).toLocaleString('en-UG');

const toDateObj = (v) => {
  if (!v) return null;
  if (v?.toDate) return v.toDate();
  const d = new Date(v);
  return isNaN(d) ? null : d;
};

const daysBetween = (a, b) => {
  const A = toDateObj(a), B = toDateObj(b);
  if (!A || !B) return null;
  return Math.round((B.setHours(0,0,0,0) - A.setHours(0,0,0,0)) / 86400000);
};

// ── Payroll teams (the Payroll & Grades summary table) ─────────────────────
// Who is on the salaried payroll for a period. Used by the payroll run AND the team summary table, so the
// headcount shown always equals the number of pay slips a run would produce.
const isOnPayrollFor = (e, periodEnd) => {
  if ((e.status || 'active') !== 'active') return false;
  if (isInternContract(e.contractType)) return false;
  if (e.engagementType === 'Independent Contractor') return false;
  if (['expired', 'terminated', 'resigned'].includes(deriveContractStatus(e))) return false;
  const hired = toDateObj(e.hireDate);
  if (hired && hired > periodEnd) return false;
  return true;
};
const PAYROLL_TEAM_ROWS = [
  { key: 'sw-lead',  label: 'Software: Lead Engineer',         grade: 'SSD-1' },
  { key: 'sw-jr',    label: 'Software: Junior Officers',       grade: 'SSD-2' },
  { key: 'it-lead',  label: 'Printery: Lead Officer',          grade: 'SID-1' },
  { key: 'it-jr',    label: 'Printery: Junior Officers',       grade: 'SID-2' },
  { key: 'acc-lead', label: 'Legal/Accounts: Lead Accounts',   grade: 'SAD-1' },
  { key: 'acc-jr',   label: 'Legal/Accounts: Junior Accounts', grade: 'SAD-2' },
  { key: 'reception',label: 'Legal/Accounts: Receptionist',    grade: 'SSO-1' },
  { key: 'support',  label: 'Support',                         grade: 'SSE-1' },
];

const gradeByCode = (code) => JOB_GRADES.find(g => g.code === code) || null;
// Promotion / demotion moves within the same career line (grade family): SSD-2 -> SSD-1 is a promotion.
// SSO-1 and SSE-1 are single-grade lines, so they have nothing to move to.
const gradeParts = (code) => {
  const m = /^([A-Z]+)-(\d+)$/.exec(code || '');
  return m ? { family: m[1], rank: Number(m[2]) } : null;
};
const gradeInLine = (code, rankShift) => {
  const cur = gradeParts(code);
  if (!cur || !gradeByCode(code)) return null;
  return JOB_GRADES.find(g => { const q = gradeParts(g.code); return q && q.family === cur.family && q.rank === cur.rank + rankShift; }) || null;
};
const nextGrade = (code) => gradeInLine(code, -1);
const prevGrade = (code) => gradeInLine(code, +1);

// Contract status is derived on the client from the last manual state +
// the contract end date, so "Expiring Soon" and "Expired" update themselves
// without a scheduled function.
const deriveContractStatus = (emp) => {
  const manual = emp.contractStatus || 'active';
  if (manual === 'terminated' || manual === 'resigned') return manual;
  const end = toDateObj(emp.contractEnd);
  if (!end) return manual === 'renewed' ? 'active' : manual;
  const daysLeft = daysBetween(new Date(), end);
  if (daysLeft === null) return manual;
  if (daysLeft < 0) return 'expired';
  if (daysLeft <= EXPIRING_SOON_WINDOW_DAYS) return 'expiring_soon';
  return 'active';
};

const CONTRACT_STATUS_CONFIG = {
  active:         { label: 'Active',         bg: '#D1FAE5', color: '#065F46', dot: '#10B981' },
  expiring_soon:  { label: 'Expiring Soon',  bg: '#FEF3C7', color: '#92400E', dot: '#F59E0B' },
  renewed:        { label: 'Renewed',        bg: '#DBEAFE', color: '#1D4ED8', dot: '#3B82F6' },
  expired:        { label: 'Expired',        bg: '#F3E8FF', color: '#6B21A8', dot: '#A855F7' },
  terminated:     { label: 'Terminated',     bg: '#FEE2E2', color: '#991B1B', dot: '#EF4444' },
  resigned:       { label: 'Resigned',       bg: '#E2E8F0', color: '#334155', dot: '#64748B' },
};
const ContractStatusBadge = ({ status }) => {
  const cfg = CONTRACT_STATUS_CONFIG[status] || CONTRACT_STATUS_CONFIG.active;
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, background: cfg.bg, color: cfg.color, borderRadius: 20, padding: '3px 10px', fontSize: 12, fontWeight: 600, whiteSpace: 'nowrap' }}>
      <span style={{ width: 7, height: 7, borderRadius: '50%', background: cfg.dot, flexShrink: 0 }} />
      {cfg.label}
    </span>
  );
};

const LEAVE_STATUS_CONFIG = {
  pending:  { label: 'Pending',  bg: '#FEF3C7', color: '#92400E', dot: '#F59E0B' },
  approved: { label: 'Approved', bg: '#D1FAE5', color: '#065F46', dot: '#10B981' },
  rejected: { label: 'Rejected', bg: '#FEE2E2', color: '#991B1B', dot: '#EF4444' },
};
const LeaveStatusBadge = ({ status }) => {
  const cfg = LEAVE_STATUS_CONFIG[status] || LEAVE_STATUS_CONFIG.pending;
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, background: cfg.bg, color: cfg.color, borderRadius: 20, padding: '3px 10px', fontSize: 12, fontWeight: 600 }}>
      <span style={{ width: 7, height: 7, borderRadius: '50%', background: cfg.dot, flexShrink: 0 }} />
      {cfg.label}
    </span>
  );
};

const EMP_STATUS_CONFIG = {
  active:     { bg: '#D1FAE5', color: '#065F46', dot: '#10B981', label: 'Active' },
  inactive:   { bg: '#F1F5F9', color: '#475569', dot: '#94A3B8', label: 'Inactive' },
};
const EmployeeStatusBadge = ({ status }) => {
  const cfg = EMP_STATUS_CONFIG[status] || EMP_STATUS_CONFIG.active;
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, background: cfg.bg, color: cfg.color, borderRadius: 20, padding: '3px 10px', fontSize: 12, fontWeight: 600 }}>
      <span style={{ width: 7, height: 7, borderRadius: '50%', background: cfg.dot, flexShrink: 0 }} />
      {cfg.label}
    </span>
  );
};

const generateEmployeeCode = () => 'SH-' + Date.now().toString(36).toUpperCase().slice(-6);

const toCSV = (rows, columns) => {
  const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const header = columns.map(c => esc(c.label)).join(',');
  const body = rows.map(r => columns.map(c => esc(c.get(r))).join(',')).join('\n');
  return `${header}\n${body}`;
};
const downloadCSV = (filename, csv) => {
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); document.body.removeChild(a);
  URL.revokeObjectURL(url);
};

// ─── Print / "download as PDF" window (browser Print → Save as PDF) ───────
const openPrintWindow = (title, bodyHtml) => {
  const win = window.open('', '_blank', 'width=850,height=1100');
  if (!win) { alert('Please allow pop-ups to download this document.'); return; }
  win.document.write(`
    <html>
      <head>
        <title>${title}</title>
        <style>
          * { box-sizing: border-box; }
          body { font-family: Georgia, 'Times New Roman', serif; color: #1A1A1A; padding: 48px 56px; line-height: 1.55; font-size: 13.5px; }
          h1 { font-size: 19px; margin: 0 0 2px; letter-spacing: 0.3px; }
          h2 { font-size: 14px; text-align: center; text-transform: uppercase; letter-spacing: 1px; margin: 26px 0 18px; border-top: 2px solid #1A3C5E; border-bottom: 2px solid #1A3C5E; padding: 10px 0; }
          h3 { font-size: 13px; margin: 20px 0 6px; color: #1A3C5E; }
          .muted { color: #5A7A9A; font-size: 12px; font-family: Arial, Helvetica, sans-serif; }
          .headRow { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 3px solid #7C3AED; padding-bottom: 14px; margin-bottom: 6px; font-family: Arial, Helvetica, sans-serif; }
          .logo { height: 52px; width: auto; margin-bottom: 6px; display: block; }
          .clause { margin: 0 0 12px; text-align: justify; }
          .clause-title { font-weight: 700; }
          table.ref { width: 100%; border-collapse: collapse; margin: 10px 0 16px; font-family: Arial, Helvetica, sans-serif; font-size: 12.5px; }
          table.ref th, table.ref td { border: 1px solid #D0DCE8; padding: 6px 10px; text-align: left; }
          table.ref th { background: #F7F9FC; }
          .blank { display: inline-block; border-bottom: 1px solid #1A1A1A; min-width: 160px; }
          .sigblock { display: flex; justify-content: space-between; margin-top: 46px; font-family: Arial, Helvetica, sans-serif; }
          .sigcol { width: 46%; }
          .sigline { border-top: 1px solid #1A1A1A; margin-top: 46px; padding-top: 4px; font-size: 12px; }
          .footerNote { margin-top: 34px; font-size: 11px; color: #9AAAB8; font-family: Arial, Helvetica, sans-serif; border-top: 1px solid #E2E8F0; padding-top: 10px; }
          @media print { .no-print { display: none; } body { padding: 24px 32px; } }
        </style>
      </head>
      <body>
        ${bodyHtml}
        <div class="no-print" style="margin-top:30px;">
          <button onclick="window.print()" style="padding:10px 18px;background:#7C3AED;color:#fff;border:none;border-radius:8px;font-weight:700;cursor:pointer;font-family:Arial,Helvetica,sans-serif;">Print / Save as PDF</button>
        </div>
      </body>
    </html>
  `);
  win.document.close();
};

// Absolute origin path so the logo resolves correctly inside the popup
// print window (which starts blank, not at the app's route).
const logoImgTag = () => `<img class="logo" src="${window.location.origin}${COMPANY_INFO.logo}" alt="${COMPANY_INFO.name} logo" onerror="this.style.display='none'" />`;

// ─── Contract of Employment ─────────────────────────────────────────────────
// Generated as a PDF by downloadEmploymentContract() in utils/employmentContract.js.

// ─── Letter of Appointment ──────────────────────────────────────────────────
// Not generated here any more: Admin.jsx creates it (and emails it to the applicant);
// HR downloads the issued letter via downloadAppointmentLetter().

// ─── Letter of Internship Placement (learning-based, non-salaried) ──────────
// Replaces the Contract of Employment + Letter of Appointment for interns —
// deliberately says nothing about salary, PAYE, NSSF, or job grades.
const buildInternshipPlacementLetterHtml = (employee) => {
  const name = employeeFullName(employee);
  const start = employee.contractStart || employee.hireDate;
  const end = employee.contractEnd
    ? fmtDate(employee.contractEnd)
    : fmtDate(addWeeksISO(typeof start === 'string' ? start : toDateObj(start)?.toISOString?.().slice(0, 10), INTERNSHIP_DURATION_WEEKS));

  return `
    <div class="headRow">
      <div>${logoImgTag()}<h1>${COMPANY_INFO.name}</h1><p class="muted">${COMPANY_INFO.address}<br/>${COMPANY_INFO.phone} · ${COMPANY_INFO.email} · ${COMPANY_INFO.website}</p></div>
      <p class="muted">Ref: ${employee.employeeCode || '—'}<br/>Date: ${fmtDate(employee.hireDate)}</p>
    </div>
    <h2>Letter of Internship Placement</h2>

    <p class="clause">Dear ${name},</p>
    <p class="clause"><strong>RE: LEARNING-BASED INTERNSHIP — ${employee.department} DEPARTMENT</strong></p>

    <p class="clause">We are pleased to offer you a place on the <strong>Learning-Based Internship Programme</strong> at ${COMPANY_INFO.name}${employee.position ? ` as <strong>${employee.position}</strong>` : ''} in the <strong>${employee.department}</strong> department${employee.internFocusArea ? `, focusing on <strong>${employee.internFocusArea}</strong>` : ''}${employee.internInstitution ? `. This placement is in connection with your studies at <strong>${employee.internInstitution}</strong>${employee.internProgramme ? ` (${employee.internProgramme})` : ''}` : ''}.</p>

    <h3>1. Duration</h3>
    <p class="clause">The internship runs for <strong>${INTERNSHIP_DURATION_WEEKS} weeks</strong>, from <strong>${fmtDate(start)}</strong> to <strong>${end}</strong>. You will report to the <strong>${employee.reportsTo || '[Manager/HoD]'}</strong> at ${employee.placeOfWork ? `<strong>${employee.placeOfWork}</strong>` : '<span class="blank">&nbsp;</span>'}.</p>

    <h3>2. Nature of the Placement</h3>
    <p class="clause">This is a learning-based placement. It is <strong>not a contract of employment</strong>: you will not be placed on the payroll, no salary is payable, and no PAYE or NSSF deductions apply. Nothing in this letter guarantees later employment, although well-performing interns receive priority consideration when suitable vacancies open.</p>

    <h3>3. Your Role and Learning Plan</h3>
    <p class="clause">You will shadow and support experienced staff, complete assigned learning tasks and small projects under supervision, keep a weekly logbook, attend team meetings and training sessions, and present a short report on what you have learned at the end of the programme.</p>

    <h3>4. What We Provide</h3>
    <p class="clause">Structured on-the-job training and mentorship; hands-on exposure to real company work; logbook and assessment sign-off for your institution; a Certificate of Completion on successful completion; and a recommendation letter where performance warrants. Any transport, lunch support, or allowance is offered at the Company's discretion and will be confirmed in writing.</p>

    <h3>5. Conduct and Confidentiality</h3>
    <p class="clause">You are expected to follow Company policies, observe professional conduct and working hours set by your supervisor, and keep all Company and client information confidential, during and after the internship.</p>

    <h3>6. Documents Required on Reporting</h3>
    <p class="clause">Please bring: (a) a copy of your National ID / passport; (b) an introduction or placement letter from your institution, if required for academic credit; and (c) two recent passport photographs.</p>

    <p class="clause">Please indicate your acceptance by signing and returning a copy of this letter by <span class="blank">&nbsp;</span>. We look forward to welcoming you.</p>

    <div class="sigblock">
      <div class="sigcol"><div class="sigline">For ${COMPANY_INFO.name} &nbsp;&nbsp; Name: __________________ &nbsp; Title: __________________</div></div>
      <div class="sigcol"><div class="sigline">Accepted by Intern &nbsp;&nbsp; Name: ${name} &nbsp; Date: __________</div></div>
    </div>

    <div class="footerNote">This is a general-purpose internship placement letter generated from HR system records. Review with a qualified HR/legal advisor before issuing.</div>
  `;
};

// ─── Independent Service and Task Execution Agreement ──────────────────────
// For engagementType === 'Independent Contractor'. Deliberately mirrors the
// structure, data sourcing, and print/download pipeline of
// the Contract of Employment (same letterhead, clause numbering style, signature
// block, footer disclaimer) so the two document types feel like siblings —
// but every clause is written to support a principal-to-principal service
// relationship rather than a statutory employment relationship. It never
// uses "Employer / Employee / Salary / Staff payroll" and never references
// annual/sick leave, PAYE, NSSF, or overtime; fees are framed as a weekly
// operational token plus a monthly project completion balance, derived from
// the same grade record so figures never drift from the salary structure.
// buildServiceAgreementHtml() was replaced by downloadServiceAgreement() in utils/employmentContract.js
// (PDF; fee table written as a statement; company signatory pre-filled; no witness section).

// ─── Digital Pay Slip ─────────────────────────────────────────────────────
// Generated as a branded PDF by downloadPayslipPdf() in utils/financePdfs.js.

// ─── Certificate of Internship — Learning-Based Internship (landscape, decorative) ─────────────────────
// Deliberately a separate popup window (not openPrintWindow) because the
// certificate needs a landscape page, a navy/gold layout and display fonts
// rather than the contract letterhead layout. Google Fonts are loaded inside
// the popup itself so the main app bundle stays untouched.
// `bodyHtml` may be a string or a Promise<string> (the QR code is generated
// asynchronously). The window is opened synchronously so pop-up blockers allow it.
const openCertificateWindow = (title, bodyHtml) => {
  const win = window.open('', '_blank', 'width=1150,height=860');
  if (!win) { alert('Please allow pop-ups to download this document.'); return; }
  win.document.write('<html><body style="font-family:Arial,sans-serif;padding:40px;color:#1A3C5E;">Preparing certificate…</body></html>');
  Promise.resolve(bodyHtml).then((html) => {
    win.document.open();
    win.document.write(`
    <html>
      <head>
        <title>${title}</title>
        <link rel="preconnect" href="https://fonts.googleapis.com">
        <link href="https://fonts.googleapis.com/css2?family=Cinzel:wght@600;700&family=Playfair+Display:ital,wght@0,600;0,700;1,600;1,700&display=swap" rel="stylesheet">
        <style>
          * { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
          @page { size: 1050px 742px; margin: 0; }
          html, body { margin: 0; padding: 0; }
          body {
            font-family: Arial, Helvetica, sans-serif;
            color: #2A2A2A; background: #D9DCE1;
            display: flex; flex-direction: column; align-items: center;
            padding: 24px 0 70px;
          }
          .certPage { width: 1050px; height: 742px; background: #FFFFFF; position: relative; overflow: hidden; box-shadow: 0 6px 30px rgba(0,0,0,0.22); flex-shrink: 0; }
          .abs { position: absolute; }
          .certWatermark { position: absolute; left: 50%; top: 47%; width: 430px; transform: translate(-50%, -50%); opacity: 0.09; pointer-events: none; }
          .certBg { position: absolute; inset: 0; width: 100%; height: 100%; }
          .certHeader { position: absolute; top: 38px; left: 0; width: 790px; display: flex; align-items: center; justify-content: center; gap: 14px; }
          .certHeader img { height: 46px; }
          .certHeader .sep { width: 1px; height: 40px; background: #B9C0CC; }
          .certHeader .org { font-size: 11px; letter-spacing: 2px; text-transform: uppercase; color: #1B2F5F; line-height: 1.4; font-weight: 700; text-align: left; }
          .certCenter { position: absolute; left: 0; width: 1050px; text-align: center; }
          .certTitle { font-family: 'Cinzel', 'Playfair Display', Georgia, serif; font-weight: 700; font-size: 62px; letter-spacing: 3px; margin: 0; line-height: 1;
            background: linear-gradient(180deg, #D9B15B 0%, #A8741F 55%, #C99A3B 100%); -webkit-background-clip: text; background-clip: text; color: transparent; -webkit-text-fill-color: transparent; }
          .certScript { font-family: 'Playfair Display', Georgia, serif; font-style: italic; font-weight: 700; font-size: 38px; color: #A8741F; margin: 0; line-height: 1.1; }
          .certPresented { font-size: 15px; color: #444; margin: 0; letter-spacing: 0.3px; }
          .certName { font-weight: 700; color: #2A2A2A; margin: 0; line-height: 1.1; }
          .certNameLine { height: 1px; background: #777; width: 540px; margin: 0 auto; }
          .certBody { font-size: 15.5px; line-height: 1.62; color: #2F2F2F; width: 650px; margin: 0 auto; }
          .certBody strong { color: #14264F; }
          .certDates { font-size: 15px; color: #2F2F2F; margin: 0; }
          .certRibbon { position: absolute; left: 840px; top: 0; width: 150px; height: 314px; background: linear-gradient(180deg, #0B1F4D, #14306B); clip-path: polygon(0 0, 100% 0, 100% 100%, 50% 86%, 0 100%); }
          .certSealWrap { position: absolute; left: 845px; top: 84px; width: 140px; height: 140px; }
          .certQr { position: absolute; left: 62px; top: 604px; display: flex; align-items: center; gap: 12px; }
          .certQr .qrBox { background: #fff; padding: 5px; width: 104px; height: 104px; }
          .certQr .qrBox img { width: 94px; height: 94px; display: block; }
          .certQr .qrCap { color: #E6E9F2; font-size: 10.5px; line-height: 1.5; max-width: 120px; }
          .certQr .qrCap b { color: #E2C06B; font-size: 11px; letter-spacing: 0.5px; }
          .certSign { position: absolute; right: 62px; top: 596px; width: 230px; text-align: center; color: #fff; }
          .certSign img { height: 58px; filter: brightness(0) invert(1); display: block; margin: 0 auto 2px; }
          .certSign .nm { font-size: 14px; font-weight: 700; border-top: 1px solid rgba(255,255,255,0.55); padding-top: 5px; }
          .certSign .rl { font-size: 11px; color: #D5DAE8; margin-top: 1px; }
          .certMeta { position: absolute; left: 0; width: 1050px; bottom: 16px; text-align: center; font-size: 10px; letter-spacing: 0.5px; color: #D9BE75; }
          .no-print { margin-top: 22px; }
          @media print {
            body { background: #fff; padding: 0; display: block; }
            .certPage { box-shadow: none; }
            .no-print { display: none; }
          }
        </style>
      </head>
      <body>
        ${html}
        <div class="no-print">
          <button onclick="window.print()" style="padding:10px 18px;background:#14264F;color:#fff;border:none;border-radius:8px;font-weight:700;cursor:pointer;font-family:Arial,Helvetica,sans-serif;">Print / Save as PDF</button>
        </div>
      </body>
    </html>
  `);
    win.document.close();
  }).catch((err) => {
    win.document.open();
    win.document.write(`<html><body style="font-family:Arial,sans-serif;padding:40px;color:#B91C1C;">Could not generate the certificate: ${err?.message || err}</body></html>`);
    win.document.close();
  });
};

const CERT_VERIFY_PATH = '/verify-certificate'; // public page: src/pages/InternshipCertificateVerify.jsx
const CERT_COLLECTION = 'internshipCertificates'; // docId === system-generated certificate number

// Unguessable, system-generated certificate number, e.g. SH-CERT-AB12CD-K7M2Q9XP4T
const generateCertificateNumber = (employee) => {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = new Uint8Array(10);
  window.crypto.getRandomValues(bytes);
  const rand = Array.from(bytes, (b) => alphabet[b % alphabet.length]).join('');
  const code = String(employee.employeeCode || '').replace(/^SH-/, '').replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(0, 12) || 'INT';
  return `SH-CERT-${code}-${rand}`;
};

// Issue-once: the first time HR generates an intern's certificate the record (number + every detail printed on it,
// including the issue date) is saved and frozen. Every later "Certificate" click just re-opens that saved record,
// so the number, dates and wording never change.
const registerInternshipCertificate = async (employee, { name, startIso, endIso }) => {
  const existing = await getDocs(query(collection(db, CERT_COLLECTION), where('employeeId', '==', employee.id), limit(1)));
  if (!existing.empty) return { ...existing.docs[0].data(), certNo: existing.docs[0].id };

  const certNo = generateCertificateNumber(employee);
  const record = {
    certNo,
    employeeId: employee.id,
    name,
    department: employee.department || '',
    position: employee.position || '',
    focusArea: employee.internFocusArea || '',
    startDate: startIso,
    endDate: endIso,
    issueDate: new Date().toISOString().slice(0, 10),
    issuedBy: auth.currentUser?.email || '',
  };
  await setDoc(doc(db, CERT_COLLECTION, certNo), { ...record, issuedAt: serverTimestamp() });
  return record;
};

const certIsoDate = (ts) => {
  if (!ts) return '';
  const d = ts?.toDate ? ts.toDate() : new Date(ts);
  return isNaN(d) ? '' : d.toISOString().slice(0, 10);
};
// 22 Oct 2021 → "October 22nd, 2021"
const certLongDate = (ts) => {
  const d = ts?.toDate ? ts.toDate() : new Date(ts);
  if (!ts || isNaN(d)) return '—';
  const n = d.getDate();
  const suffix = n % 100 >= 11 && n % 100 <= 13 ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' }[n % 10] || 'th');
  return `${d.toLocaleString('en-GB', { month: 'long' })} ${n}${suffix}, ${d.getFullYear()}`;
};
const certEsc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Gold scalloped "Certified" seal (inline SVG so it prints crisply).
const certSealSvg = () => {
  const teeth = 40, cx = 70, cy = 70, rOut = 68, rIn = 62;
  const pts = [];
  for (let i = 0; i < teeth * 2; i++) {
    const a = (Math.PI * i) / teeth;
    const r = i % 2 === 0 ? rOut : rIn;
    pts.push(`${(cx + r * Math.cos(a)).toFixed(2)},${(cy + r * Math.sin(a)).toFixed(2)}`);
  }
  return `
    <svg viewBox="0 0 140 140" width="140" height="140" xmlns="http://www.w3.org/2000/svg">
      <defs><linearGradient id="gold" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#F1D68A"/><stop offset=".5" stop-color="#B8842A"/><stop offset="1" stop-color="#E4C16F"/></linearGradient></defs>
      <polygon points="${pts.join(' ')}" fill="url(#gold)"/>
      <circle cx="70" cy="70" r="54" fill="#0B1F4D"/>
      <circle cx="70" cy="70" r="50" fill="none" stroke="url(#gold)" stroke-width="2"/>
      <text x="70" y="77" text-anchor="middle" font-family="Georgia,'Times New Roman',serif" font-size="21" fill="#E4C16F">Certified</text>
    </svg>`;
};

// Certificate copy is deliberately warm/appreciative (unlike the contract
// templates above, which are deliberately neutral/legal) — this document is
// meant to be kept and shared by the intern, not filed for compliance.
const buildInternshipCertificateHtml = async (employee) => {
  const origin = window.location.origin;
  const startRaw = employee.contractStart || employee.hireDate;
  const endRaw = employee.contractEnd || new Date();

  // Register the certificate in Firestore. Only certificate numbers created here
  // exist, so only they can open the public page the QR code points to.
  const rec = await registerInternshipCertificate(employee, {
    name: employeeFullName(employee), startIso: certIsoDate(startRaw), endIso: certIsoDate(endRaw),
  });
  const name = rec.name;
  const firstName = name.split(' ')[0] || 'The intern';
  const certNo = rec.certNo;
  // From here on print ONLY what was saved at first issue (later edits to the employee never alter it).
  const issueDate = fmtDate(rec.issueDate || rec.issuedAt);
  const verifyUrl = `${origin}${CERT_VERIFY_PATH}?c=${encodeURIComponent(certNo)}`;
  const qrImg = await QRCode.toDataURL(verifyUrl, { width: 400, margin: 0, errorCorrectionLevel: 'M', color: { dark: '#0B1F4D', light: '#FFFFFF' } });

  const nameSize = name.length > 30 ? 32 : name.length > 22 ? 38 : 46;
  const position = rec.position || 'a Learning-Based Intern';

  return `
    <div class="certPage">
      <img class="certWatermark" src="${origin}/Slirus-2.png" alt="" onerror="this.style.display='none'" />

      <!-- navy swoosh with gold lines -->
      <svg class="certBg" viewBox="0 0 1050 742" preserveAspectRatio="none" xmlns="http://www.w3.org/2000/svg">
        <defs>
          <linearGradient id="navy" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#16346F"/><stop offset="1" stop-color="#091840"/></linearGradient>
          <linearGradient id="gline" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#C99A3B"/><stop offset=".5" stop-color="#F1D68A"/><stop offset="1" stop-color="#C99A3B"/></linearGradient>
        </defs>
        <path d="M0,410 C90,500 280,655 525,655 C770,655 960,500 1050,410 L1050,742 L0,742 Z" fill="url(#navy)"/>
        <path d="M0,410 C90,500 280,655 525,655 C770,655 960,500 1050,410" fill="none" stroke="url(#gline)" stroke-width="3.5"/>
        <path d="M0,424 C92,514 282,669 525,669 C768,669 958,514 1050,424" fill="none" stroke="url(#gline)" stroke-width="1.4"/>
      </svg>

      <div class="certHeader">
        <img src="${origin}${COMPANY_INFO.logo}" alt="" onerror="this.style.display='none'" />
        <span class="sep"></span>
        <div class="org">${certEsc(COMPANY_INFO.name)}</div>
      </div>

      <div class="certRibbon"></div>
      <div class="certSealWrap">${certSealSvg()}</div>

      <div class="certCenter" style="top:104px;"><h1 class="certTitle">CERTIFICATE</h1></div>
      <div class="certCenter" style="top:176px;"><p class="certScript">of Internship</p></div>
      <div class="certCenter" style="top:252px;"><p class="certPresented">This certificate is proudly presented to</p></div>
      <div class="certCenter" style="top:278px;"><p class="certName" style="font-size:${nameSize}px;">${certEsc(name)}</p></div>
      <div class="certCenter" style="top:340px;"><div class="certNameLine"></div></div>

      <div class="certCenter" style="top:360px;">
        <p class="certBody">
          In recognition of the successful completion of the <strong>Learning-Based Internship Programme</strong> as
          <strong>${certEsc(position)}</strong> in the <strong>${certEsc(rec.department)}</strong>
          department${rec.focusArea ? `, with a focus on <strong>${certEsc(rec.focusArea)}</strong>,` : ''}
          at <strong>${certEsc(COMPANY_INFO.name)}</strong>. Through structured training, mentorship, and supervised
          hands-on assignments, ${certEsc(firstName)} demonstrated commendable dedication, professionalism, and a genuine
          eagerness to learn. We extend our sincere appreciation for the commitment and wish you continued success in all your future endeavors.
        </p>
      </div>
      <div class="certCenter" style="top:556px;"><p class="certDates">from <strong>${certLongDate(rec.startDate)}</strong> - <strong>${certLongDate(rec.endDate)}</strong></p></div>

      <div class="certQr">
        <div class="qrBox"><img src="${qrImg}" alt="QR code" /></div>
        <div class="qrCap"><b>SCAN TO VIEW</b><br/>your internship<br/>appreciation page</div>
      </div>

      <div class="certSign">
        <img src="${origin}/sign.png" alt="" onerror="this.style.visibility='hidden'" />
        <div class="nm">Kaaya Moses Awal</div>
        <div class="rl">Executive Director</div>
      </div>

      <div class="certMeta">Certificate No. ${certNo} &nbsp;·&nbsp; Issued ${issueDate} &nbsp;·&nbsp; ${COMPANY_INFO.website}</div>
    </div>
  `;
};

// ─── Local-storage photo store (ID Card creator) ────────────────────────────
// Photos never leave the device: they're read via a file/camera input,
// downsized, and written straight to localStorage keyed by employee id.
const PHOTO_KEY = (employeeId) => `hr_photo_${employeeId}`;

const resizeImageFile = (file, maxDim = 320) => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onerror = () => reject(new Error('Could not read the selected file.'));
  reader.onload = () => {
    const img = new Image();
    img.onerror = () => reject(new Error('Could not decode the selected image.'));
    img.onload = () => {
      const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
      const w = Math.round(img.width * scale), h = Math.round(img.height * scale);
      const canvas = document.createElement('canvas');
      canvas.width = w; canvas.height = h;
      canvas.getContext('2d').drawImage(img, 0, 0, w, h);
      resolve(canvas.toDataURL('image/jpeg', 0.85));
    };
    img.src = reader.result;
  };
  reader.readAsDataURL(file);
});

const savePhotoLocal = (employeeId, dataUrl) => {
  try { window.localStorage.setItem(PHOTO_KEY(employeeId), dataUrl); return true; }
  catch { return false; }
};
const getPhotoLocal = (employeeId) => {
  try { return window.localStorage.getItem(PHOTO_KEY(employeeId)); }
  catch { return null; }
};
const removePhotoLocal = (employeeId) => {
  try { window.localStorage.removeItem(PHOTO_KEY(employeeId)); } catch { /* ignore */ }
};

const employeeFullName = (e) => `${e?.firstName || ''} ${e?.lastName || ''}`.trim();

// ─── Login / Access Denied ───────────────────────────────────────────────────
const LoginScreen = () => {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async (e) => {
    e?.preventDefault();
    if (!email.trim() || !password) { setError('Please enter your email and password.'); return; }
    setLoading(true); setError('');
    try {
      await signInWithEmailAndPassword(auth, email.trim(), password);
    } catch (err) {
      const friendly = ['auth/user-not-found', 'auth/wrong-password', 'auth/invalid-credential'].includes(err.code);
      setError(friendly ? 'Invalid email or password. Please try again.' : 'Sign-in failed. Please check your connection.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div style={s.loginBg}>
      <div style={s.loginCard}>
        <div style={{ fontSize: 40, marginBottom: 14 }}>🧑‍💼</div>
        <h2 style={s.loginTitle}>HR Control Center</h2>
        <p style={s.loginSub}>Human Capital Management. Sign in with your HR credentials.</p>
        <form onSubmit={handleSubmit} noValidate>
          <input type="email" placeholder="Email" value={email} onChange={e => setEmail(e.target.value)}
            style={{ ...s.loginInput, borderColor: error ? '#EF4444' : '#D0DCE8' }} disabled={loading} autoFocus autoComplete="username" />
          <input type="password" placeholder="Password" value={password} onChange={e => setPassword(e.target.value)}
            style={{ ...s.loginInput, borderColor: error ? '#EF4444' : '#D0DCE8', marginTop: 10 }} disabled={loading} autoComplete="current-password" />
          {error && <p style={s.loginErr}>{error}</p>}
          <button type="submit" style={s.loginBtn} disabled={loading}>{loading ? 'Signing in…' : 'Sign In →'}</button>
        </form>
      </div>
    </div>
  );
};

const AccessDenied = ({ email, onLogout }) => (
  <div style={s.loginBg}>
    <div style={s.loginCard}>
      <div style={{ fontSize: 40, marginBottom: 14 }}>🔒</div>
      <h2 style={s.loginTitle}>Access Restricted</h2>
      <p style={s.loginSub}>
        {email} is signed in but isn't provisioned for the HR Control Center. Ask the CEO admin to
        create an HR account or grant HR permissions from the CEO Control Center's User Provisioning tab.
      </p>
      <button style={s.loginBtn} onClick={onLogout}>Sign Out</button>
    </div>
  </div>
);

// ─── Small shared bits ───────────────────────────────────────────────────────
const StatCard = ({ label, value, accent, sub }) => (
  <div style={{ ...gd.card, borderTop: `3px solid ${accent}` }}>
    <p style={gd.cardLabel}>{label}</p>
    <p style={{ ...gd.cardValue, color: accent }}>{value}</p>
    {sub && <p style={gd.cardSub}>{sub}</p>}
  </div>
);

const MetricBar = ({ label, value, max, accent }) => {
  const pct = max > 0 ? Math.min(100, Math.round((value / max) * 100)) : 0;
  return (
    <div style={{ marginBottom: 12 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12.5, color: '#5A7A9A', marginBottom: 4 }}>
        <span>{label}</span><span style={{ fontWeight: 700, color: '#1A3C5E' }}>{value}</span>
      </div>
      <div style={{ height: 8, borderRadius: 4, background: '#EEF2F7', overflow: 'hidden' }}>
        <div style={{ height: '100%', width: `${pct}%`, background: accent, borderRadius: 4, transition: 'width 0.3s ease' }} />
      </div>
    </div>
  );
};

const Avatar = ({ employeeId, name, size = 40 }) => {
  const [src, setSrc] = useState(null);
  useEffect(() => { setSrc(getPhotoLocal(employeeId)); }, [employeeId]);
  const initials = (name || '?').split(' ').filter(Boolean).slice(0, 2).map(p => p[0]).join('').toUpperCase();
  return src ? (
    <img src={src} alt={name} style={{ width: size, height: size, borderRadius: '50%', objectFit: 'cover', border: '1px solid #E2E8F0' }} />
  ) : (
    <div style={{ width: size, height: size, borderRadius: '50%', background: '#EEF2FF', color: '#7C3AED', display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 700, fontSize: size * 0.4, border: '1px solid #E2E8F0', flexShrink: 0 }}>
      {initials || '🙂'}
    </div>
  );
};

// ─── Employee Form Modal (Add / Edit) ────────────────────────────────────────
const EMPTY_EMPLOYEE = {
  firstName: '', lastName: '', email: '', phone: '', gender: GENDERS[0], dob: '',
  department: DEPARTMENTS[0], position: '', jobGradeCode: JOB_GRADES[0].code,
  engagementType: ENGAGEMENT_TYPES[0], contractType: CONTRACT_TYPES[0], hireDate: '', contractStart: '', contractEnd: '',
  placeOfWork: '', bankAccountNumber: '', bankAccountName: '', specialConditions: '',
  origin: '', reportsTo: REPORTS_TO_OPTIONS[0],
  // Learning-based internship details (only used when contractType is an intern type)
  internStatus: INTERN_STATUSES[0], internInstitution: '', internProgramme: '', internFocusArea: '',
};

// Intern-only details saved on the employee doc (cleared when not an intern).
const internFieldsFromForm = (form) => isInternContract(form.contractType)
  ? {
      internStatus: form.internStatus || INTERN_STATUSES[0],
      internInstitution: (form.internInstitution || '').trim(),
      internProgramme: (form.internProgramme || '').trim(),
      internFocusArea: form.internFocusArea || '',
    }
  : { internStatus: '', internInstitution: '', internProgramme: '', internFocusArea: '' };

// `prefill` = { approval, employee, background } when onboarding an applicant approved in Admin.jsx:
// the profile fields and the background record start out filled from the CV.
const EmployeeFormModal = ({ initial, prefill = null, onClose, onSave }) => {
  const isEdit = !!initial;
  const [form, setForm] = useState(initial ? { ...EMPTY_EMPLOYEE, ...initial } : prefill ? { ...EMPTY_EMPLOYEE, ...prefill.employee } : EMPTY_EMPLOYEE);
  const [photoPreview, setPhotoPreview] = useState(() => initial ? getPhotoLocal(initial.id) : null);
  const [photoDataUrl, setPhotoDataUrl] = useState(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const fileRef = useRef(null);
  // Family & personal record captured together with a NEW profile.
  // For an existing employee the saved record is loaded below so it can be edited here.
  const [captureFamily, setCaptureFamily] = useState(!initial);
  const [familyExisting, setFamilyExisting] = useState(false);
  const [familyLoading, setFamilyLoading] = useState(!!initial);
  const [familyLoadError, setFamilyLoadError] = useState('');
  const [familyForm, setFamilyForm] = useState(() => {
    const f = cloneEmptyFamilyRecord();
    f.consent.consentDate = new Date().toISOString().slice(0, 10);
    if (prefill?.background) {
      if (prefill.background.academics?.length) f.academics = prefill.background.academics.map(a => ({ ...EMPTY_ACADEMIC, ...a }));
      f.personal = { ...f.personal, ...(prefill.background.personal || {}) };
    }
    return f;
  });
  useEffect(() => {
    if (!initial) return undefined;
    let alive = true;
    (async () => {
      try {
        const snap = await getDoc(doc(db, FAMILY_COLLECTION, initial.id));
        if (!alive) return;
        if (snap.exists()) {
          setFamilyForm(mergeFamilyRecord(snap.data()));
          setFamilyExisting(true);
          setCaptureFamily(true);
        }
      } catch (err) {
        console.error('Background record load error:', err);
        if (alive) setFamilyLoadError(err.code === 'permission-denied'
          ? 'Access to background records was denied — publish the updated firestore.rules and check your HR access.'
          : 'Could not load the saved background record: ' + err.message);
      } finally {
        if (alive) setFamilyLoading(false);
      }
    })();
    return () => { alive = false; };
  }, [initial]);
  const [familyTab, setFamilyTab] = useState('parents');
  const [attempted, setAttempted] = useState(false);
  const errorRef = useRef(null);
  useEffect(() => {
    if (error && errorRef.current && errorRef.current.scrollIntoView) errorRef.current.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [error]);

  const update = (field, val) => setForm(prev => {
    const next = { ...prev, [field]: val };
    // Job title follows the grade: if the title is empty or still the previous grade's official title, switch it.
    if (field === 'jobGradeCode') {
      const newTitle = officialTitleForGrade(val), oldTitle = officialTitleForGrade(prev.jobGradeCode);
      if (newTitle && (!(prev.position || '').trim() || (prev.position || '').trim().toLowerCase() === oldTitle.toLowerCase())) next.position = newTitle;
    }
    // Learning-based internships run a fixed 10 weeks — pre-fill the end date.
    if ((field === 'contractType' || field === 'contractStart') && isInternContract(next.contractType) && next.contractStart && !next.contractEnd) {
      next.contractEnd = addWeeksISO(next.contractStart, INTERNSHIP_DURATION_WEEKS);
    }
    return next;
  });
  const isInternForm = isInternContract(form.contractType);

  const handlePhoto = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const dataUrl = await resizeImageFile(file);
      setPhotoDataUrl(dataUrl);
      setPhotoPreview(dataUrl);
    } catch (err) {
      setError(err.message);
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!form.firstName.trim() || !form.lastName.trim()) { setError('First and last name are required.'); return; }
    if (!form.hireDate) { setError('Hire date is required.'); return; }
    if (!isInternContract(form.contractType) && !gradeByCode(form.jobGradeCode)) {
      setError('Select a current job grade (SSD, SID, SAD, SSO or SSE). The saved grade is from the old structure and no longer exists.'); return;
    }
    if (isInternContract(form.contractType) && (!(form.internInstitution || '').trim() || !(form.internProgramme || '').trim() || !form.internFocusArea)) {
      setError('For a learning-based intern, please fill in the institution, programme of study, and focus area.'); return;
    }
    if ((form.bankAccountNumber || '').trim() && !isValidBankAccount(form.bankAccountNumber)) {
      setError('The HFB account number must be digits only (6 to 20 digits). Spaces and dashes are removed automatically.'); return;
    }
    setAttempted(true);
    const withFamily = captureFamily && !familyLoading && !familyLoadError;
    if (withFamily) {
      for (const t of FAMILY_TABS) {
        const msg = validateFamilyTab(t.key, familyForm);
        if (msg) { setFamilyTab(t.key); setError(`Background — ${t.label}: ${msg}`); return; }
      }
    }
    setSaving(true); setError('');
    const cleanedForm = {
      ...form, specialConditions: (form.specialConditions || '').trim() ? form.specialConditions : '',
      bankAccountNumber: cleanBankAccount(form.bankAccountNumber),
      bankAccountName: (form.bankAccountName || '').trim() || `${form.firstName} ${form.lastName}`.trim(),
    };
    const outcome = await onSave(cleanedForm, photoDataUrl, isEdit, withFamily ? buildFamilyPayload(familyForm) : null, prefill?.approval || null);
    setSaving(false);
    if (!outcome.success) setError(outcome.error || 'Could not save the employee record.');
    else onClose();
  };

  return (
    <div style={ms.overlay} onClick={onClose}>
      <div style={{ ...ms.modal, maxWidth: 700 }} onClick={e => e.stopPropagation()}>
        <div style={{ ...ms.header, borderTop: '4px solid #7C3AED' }}>
          <div>
            <h3 style={{ margin: 0, padding: 0, border: 'none', color: '#1A3C5E', fontSize: 17 }}>{isEdit ? 'Edit Employee' : 'New Employee Profile'}</h3>
            <p style={{ margin: '4px 0 0', color: '#5A7A9A', fontSize: 13 }}>Master directory · job grade · contract dates · ID photo · background record</p>
          </div>
          <button type="button" style={ms.closeBtn} onClick={onClose} title="Close">✕</button>
        </div>
        <form onSubmit={handleSubmit} style={ms.modalForm}>
          <div style={ms.body}>
            {prefill && (
              <div style={{ border: '1px solid #A7F3D0', background: '#ECFDF5', borderRadius: 12, padding: '12px 14px', marginBottom: 18 }}>
                <div style={{ fontSize: 13.5, fontWeight: 800, color: '#065F46' }}>
                  Pre-filled from {prefill.approval.fullName}&apos;s application
                </div>
                <p style={{ fontSize: 12.5, color: '#047857', margin: '4px 0 8px', lineHeight: 1.55 }}>
                  Approved by {prefill.approval.approvedBy || 'the admin'} {prefill.approval.type === 'Internship' ? 'after the online interview' : 'after both interviews'}
                  {prefill.approval.onlineScorePercent != null ? ` (online ${prefill.approval.onlineScorePercent}%)` : ''}.
                  Name, contact, position, department, contract type and qualifications came from the CV — check them, then add what a CV cannot tell us:
                </p>
                <ul style={{ margin: 0, paddingLeft: 18, fontSize: 12.5, color: '#065F46', lineHeight: 1.6 }}>
                  {BACKGROUND_TODO.map(t => <li key={t}>{t}</li>)}
                  <li>Job grade, hire / contract dates and bank account</li>
                </ul>
                {prefill.approval.round2Notes && (
                  <p style={{ fontSize: 12.5, color: '#065F46', margin: '8px 0 0' }}><strong>Panel notes:</strong> {prefill.approval.round2Notes}</p>
                )}
              </div>
            )}
            <div style={{ display: 'flex', gap: 16, alignItems: 'center', marginBottom: 18 }}>
              <div style={{ width: 72, height: 72, borderRadius: '50%', overflow: 'hidden', background: '#F0F4F8', display: 'flex', alignItems: 'center', justifyContent: 'center', border: '1.5px solid #E2E8F0', flexShrink: 0 }}>
                {photoPreview ? <img src={photoPreview} alt="Preview" style={{ width: '100%', height: '100%', objectFit: 'cover' }} /> : <span style={{ fontSize: 28 }}>🙂</span>}
              </div>
              <div>
                <input ref={fileRef} type="file" accept="image/*" capture="user" onChange={handlePhoto} style={{ display: 'none' }} />
                <button type="button" style={{ ...s.tab }} onClick={() => fileRef.current?.click()}>📷 Capture / Upload Photo</button>
                <p style={{ fontSize: 11, color: '#9AAAB8', margin: '6px 0 0' }}>Stored only in this browser's local storage — used for the ID card.</p>
              </div>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
              <div><label style={cu.label}>First name</label><input style={s.loginInput} value={form.firstName} onChange={e => update('firstName', e.target.value)} disabled={saving} autoFocus /></div>
              <div><label style={cu.label}>Last name</label><input style={s.loginInput} value={form.lastName} onChange={e => update('lastName', e.target.value)} disabled={saving} /></div>
              <div><label style={cu.label}>Email</label><input type="email" style={s.loginInput} value={form.email} onChange={e => update('email', e.target.value)} disabled={saving} /></div>
              <div><label style={cu.label}>Phone</label><input style={s.loginInput} value={form.phone} onChange={e => update('phone', e.target.value)} disabled={saving} /></div>
              <div>
                <label style={cu.label}>Gender</label>
                <select style={cu.select} value={form.gender} onChange={e => update('gender', e.target.value)} disabled={saving}>
                  {GENDERS.map(g => <option key={g} value={g}>{g}</option>)}
                </select>
              </div>
              <div><label style={cu.label}>Date of birth</label><input type="date" style={s.loginInput} value={form.dob} onChange={e => update('dob', e.target.value)} disabled={saving} /></div>

              <div>
                <label style={cu.label}>Department</label>
                <select style={cu.select} value={form.department} onChange={e => update('department', e.target.value)} disabled={saving}>
                  {DEPARTMENTS.map(d => <option key={d} value={d}>{d}</option>)}
                </select>
              </div>
              <div><label style={cu.label}>Position / Title</label><input style={s.loginInput} list="official-positions" placeholder="Official job title" value={form.position} onChange={e => update('position', e.target.value)} disabled={saving} /><datalist id="official-positions">{OFFICIAL_POSITIONS.map(p => <option key={p.title} value={p.title} />)}</datalist></div>

              <div>
                <label style={cu.label}>Job grade</label>
                {isInternForm ? (
                  <p style={{ fontSize: 12, color: '#92400E', background: '#FFFBEB', border: '1px solid #FDE68A', borderRadius: 8, padding: '8px 10px', margin: 0 }}>
                    Not applicable — learning-based interns are not on payroll.
                  </p>
                ) : (
                  <select style={cu.select} value={form.jobGradeCode} onChange={e => update('jobGradeCode', e.target.value)} disabled={saving}>
                    {!gradeByCode(form.jobGradeCode) && <option value={form.jobGradeCode}>{form.jobGradeCode ? `${form.jobGradeCode} (old grade) — choose a current grade` : 'Choose a grade…'}</option>}
                    {JOB_GRADES.map(g => <option key={g.code} value={g.code}>{g.code} · {g.title} ({fmtMoney(g.baseSalary)} base)</option>)}
                  </select>
                )}
              </div>
              <div>
                <label style={cu.label}>Engagement type</label>
                <select style={cu.select} value={form.engagementType} onChange={e => update('engagementType', e.target.value)} disabled={saving}>
                  {ENGAGEMENT_TYPES.map(t => <option key={t} value={t}>{t}</option>)}
                </select>
                <p style={{ fontSize: 11, color: '#9AAAB8', margin: '4px 0 0' }}>
                  {form.engagementType === 'Independent Contractor'
                    ? 'Generates an Independent Service and Task Execution Agreement instead of a Contract of Employment.'
                    : 'Generates a standard Contract of Employment and Letter of Appointment.'}
                </p>
              </div>
              <div>
                <label style={cu.label}>Contract type</label>
                <select style={cu.select} value={form.contractType} onChange={e => update('contractType', e.target.value)} disabled={saving}>
                  {[...CONTRACT_TYPES, ...(form.contractType && !CONTRACT_TYPES.includes(form.contractType) ? [form.contractType] : [])].map(t => <option key={t} value={t}>{t}</option>)}
                </select>
              </div>

              <div><label style={cu.label}>Hire date</label><input type="date" style={s.loginInput} value={form.hireDate} onChange={e => update('hireDate', e.target.value)} disabled={saving} /></div>
              <div><label style={cu.label}>Contract start</label><input type="date" style={s.loginInput} value={form.contractStart} onChange={e => update('contractStart', e.target.value)} disabled={saving} /></div>
              <div><label style={cu.label}>Contract end (blank = open-ended)</label><input type="date" style={s.loginInput} value={form.contractEnd} onChange={e => update('contractEnd', e.target.value)} disabled={saving} /></div>

              <div><label style={cu.label}>Place of work</label><input style={s.loginInput} placeholder="e.g. Head Office, Kampala" value={form.placeOfWork} onChange={e => update('placeOfWork', e.target.value)} disabled={saving} /></div>
              <div><label style={cu.label}>HFB account number (salary is paid here)</label><input style={s.loginInput} inputMode="numeric" placeholder="Housing Finance Bank account no." value={form.bankAccountNumber} onChange={e => update('bankAccountNumber', e.target.value)} disabled={saving} /></div>
              <div><label style={cu.label}>HFB account name (as on the account)</label><input style={s.loginInput} placeholder={`${form.firstName || ''} ${form.lastName || ''}`.trim() || 'Name on the HFB account'} value={form.bankAccountName} onChange={e => update('bankAccountName', e.target.value)} disabled={saving} /></div>

              <div><label style={cu.label}>Origin (home village/district)</label><input style={s.loginInput} placeholder="e.g. Mbarara, Uganda" value={form.origin} onChange={e => update('origin', e.target.value)} disabled={saving} /></div>
              <div>
                <label style={cu.label}>Reports to</label>
                <select style={cu.select} value={form.reportsTo} onChange={e => update('reportsTo', e.target.value)} disabled={saving}>
                  {REPORTS_TO_OPTIONS.map(r => <option key={r} value={r}>{r}</option>)}
                </select>
              </div>
            </div>

            {isInternForm && (
              <div style={{ marginTop: 16, padding: 14, background: '#FFFBEB', border: '1px solid #FDE68A', borderRadius: 10 }}>
                <h4 style={{ fontSize: 13, fontWeight: 700, color: '#92400E', margin: '0 0 4px' }}>Learning-Based Internship Details</h4>
                <p style={{ fontSize: 11, color: '#92400E', margin: '0 0 12px' }}>
                  {INTERNSHIP_DURATION_WEEKS}-week learning programme · not on payroll · receives a Placement Letter and a Certificate of Completion.
                </p>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                  <div>
                    <label style={cu.label}>Current status</label>
                    <select style={cu.select} value={form.internStatus} onChange={e => update('internStatus', e.target.value)} disabled={saving}>
                      {INTERN_STATUSES.map(t => <option key={t} value={t}>{t}</option>)}
                    </select>
                  </div>
                  <div><label style={cu.label}>Institution</label><input style={s.loginInput} placeholder="e.g. Lira University" value={form.internInstitution} onChange={e => update('internInstitution', e.target.value)} disabled={saving} /></div>
                  <div><label style={cu.label}>Programme / course of study</label><input style={s.loginInput} placeholder="e.g. BSc Computer Science" value={form.internProgramme} onChange={e => update('internProgramme', e.target.value)} disabled={saving} /></div>
                  <div>
                    <label style={cu.label}>Focus area</label>
                    <select style={cu.select} value={form.internFocusArea} onChange={e => update('internFocusArea', e.target.value)} disabled={saving}>
                      <option value="">Select…</option>
                      {form.internFocusArea && !INTERNSHIP_FOCUS_AREAS.includes(form.internFocusArea) && <option value={form.internFocusArea}>{form.internFocusArea} (old option)</option>}
                      {INTERNSHIP_FOCUS_AREAS.map(a => <option key={a} value={a}>{a}</option>)}
                    </select>
                  </div>
                </div>
              </div>
            )}

            <p style={{ fontSize: 11, color: '#9AAAB8', margin: '10px 0 0' }}>
              {isInternForm
                ? 'Interns follow the schedule set by their department supervisor. Learning-based internships are unsalaried and are not included in payroll runs.'
                : 'Standard hours of work: 48 hours/week, 9:00 AM – 5:00 PM, with breaktime for breakfast at 11:00 AM and lunch at 1:00 PM. Salary is paid monthly to the HFB account above at Housing Finance Bank.'}
            </p>

            <div style={{ marginTop: 18 }}>
              <label style={cu.label}>Special conditions (Contract Clause 10)</label>
              <textarea
                style={{ ...s.loginInput, minHeight: 90, resize: 'vertical', whiteSpace: 'pre-wrap' }}
                placeholder="Any special conditions for this employee's contract — left blank if none."
                value={form.specialConditions}
                onChange={e => update('specialConditions', e.target.value)}
                disabled={saving}
              />
            </div>

            <div style={{ marginTop: 22, border: '1px solid #DDD6FE', borderRadius: 12, padding: 14, background: '#FAF5FF' }}>
                <h4 style={{ fontSize: 15, fontWeight: 800, color: '#5B21B6', margin: 0, padding: 0, border: 'none' }}>📋 Background Record</h4>
                <p style={{ fontSize: 12, color: '#6B5B95', margin: '4px 0 12px' }}>
                  Confidential — visible to HR and admin only. Parents / guardian, next of kin, marital status, insurance beneficiaries, health, academic qualifications, security clearance and consent.
                </p>
                {familyLoading && <p style={{ ...fr.warn, background: '#EFF6FF', borderColor: '#BFDBFE', color: '#1D4ED8' }}>Loading the saved background record…</p>}
                {!familyLoading && familyLoadError && <p style={{ ...fr.warn, background: '#FEF2F2', borderColor: '#FECACA', color: '#991B1B' }}>{familyLoadError} Employee details will still save; the background record is left untouched.</p>}
                {!familyLoading && !familyLoadError && (
                  <FrCheck checked={captureFamily} onChange={setCaptureFamily} disabled={saving}>
                    {isEdit
                      ? (familyExisting ? 'Save changes to the background record with this profile' : 'Add a background record for this employee now')
                      : 'Capture the background record now'}
                    <span style={{ color: '#7A8A9A' }}> — {isEdit ? 'untick to leave it unchanged (it can also be edited later from the “Background” button)' : 'or untick to skip and complete it later with the “Background” button'}</span>
                  </FrCheck>
                )}

                {captureFamily && !familyLoading && !familyLoadError && (
                  <div style={{ marginTop: 14 }}>
                    <div style={{ ...fr.tabs, marginBottom: 12 }}>
                      {FAMILY_TABS.map(t => (
                        <button key={t.key} type="button" style={{ ...fr.tab, ...(familyTab === t.key ? fr.tabOn : {}) }} onClick={() => setFamilyTab(t.key)}>
                          <span>{t.icon}</span> {t.label}{attempted && !!validateFamilyTab(t.key, familyForm) && <span style={fr.badge}>!</span>}
                        </button>
                      ))}
                    </div>
                    <FamilySections
                      form={familyForm} setForm={setFamilyForm} tab={familyTab} mode="full"
                      disabled={saving} canEdit onEdit={() => setError('')}
                      employeeName={`${form.firstName} ${form.lastName}`.trim()}
                    />
                  </div>
                )}
              </div>

            {error && <p ref={errorRef} style={{ ...s.loginErr, whiteSpace: 'pre-wrap' }}>{error}</p>}
          </div>
          <div style={{ ...ms.actionBar, borderTop: '1px solid #E2E8F0', borderBottom: 'none', justifyContent: 'flex-end' }}>
            <button type="button" style={{ ...ms.actionBtn, background: '#F0F4F8', color: '#5A7A9A' }} onClick={onClose}>Cancel</button>
            <button type="submit" style={{ ...ms.actionBtn, background: '#7C3AED', color: '#fff' }} disabled={saving}>
              {saving ? 'Saving…' : isEdit ? '💾 Save Changes' : '➕ Create Profile'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

// ── New Hires queue (applicants approved in Admin.jsx) ───────────────────────
const HireStepper = ({ stage }) => {
  const current = HIRING_STAGE_META[stage]?.step ?? 2;
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 5, flexWrap: 'wrap', marginTop: 6 }}>
      {HIRING_STEPS.map((label, i) => {
        const n = i + 1; const done = n < current || stage === HIRING_STAGES.COMPLETED; const active = n === current && !done;
        return (
          <React.Fragment key={label}>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 11, fontWeight: 700, color: done ? '#065F46' : active ? '#5B21B6' : '#94A3B8' }}>
              <span style={{ width: 16, height: 16, borderRadius: '50%', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontSize: 10, background: done ? '#10B981' : active ? '#7C3AED' : '#E2E8F0', color: done || active ? '#fff' : '#64748B' }}>{done ? '✓' : n}</span>
              {label}
            </span>
            {n < HIRING_STEPS.length && <span style={{ width: 10, height: 2, background: done ? '#10B981' : '#E2E8F0' }} />}
          </React.Fragment>
        );
      })}
    </div>
  );
};

const NewHiresPanel = ({ hires, loading, error, canWrite, onOnboard }) => {
  const waiting = hires.filter(h => h.stage === HIRING_STAGES.AWAITING_HR);
  const handedOver = hires.filter(h => h.stage !== HIRING_STAGES.AWAITING_HR);
  const when = (t) => (t?.toDate ? t.toDate().toLocaleDateString('en-UG') : '—');
  const Row = ({ h, action }) => {
    const m = HIRING_STAGE_META[h.stage] || HIRING_STAGE_META.awaiting_hr;
    return (
      <tr style={s.tr}>
        <td style={s.td}>
          <strong style={{ color: '#1A3C5E' }}>{h.fullName}</strong>
          <div style={{ fontSize: 12, color: '#7A8A9A', marginTop: 2 }}>{h.email}{h.phone ? ` · ${h.phone}` : ''}</div>
          <HireStepper stage={h.stage} />
        </td>
        <td style={s.td}>
          <div style={{ fontSize: 13, color: '#1A3C5E', fontWeight: 600 }}>{h.proposedPosition || h.program}</div>
          <div style={{ fontSize: 12, color: '#7A8A9A' }}>{h.proposedDepartment} · {h.proposedContractType}</div>
        </td>
        <td style={{ ...s.td, fontSize: 12, color: '#5A7A9A' }}>
          {h.onlineScorePercent != null ? `Online ${h.onlineScorePercent}%` : 'Online ✓'}{h.type === 'Internship' ? <><br />Online only (intern)</> : <><br />In-person ✓ {h.round2Date || ''}</>}
        </td>
        <td style={{ ...s.td, fontSize: 12, color: '#5A7A9A', whiteSpace: 'nowrap' }}>
          <span style={{ display: 'inline-block', background: m.bg, color: m.color, borderRadius: 12, padding: '2px 9px', fontSize: 11, fontWeight: 700 }}>{m.label}</span>
          <div style={{ marginTop: 4 }}>Start {h.proposedStartDate || '—'}</div>
        </td>
        <td style={s.td}>{action}</td>
      </tr>
    );
  };
  const head = (
    <thead><tr style={s.thead}>
      <th style={s.th}>Candidate</th><th style={s.th}>Placement</th><th style={s.th}>Interviews</th><th style={s.th}>Stage</th><th style={s.th}>Action</th>
    </tr></thead>
  );
  return (
    <>
      <h2 style={s.sectionHead}>New Hires — approved after both interviews</h2>
      <p style={{ fontSize: 13, color: '#5A7A9A', margin: '-6px 0 14px', lineHeight: 1.6 }}>
        The admin has approved these applicants. Press <strong>Onboard</strong> to open the employee form with their CV details already filled in,
        complete the rest, and save — the CEO is then notified to create their login account.
      </p>
      {error && <p style={s.loginErr}>{error}</p>}
      <div style={s.tableWrap}>
        {loading ? <div style={s.tableMsg}>Loading new hires…</div>
          : waiting.length === 0 ? <div style={s.tableMsg}>No approved applicants are waiting for onboarding.</div>
          : (
            <table style={s.table}>{head}<tbody>
              {waiting.map(h => (
                <Row key={h.id} h={h} action={
                  canWrite
                    ? <button style={{ ...s.btnView, background: '#7C3AED', color: '#fff' }} onClick={() => onOnboard(h)}>Onboard</button>
                    : <span style={{ fontSize: 12, color: '#94A3B8' }}>Needs HR write access</span>
                } />
              ))}
            </tbody></table>
          )}
      </div>

      {handedOver.length > 0 && (
        <>
          <h2 style={{ ...s.sectionHead, marginTop: 28 }}>Handed over</h2>
          <div style={s.tableWrap}>
            <table style={s.table}>{head}<tbody>
              {handedOver.map(h => (
                <Row key={h.id} h={h} action={
                  <span style={{ fontSize: 12, color: '#5A7A9A' }}>
                    {h.employeeCode ? `${h.employeeCode} · ` : ''}HR done {when(h.hrCompletedAt)}
                  </span>
                } />
              ))}
            </tbody></table>
          </div>
        </>
      )}
    </>
  );
};

// ─── ID Card Modal ────────────────────────────────────────────────────────────
// Loads an image and resolves to null on failure instead of rejecting, so a
// missing logo/photo doesn't block the rest of the card from rendering.
const loadImageSafe = (src) => new Promise((resolve) => {
  if (!src) { resolve(null); return; }
  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.onload = () => resolve(img);
  img.onerror = () => resolve(null);
  img.src = src;
});

// ID cards are valid for ID_CARD_VALIDITY_YEARS from issue date, or until the
// contract end date if that comes sooner.
const computeIdExpiry = (employee) => {
  const issued = new Date();
  const byValidity = new Date(issued);
  byValidity.setFullYear(byValidity.getFullYear() + ID_CARD_VALIDITY_YEARS);
  const contractEnd = toDateObj(employee.contractEnd);
  return (contractEnd && contractEnd < byValidity) ? contractEnd : byValidity;
};

const IdCardModal = ({ employee, onClose }) => {
  const canvasRef = useRef(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const W = 440, H = 660;
    canvas.width = W; canvas.height = H;
    const cx = W / 2;

    const expiry = computeIdExpiry(employee);
    const qrPayload = [
      `${COMPANY_INFO.name} — Employee ID`,
      `S/N: ${employee.employeeCode || '—'}`,
      `Name: ${employeeFullName(employee)}`,
      `Expires: ${expiry.toLocaleDateString('en-UG')}`,
      COMPANY_INFO.website,
    ].join('\n');

    Promise.all([
      loadImageSafe(getPhotoLocal(employee.id)),
      loadImageSafe(COMPANY_INFO.logo),
      QRCode.toDataURL(qrPayload, { width: 300, margin: 1, color: { dark: '#1A3C5E', light: '#FFFFFF' } })
        .then(loadImageSafe).catch(() => null),
    ]).then(([photoImg, logoImg, qrImg]) => {
      if (cancelled) return;

      // Outer gradient frame + inset white card
      const grad = ctx.createLinearGradient(0, 0, 0, H);
      grad.addColorStop(0, '#1A3C5E'); grad.addColorStop(1, '#7C3AED');
      ctx.fillStyle = grad; ctx.fillRect(0, 0, W, H);
      ctx.fillStyle = '#fff'; ctx.fillRect(14, 14, W - 28, H - 28);

      // Header band (logo + company name, centered)
      ctx.fillStyle = '#1A3C5E'; ctx.fillRect(14, 14, W - 28, 150);
      if (logoImg) ctx.drawImage(logoImg, cx - 24, 26, 48, 48);
      ctx.textAlign = 'center';
      ctx.fillStyle = '#fff'; ctx.font = 'bold 19px sans-serif';
      ctx.fillText(COMPANY_INFO.name.toUpperCase(), cx, logoImg ? 100 : 88);
      ctx.font = '11px sans-serif'; ctx.fillStyle = 'rgba(255,255,255,0.75)';
      ctx.fillText('EMPLOYEE IDENTIFICATION CARD', cx, logoImg ? 120 : 108);

      // Photo (circular)
      const pcy = 259, pr = 78;
      ctx.save();
      ctx.beginPath(); ctx.arc(cx, pcy, pr, 0, Math.PI * 2); ctx.closePath(); ctx.clip();
      ctx.fillStyle = '#F0F4F8'; ctx.fillRect(cx - pr, pcy - pr, pr * 2, pr * 2);
      if (photoImg) ctx.drawImage(photoImg, cx - pr, pcy - pr, pr * 2, pr * 2);
      ctx.restore();
      ctx.strokeStyle = '#7C3AED'; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.arc(cx, pcy, pr, 0, Math.PI * 2); ctx.stroke();

      // Name / Position / Department (stacked, centered)
      ctx.fillStyle = '#1A3C5E'; ctx.font = 'bold 20px sans-serif';
      ctx.fillText(employeeFullName(employee), cx, pcy + pr + 34);
      ctx.fillStyle = '#7C3AED'; ctx.font = 'bold 14px sans-serif';
      ctx.fillText(employee.position || '—', cx, pcy + pr + 56);
      ctx.fillStyle = '#7A8A9A'; ctx.font = '12px sans-serif';
      ctx.fillText(employee.department || '—', cx, pcy + pr + 76);

      // Divider
      ctx.strokeStyle = '#E2E8F0'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(40, pcy + pr + 97); ctx.lineTo(W - 40, pcy + pr + 97); ctx.stroke();

      // QR code (bottom): all other details (S/N, expiry, website) live only
      // inside the QR payload — nothing is printed as plain text on the card.
      const qrSize = 130, qrY = pcy + pr + 113;
      if (qrImg) ctx.drawImage(qrImg, cx - qrSize / 2, qrY, qrSize, qrSize);
      ctx.fillStyle = '#9AAAB8'; ctx.font = '11px sans-serif';
      ctx.fillText('Scan for verification details', cx, qrY + qrSize + 24);

      ctx.textAlign = 'left';
      setReady(true);
    });

    return () => { cancelled = true; };
  }, [employee]);

  const download = () => {
    const canvas = canvasRef.current;
    const a = document.createElement('a');
    a.download = `${employee.employeeCode || 'employee'}-id-card.png`;
    a.href = canvas.toDataURL('image/png');
    a.click();
  };

  return (
    <div style={ms.overlay} onClick={onClose}>
      <div style={{ ...ms.modal, maxWidth: 520 }} onClick={e => e.stopPropagation()}>
        <div style={{ ...ms.header, borderTop: '4px solid #7C3AED' }}>
          <div>
            <h3 style={{ margin: 0, color: '#1A3C5E', fontSize: 17 }}>Employee ID Card</h3>
            <p style={{ margin: '4px 0 0', color: '#5A7A9A', fontSize: 13 }}>{employeeFullName(employee)}</p>
          </div>
          <button style={ms.closeBtn} onClick={onClose} title="Close">✕</button>
        </div>
        <div style={{ ...ms.body, textAlign: 'center' }}>
          <canvas ref={canvasRef} style={{ width: '100%', maxWidth: 320, borderRadius: 12, boxShadow: '0 2px 10px rgba(0,0,0,0.12)' }} />
          {!getPhotoLocal(employee.id) && (
            <p style={{ fontSize: 12, color: '#B45309', marginTop: 10 }}>No photo on this device yet — capture one from the employee's Edit form to complete the card.</p>
          )}
        </div>
        <div style={{ ...ms.actionBar, borderTop: '1px solid #E2E8F0', borderBottom: 'none', justifyContent: 'flex-end' }}>
          <button style={{ ...ms.actionBtn, background: '#F0F4F8', color: '#5A7A9A' }} onClick={onClose}>Close</button>
          <button style={{ ...ms.actionBtn, background: '#7C3AED', color: '#fff' }} onClick={download} disabled={!ready}>⬇ Download PNG</button>
        </div>
      </div>
    </div>
  );
};

// ─── Business Card (front + back) ──────────────────────────────────────────
// Standard business card: 3.5" × 2" (88.9 × 50.8 mm) rendered at 300 DPI
// (1050 × 600 px) with a 0.125" (3 mm) bleed on all sides for the print-ready
// PDF. Layout follows the approved Slirus template: dark "Tech • Trade •
// Transform" front, white back carrying the employee's details, contact
// rows, service icons and a "Scan to connect" vCard QR code.
const BC_W = 1050;
const BC_H = 600;
const BC_BLEED = 37.5; // 0.125" at 300 DPI
const BC_NAVY = '#04122E';
const BC_BLUE = '#0A5CFF';
const BC_SKY = '#1E90FF';
const BC_FONT = '"Segoe UI", Arial, Helvetica, sans-serif';
const BC_ADDRESS = 'P.O Box 332485 - Lira City';
const BC_SLOGAN = 'Smart Solutions for a Stronger Tomorrow';
const BC_TAGLINE = 'Tech • Trade • Transform';

// Template artwork is laid out on a 905 px-wide reference; X scales by the width
// ratio, Y by each side's own height, and type sizes follow X so text never stretches.
const BC_KX = BC_W / 905;
const bcFrontX = (x) => (x - 193) * BC_KX;
const bcFrontY = (y) => (y - 63) * (BC_H / 424);
const bcBackX = (x) => (x - 193) * BC_KX;
const bcBackY = (y) => (y - 529) * (BC_H / 434);

const bcFont = (px, weight = 'bold') => `${weight} ${px}px ${BC_FONT}`;

// Draws letter-spaced text, stretching the gaps so the run is exactly `targetWidth` wide.
const bcSpacedFit = (ctx, text, x, y, targetWidth, align = 'left', colorFn) => {
  const chars = [...text];
  const widths = chars.map((c) => ctx.measureText(c).width);
  const sum = widths.reduce((a, w) => a + w, 0);
  const gap = chars.length > 1 ? Math.max(0, (targetWidth - sum) / (chars.length - 1)) : 0;
  const total = sum + gap * (chars.length - 1);
  let cx = align === 'center' ? x - total / 2 : align === 'right' ? x - total : x;
  ctx.textAlign = 'left';
  chars.forEach((c, i) => {
    if (colorFn) ctx.fillStyle = colorFn(c);
    ctx.fillText(c, cx, y);
    cx += widths[i] + gap;
  });
};

// Draws letter-spaced text with a fixed gap between characters.
const bcSpaced = (ctx, text, x, y, gap, align = 'left') => {
  const chars = [...text];
  const widths = chars.map((c) => ctx.measureText(c).width);
  const total = widths.reduce((a, w) => a + w, 0) + gap * (chars.length - 1);
  let cx = align === 'center' ? x - total / 2 : align === 'right' ? x - total : x;
  ctx.textAlign = 'left';
  chars.forEach((c, i) => { ctx.fillText(c, cx, y); cx += widths[i] + gap; });
};

// Picks the font size (up to maxPx) at which `text` is `targetWidth` wide.
const bcFitPx = (ctx, text, targetWidth, weight, maxPx) => {
  ctx.font = bcFont(100, weight);
  const px = (100 * targetWidth) / Math.max(1, ctx.measureText(text).width);
  return Math.min(px, maxPx);
};

// Extends polygon vertices that sit on the card edge out into the bleed area,
// following the diagonal edge so shapes keep their angle into the bleed.
const bcBleedPoly = (pts, b) => {
  const W = BC_W, H = BC_H, eps = 0.5;
  return pts.map(([x, y], i) => {
    const onL = x <= eps, onR = x >= W - eps, onT = y <= eps, onB = y >= H - eps;
    if (!(onL || onR || onT || onB)) return [x, y];
    const tx = onL ? -b : onR ? W + b : x;
    const ty = onT ? -b : onB ? H + b : y;
    if ((onL || onR) && (onT || onB)) return [tx, ty];
    const same = (p) => (onL && p[0] <= eps) || (onR && p[0] >= W - eps) || (onT && p[1] <= eps) || (onB && p[1] >= H - eps);
    const prev = pts[(i - 1 + pts.length) % pts.length];
    const next = pts[(i + 1) % pts.length];
    const n = !same(prev) ? prev : !same(next) ? next : null;
    if (!n) return [tx, ty];
    if (onL || onR) {
      if (Math.abs(x - n[0]) < eps) return [tx, y];
      const t = (tx - n[0]) / (x - n[0]);
      return [tx, n[1] + (y - n[1]) * t];
    }
    if (Math.abs(y - n[1]) < eps) return [x, ty];
    const t = (ty - n[1]) / (y - n[1]);
    return [n[0] + (x - n[0]) * t, ty];
  });
};

const bcFillPoly = (ctx, pts, fill, b) => {
  const p = bcBleedPoly(pts, b);
  ctx.beginPath();
  p.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
};

const bcGrad = (ctx, x0, y0, x1, y1, stops) => {
  const g = ctx.createLinearGradient(x0, y0, x1, y1);
  stops.forEach(([o, c]) => g.addColorStop(o, c));
  return g;
};

// Company logo (public/Slirus.png); falls back to a drawn "S" monogram if it can't load.
// With `fitCircle`, the logo is scaled so its whole bounding box (corner to corner)
// sits inside a circle of diameter `d`, and anything outside that circle is clipped.
const bcDrawLogo = (ctx, img, cx, cy, d, onDark, fitCircle = false) => {
  if (img) {
    const r = fitCircle
      ? d / Math.hypot(img.width, img.height)
      : Math.min(d / img.width, d / img.height);
    const w = img.width * r, h = img.height * r;
    if (fitCircle) {
      ctx.save();
      ctx.beginPath(); ctx.arc(cx, cy, d / 2, 0, Math.PI * 2); ctx.clip();
      ctx.drawImage(img, cx - w / 2, cy - h / 2, w, h);
      ctx.restore();
    } else {
      ctx.drawImage(img, cx - w / 2, cy - h / 2, w, h);
    }
    return;
  }
  ctx.save();
  ctx.lineWidth = d * 0.07;
  ctx.strokeStyle = onDark ? '#FFFFFF' : BC_NAVY;
  ctx.beginPath(); ctx.arc(cx, cy, d * 0.44, 0, Math.PI * 2); ctx.stroke();
  ctx.fillStyle = onDark ? '#FFFFFF' : BC_NAVY;
  ctx.font = bcFont(d * 0.62, '900');
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText('S', cx, cy + d * 0.03);
  ctx.restore();
};

// ── Front ───────────────────────────────────────────────────────────────────
const drawBusinessCardFront = (ctx, { logoImg, bleed = 0 }) => {
  const W = BC_W, H = BC_H, b = bleed, k = BC_KX;
  const fx = bcFrontX, fy = bcFrontY;
  ctx.save();
  ctx.translate(b, b);
  ctx.textBaseline = 'alphabetic';

  // Deep navy background
  ctx.fillStyle = bcGrad(ctx, 0, 0, W, H, [[0, '#04153A'], [0.5, '#020B22'], [1, '#031638']]);
  ctx.fillRect(-b, -b, W + 2 * b, H + 2 * b);

  // Top-left blue diagonal stripes
  bcFillPoly(ctx, [[fx(193), fy(63)], [fx(430), fy(63)], [fx(193), fy(310)]],
    bcGrad(ctx, 0, 0, fx(430), fy(310), [[0, '#0B3FA8'], [1, '#08225F']]), b);
  bcFillPoly(ctx, [[fx(193), fy(63)], [fx(375), fy(63)], [fx(193), fy(262)]],
    bcGrad(ctx, 0, 0, fx(375), fy(262), [[0, '#1E7BFF'], [1, '#0A4FD6']]), b);
  bcFillPoly(ctx, [[fx(193), fy(63)], [fx(335), fy(63)], [fx(193), fy(222)]],
    bcGrad(ctx, 0, 0, fx(335), fy(222), [[0, '#47A6FF'], [1, '#1565E8']]), b);

  // Bottom-right stripes: blue, silver, bright blue
  bcFillPoly(ctx, [[fx(1098), fy(222)], [fx(1098), fy(280)], [fx(975), fy(487)], [fx(868), fy(487)]],
    bcGrad(ctx, W, fy(222), fx(868), H, [[0, '#0A5CFF'], [1, '#0A2E8A']]), b);
  bcFillPoly(ctx, [[fx(1098), fy(280)], [fx(1098), fy(345)], [fx(1020), fy(487)], [fx(975), fy(487)]],
    bcGrad(ctx, W, fy(280), fx(975), H, [[0, '#F1F4F8'], [1, '#8A95A6']]), b);
  bcFillPoly(ctx, [[fx(1098), fy(345)], [fx(1098), fy(487)], [fx(1020), fy(487)]],
    bcGrad(ctx, W, fy(345), fx(1020), H, [[0, '#2AA0FF'], [1, '#0A5CFF']]), b);

  // Logo in a white badge with a blue glow ring
  const lcx = fx(644) - 8 * k, lcy = fy(203), ld = 205 * k;
  ctx.save();
  ctx.shadowColor = 'rgba(30,144,255,0.75)'; ctx.shadowBlur = 26;
  ctx.beginPath(); ctx.arc(lcx, lcy, ld / 2, 0, Math.PI * 2);
  ctx.fillStyle = '#FFFFFF'; ctx.fill();
  ctx.restore();
  ctx.lineWidth = 7 * k;
  ctx.strokeStyle = bcGrad(ctx, lcx - ld / 2, lcy - ld / 2, lcx + ld / 2, lcy + ld / 2, [[0, BC_SKY], [1, '#0A3FB8']]);
  ctx.beginPath(); ctx.arc(lcx, lcy, ld / 2 - 3.5 * k, 0, Math.PI * 2); ctx.stroke();
  // Fit the logo inside the white circle, just clear of the blue ring
  bcDrawLogo(ctx, logoImg, lcx, lcy, (ld - 14 * k) * 0.92, false, true);

  // Company name
  const tcx = fx(644);
  const name = 'SLIRUS GLOBAL LIMITED';
  const namePx = bcFitPx(ctx, name, 608 * k, '800', 200);
  ctx.font = bcFont(namePx, '800'); ctx.fillStyle = '#FFFFFF'; ctx.textAlign = 'center';
  ctx.fillText(name, tcx, fy(342) + 6 * k);

  // Tagline: TECH • TRADE • TRANSFORM (blue bullets)
  ctx.font = bcFont(19 * k, '600'); ctx.fillStyle = '#E8EEFA';
  bcSpacedFit(ctx, BC_TAGLINE.toUpperCase(), tcx, fy(374), 535 * k, 'center', (c) => (c === '•' ? BC_BLUE : '#E8EEFA'));

  // Short blue rule + slogan
  ctx.fillStyle = BC_BLUE;
  ctx.fillRect(tcx - 38 * k, fy(411), 77 * k, 3 * k);
  ctx.font = bcFont(12.5 * k, '600'); ctx.fillStyle = '#CFE0FF';
  bcSpacedFit(ctx, BC_SLOGAN.toUpperCase(), tcx - 12 * k, fy(446), 488 * k, 'center');

  ctx.restore();
};

// ── Back-side icon helpers ──────────────────────────────────────────────────
const BC_ICON_PATHS = {
  phone: 'M6.62 10.79c1.44 2.83 3.76 5.14 6.59 6.59l2.2-2.2c.27-.27.67-.36 1.02-.24 1.12.37 2.33.57 3.57.57.55 0 1 .45 1 1V20c0 .55-.45 1-1 1-9.39 0-17-7.61-17-17 0-.55.45-1 1-1h3.5c.55 0 1 .45 1 1 0 1.25.2 2.45.57 3.57.11.35.03.74-.25 1.02l-2.2 2.2z',
  email: 'M20 4H4c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V6c0-1.1-.9-2-2-2zm0 4l-8 5-8-5V6l8 5 8-5v2z',
  pin: 'M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7zm0 9.5c-1.38 0-2.5-1.12-2.5-2.5s1.12-2.5 2.5-2.5 2.5 1.12 2.5 2.5-1.12 2.5-2.5 2.5z',
  globe: 'M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm-1 17.93c-3.95-.49-7-3.85-7-7.93 0-.62.08-1.21.21-1.79L9 15v1c0 1.1.9 2 2 2v1.93zm6.9-2.54c-.26-.81-1-1.39-1.9-1.39h-1v-3c0-.55-.45-1-1-1H8v-2h2c.55 0 1-.45 1-1V7h2c1.1 0 2-.9 2-2v-.41c2.93 1.19 5 4.06 5 7.41 0 2.08-.8 3.97-2.1 5.39z',
};

const bcContactIcon = (ctx, kind, cx, cy, r) => {
  ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fillStyle = BC_BLUE; ctx.fill();
  const s = r * 1.15;
  ctx.save();
  ctx.translate(cx - s / 2, cy - s / 2);
  ctx.scale(s / 24, s / 24);
  ctx.fillStyle = '#FFFFFF';
  ctx.fill(new Path2D(BC_ICON_PATHS[kind]));
  ctx.restore();
};

const bcIconLaptop = (ctx, cx, cy, s) => {
  ctx.save();
  ctx.strokeStyle = BC_BLUE; ctx.fillStyle = BC_BLUE; ctx.lineWidth = s * 0.07;
  ctx.lineJoin = 'round'; ctx.lineCap = 'round';
  const sw = s * 0.74, sh = s * 0.5, sx = cx - sw / 2, sy = cy - s * 0.42;
  ctx.strokeRect(sx, sy, sw, sh);
  ctx.beginPath();
  ctx.moveTo(cx - s * 0.5, cy + s * 0.14); ctx.lineTo(cx + s * 0.5, cy + s * 0.14);
  ctx.lineTo(cx + s * 0.4, cy + s * 0.3); ctx.lineTo(cx - s * 0.4, cy + s * 0.3);
  ctx.closePath(); ctx.stroke();
  ctx.font = bcFont(s * 0.26, 'bold'); ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText('</>', cx, sy + sh / 2 + 1);
  ctx.restore();
};

const bcIconHandshake = (ctx, cx, cy, s) => {
  ctx.save();
  ctx.translate(cx - s / 2, cy - s * 0.36);
  const u = s / 80;
  ctx.scale(u, u);
  ctx.strokeStyle = BC_BLUE; ctx.lineWidth = 4; ctx.lineJoin = 'round'; ctx.lineCap = 'round';
  ctx.strokeRect(1, 12, 10, 28);
  ctx.strokeRect(69, 12, 10, 28);
  ctx.beginPath();
  ctx.moveTo(11, 16); ctx.lineTo(27, 9); ctx.lineTo(41, 14); ctx.lineTo(53, 9); ctx.lineTo(69, 16);
  ctx.moveTo(11, 36); ctx.lineTo(25, 44); ctx.lineTo(36, 49); ctx.lineTo(47, 44); ctx.lineTo(69, 36);
  ctx.moveTo(27, 9); ctx.lineTo(22, 26); ctx.lineTo(34, 38);
  ctx.moveTo(41, 14); ctx.lineTo(33, 27); ctx.lineTo(44, 40);
  ctx.moveTo(53, 9); ctx.lineTo(47, 24); ctx.lineTo(55, 34);
  ctx.stroke();
  ctx.restore();
};

const bcIconChart = (ctx, cx, cy, s) => {
  ctx.save();
  ctx.strokeStyle = BC_BLUE; ctx.fillStyle = BC_BLUE; ctx.lineWidth = s * 0.07;
  ctx.lineJoin = 'round'; ctx.lineCap = 'round';
  const bw = s * 0.15, base = cy + s * 0.34, x0 = cx - s * 0.34;
  [[0, 0.22], [1, 0.38], [2, 0.54]].forEach(([i, h]) => {
    ctx.strokeRect(x0 + i * (bw + s * 0.09), base - s * h, bw, s * h);
  });
  ctx.beginPath();
  ctx.moveTo(cx - s * 0.4, cy - s * 0.02); ctx.lineTo(cx - s * 0.08, cy - s * 0.2);
  ctx.lineTo(cx + s * 0.06, cy - s * 0.1); ctx.lineTo(cx + s * 0.42, cy - s * 0.4);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(cx + s * 0.44, cy - s * 0.44); ctx.lineTo(cx + s * 0.24, cy - s * 0.42); ctx.lineTo(cx + s * 0.4, cy - s * 0.24);
  ctx.closePath(); ctx.fill();
  ctx.restore();
};

// ── Back ────────────────────────────────────────────────────────────────────
// `card` = { name, position, phone, email, website }
const drawBusinessCardBack = (ctx, { logoImg, qrImg, card, bleed = 0 }) => {
  const W = BC_W, H = BC_H, b = bleed, k = BC_KX;
  const bx = bcBackX, by = bcBackY;
  ctx.save();
  ctx.translate(b, b);
  ctx.textBaseline = 'alphabetic';

  // White card
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(-b, -b, W + 2 * b, H + 2 * b);

  // Right-hand dark panel with a curved edge and a blue border stripe
  const panel = (dx) => {
    ctx.beginPath();
    ctx.moveTo(bx(988) + dx, -b);
    ctx.lineTo(bx(988) + dx, 0);
    ctx.bezierCurveTo(bx(940) + dx, by(580), bx(888) + dx, by(640), bx(890) + dx, by(705));
    ctx.bezierCurveTo(bx(893) + dx, by(780), bx(950) + dx, by(890), bx(1005) + dx, by(963));
    ctx.lineTo(bx(1005) + dx, H + b);
    ctx.lineTo(W + b, H + b);
    ctx.lineTo(W + b, -b);
    ctx.closePath();
  };
  panel(-17 * k);
  ctx.fillStyle = bcGrad(ctx, 0, 0, 0, H, [[0, '#2A8CFF'], [0.5, '#0A5CFF'], [1, '#0A3FB8']]);
  ctx.fill();
  panel(0);
  ctx.fillStyle = bcGrad(ctx, 0, 0, W, H, [[0, '#061B4D'], [1, '#020B22']]);
  ctx.fill();

  // QR code (vCard) + caption
  const qcx = bx(1016), qcy = by(732), qs = 124;
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(qcx - qs / 2, qcy - qs / 2, qs, qs);
  if (qrImg) ctx.drawImage(qrImg, qcx - qs / 2 + 4, qcy - qs / 2 + 4, qs - 8, qs - 8);
  ctx.fillStyle = '#FFFFFF'; ctx.font = bcFont(14 * k, '600');
  bcSpaced(ctx, 'SCAN TO', qcx, by(805), 2.6 * k, 'center');
  bcSpaced(ctx, 'CONNECT', qcx, by(822), 2.6 * k, 'center');

  // Logo + vertical rule + company name
  bcDrawLogo(ctx, logoImg, bx(307), by(604), 124 * k, false);
  ctx.fillStyle = BC_NAVY;
  ctx.fillRect(bx(388), by(572), 2.2, by(636) - by(572));
  const nx = bx(412);
  const co = 'SLIRUS GLOBAL LIMITED';
  const coPx = bcFitPx(ctx, co, 384 * k, '800', 200);
  ctx.font = bcFont(coPx, '800'); ctx.textAlign = 'left'; ctx.fillStyle = BC_NAVY;
  ctx.fillText(co, nx, by(603));
  ctx.font = bcFont(12.5 * k, '700');
  bcSpacedFit(ctx, BC_TAGLINE.toUpperCase(), bx(421), by(623), 368 * k, 'left', (c) => (c === '•' ? BC_BLUE : BC_NAVY));

  // Employee name + position
  const left = bx(249);
  const namePx = bcFitPx(ctx, card.name, 640 - left, '800', 34 * k);
  ctx.font = bcFont(namePx, '800'); ctx.fillStyle = BC_NAVY; ctx.textAlign = 'left';
  ctx.fillText(card.name, left, by(701));
  ctx.font = bcFont(17 * k, '700'); ctx.fillStyle = BC_BLUE;
  bcSpaced(ctx, card.position.toUpperCase(), left + 2, by(724), 3.2 * k);

  // Contact rows
  const rows = [
    ['phone', card.phone, 751],
    ['email', card.email, 783],
    ['pin', BC_ADDRESS, 815],
    ['globe', card.website, 843],
  ];
  rows.forEach(([kind, text, yImg]) => {
    const cy = by(yImg);
    bcContactIcon(ctx, kind, bx(267), cy, 15.5 * k);
    const maxW = bx(628) - bx(300) - 10;
    let px = 20.5 * k;
    ctx.font = bcFont(px, '500');
    const w = ctx.measureText(text).width;
    if (w > maxW) { px = Math.max(13, px * (maxW / w)); ctx.font = bcFont(px, '500'); }
    ctx.fillStyle = BC_NAVY; ctx.textAlign = 'left';
    ctx.fillText(text, bx(300), cy + px * 0.33);
  });

  // Mid column: vertical rule, tagline text, blue underline
  ctx.fillStyle = BC_BLUE;
  ctx.fillRect(bx(637), by(731), 2.4, by(842) - by(731));
  ctx.font = bcFont(20 * k, '500'); ctx.fillStyle = BC_NAVY; ctx.textAlign = 'left';
  ['Innovative', 'Solutions for a', 'Smarter Tomorrow'].forEach((line, i) => {
    ctx.fillText(line, bx(669), by(752 + i * 20.5));
  });
  ctx.fillStyle = BC_BLUE;
  ctx.fillRect(bx(669), by(808), 75 * k, 4);

  // Bottom row: TECH | TRADE | TRANSFORM
  const iconY = by(896), labelY = by(940), is = 78 * k;
  bcIconLaptop(ctx, bx(313), iconY, is);
  bcIconHandshake(ctx, bx(529), iconY, is);
  bcIconChart(ctx, bx(737), iconY, is);
  ctx.fillStyle = BC_BLUE;
  ctx.fillRect(bx(425), by(882), 2.4, by(936) - by(882));
  ctx.fillRect(bx(635), by(882), 2.4, by(936) - by(882));
  ctx.font = bcFont(15.5 * k, '800'); ctx.fillStyle = BC_NAVY;
  bcSpaced(ctx, 'TECH', bx(313), labelY, 2.4 * k, 'center');
  bcSpaced(ctx, 'TRADE', bx(529), labelY, 2.4 * k, 'center');
  bcSpaced(ctx, 'TRANSFORM', bx(737), labelY, 2.4 * k, 'center');

  ctx.restore();
};

// vCard payload for the back-of-card "Scan to connect" QR code.
const buildBusinessCardVCard = (employee, card) => [
  'BEGIN:VCARD',
  'VERSION:3.0',
  `N:${employee.lastName || ''};${employee.firstName || ''};;;`,
  `FN:${card.name}`,
  `ORG:${COMPANY_INFO.name}`,
  `TITLE:${card.position}`,
  `TEL;TYPE=WORK,VOICE:${card.phone}`,
  `EMAIL;TYPE=WORK:${card.email}`,
  `URL:${card.website}`,
  'ADR;TYPE=WORK:;;P.O Box 332485;Lira City;;;Uganda',
  'END:VCARD',
].join('\n');

const BusinessCardModal = ({ employee, onClose }) => {
  const frontRef = useRef(null);
  const backRef = useRef(null);
  const [ready, setReady] = useState(false);
  const [useCompanyContact, setUseCompanyContact] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  // Everything printed on the card comes from the employee's database record.
  const card = useMemo(() => ({
    name: employeeFullName(employee) || 'Employee',
    position: employee.position || employee.department || 'Team Member',
    phone: (!useCompanyContact && employee.phone) || COMPANY_INFO.phone,
    email: (!useCompanyContact && employee.email) || COMPANY_INFO.email,
    website: COMPANY_INFO.website,
  }), [employee, useCompanyContact]);

  const loadAssets = async () => {
    const qrUrl = await QRCode.toDataURL(buildBusinessCardVCard(employee, card), {
      width: 400, margin: 1, errorCorrectionLevel: 'M',
      color: { dark: '#04122E', light: '#FFFFFF' },
    }).catch(() => null);
    const [logoImg, qrImg] = await Promise.all([loadImageSafe(COMPANY_INFO.logo), loadImageSafe(qrUrl)]);
    return { logoImg, qrImg };
  };

  useEffect(() => {
    let cancelled = false;
    setReady(false);
    (async () => {
      const { logoImg, qrImg } = await loadAssets();
      if (cancelled || !frontRef.current || !backRef.current) return;
      frontRef.current.width = BC_W; frontRef.current.height = BC_H;
      backRef.current.width = BC_W;  backRef.current.height = BC_H;
      drawBusinessCardFront(frontRef.current.getContext('2d'), { logoImg });
      drawBusinessCardBack(backRef.current.getContext('2d'), { logoImg, qrImg, card });
      setReady(true);
    })();
    return () => { cancelled = true; };
  }, [employee, card]);

  const fileBase = employee.employeeCode || 'employee';

  const downloadPng = (canvasRef, side) => {
    const a = document.createElement('a');
    a.download = `${fileBase}-business-card-${side}.png`;
    a.href = canvasRef.current.toDataURL('image/png');
    a.click();
  };

  // Print-ready PDF: front + back pages at 3.5" × 2" plus a 0.125" bleed on every side.
  const downloadPrintPdf = async () => {
    setBusy(true); setError('');
    try {
      const { jsPDF } = await import('jspdf');
      const { logoImg, qrImg } = await loadAssets();
      const W = BC_W + BC_BLEED * 2, H = BC_H + BC_BLEED * 2;
      const make = (draw) => {
        const c = document.createElement('canvas');
        c.width = W; c.height = H;
        draw(c.getContext('2d'));
        return c;
      };
      const front = make((ctx) => drawBusinessCardFront(ctx, { logoImg, bleed: BC_BLEED }));
      const back = make((ctx) => drawBusinessCardBack(ctx, { logoImg, qrImg, card, bleed: BC_BLEED }));
      const pw = (W / 300) * 25.4, ph = (H / 300) * 25.4;
      const pdf = new jsPDF({ unit: 'mm', format: [pw, ph], orientation: 'landscape' });
      pdf.addImage(front.toDataURL('image/png'), 'PNG', 0, 0, pw, ph);
      pdf.addPage([pw, ph], 'landscape');
      pdf.addImage(back.toDataURL('image/png'), 'PNG', 0, 0, pw, ph);
      pdf.save(`${fileBase}-business-card-print.pdf`);
    } catch (err) {
      console.error('[BusinessCard] PDF failed:', err);
      setError('Could not create the print PDF. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  const sideLabel = { fontSize: 11, fontWeight: 700, color: '#7A8A9A', textTransform: 'uppercase', letterSpacing: 0.6, margin: '0 0 6px', textAlign: 'left' };
  const cardCanvas = { width: '100%', display: 'block', borderRadius: 6, boxShadow: '0 2px 10px rgba(0,0,0,0.18)' };

  return (
    <div style={ms.overlay} onClick={onClose}>
      <div style={{ ...ms.modal, maxWidth: 600 }} onClick={e => e.stopPropagation()}>
        <div style={{ ...ms.header, borderTop: '4px solid #0A5CFF' }}>
          <div>
            <h3 style={{ margin: 0, color: '#1A3C5E', fontSize: 17 }}>Business Card</h3>
            <p style={{ margin: '4px 0 0', color: '#5A7A9A', fontSize: 13 }}>{card.name} · {card.position}</p>
          </div>
          <button style={ms.closeBtn} onClick={onClose} title="Close">✕</button>
        </div>
        <div style={{ ...ms.body, textAlign: 'center' }}>
          <p style={sideLabel}>Front</p>
          <canvas ref={frontRef} style={cardCanvas} />
          <p style={{ ...sideLabel, marginTop: 16 }}>Back</p>
          <canvas ref={backRef} style={cardCanvas} />
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, justifyContent: 'flex-start', marginTop: 16, fontSize: 13, color: '#1A3C5E', cursor: 'pointer' }}>
            <input type="checkbox" checked={useCompanyContact} onChange={e => setUseCompanyContact(e.target.checked)} />
            Print the company phone &amp; email instead of this employee's
          </label>
          <p style={{ fontSize: 12, color: '#7A8A9A', margin: '8px 0 0', textAlign: 'left' }}>
            Card shows: {card.phone} · {card.email}. Standard size 3.5″ × 2″ (88.9 × 50.8 mm). The print PDF adds a 3 mm (0.125″) bleed on all sides.
          </p>
          {error && <p style={{ fontSize: 12, color: '#DC2626', margin: '8px 0 0', textAlign: 'left' }}>{error}</p>}
        </div>
        <div style={{ ...ms.actionBar, borderTop: '1px solid #E2E8F0', borderBottom: 'none', justifyContent: 'flex-end' }}>
          <button style={{ ...ms.actionBtn, background: '#F0F4F8', color: '#5A7A9A' }} onClick={onClose}>Close</button>
          <button style={{ ...ms.actionBtn, background: '#EFF6FF', color: '#1D4ED8' }} onClick={() => downloadPng(frontRef, 'front')} disabled={!ready}>⬇ Front PNG</button>
          <button style={{ ...ms.actionBtn, background: '#EFF6FF', color: '#1D4ED8' }} onClick={() => downloadPng(backRef, 'back')} disabled={!ready}>⬇ Back PNG</button>
          <button style={{ ...ms.actionBtn, background: '#0A5CFF', color: '#fff' }} onClick={downloadPrintPdf} disabled={!ready || busy}>{busy ? 'Preparing…' : '⬇ Print PDF'}</button>
        </div>
      </div>
    </div>
  );
};

// ─── Contract Action Modal (Renew / Terminate / Resign) ─────────────────────
const ContractActionModal = ({ employee, action, onClose, onConfirm }) => {
  const [effectiveDate, setEffectiveDate] = useState(new Date().toISOString().slice(0, 10));
  const [newEndDate, setNewEndDate] = useState('');
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const titleMap = { renew: 'Renew Contract', terminate: 'Terminate Contract', resign: 'Log Resignation' };
  const accentMap = { renew: '#3B82F6', terminate: '#EF4444', resign: '#64748B' };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (action === 'renew' && !newEndDate) { setError('Please set the new contract end date.'); return; }
    if (action !== 'renew' && !reason.trim()) { setError('Please give a reason for the record.'); return; }
    setSaving(true); setError('');
    const outcome = await onConfirm({ action, effectiveDate, newEndDate, reason });
    setSaving(false);
    if (!outcome.success) setError(outcome.error || 'Could not save this change.');
    else onClose();
  };

  return (
    <div style={ms.overlay} onClick={onClose}>
      <div style={{ ...ms.modal, maxWidth: 460 }} onClick={e => e.stopPropagation()}>
        <div style={{ ...ms.header, borderTop: `4px solid ${accentMap[action]}` }}>
          <div>
            <h3 style={{ margin: 0, color: '#1A3C5E', fontSize: 17 }}>{titleMap[action]}</h3>
            <p style={{ margin: '4px 0 0', color: '#5A7A9A', fontSize: 13 }}>{employeeFullName(employee)} · {employee.employeeCode}</p>
          </div>
          <button style={ms.closeBtn} onClick={onClose} title="Close">✕</button>
        </div>
        <form onSubmit={handleSubmit}>
          <div style={ms.body}>
            <label style={cu.label}>Effective date</label>
            <input type="date" style={s.loginInput} value={effectiveDate} onChange={e => setEffectiveDate(e.target.value)} disabled={saving} />
            {action === 'renew' && (
              <>
                <label style={{ ...cu.label, marginTop: 12 }}>New contract end date</label>
                <input type="date" style={s.loginInput} value={newEndDate} onChange={e => setNewEndDate(e.target.value)} disabled={saving} />
              </>
            )}
            {action !== 'renew' && (
              <>
                <label style={{ ...cu.label, marginTop: 12 }}>Reason / notes</label>
                <textarea style={{ ...s.loginInput, minHeight: 80, resize: 'vertical' }} value={reason} onChange={e => setReason(e.target.value)} disabled={saving} />
              </>
            )}
            {error && <p style={s.loginErr}>{error}</p>}
          </div>
          <div style={{ ...ms.actionBar, borderTop: '1px solid #E2E8F0', borderBottom: 'none', justifyContent: 'flex-end' }}>
            <button type="button" style={{ ...ms.actionBtn, background: '#F0F4F8', color: '#5A7A9A' }} onClick={onClose}>Cancel</button>
            <button type="submit" style={{ ...ms.actionBtn, background: accentMap[action], color: '#fff' }} disabled={saving}>
              {saving ? 'Saving…' : 'Confirm'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

// ─── Employee Profile Modal (details, history, attendance) ──────────────────
const EmployeeProfileModal = ({ employee, attendanceRows, loadingAttendance, onClose, onEdit, onIdCard, onDownloadContract, onDownloadAppointmentLetter, appointmentLetter, onDownloadServiceAgreement, onDownloadCertificate, onDownloadPlacementLetter, onFamilyRecord }) => {
  const grade = gradeByCode(employee.jobGradeCode);
  const status = deriveContractStatus(employee);
  const isContractor = employee.engagementType === 'Independent Contractor';
  const isIntern = isInternContract(employee.contractType);
  const history = [...(employee.employmentHistory || [])].sort((a, b) => (toDateObj(b.date) || 0) - (toDateObj(a.date) || 0));

  return (
    <div style={ms.overlay} onClick={onClose}>
      <div style={{ ...ms.modal, maxWidth: 720 }} onClick={e => e.stopPropagation()}>
        <div style={{ ...ms.header, borderTop: '4px solid #7C3AED' }}>
          <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
            <Avatar employeeId={employee.id} name={employeeFullName(employee)} size={48} />
            <div>
              <h3 style={{ margin: 0, color: '#1A3C5E', fontSize: 17 }}>{employeeFullName(employee)}</h3>
              <p style={{ margin: '4px 0 0', color: '#5A7A9A', fontSize: 13 }}>{employee.employeeCode} · {employee.department} · {employee.position || '—'}</p>
            </div>
          </div>
          <button style={ms.closeBtn} onClick={onClose} title="Close">✕</button>
        </div>

        <div style={{ ...ms.actionBar, borderTop: 'none', flexWrap: 'wrap' }}>
          <button style={{ ...ms.actionBtn, background: '#EFF6FF', color: '#1D4ED8' }} onClick={() => onEdit(employee)}>✎ Edit Profile</button>
          <button style={{ ...ms.actionBtn, background: '#F3E8FF', color: '#7C3AED' }} onClick={() => onIdCard(employee)}>🪪 ID Card</button>
          {onFamilyRecord && (
            <button style={{ ...ms.actionBtn, width: 'auto', background: '#FDF2F8', color: '#BE185D' }} onClick={() => onFamilyRecord(employee)}>📋 Background</button>
          )}
          {isContractor ? (
            <button style={{ ...ms.actionBtn, background: '#EEF2FF', color: '#4338CA' }} onClick={() => onDownloadServiceAgreement(employee)}>📄 Download Service Agreement</button>
          ) : isIntern ? (
            <button style={{ ...ms.actionBtn, background: '#ECFDF5', color: '#065F46' }} onClick={() => onDownloadPlacementLetter(employee)}>📄 Download Placement Letter</button>
          ) : (
            <>
              <button style={{ ...ms.actionBtn, background: '#ECFDF5', color: '#065F46' }} onClick={() => onDownloadContract(employee)}>📄 Download Contract</button>
              <button
                style={{ ...ms.actionBtn, background: '#FFF7ED', color: '#9A3412', opacity: appointmentLetter ? 1 : 0.5, cursor: appointmentLetter ? 'pointer' : 'not-allowed' }}
                disabled={!appointmentLetter}
                onClick={() => onDownloadAppointmentLetter(employee)}
                title={appointmentLetter ? 'Download the appointment letter issued by Admin' : 'Not issued yet — the CEO/Admin creates the appointment letter after the in-person interview'}
              >
                {appointmentLetter ? '📄 Download Appointment Letter' : '📄 Appointment Letter — awaiting Admin'}
              </button>
            </>
          )}
          {isIntern && (
            <button style={{ ...ms.actionBtn, background: '#FEF3C7', color: '#92400E' }} onClick={() => onDownloadCertificate(employee)}>🎓 Download Certificate</button>
          )}
        </div>

        <div style={ms.body}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px,1fr))', gap: 12, marginBottom: 20 }}>
            <div style={cu.credRow}><span style={cu.credLabel}>Contract Status</span><ContractStatusBadge status={status} /></div>
            <div style={cu.credRow}><span style={cu.credLabel}>Job Grade</span><span style={cu.credVal}>{isIntern ? 'Not applicable' : grade ? `${grade.code} · ${grade.title}` : '—'}</span></div>
            <div style={cu.credRow}><span style={cu.credLabel}>Base Salary</span><span style={cu.credVal}>{isIntern ? 'Learning-based (unsalaried)' : fmtMoney(grade?.baseSalary)}</span></div>
            <div style={cu.credRow}><span style={cu.credLabel}>Engagement Type</span><span style={cu.credVal}>{employee.engagementType || ENGAGEMENT_TYPES[0]}</span></div>
            <div style={cu.credRow}><span style={cu.credLabel}>Contract Type</span><span style={cu.credVal}>{employee.contractType || '—'}</span></div>
            <div style={cu.credRow}><span style={cu.credLabel}>Hire Date</span><span style={cu.credVal}>{fmtDate(employee.hireDate)}</span></div>
            <div style={cu.credRow}><span style={cu.credLabel}>Contract Ends</span><span style={cu.credVal}>{employee.contractEnd ? fmtDate(employee.contractEnd) : 'Open-ended'}</span></div>
            <div style={cu.credRow}><span style={cu.credLabel}>Email</span><span style={cu.credVal}>{employee.email || '—'}</span></div>
            <div style={cu.credRow}><span style={cu.credLabel}>Phone</span><span style={cu.credVal}>{employee.phone || '—'}</span></div>
            <div style={cu.credRow}><span style={cu.credLabel}>Salary Bank</span><span style={cu.credVal}>{employee.bankAccountNumber ? (employee.bankName || HFB_BANK_NAME) : 'Not on file'}</span></div>
            <div style={cu.credRow}><span style={cu.credLabel}>HFB Account No.</span><span style={cu.credVal}>{employee.bankAccountNumber || '—'}{employee.bankAccountName ? ` · ${employee.bankAccountName}` : ''}</span></div>
            <div style={cu.credRow}><span style={cu.credLabel}>Leave Balance (Annual)</span><span style={cu.credVal}>{(employee.leaveBalance?.Annual ?? DEFAULT_LEAVE_BALANCES.Annual)} days</span></div>
            {isIntern && (
              <>
                <div style={cu.credRow}><span style={cu.credLabel}>Intern Status</span><span style={cu.credVal}>{employee.internStatus || '—'}</span></div>
                <div style={cu.credRow}><span style={cu.credLabel}>Institution</span><span style={cu.credVal}>{employee.internInstitution || '—'}</span></div>
                <div style={cu.credRow}><span style={cu.credLabel}>Programme</span><span style={cu.credVal}>{employee.internProgramme || '—'}</span></div>
                <div style={cu.credRow}><span style={cu.credLabel}>Focus Area</span><span style={cu.credVal}>{employee.internFocusArea || '—'}</span></div>
              </>
            )}
          </div>

          <h4 style={{ fontSize: 13, fontWeight: 700, color: '#1A3C5E', margin: '0 0 10px' }}>Employment History</h4>
          {history.length === 0 ? (
            <p style={{ fontSize: 13, color: '#9AAAB8' }}>No history recorded yet.</p>
          ) : (
            <div style={{ marginBottom: 22 }}>
              {history.map((h, i) => (
                <div key={i} style={{ display: 'flex', gap: 10, padding: '8px 0', borderBottom: '1px solid #F0F4F8' }}>
                  <div style={{ width: 90, flexShrink: 0, fontSize: 11.5, color: '#9AAAB8' }}>{fmtDate(h.date)}</div>
                  <div>
                    <div style={{ fontSize: 13, fontWeight: 700, color: '#1A3C5E' }}>{h.event}</div>
                    {h.note && <div style={{ fontSize: 12.5, color: '#5A7A9A' }}>{h.note}</div>}
                  </div>
                </div>
              ))}
            </div>
          )}

          <h4 style={{ fontSize: 13, fontWeight: 700, color: '#1A3C5E', margin: '0 0 10px' }}>
            Attendance (read-only — synced from the phone fingerprint check-in module)
          </h4>
          {loadingAttendance ? (
            <p style={{ fontSize: 13, color: '#9AAAB8' }}>Loading attendance…</p>
          ) : attendanceRows.length === 0 ? (
            <p style={{ fontSize: 13, color: '#9AAAB8' }}>No attendance events found for this employee yet.</p>
          ) : (
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
              <thead>
                <tr>
                  <th style={rm.th}>Date</th><th style={rm.th}>Clock In</th><th style={rm.th}>Clock Out</th><th style={rm.th}>Method</th>
                </tr>
              </thead>
              <tbody>
                {attendanceRows.map(r => (
                  <tr key={r.id} style={{ borderBottom: '1px solid #F0F4F8' }}>
                    <td style={{ padding: '8px 12px' }}>{fmtDate(r.date)}</td>
                    <td style={{ padding: '8px 12px' }}>{r.clockIn || '—'}</td>
                    <td style={{ padding: '8px 12px' }}>{r.clockOut || '—'}</td>
                    <td style={{ padding: '8px 12px' }}>{r.method || 'Fingerprint'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
};

// ─── Family & Personal Record ────────────────────────────────────────────────
// One document per employee in `employeeFamilyRecords/{employeeId}` (doc id ==
// the employee's doc id). It is deliberately NOT stored on the `employees`
// doc: Finance staff can read `employees` (contractor register), whereas this
// record holds family contacts, medical declarations, security-vetting notes
// and consent — so Firestore Rules restrict it to HR / Admin only.
//
// Sections: Parents & Guardian · Next of Kin · Marital Status (+ spouse) ·
// Health-insurance beneficiaries (max 2) · Health & Medical declaration ·
// Personal Record (security clearance) · Consent. Exportable as a PDF,
// generated entirely in the browser with jsPDF (nothing is uploaded).
const FAMILY_COLLECTION = 'employeeFamilyRecords';
const MAX_BENEFICIARIES = 2;
const MAX_CONDITIONS = 10;

const BLOOD_GROUPS = ['Unknown', 'A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'];
const KIN_RELATIONSHIPS = ['Spouse', 'Parent', 'Sibling', 'Child', 'Relative', 'Guardian', 'Friend', 'Other'];
const BENEFICIARY_RELATIONSHIPS = ['Spouse', 'Child', 'Mother', 'Father', 'Sibling', 'Other'];
const CONDITION_SEVERITIES = ['Mild', 'Moderate', 'Severe'];
const CLEARANCE_LEVELS = ['Standard', 'Confidential', 'Restricted'];
const VETTING_STATUSES = ['Not started', 'In progress', 'Cleared', 'Conditionally cleared', 'Not cleared', 'Expired'];

const MAX_ACADEMICS = 8; // keep equal to the cap in firestore.rules (academicsOk)
// Set to true to make at least one academic qualification mandatory.
const ACADEMIC_REQUIRED = false;
const QUALIFICATION_SUGGESTIONS = [
  'Primary Leaving Certificate (PLE)', 'Uganda Certificate of Education (UCE)', 'Uganda Advanced Certificate of Education (UACE)',
  'Certificate', 'Diploma', 'Higher Diploma', "Bachelor's Degree", 'Postgraduate Diploma', "Master's Degree", 'PhD', 'Professional Certification',
];

// Every tab is always shown — on the New Employee form and in the Background modal.
const FAMILY_TABS = [
  { key: 'parents',   label: 'Parents & Guardian', icon: '👪' },
  { key: 'kin',       label: 'Next of Kin',        icon: '📞' },
  { key: 'marital',   label: 'Marital Status',     icon: '💍' },
  { key: 'insurance', label: 'Insurance',          icon: '🛡️' },
  { key: 'health',    label: 'Health & Medical',   icon: '🩺' },
  { key: 'academic',  label: 'Academic',           icon: '🎓' },
  { key: 'personal',  label: 'Personal Record',    icon: '🔐' },
  { key: 'consent',   label: 'Consent',            icon: '✍️' },
];

const CONSENT_STATEMENT =
  'I consent to Slirus Global Limited collecting, storing and processing the personal information in this record ' +
  '(including the details of my family members, next of kin and spouse, and any health information I have declared) ' +
  'for human-resources administration, emergency contact, health-insurance, welfare and security-vetting purposes, ' +
  'in line with the Data Protection and Privacy Act, 2019 (Uganda). I understand that this record is confidential, ' +
  'is accessible only to authorised HR and management staff, and that I may ask HR to correct or update it at any time.';

const EMPTY_ACADEMIC = { schoolName: '', poBox: '', district: '', yearFrom: '', yearTo: '', qualification: '', certificateSerial: '' };

const EMPTY_FAMILY_RECORD = {
  mother: { notApplicable: false, fullName: '', phone: '', email: '' },
  father: { notApplicable: false, fullName: '', phone: '', email: '' },
  hasGuardian: false,
  guardian: { fullName: '', phone: '', email: '', address: '' },
  nextOfKin: { fullName: '', phone: '', email: '', address: '', relationship: '' },
  beneficiaries: [{ fullName: '', relationship: '' }, { fullName: '', relationship: '' }],
  isMarried: false,
  spouse: { fullName: '', phone: '', email: '', address: '' },
  academics: [{ ...EMPTY_ACADEMIC }],
  medical: {
    hasConditions: false, conditions: [], bloodGroup: 'Unknown', allergies: '', currentMedication: '',
    pastHistory: '', accommodations: '', emergencyInstructions: '', lastCheckup: '', doctorName: '', doctorPhone: '',
  },
  personal: {
    nationalId: '', policeClearanceRef: '', policeClearanceDate: '', clearanceLevel: 'Standard',
    vettingStatus: 'Not started', clearanceGrantedOn: '', clearanceExpiresOn: '', referencesVerified: false, securityNotes: '',
  },
  consent: {
    dataProcessing: false, familyContact: false, medicalDisclosure: false, backgroundVetting: false,
    declarationTruthful: false, signedName: '', consentDate: '',
  },
};
const EMPTY_CONDITION = { condition: '', since: '', severity: 'Mild', treatment: '', notes: '' };

const cloneEmptyFamilyRecord = () => JSON.parse(JSON.stringify(EMPTY_FAMILY_RECORD));

// Fills any field missing from an older/partial saved doc with its default.
const mergeFamilyRecord = (saved) => {
  const out = cloneEmptyFamilyRecord();
  if (!saved) return out;
  ['mother', 'father', 'guardian', 'nextOfKin', 'spouse', 'medical', 'personal', 'consent'].forEach((k) => {
    if (saved[k] && typeof saved[k] === 'object') out[k] = { ...out[k], ...saved[k] };
  });
  out.hasGuardian = !!saved.hasGuardian;
  out.isMarried = !!saved.isMarried;
  // Always two rows on screen; unused rows stay blank and are dropped on save.
  const savedBens = Array.isArray(saved.beneficiaries) ? saved.beneficiaries.slice(0, MAX_BENEFICIARIES) : [];
  out.beneficiaries = Array.from({ length: MAX_BENEFICIARIES }, (_, i) => ({
    fullName: savedBens[i]?.fullName || '', relationship: savedBens[i]?.relationship || '',
  }));
  const savedAcad = Array.isArray(saved.academics) ? saved.academics.slice(0, MAX_ACADEMICS) : [];
  out.academics = savedAcad.length ? savedAcad.map(a => ({ ...EMPTY_ACADEMIC, ...a })) : [{ ...EMPTY_ACADEMIC }];
  out.medical.conditions = Array.isArray(saved.medical?.conditions)
    ? saved.medical.conditions.slice(0, MAX_CONDITIONS).map(c => ({ ...EMPTY_CONDITION, ...c }))
    : [];
  return out;
};

// ── Validation ──────────────────────────────────────────────────────────────
const tr = (v) => (typeof v === 'string' ? v.trim() : '');
const isAcademicFilled = (a) => !!a && Object.values(a).some(v => tr(v));
const isValidEmail = (v) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);
const isValidPhone = (v) => { const n = (v || '').replace(/\D/g, '').length; return n >= 7 && n <= 15; };

const checkPerson = (p, label, { needAddress = false, needRelationship = false } = {}) => {
  if (!tr(p.fullName)) return `${label}: full name is required`;
  if (!isValidPhone(p.phone)) return `${label}: a valid phone number is required`;
  if (tr(p.email) && !isValidEmail(tr(p.email))) return `${label}: the email address is not valid (it is optional — leave it blank if none)`;
  if (needAddress && !tr(p.address)) return `${label}: permanent address is required`;
  if (needRelationship && !tr(p.relationship)) return `${label}: relationship is required`;
  return '';
};

// Returns an error message for one tab, or '' when the tab is valid.
const validateFamilyTab = (tab, f) => {
  switch (tab) {
    case 'parents': {
      for (const [key, label] of [['mother', "Mother's details"], ['father', "Father's details"]]) {
        if (f[key].notApplicable) continue;
        const msg = checkPerson(f[key], label);
        if (msg) return `${msg} — or tick "Not applicable".`;
      }
      if (f.hasGuardian) {
        const msg = checkPerson(f.guardian, "Guardian's details", { needAddress: true });
        if (msg) return `${msg}.`;
      }
      return '';
    }
    case 'kin': {
      const msg = checkPerson(f.nextOfKin, 'Next of kin', { needAddress: true, needRelationship: true });
      return msg ? `${msg}.` : '';
    }
    case 'insurance': {
      for (let i = 0; i < f.beneficiaries.length; i++) {
        const b = f.beneficiaries[i];
        const filled = tr(b.fullName) || tr(b.relationship);
        if (filled && (!tr(b.fullName) || !tr(b.relationship))) return `Beneficiary ${i + 1}: enter both full name and relationship (or clear the row).`;
      }
      return '';
    }
    case 'marital': {
      if (!f.isMarried) return '';
      const msg = checkPerson(f.spouse, "Spouse's details", { needAddress: true });
      return msg ? `${msg}.` : '';
    }
    case 'health': {
      const m = f.medical;
      if (m.hasConditions) {
        if (m.conditions.length === 0) return 'Add at least one health condition, or untick the "health conditions" box.';
        for (let i = 0; i < m.conditions.length; i++) {
          if (!tr(m.conditions[i].condition)) return `Condition ${i + 1}: please describe the condition (or remove the row).`;
        }
      }
      if (tr(m.doctorPhone) && !isValidPhone(m.doctorPhone)) return "The doctor's phone number is not valid.";
      return '';
    }
    case 'academic': {
      const rows = (f.academics || []).filter(isAcademicFilled);
      if (ACADEMIC_REQUIRED && rows.length === 0) return 'Add at least one academic qualification.';
      const maxYear = new Date().getFullYear() + 1;
      const seen = new Set();
      for (let i = 0; i < rows.length; i++) {
        const a = rows[i], n = `Qualification ${i + 1}`;
        if (!tr(a.schoolName)) return `${n}: school / institution name is required (or clear the row).`;
        if (!tr(a.poBox)) return `${n}: the school's P.O. Box number is required.`;
        if (!tr(a.district)) return `${n}: the school's district is required.`;
        if (!/^\d{4}$/.test(tr(a.yearFrom)) || !/^\d{4}$/.test(tr(a.yearTo))) return `${n}: enter the years as 4 digits (for example 2015 to 2018).`;
        if (+tr(a.yearFrom) < 1940 || +tr(a.yearTo) > maxYear) return `${n}: the years must be between 1940 and ${maxYear}.`;
        if (+tr(a.yearTo) < +tr(a.yearFrom)) return `${n}: the "to" year cannot be before the "from" year.`;
        if (!tr(a.qualification)) return `${n}: the qualification earned is required.`;
        if (tr(a.certificateSerial).length < 3) return `${n}: the certificate / slip serial number is required (used to verify authenticity).`;
        const key = tr(a.certificateSerial).replace(/\s+/g, '').toUpperCase();
        if (seen.has(key)) return `${n}: this certificate / slip serial number is already used by another qualification above.`;
        seen.add(key);
      }
      return '';
    }
    case 'personal': {
      const p = f.personal;
      if ((p.vettingStatus === 'Cleared' || p.vettingStatus === 'Conditionally cleared') && !p.clearanceGrantedOn) {
        return 'Enter the date clearance was granted for a Cleared / Conditionally cleared status.';
      }
      if (p.clearanceGrantedOn && p.clearanceExpiresOn && p.clearanceExpiresOn < p.clearanceGrantedOn) {
        return 'The clearance expiry date cannot be before the date it was granted.';
      }
      return '';
    }
    case 'consent': {
      const c = f.consent;
      if (!c.dataProcessing) return 'Consent to data processing is required to save this record.';
      if (!c.familyContact) return 'Consent to contact the listed family members / next of kin in an emergency is required.';
      if (f.medical.hasConditions && !c.medicalDisclosure) return 'Consent to hold the declared health information is required because health conditions were declared.';
      if (f.personal.vettingStatus !== 'Not started' && !c.backgroundVetting) return 'Consent to background / security vetting is required because a vetting status is set.';
      if (!c.declarationTruthful) return 'The employee must confirm the information is true and complete.';
      if (tr(c.signedName).length < 2) return 'Type the employee\'s full name as their signature.';
      if (!c.consentDate) return 'Enter the date consent was given.';
      return '';
    }
    default:
      return '';
  }
};

const cleanStrings = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, typeof v === 'string' ? v.trim() : v]));
const BLANK_PERSON = { fullName: '', phone: '', email: '', address: '' };

// Trimmed, minimal payload: details of people who aren't applicable (no
// guardian, not married, parent deceased) are blanked rather than kept stale.
const buildFamilyPayload = (f) => ({
  mother: f.mother.notApplicable ? { notApplicable: true, fullName: '', phone: '', email: '' } : { ...cleanStrings(f.mother), notApplicable: false },
  father: f.father.notApplicable ? { notApplicable: true, fullName: '', phone: '', email: '' } : { ...cleanStrings(f.father), notApplicable: false },
  hasGuardian: !!f.hasGuardian,
  guardian: f.hasGuardian ? cleanStrings(f.guardian) : { ...BLANK_PERSON },
  nextOfKin: cleanStrings(f.nextOfKin),
  beneficiaries: f.beneficiaries.filter(b => tr(b.fullName) && tr(b.relationship)).slice(0, MAX_BENEFICIARIES).map(cleanStrings),
  isMarried: !!f.isMarried,
  spouse: f.isMarried ? cleanStrings(f.spouse) : { ...BLANK_PERSON },
  academics: (f.academics || []).filter(isAcademicFilled).slice(0, MAX_ACADEMICS).map(cleanStrings),
  medical: {
    ...cleanStrings(f.medical),
    conditions: f.medical.hasConditions
      ? f.medical.conditions.filter(c => tr(c.condition)).slice(0, MAX_CONDITIONS).map(cleanStrings)
      : [],
  },
  personal: cleanStrings(f.personal),
  consent: cleanStrings(f.consent),
});

// ── PDF export (browser-side, jsPDF) ────────────────────────────────────────
// jsPDF's built-in fonts only cover Latin-1, so typographic characters are
// mapped to ASCII and anything outside Latin-1 becomes "?".
const pdfSafe = (v) => String(v ?? '')
  .replace(/[\u2018\u2019]/g, "'").replace(/[\u201C\u201D]/g, '"')
  .replace(/[\u2013\u2014]/g, '-').replace(/\u2026/g, '...')
  .replace(/[^\x09\x0A\x0D\x20-\x7E\u00A0-\u00FF]/g, '?');

const exportFamilyRecordPdf = async ({ employee, form, preparedBy }) => {
  const { jsPDF } = await import('jspdf');
  const pdf = new jsPDF({ unit: 'mm', format: 'a4' });
  const PW = 210, PH = 297, M = 16, CW = PW - M * 2;
  const PURPLE = [124, 58, 237], NAVY = [26, 60, 94], GREY = [122, 138, 154], RED = [185, 28, 28];
  let y = M;

  // Company logo (optional — skipped silently if /Slirus.png is missing).
  let logo = null;
  try {
    const img = await loadImageSafe(COMPANY_INFO.logo);
    if (img && img.naturalWidth) {
      const c = document.createElement('canvas');
      c.width = img.naturalWidth; c.height = img.naturalHeight;
      c.getContext('2d').drawImage(img, 0, 0);
      logo = { url: c.toDataURL('image/png'), ratio: img.naturalWidth / img.naturalHeight };
    }
  } catch { logo = null; }

  const ensure = (h) => { if (y + h > PH - 18) { pdf.addPage(); y = M; } };

  // Letterhead
  let textX = M;
  if (logo) {
    const lh = 14, lw = Math.min(30, lh * logo.ratio);
    pdf.addImage(logo.url, 'PNG', M, y, lw, lh);
    textX = M + lw + 4;
  }
  pdf.setFont('helvetica', 'bold'); pdf.setFontSize(15); pdf.setTextColor(...NAVY);
  pdf.text(pdfSafe(COMPANY_INFO.name), textX, y + 6);
  pdf.setFont('helvetica', 'normal'); pdf.setFontSize(8.5); pdf.setTextColor(...GREY);
  pdf.text(pdfSafe(`${COMPANY_INFO.address}  |  ${COMPANY_INFO.phone}  |  ${COMPANY_INFO.email}`), textX, y + 11);
  y += 18;
  pdf.setDrawColor(...PURPLE); pdf.setLineWidth(0.8); pdf.line(M, y, M + CW, y);
  y += 8;

  pdf.setFont('helvetica', 'bold'); pdf.setFontSize(15); pdf.setTextColor(...NAVY);
  pdf.text('Employee Background Record', M, y);
  y += 6;
  pdf.setFont('helvetica', 'bold'); pdf.setFontSize(8.5); pdf.setTextColor(...RED);
  pdf.text('CONFIDENTIAL - HR USE ONLY', M, y);
  y += 8;

  // Layout helpers
  const section = (num, title) => {
    ensure(16);
    pdf.setFillColor(...PURPLE); pdf.rect(M, y, CW, 7, 'F');
    pdf.setTextColor(255, 255, 255); pdf.setFont('helvetica', 'bold'); pdf.setFontSize(10.5);
    pdf.text(pdfSafe(`${num}. ${title}`), M + 3, y + 4.9);
    y += 11;
  };
  const sub = (text) => {
    y += 3;
    ensure(22);   // keep a sub-heading together with its first row
    pdf.setFont('helvetica', 'bold'); pdf.setFontSize(9.5); pdf.setTextColor(...NAVY);
    pdf.text(pdfSafe(text), M, y);
    pdf.setDrawColor(226, 232, 240); pdf.setLineWidth(0.3); pdf.line(M, y + 1.6, M + CW, y + 1.6);
    y += 6.5;
  };
  const drawRow = (cells, w) => {
    pdf.setFont('helvetica', 'normal'); pdf.setFontSize(10);
    const prepared = cells.map(([l, v]) => ({ l, lines: pdf.splitTextToSize(pdfSafe(v || '-'), w) }));
    const h = 4 + Math.max(...prepared.map(p => p.lines.length)) * 4.6 + 2.5;
    ensure(h);
    prepared.forEach((p, idx) => {
      const x = M + idx * (w + 6);
      pdf.setFont('helvetica', 'bold'); pdf.setFontSize(7.5); pdf.setTextColor(...GREY);
      pdf.text(pdfSafe(p.l).toUpperCase(), x, y + 2.6);
      pdf.setFont('helvetica', 'normal'); pdf.setFontSize(10); pdf.setTextColor(...NAVY);
      pdf.text(p.lines, x, y + 7);
    });
    y += h;
  };
  // pairs: [label, value, wide?] — two short fields per row, wide ones span the page.
  const fields = (pairs) => {
    const colW = (CW - 6) / 2;
    let i = 0;
    while (i < pairs.length) {
      const cur = pairs[i], nxt = pairs[i + 1];
      if (cur[2]) { drawRow([[cur[0], cur[1]]], CW); i += 1; }
      else if (nxt && !nxt[2]) { drawRow([[cur[0], cur[1]], [nxt[0], nxt[1]]], colW); i += 2; }
      else { drawRow([[cur[0], cur[1]]], colW); i += 1; }
    }
  };
  const note = (text) => {
    pdf.setFont('helvetica', 'italic'); pdf.setFontSize(9.5); pdf.setTextColor(...GREY);
    pdf.splitTextToSize(pdfSafe(text), CW).forEach(line => { ensure(5); pdf.text(line, M, y + 3.5); y += 4.8; });
    y += 2;
  };
  const para = (text, size = 9) => {
    pdf.setFont('helvetica', 'normal'); pdf.setFontSize(size); pdf.setTextColor(...NAVY);
    pdf.splitTextToSize(pdfSafe(text), CW).forEach(line => { ensure(5); pdf.text(line, M, y + 3.5); y += 4.6; });
    y += 2;
  };
  const check = (label, checked) => {
    pdf.setFont('helvetica', 'normal'); pdf.setFontSize(9.5); pdf.setTextColor(...NAVY);
    const lines = pdf.splitTextToSize(pdfSafe(label), CW - 9);
    ensure(lines.length * 4.6 + 2);
    pdf.setFont('helvetica', 'bold'); pdf.text(checked ? '[X]' : '[  ]', M, y + 3.5);
    pdf.setFont('helvetica', 'normal'); pdf.text(lines, M + 9, y + 3.5);
    y += lines.length * 4.6 + 1.5;
  };
  const yn = (b) => (b ? 'Yes' : 'No');

  // Employee block
  const empName = employeeFullName(employee);
  fields([
    ['Employee', empName],
    ['Employee ID', employee.employeeCode || employee.id],
    ['Department', employee.department],
    ['Position', employee.position],
    ['Engagement type', employee.engagementType || ENGAGEMENT_TYPES[0]],
    ['Hire date', employee.hireDate ? fmtDate(employee.hireDate) : ''],
  ]);
  y += 2;

  // 1. Parents & guardian
  const m = form.mother, f = form.father, g = form.guardian;
  section(1, 'Parents & Guardian');
  sub("Mother's details");
  if (m.notApplicable) note('Not applicable (deceased / unknown / not in contact).');
  else fields([['Full name', m.fullName], ['Phone number', m.phone], ['Email (optional)', m.email]]);
  sub("Father's details");
  if (f.notApplicable) note('Not applicable (deceased / unknown / not in contact).');
  else fields([['Full name', f.fullName], ['Phone number', f.phone], ['Email (optional)', f.email]]);
  sub("Guardian's details");
  if (!form.hasGuardian) note('No legal guardian recorded.');
  else fields([['Full name', g.fullName], ['Phone number', g.phone], ['Email (optional)', g.email], ['Permanent address', g.address, true]]);

  // 2. Next of kin
  const k = form.nextOfKin;
  section(2, 'Next of Kin');
  fields([
    ['Full name', k.fullName], ['Relationship', k.relationship],
    ['Phone number', k.phone], ['Email (optional)', k.email],
    ['Permanent address', k.address, true],
  ]);

  // 3. Marital status
  section(3, 'Marital Status');
  fields([['Married', yn(form.isMarried)]]);
  if (form.isMarried) {
    const sp = form.spouse;
    sub("Spouse's details");
    fields([['Full name', sp.fullName], ['Phone number', sp.phone], ['Email (optional)', sp.email], ['Permanent address', sp.address, true]]);
  }

  // 4. Health insurance beneficiaries
  section(4, 'Health Insurance Beneficiaries');
  const bens = form.beneficiaries.filter(b => tr(b.fullName));
  if (bens.length === 0) note('No beneficiaries nominated.');
  bens.forEach((b, i) => fields([[`Beneficiary ${i + 1} - full name`, b.fullName], ['Relationship', b.relationship]]));

  // 5. Health & medical
  const md = form.medical;
  section(5, 'Health & Medical Declaration');
  fields([
    ['Health conditions the employer should know about', yn(md.hasConditions), true],
    ['Blood group', md.bloodGroup], ['Last medical check-up', md.lastCheckup ? fmtDate(md.lastCheckup) : ''],
    ['Known allergies', md.allergies, true],
    ['Current medication', md.currentMedication, true],
  ]);
  if (md.hasConditions) {
    md.conditions.filter(c => tr(c.condition)).forEach((c, i) => {
      sub(`Condition ${i + 1}`);
      fields([
        ['Condition', c.condition], ['Since (month / year)', c.since],
        ['Severity', c.severity], ['Treatment', c.treatment],
        ['Notes for the employer', c.notes, true],
      ]);
    });
  }
  fields([
    ['Past medical history (surgeries, hospital stays)', md.pastHistory, true],
    ['Disability / workplace accommodation needed', md.accommodations, true],
    ['Emergency medical instructions', md.emergencyInstructions, true],
    ["Doctor's name", md.doctorName], ["Doctor's phone", md.doctorPhone],
  ]);

  // 6. Academic qualifications
  section(6, 'Academic Qualifications');
  const acads = (form.academics || []).filter(isAcademicFilled);
  if (acads.length === 0) note('No academic qualifications recorded.');
  acads.forEach((a, i) => {
    sub(`Qualification ${i + 1}`);
    fields([
      ['School / institution', a.schoolName, true],
      ['P.O. Box', a.poBox], ['District', a.district],
      ['Year from', a.yearFrom], ['Year to', a.yearTo],
      ['Qualification earned', a.qualification, true],
      ['Certificate / slip serial no.', a.certificateSerial, true],
    ]);
  });

  // 7. Personal record & security clearance
  const pr = form.personal;
  section(7, 'Personal Record & Security Clearance');
  fields([
    ['National ID number (NIN)', pr.nationalId],
    ['Police clearance / good-conduct ref.', pr.policeClearanceRef],
    ['Police clearance date', pr.policeClearanceDate ? fmtDate(pr.policeClearanceDate) : ''],
    ['Referees verified', yn(pr.referencesVerified)],
    ['Clearance level', pr.clearanceLevel], ['Vetting status', pr.vettingStatus],
    ['Clearance granted on', pr.clearanceGrantedOn ? fmtDate(pr.clearanceGrantedOn) : ''],
    ['Clearance expires on', pr.clearanceExpiresOn ? fmtDate(pr.clearanceExpiresOn) : ''],
    ['Security notes (HR only)', pr.securityNotes, true],
  ]);

  // 8. Consent & declaration
  const c = form.consent;
  section(8, 'Consent & Declaration');
  para(CONSENT_STATEMENT);
  check('I consent to my personal information being collected, stored and processed as described above.', c.dataProcessing);
  check('I authorise HR to contact the family members / next of kin listed in this record in an emergency.', c.familyContact);
  check('I consent to the health information I have declared being held by HR for welfare and safety purposes.', c.medicalDisclosure);
  check('I consent to background and security vetting where my role requires it.', c.backgroundVetting);
  check('I confirm that the information given in this record is true and complete.', c.declarationTruthful);
  y += 2;
  fields([['Signed (typed name)', c.signedName], ['Date of consent', c.consentDate ? fmtDate(c.consentDate) : '']]);

  // Signature lines
  ensure(30);
  y += 12;
  pdf.setDrawColor(...NAVY); pdf.setLineWidth(0.3);
  const half = (CW - 12) / 2;
  pdf.line(M, y, M + half, y);
  pdf.line(M + half + 12, y, M + CW, y);
  pdf.setFont('helvetica', 'normal'); pdf.setFontSize(8.5); pdf.setTextColor(...GREY);
  pdf.text('Employee signature & date', M, y + 4.5);
  pdf.text('HR officer signature & date', M + half + 12, y + 4.5);

  // Footer on every page
  const total = pdf.getNumberOfPages();
  const stamp = `Generated ${new Date().toLocaleString('en-UG')}${preparedBy ? ' by ' + preparedBy : ''}`;
  for (let p = 1; p <= total; p++) {
    pdf.setPage(p);
    pdf.setDrawColor(226, 232, 240); pdf.setLineWidth(0.3); pdf.line(M, PH - 14, M + CW, PH - 14);
    pdf.setFont('helvetica', 'normal'); pdf.setFontSize(7.5); pdf.setTextColor(...GREY);
    pdf.text(pdfSafe(`CONFIDENTIAL - ${COMPANY_INFO.name} HR  |  ${stamp}`), M, PH - 9.5);
    pdf.text(`Page ${p} of ${total}`, M + CW, PH - 9.5, { align: 'right' });
  }

  const safeName = (employee.employeeCode || empName || employee.id).toString().replace(/[^A-Za-z0-9_-]+/g, '-');
  pdf.save(`${safeName}-background-record.pdf`);
};

// ── Small form building blocks ──────────────────────────────────────────────
const fr = {
  card:   { border: '1px solid #E2E8F0', borderRadius: 10, padding: 16, marginBottom: 14, background: '#fff' },
  cardH:  { fontSize: 13, fontWeight: 700, color: '#1A3C5E', margin: '0 0 2px' },
  cardP:  { fontSize: 12, color: '#7A8A9A', margin: '0 0 12px' },
  grid2:  { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 },
  full:   { gridColumn: '1 / -1' },
  check:  { display: 'flex', alignItems: 'flex-start', gap: 8, fontSize: 13.5, color: '#1A3C5E', cursor: 'pointer', lineHeight: 1.45 },
  area:   { minHeight: 70, resize: 'vertical', whiteSpace: 'pre-wrap' },
  badge:  { background: '#DC2626', color: '#fff', borderRadius: 10, padding: '0 6px', fontSize: 11, fontWeight: 800, marginLeft: 2 },
  hint:   { fontSize: 11, color: '#9AAAB8', margin: '4px 0 0' },
  warn:   { fontSize: 12, color: '#92400E', background: '#FFFBEB', border: '1px solid #FDE68A', borderRadius: 8, padding: '8px 10px', margin: '0 0 14px' },
  ok:     { fontSize: 12.5, color: '#065F46', background: '#ECFDF5', border: '1px solid #A7F3D0', borderRadius: 8, padding: '8px 10px', margin: '12px 0 0' },
  // NOTE: the site stylesheet has a global `button { width: 100%; padding: 15px; … }`
  // rule, so every button in this modal sets width:'auto' explicitly.
  rm:     { width: 'auto', background: '#FEE2E2', color: '#B91C1C', border: 'none', borderRadius: 6, padding: '5px 10px', fontSize: 12, fontWeight: 700, cursor: 'pointer' },
  add:    { width: 'auto', background: '#F3E8FF', color: '#7C3AED', border: 'none', borderRadius: 7, padding: '8px 14px', fontSize: 13, fontWeight: 700, cursor: 'pointer' },
  tabs:   { display: 'flex', flexWrap: 'nowrap', gap: 6, overflowX: 'auto', paddingBottom: 2 },
  tab:    { width: 'auto', flexShrink: 0, whiteSpace: 'nowrap', background: '#fff', border: '1.5px solid #E2E8F0', borderRadius: 7, padding: '7px 12px', fontSize: 13, color: '#5A7A9A', cursor: 'pointer', fontWeight: 600, display: 'flex', alignItems: 'center', gap: 5 },
  tabOn:  { background: '#7C3AED', color: '#fff', border: '1.5px solid #7C3AED' },
  link:   { width: 'auto', background: 'none', border: 'none', padding: 0, color: '#7C3AED', fontSize: 11, fontWeight: 700, cursor: 'pointer', textDecoration: 'underline' },
};

const FrCard = ({ title, subtitle, children }) => (
  <div style={fr.card}>
    <h4 style={fr.cardH}>{title}</h4>
    {subtitle && <p style={fr.cardP}>{subtitle}</p>}
    {!subtitle && <div style={{ height: 10 }} />}
    {children}
  </div>
);

const FrCheck = ({ checked, onChange, disabled, children }) => (
  <label style={{ ...fr.check, cursor: disabled ? 'default' : 'pointer' }}>
    <input type="checkbox" checked={!!checked} onChange={e => onChange(e.target.checked)} disabled={disabled} style={{ marginTop: 3 }} />
    <span>{children}</span>
  </label>
);

// Name / phone / optional email block; address and relationship are opt-in.
const FrPerson = ({ value, onChange, disabled, showEmail = true, showAddress = false, showRelationship = false, relationshipOptions = KIN_RELATIONSHIPS }) => (
  <div style={fr.grid2}>
    <div><label style={cu.label}>Full name</label><input style={s.loginInput} value={value.fullName} onChange={e => onChange('fullName', e.target.value)} disabled={disabled} maxLength={200} /></div>
    <div><label style={cu.label}>Phone number</label><input type="tel" style={s.loginInput} placeholder="+256 …" value={value.phone} onChange={e => onChange('phone', e.target.value)} disabled={disabled} maxLength={40} /></div>
    {showEmail && <div><label style={cu.label}>Email (optional)</label><input type="email" style={s.loginInput} value={value.email} onChange={e => onChange('email', e.target.value)} disabled={disabled} maxLength={320} /></div>}
    {showRelationship && (
      <div>
        <label style={cu.label}>Relationship</label>
        <select style={cu.select} value={value.relationship} onChange={e => onChange('relationship', e.target.value)} disabled={disabled}>
          <option value="">Select…</option>
          {relationshipOptions.map(r => <option key={r} value={r}>{r}</option>)}
        </select>
      </div>
    )}
    {showAddress && (
      <div style={fr.full}>
        <label style={cu.label}>Permanent address</label>
        <textarea style={{ ...s.loginInput, ...fr.area, minHeight: 56 }} placeholder="Village / parish / sub-county / district" value={value.address} onChange={e => onChange('address', e.target.value)} disabled={disabled} maxLength={500} />
      </div>
    )}
  </div>
);

// Edit helpers for a family-record form state — shared by the New Employee
// form and the Background modal so both edit the data identically.
const makeFamilyEditors = (setForm, onEdit) => {
  const touch = () => { if (onEdit) onEdit(); };
  return {
    setSection: (section, field, value) => { touch(); setForm(prev => ({ ...prev, [section]: { ...prev[section], [field]: value } })); },
    setTop: (field, value) => { touch(); setForm(prev => ({ ...prev, [field]: value })); },
    setBeneficiary: (i, field, value) => { touch(); setForm(prev => ({ ...prev, beneficiaries: prev.beneficiaries.map((b, idx) => idx === i ? { ...b, [field]: value } : b) })); },
    clearBeneficiary: (i) => { touch(); setForm(prev => ({ ...prev, beneficiaries: prev.beneficiaries.map((b, idx) => idx === i ? { fullName: '', relationship: '' } : b) })); },
    setCondition: (i, field, value) => { touch(); setForm(prev => ({ ...prev, medical: { ...prev.medical, conditions: prev.medical.conditions.map((c, idx) => idx === i ? { ...c, [field]: value } : c) } })); },
    addCondition: () => { touch(); setForm(prev => prev.medical.conditions.length >= MAX_CONDITIONS ? prev : ({ ...prev, medical: { ...prev.medical, conditions: [...prev.medical.conditions, { ...EMPTY_CONDITION }] } })); },
    removeCondition: (i) => { touch(); setForm(prev => ({ ...prev, medical: { ...prev.medical, conditions: prev.medical.conditions.filter((_, idx) => idx !== i) } })); },
    setAcademic: (i, field, value) => { touch(); setForm(prev => ({ ...prev, academics: prev.academics.map((a, idx) => idx === i ? { ...a, [field]: value } : a) })); },
    addAcademic: () => { touch(); setForm(prev => prev.academics.length >= MAX_ACADEMICS ? prev : ({ ...prev, academics: [...prev.academics, { ...EMPTY_ACADEMIC }] })); },
    removeAcademic: (i) => { touch(); setForm(prev => { const next = prev.academics.filter((_, idx) => idx !== i); return { ...prev, academics: next.length ? next : [{ ...EMPTY_ACADEMIC }] }; }); },
    toggleHasConditions: (checked) => {
      touch();
      setForm(prev => ({
        ...prev,
        medical: {
          ...prev.medical, hasConditions: checked,
          conditions: checked && prev.medical.conditions.length === 0 ? [{ ...EMPTY_CONDITION }] : prev.medical.conditions,
        },
      }));
    },
  };
};

// The content of one tab. mode="full" shows every field; mode="required" hides
// optional fields (emails and the optional sections) and shows only what must
// be filled in. Used by both the New Employee form and the Background modal.
const FamilySections = ({ form, setForm, tab, mode = 'full', disabled = false, canEdit = true, onEdit, employeeName = '', recordedBy = '' }) => {
  const ed = makeFamilyEditors(setForm, onEdit);
  const full = mode === 'full';
  const m = form.medical, p = form.personal, c = form.consent;
  return (
    <>
    {tab === 'parents' && (
      <>
        {[['mother', "Mother's details"], ['father', "Father's details"]].map(([key, title]) => (
          <FrCard key={key} title={title} subtitle={full ? "Full name and phone number are required; email is optional." : "Full name and phone number are required."}>
            <div style={{ marginBottom: 12 }}>
              <FrCheck checked={form[key].notApplicable} onChange={v => ed.setSection(key, 'notApplicable', v)} disabled={disabled}>
                Not applicable (deceased, unknown or not in contact)
              </FrCheck>
            </div>
            {!form[key].notApplicable && <FrPerson showEmail={full} value={form[key]} onChange={(f, v) => ed.setSection(key, f, v)} disabled={disabled} />}
          </FrCard>
        ))}
        <FrCard title="Guardian's details" subtitle="Only if the employee has a legal guardian (for example, in place of a parent).">
          <div style={{ marginBottom: 12 }}>
            <FrCheck checked={form.hasGuardian} onChange={v => ed.setTop('hasGuardian', v)} disabled={disabled}>This employee has a guardian</FrCheck>
          </div>
          {form.hasGuardian && <FrPerson showEmail={full} value={form.guardian} onChange={(f, v) => ed.setSection('guardian', f, v)} disabled={disabled} showAddress />}
        </FrCard>
      </>
    )}

    {tab === 'kin' && (
      <FrCard title="Next of kin" subtitle="Who HR should contact first in an emergency. Everything except email is required.">
        <FrPerson showEmail={full} value={form.nextOfKin} onChange={(f, v) => ed.setSection('nextOfKin', f, v)} disabled={disabled} showAddress showRelationship />
      </FrCard>
    )}

    {tab === 'marital' && (
      <FrCard title="Marital status" subtitle="Tick if the employee is married to record spouse details.">
        <FrCheck checked={form.isMarried} onChange={v => ed.setTop('isMarried', v)} disabled={disabled}>Married</FrCheck>
        {form.isMarried && (
          <div style={{ marginTop: 14 }}>
            <h4 style={{ ...fr.cardH, marginBottom: 10 }}>Spouse's details</h4>
            <FrPerson showEmail={full} value={form.spouse} onChange={(f, v) => ed.setSection('spouse', f, v)} disabled={disabled} showAddress />
          </div>
        )}
      </FrCard>
    )}

    {tab === 'insurance' && (
      <FrCard title="Health insurance beneficiaries (optional)" subtitle={`Up to ${MAX_BENEFICIARIES} people covered under the employee's health insurance. Leave a row blank if not needed.`}>
        {form.beneficiaries.map((b, i) => (
          <div key={i} style={{ ...fr.grid2, gridTemplateColumns: canEdit ? '1fr 1fr auto' : '1fr 1fr', alignItems: 'end', marginBottom: 12 }}>
            <div><label style={cu.label}>Beneficiary {i + 1} — full name</label><input style={s.loginInput} value={b.fullName} onChange={e => ed.setBeneficiary(i, 'fullName', e.target.value)} disabled={disabled} maxLength={200} /></div>
            <div>
              <label style={cu.label}>Relationship</label>
              <select style={cu.select} value={b.relationship} onChange={e => ed.setBeneficiary(i, 'relationship', e.target.value)} disabled={disabled}>
                <option value="">Select…</option>
                {BENEFICIARY_RELATIONSHIPS.map(r => <option key={r} value={r}>{r}</option>)}
              </select>
            </div>
            {canEdit && <button type="button" style={fr.rm} onClick={() => ed.clearBeneficiary(i)} disabled={disabled || (!b.fullName && !b.relationship)}>Clear</button>}
          </div>
        ))}
      </FrCard>
    )}

    {tab === 'health' && (
      <>
        <FrCard title="Health declaration" subtitle="Anything the employer should be aware of to keep the employee safe and supported at work.">
          <FrCheck checked={m.hasConditions} onChange={ed.toggleHasConditions} disabled={disabled}>
            The employee has health condition(s) the employer should be aware of
          </FrCheck>
          {m.hasConditions && (
            <div style={{ marginTop: 14 }}>
              {m.conditions.map((cond, i) => (
                <div key={i} style={{ border: '1px solid #E2E8F0', borderRadius: 8, padding: 12, marginBottom: 10, background: '#F7F9FC' }}>
                  <div style={fr.grid2}>
                    <div><label style={cu.label}>Condition {i + 1}</label><input style={s.loginInput} placeholder="e.g. Asthma, Diabetes" value={cond.condition} onChange={e => ed.setCondition(i, 'condition', e.target.value)} disabled={disabled} maxLength={200} /></div>
                    <div><label style={cu.label}>Since (month / year)</label><input style={s.loginInput} placeholder="e.g. March 2019" value={cond.since} onChange={e => ed.setCondition(i, 'since', e.target.value)} disabled={disabled} maxLength={60} /></div>
                    <div>
                      <label style={cu.label}>Severity</label>
                      <select style={cu.select} value={cond.severity} onChange={e => ed.setCondition(i, 'severity', e.target.value)} disabled={disabled}>
                        {CONDITION_SEVERITIES.map(v => <option key={v} value={v}>{v}</option>)}
                      </select>
                    </div>
                    <div><label style={cu.label}>Treatment / management</label><input style={s.loginInput} value={cond.treatment} onChange={e => ed.setCondition(i, 'treatment', e.target.value)} disabled={disabled} maxLength={300} /></div>
                    <div style={fr.full}><label style={cu.label}>What the employer should know</label><textarea style={{ ...s.loginInput, ...fr.area, minHeight: 56 }} value={cond.notes} onChange={e => ed.setCondition(i, 'notes', e.target.value)} disabled={disabled} maxLength={1000} /></div>
                  </div>
                  {canEdit && <div style={{ marginTop: 8 }}><button type="button" style={fr.rm} onClick={() => ed.removeCondition(i)} disabled={disabled}>Remove condition</button></div>}
                </div>
              ))}
              {canEdit && m.conditions.length < MAX_CONDITIONS && (
                <button type="button" style={fr.add} onClick={ed.addCondition} disabled={disabled}>＋ Add another condition</button>
              )}
            </div>
          )}
        </FrCard>

        <FrCard title="Medical form & history" subtitle="All optional — complete what the employee is willing to share.">
          <div style={fr.grid2}>
            <div>
              <label style={cu.label}>Blood group</label>
              <select style={cu.select} value={m.bloodGroup} onChange={e => ed.setSection('medical', 'bloodGroup', e.target.value)} disabled={disabled}>
                {BLOOD_GROUPS.map(b => <option key={b} value={b}>{b}</option>)}
              </select>
            </div>
            <div><label style={cu.label}>Last medical check-up</label><input type="date" style={s.loginInput} value={m.lastCheckup} onChange={e => ed.setSection('medical', 'lastCheckup', e.target.value)} disabled={disabled} /></div>
            <div style={fr.full}><label style={cu.label}>Known allergies</label><input style={s.loginInput} placeholder="Food, drug or other allergies" value={m.allergies} onChange={e => ed.setSection('medical', 'allergies', e.target.value)} disabled={disabled} maxLength={500} /></div>
            <div style={fr.full}><label style={cu.label}>Current medication</label><input style={s.loginInput} value={m.currentMedication} onChange={e => ed.setSection('medical', 'currentMedication', e.target.value)} disabled={disabled} maxLength={500} /></div>
            <div style={fr.full}><label style={cu.label}>Past medical history</label><textarea style={{ ...s.loginInput, ...fr.area }} placeholder="Past surgeries, hospital admissions, chronic illness history" value={m.pastHistory} onChange={e => ed.setSection('medical', 'pastHistory', e.target.value)} disabled={disabled} maxLength={2000} /></div>
            <div style={fr.full}><label style={cu.label}>Disability / workplace accommodation needed</label><textarea style={{ ...s.loginInput, ...fr.area, minHeight: 56 }} value={m.accommodations} onChange={e => ed.setSection('medical', 'accommodations', e.target.value)} disabled={disabled} maxLength={1000} /></div>
            <div style={fr.full}><label style={cu.label}>Emergency medical instructions</label><textarea style={{ ...s.loginInput, ...fr.area, minHeight: 56 }} placeholder="What colleagues should do in a medical emergency" value={m.emergencyInstructions} onChange={e => ed.setSection('medical', 'emergencyInstructions', e.target.value)} disabled={disabled} maxLength={1000} /></div>
            <div><label style={cu.label}>Doctor's name</label><input style={s.loginInput} value={m.doctorName} onChange={e => ed.setSection('medical', 'doctorName', e.target.value)} disabled={disabled} maxLength={200} /></div>
            <div><label style={cu.label}>Doctor's phone</label><input type="tel" style={s.loginInput} value={m.doctorPhone} onChange={e => ed.setSection('medical', 'doctorPhone', e.target.value)} disabled={disabled} maxLength={40} /></div>
          </div>
        </FrCard>
      </>
    )}

    {tab === 'academic' && (
      <FrCard title="Academic qualifications" subtitle={`Every school attended and the qualification earned (up to ${MAX_ACADEMICS}). The certificate / slip serial number is used to verify authenticity. Leave a row blank if not needed.`}>
        <datalist id="qualification-options">{QUALIFICATION_SUGGESTIONS.map(q => <option key={q} value={q} />)}</datalist>
        {form.academics.map((a, i) => (
          <div key={i} style={{ border: '1px solid #E2E8F0', borderRadius: 8, padding: 12, marginBottom: 10, background: '#F7F9FC' }}>
            <div style={fr.grid2}>
              <div style={fr.full}><label style={cu.label}>Qualification {i + 1} — school / institution name</label><input style={s.loginInput} value={a.schoolName} onChange={e => ed.setAcademic(i, 'schoolName', e.target.value)} disabled={disabled} maxLength={200} /></div>
              <div><label style={cu.label}>School P.O. Box number</label><input style={s.loginInput} placeholder="e.g. P.O. Box 123" value={a.poBox} onChange={e => ed.setAcademic(i, 'poBox', e.target.value)} disabled={disabled} maxLength={60} /></div>
              <div><label style={cu.label}>School district</label><input style={s.loginInput} placeholder="e.g. Kampala" value={a.district} onChange={e => ed.setAcademic(i, 'district', e.target.value)} disabled={disabled} maxLength={100} /></div>
              <div><label style={cu.label}>Year from</label><input style={s.loginInput} inputMode="numeric" placeholder="e.g. 2015" value={a.yearFrom} onChange={e => ed.setAcademic(i, 'yearFrom', e.target.value.replace(/\D/g, '').slice(0, 4))} disabled={disabled} maxLength={4} /></div>
              <div><label style={cu.label}>Year to</label><input style={s.loginInput} inputMode="numeric" placeholder="e.g. 2018" value={a.yearTo} onChange={e => ed.setAcademic(i, 'yearTo', e.target.value.replace(/\D/g, '').slice(0, 4))} disabled={disabled} maxLength={4} /></div>
              <div style={fr.full}><label style={cu.label}>Qualification earned</label><input style={s.loginInput} list="qualification-options" placeholder="e.g. Bachelor of Science in Computer Science" value={a.qualification} onChange={e => ed.setAcademic(i, 'qualification', e.target.value)} disabled={disabled} maxLength={200} /></div>
              <div style={fr.full}><label style={cu.label}>Certificate / slip serial number (unique, for authenticity)</label><input style={s.loginInput} value={a.certificateSerial} onChange={e => ed.setAcademic(i, 'certificateSerial', e.target.value)} disabled={disabled} maxLength={80} /></div>
            </div>
            {canEdit && <div style={{ marginTop: 8 }}><button type="button" style={fr.rm} onClick={() => ed.removeAcademic(i)} disabled={disabled}>Remove qualification</button></div>}
          </div>
        ))}
        {canEdit && form.academics.length < MAX_ACADEMICS && (
          <button type="button" style={fr.add} onClick={ed.addAcademic} disabled={disabled}>＋ Add another qualification</button>
        )}
      </FrCard>
    )}

    {tab === 'personal' && (
      <FrCard title="Personal record — security clearance" subtitle="Identity checks and vetting outcome. Visible only to authorised HR and admin users.">
        <div style={fr.grid2}>
          <div><label style={cu.label}>National ID number (NIN)</label><input style={s.loginInput} value={p.nationalId} onChange={e => ed.setSection('personal', 'nationalId', e.target.value)} disabled={disabled} maxLength={40} /></div>
          <div><label style={cu.label}>Police clearance / good-conduct ref.</label><input style={s.loginInput} value={p.policeClearanceRef} onChange={e => ed.setSection('personal', 'policeClearanceRef', e.target.value)} disabled={disabled} maxLength={80} /></div>
          <div><label style={cu.label}>Police clearance date</label><input type="date" style={s.loginInput} value={p.policeClearanceDate} onChange={e => ed.setSection('personal', 'policeClearanceDate', e.target.value)} disabled={disabled} /></div>
          <div style={{ display: 'flex', alignItems: 'flex-end', paddingBottom: 10 }}>
            <FrCheck checked={p.referencesVerified} onChange={v => ed.setSection('personal', 'referencesVerified', v)} disabled={disabled}>Referees verified</FrCheck>
          </div>
          <div>
            <label style={cu.label}>Clearance level</label>
            <select style={cu.select} value={p.clearanceLevel} onChange={e => ed.setSection('personal', 'clearanceLevel', e.target.value)} disabled={disabled}>
              {CLEARANCE_LEVELS.map(v => <option key={v} value={v}>{v}</option>)}
            </select>
          </div>
          <div>
            <label style={cu.label}>Vetting status</label>
            <select style={cu.select} value={p.vettingStatus} onChange={e => ed.setSection('personal', 'vettingStatus', e.target.value)} disabled={disabled}>
              {VETTING_STATUSES.map(v => <option key={v} value={v}>{v}</option>)}
            </select>
          </div>
          <div><label style={cu.label}>Clearance granted on</label><input type="date" style={s.loginInput} value={p.clearanceGrantedOn} onChange={e => ed.setSection('personal', 'clearanceGrantedOn', e.target.value)} disabled={disabled} /></div>
          <div><label style={cu.label}>Clearance expires on</label><input type="date" style={s.loginInput} value={p.clearanceExpiresOn} onChange={e => ed.setSection('personal', 'clearanceExpiresOn', e.target.value)} disabled={disabled} /></div>
          <div style={fr.full}><label style={cu.label}>Security notes (HR only)</label><textarea style={{ ...s.loginInput, ...fr.area }} value={p.securityNotes} onChange={e => ed.setSection('personal', 'securityNotes', e.target.value)} disabled={disabled} maxLength={2000} /></div>
        </div>
      </FrCard>
    )}

    {tab === 'consent' && (
      <FrCard title="Consent & declaration" subtitle="Read this statement to the employee and record their agreement.">
        <p style={{ fontSize: 13, color: '#334155', lineHeight: 1.6, background: '#F7F9FC', border: '1px solid #E2E8F0', borderRadius: 8, padding: 12, margin: '0 0 14px' }}>{CONSENT_STATEMENT}</p>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <FrCheck checked={c.dataProcessing} onChange={v => ed.setSection('consent', 'dataProcessing', v)} disabled={disabled}>
            <strong>Required:</strong> I consent to my personal information being collected, stored and processed as described above.
          </FrCheck>
          <FrCheck checked={c.familyContact} onChange={v => ed.setSection('consent', 'familyContact', v)} disabled={disabled}>
            <strong>Required:</strong> I authorise HR to contact the family members / next of kin listed in this record in an emergency.
          </FrCheck>
          {(full || m.hasConditions) && <FrCheck checked={c.medicalDisclosure} onChange={v => ed.setSection('consent', 'medicalDisclosure', v)} disabled={disabled}>
            I consent to the health information I have declared being held by HR for welfare and safety purposes{m.hasConditions ? ' (required — health conditions were declared)' : ''}.
          </FrCheck>}
          {(full || p.vettingStatus !== 'Not started') && <FrCheck checked={c.backgroundVetting} onChange={v => ed.setSection('consent', 'backgroundVetting', v)} disabled={disabled}>
            I consent to background and security vetting where my role requires it{p.vettingStatus !== 'Not started' ? ' (required — a vetting status is set)' : ''}.
          </FrCheck>}
          <FrCheck checked={c.declarationTruthful} onChange={v => ed.setSection('consent', 'declarationTruthful', v)} disabled={disabled}>
            <strong>Required:</strong> I confirm that the information given in this record is true and complete.
          </FrCheck>
        </div>
        <div style={{ ...fr.grid2, marginTop: 16 }}>
          <div>
            <label style={cu.label}>Employee signature (type full name)</label>
            <input style={s.loginInput} placeholder={employeeName} value={c.signedName} onChange={e => ed.setSection('consent', 'signedName', e.target.value)} disabled={disabled} maxLength={200} />
          </div>
          <div>
            <label style={cu.label}>Date of consent</label>
            <input type="date" style={s.loginInput} value={c.consentDate} onChange={e => ed.setSection('consent', 'consentDate', e.target.value)} disabled={disabled} />
          </div>
        </div>
        <p style={fr.hint}>
          Recorded by {recordedBy || auth.currentUser?.email || 'you'} when saved. The exported PDF also has signature lines for a wet-ink copy.
        </p>
      </FrCard>
    )}
    </>
  );
};

// ─── Family & Personal Record Modal ─────────────────────────────────────────
// Opened by the "Background" button. Shows every section (parents / guardian,
// next of kin, marital status, insurance, health, academic, personal, consent).
const FamilyRecordModal = ({ employee, canEdit, onClose, onSave, onExported }) => {
  const [tab, setTab] = useState('parents');
  const [form, setForm] = useState(cloneEmptyFamilyRecord);
  const [existing, setExisting] = useState(null);   // the saved Firestore doc, or null for a new record
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [saving, setSaving] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState('');
  const [showErrors, setShowErrors] = useState(false);
  const [justSaved, setJustSaved] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);

  // Loads any saved record in the background. The form itself is always shown
  // (fields are only locked while this check is running), so a slow or failed
  // read can never leave the modal empty.
  useEffect(() => {
    let alive = true;
    setLoading(true); setLoadError('');
    (async () => {
      try {
        const snap = await Promise.race([
          getDocFromServer(doc(db, FAMILY_COLLECTION, employee.id)),
          new Promise((_, reject) => setTimeout(() => reject(Object.assign(new Error('The request timed out.'), { code: 'timeout' })), 10000)),
        ]);
        if (!alive) return;
        if (snap.exists()) {
          const d = snap.data();
          setExisting(d);
          setForm(mergeFamilyRecord(d));
        } else {
          setForm(prev => prev.consent.consentDate ? prev : ({ ...prev, consent: { ...prev.consent, consentDate: new Date().toISOString().slice(0, 10) } }));
        }
      } catch (err) {
        console.error('Family record load error:', err);
        const extra = err.code === 'permission-denied' ? '\n\n' + await identityReport() : '';
        if (alive) setLoadError((
          err.code === 'permission-denied'
            ? 'Access to saved family records was denied. Make sure the updated Firestore rules (employeeFamilyRecords) are published and that your account has HR access.'
            : err.code === 'timeout'
              ? 'Checking for a saved record timed out — check your connection.'
              : 'Could not check for a saved record: ' + err.message
        ) + extra);
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => { alive = false; };
  }, [employee.id, reloadKey]);

  const tabs = FAMILY_TABS;
  const disabled = saving || !canEdit || loading;
  const onEdit = () => { setJustSaved(false); setError(''); };

  const handleSave = async () => {
    setShowErrors(true); setError(''); setJustSaved(false);
    for (const t of FAMILY_TABS) {
      const msg = validateFamilyTab(t.key, form);
      if (msg) {
        setTab(t.key); setError(msg); return;
      }
    }
    setSaving(true);
    const outcome = await onSave(employee, buildFamilyPayload(form), !existing);
    setSaving(false);
    if (!outcome.success) { setError(outcome.error || 'Could not save this record.'); return; }
    if (outcome.data) { setForm(mergeFamilyRecord(outcome.data)); setExisting(outcome.data); }
    else setExisting(prev => prev || { saved: true });
    setJustSaved(true);
  };

  const handleExport = async () => {
    setExporting(true); setError('');
    try {
      await exportFamilyRecordPdf({ employee, form, preparedBy: auth.currentUser?.email || '' });
      if (onExported) onExported(employee);
    } catch (err) {
      console.error('[FamilyRecord] PDF failed:', err);
      setError('Could not create the PDF. Please try again.');
    } finally {
      setExporting(false);
    }
  };

  const tabInvalid = (key) => showErrors && !!validateFamilyTab(key, form);

  return (
    <div style={ms.overlay} onClick={onClose}>
      <div style={{ ...ms.modal, maxWidth: 780, maxHeight: '94vh' }} onClick={e => e.stopPropagation()}>
        <div style={{ ...ms.header, borderTop: '4px solid #7C3AED', padding: '12px 20px' }}>
          <div style={{ minWidth: 0 }}>
            <h3 style={{ margin: 0, padding: 0, border: 'none', color: '#1A3C5E', fontSize: 17 }}>Background Record</h3>
            <p style={{ margin: '4px 0 0', color: '#5A7A9A', fontSize: 13, lineHeight: 1.4 }}>
              {employeeFullName(employee)} · {employee.employeeCode} · Confidential — HR use only
            </p>
          </div>
          <button type="button" style={{ ...ms.closeBtn, width: 'auto', flexShrink: 0 }} onClick={onClose} title="Close">✕</button>
        </div>

        <div style={{ padding: '8px 20px', borderBottom: '1px solid #E2E8F0', flexShrink: 0 }}>
          <div style={fr.tabs}>
            {tabs.map(t => (
              <button key={t.key} type="button" style={{ ...fr.tab, ...(tab === t.key ? fr.tabOn : {}) }} onClick={() => setTab(t.key)}>
                <span>{t.icon}</span> {t.label}{tabInvalid(t.key) && <span style={fr.badge}>!</span>}
              </button>
            ))}
          </div>
        </div>

        <div style={{ ...ms.body, padding: '16px 20px' }}>
          {loading && <p style={{ ...fr.warn, background: '#EFF6FF', borderColor: '#BFDBFE', color: '#1D4ED8' }}>Checking for an existing record… the fields unlock in a moment.</p>}
          {!loading && loadError && (
            <div style={{ ...fr.warn, background: '#FEF2F2', borderColor: '#FECACA', color: '#991B1B' }}>
              <div style={{ whiteSpace: 'pre-wrap' }}>{loadError}</div>
              <div style={{ marginTop: 6 }}>You can still fill in the form and export a PDF, but it can't be saved until this is resolved.</div>
              <button type="button" style={{ ...fr.add, marginTop: 8 }} onClick={() => setReloadKey(k => k + 1)}>↻ Try again</button>
            </div>
          )}
          {!canEdit && <p style={fr.warn}>You have read-only access — changes can't be saved.</p>}
          {!loading && !loadError && !existing && canEdit && <p style={fr.warn}>No background record exists for this employee yet. Fill in the details, then record the employee's consent on the last tab to save.</p>}

          <FamilySections
            form={form} setForm={setForm} tab={tab} mode="full"
            disabled={disabled} canEdit={canEdit} onEdit={onEdit}
            employeeName={employeeFullName(employee)} recordedBy={existing?.consent?.recordedBy || ''}
          />

          <p style={{ ...fr.hint, marginTop: 6 }}>
            Parents, next of kin and marital status are required; insurance, health, academic and personal-record details are optional. Consent is required to save.
          </p>

          {error && <p style={{ ...s.loginErr, whiteSpace: 'pre-wrap' }}>{error}</p>}
          {justSaved && <p style={fr.ok}>✓ Record saved.</p>}
        </div>

        <div style={{ ...ms.actionBar, borderTop: '1px solid #E2E8F0', borderBottom: 'none', justifyContent: 'flex-end', padding: '10px 20px' }}>
          <button type="button" style={{ ...ms.actionBtn, width: 'auto', background: '#F0F4F8', color: '#5A7A9A' }} onClick={onClose}>Close</button>
          <button type="button" style={{ ...ms.actionBtn, width: 'auto', background: '#EFF6FF', color: '#1D4ED8', opacity: exporting ? 0.6 : 1 }} onClick={handleExport} disabled={exporting}>
            {exporting ? 'Preparing PDF…' : '⬇ Export PDF'}
          </button>
          {canEdit && (
            <button type="button" style={{ ...ms.actionBtn, width: 'auto', background: '#7C3AED', color: '#fff', opacity: (loading || !!loadError || saving) ? 0.55 : 1 }} onClick={handleSave} disabled={loading || !!loadError || saving}>
              {saving ? 'Saving…' : '💾 Save Record'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
};

// ─── Leave Request Modal ─────────────────────────────────────────────────────
const LeaveRequestModal = ({ employees, onClose, onSubmit }) => {
  const [employeeId, setEmployeeId] = useState(employees[0]?.id || '');
  const [type, setType] = useState(LEAVE_TYPES[0]);
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const days = useMemo(() => {
    const d = daysBetween(startDate, endDate);
    return d === null ? 0 : d + 1;
  }, [startDate, endDate]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!employeeId) { setError('Select an employee.'); return; }
    if (!startDate || !endDate || days <= 0) { setError('Pick a valid date range.'); return; }
    setSaving(true); setError('');
    const outcome = await onSubmit({ employeeId, type, startDate, endDate, days, reason });
    setSaving(false);
    if (!outcome.success) setError(outcome.error || 'Could not submit the request.');
    else onClose();
  };

  return (
    <div style={ms.overlay} onClick={onClose}>
      <div style={{ ...ms.modal, maxWidth: 460 }} onClick={e => e.stopPropagation()}>
        <div style={{ ...ms.header, borderTop: '4px solid #7C3AED' }}>
          <div>
            <h3 style={{ margin: 0, color: '#1A3C5E', fontSize: 17 }}>New Leave Request</h3>
            <p style={{ margin: '4px 0 0', color: '#5A7A9A', fontSize: 13 }}>Logged on behalf of the employee for HR review.</p>
          </div>
          <button style={ms.closeBtn} onClick={onClose} title="Close">✕</button>
        </div>
        <form onSubmit={handleSubmit}>
          <div style={ms.body}>
            <label style={cu.label}>Employee</label>
            <select style={cu.select} value={employeeId} onChange={e => setEmployeeId(e.target.value)} disabled={saving}>
              {employees.map(e => <option key={e.id} value={e.id}>{employeeFullName(e)} · {e.employeeCode}</option>)}
            </select>

            <label style={{ ...cu.label, marginTop: 12 }}>Leave type</label>
            <select style={cu.select} value={type} onChange={e => setType(e.target.value)} disabled={saving}>
              {LEAVE_TYPES.map(t => <option key={t} value={t}>{t}</option>)}
            </select>

            <div style={{ display: 'flex', gap: 10, marginTop: 12 }}>
              <div style={{ flex: 1 }}><label style={cu.label}>Start date</label><input type="date" style={s.loginInput} value={startDate} onChange={e => setStartDate(e.target.value)} disabled={saving} /></div>
              <div style={{ flex: 1 }}><label style={cu.label}>End date</label><input type="date" style={s.loginInput} value={endDate} onChange={e => setEndDate(e.target.value)} disabled={saving} /></div>
            </div>
            <p style={{ fontSize: 12, color: '#5A7A9A', margin: '8px 0 0' }}>{days > 0 ? `${days} day(s) requested` : ''}</p>

            <label style={{ ...cu.label, marginTop: 12 }}>Reason (optional)</label>
            <textarea style={{ ...s.loginInput, minHeight: 70, resize: 'vertical' }} value={reason} onChange={e => setReason(e.target.value)} disabled={saving} />

            {error && <p style={s.loginErr}>{error}</p>}
          </div>
          <div style={{ ...ms.actionBar, borderTop: '1px solid #E2E8F0', borderBottom: 'none', justifyContent: 'flex-end' }}>
            <button type="button" style={{ ...ms.actionBtn, background: '#F0F4F8', color: '#5A7A9A' }} onClick={onClose}>Cancel</button>
            <button type="submit" style={{ ...ms.actionBtn, background: '#7C3AED', color: '#fff' }} disabled={saving}>{saving ? 'Submitting…' : 'Submit Request'}</button>
          </div>
        </form>
      </div>
    </div>
  );
};

// ─── Payslip Modal ────────────────────────────────────────────────────────────
const PayslipModal = ({ payslip, onClose }) => {
  const basic = Number(payslip.grossPay) || 0;
  const allowances = Number(payslip.allowances) || 0;
  return (
    <div style={ms.overlay} onClick={onClose}>
      <div style={{ ...ms.modal, maxWidth: 480 }} onClick={e => e.stopPropagation()}>
        <div style={{ ...ms.header, borderTop: '4px solid #059669' }}>
          <div>
            <h3 style={{ margin: 0, color: '#1A3C5E', fontSize: 17 }}>Digital Pay Slip</h3>
            <p style={{ margin: '4px 0 0', color: '#5A7A9A', fontSize: 13 }}>{payslip.employeeName} · {payslip.period}</p>
          </div>
          <button style={ms.closeBtn} onClick={onClose} title="Close">✕</button>
        </div>
        <div style={ms.body}>
          <div style={cu.credRow}><span style={cu.credLabel}>Job Grade</span><span style={cu.credVal}>{payslip.jobGradeCode}</span></div>
          <div style={cu.credRow}><span style={cu.credLabel}>Basic Salary</span><span style={cu.credVal}>{fmtMoney(basic)}</span></div>
          {allowances > 0 && <div style={cu.credRow}><span style={cu.credLabel}>Cash Allowances (taxable)</span><span style={cu.credVal}>{fmtMoney(allowances)}</span></div>}
          <div style={cu.credRow}><span style={cu.credLabel}>Gross Pay (PAYE &amp; NSSF base)</span><span style={cu.credVal}>{fmtMoney(basic + allowances)}</span></div>
          <div style={cu.credRow}><span style={cu.credLabel}>PAYE Tax</span><span style={{ ...cu.credVal, color: '#B91C1C' }}>-{fmtMoney(payslip.taxAmount)}</span></div>
          <div style={cu.credRow}><span style={cu.credLabel}>NSSF (Employee, 5%)</span><span style={{ ...cu.credVal, color: '#B91C1C' }}>-{fmtMoney(payslip.otherDeductions)}</span></div>
          <div style={{ ...cu.credRow, borderBottom: 'none', paddingTop: 14 }}>
            <span style={cu.credLabel}>Net Pay</span>
            <span style={{ fontSize: 22, fontWeight: 800, color: '#059669' }}>{fmtMoney(payslip.netPay)}</span>
          </div>
          <div style={{ ...cu.credRow, marginTop: 10 }}><span style={cu.credLabel}>Paid to</span><span style={cu.credVal}>{payslip.bankName || HFB_BANK_NAME}</span></div>
          <div style={cu.credRow}><span style={cu.credLabel}>Account name</span><span style={cu.credVal}>{payslip.bankAccountName || payslip.employeeName}</span></div>
          <div style={cu.credRow}><span style={cu.credLabel}>Account number</span><span style={{ ...cu.credVal, color: payslip.bankAccountNumber ? undefined : '#B45309' }}>{payslip.bankAccountNumber || 'Not on file - add it to the employee record'}</span></div>
          <p style={{ fontSize: 11.5, color: '#7A8A9A', marginTop: 6 }}>Employer NSSF (10%, paid by the company on top): {fmtMoney(payslip.nssfCompany)}</p>
          <p style={{ fontSize: 11, color: '#9AAAB8', marginTop: 8 }}>Generated {fmtDateTime(payslip.generatedAt)} by {payslip.generatedBy}</p>
        </div>
        <div style={{ ...ms.actionBar, borderTop: '1px solid #E2E8F0', borderBottom: 'none', justifyContent: 'flex-end' }}>
          <button style={{ ...ms.actionBtn, background: '#F0F4F8', color: '#5A7A9A' }} onClick={onClose}>Close</button>
          <button style={{ ...ms.actionBtn, background: '#059669', color: '#fff' }} onClick={() => downloadPayslipPdf(payslip).catch(err => alert('Could not build the pay slip PDF: ' + err.message))}>⬇ Download PDF</button>
        </div>
      </div>
    </div>
  );
};

// ─── Performance Review Modal ────────────────────────────────────────────────
const PerformanceReviewModal = ({ employees, onClose, onSubmit }) => {
  const [employeeId, setEmployeeId] = useState(employees[0]?.id || '');
  const [period, setPeriod] = useState(new Date().toISOString().slice(0, 7));
  const [scores, setScores] = useState(() => PERFORMANCE_CRITERIA.reduce((a, c) => { a[c.key] = 3; return a; }, {}));
  const [comments, setComments] = useState('');
  const [recommendation, setRecommendation] = useState('None');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const overall = useMemo(() => {
    const vals = Object.values(scores);
    return vals.length ? (vals.reduce((a, b) => a + Number(b), 0) / vals.length) : 0;
  }, [scores]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!employeeId) { setError('Select an employee.'); return; }
    setSaving(true); setError('');
    const outcome = await onSubmit({ employeeId, period, scores, overallScore: overall, comments, recommendation });
    setSaving(false);
    if (!outcome.success) setError(outcome.error || 'Could not save this review.');
    else onClose();
  };

  return (
    <div style={ms.overlay} onClick={onClose}>
      <div style={{ ...ms.modal, maxWidth: 560 }} onClick={e => e.stopPropagation()}>
        <div style={{ ...ms.header, borderTop: '4px solid #7C3AED' }}>
          <div>
            <h3 style={{ margin: 0, color: '#1A3C5E', fontSize: 17 }}>New Performance Review</h3>
            <p style={{ margin: '4px 0 0', color: '#5A7A9A', fontSize: 13 }}>Score matrix drives the promote / demote recommendation.</p>
          </div>
          <button style={ms.closeBtn} onClick={onClose} title="Close">✕</button>
        </div>
        <form onSubmit={handleSubmit}>
          <div style={ms.body}>
            <div style={{ display: 'flex', gap: 10 }}>
              <div style={{ flex: 2 }}>
                <label style={cu.label}>Employee</label>
                <select style={cu.select} value={employeeId} onChange={e => setEmployeeId(e.target.value)} disabled={saving}>
                  {employees.map(e => <option key={e.id} value={e.id}>{employeeFullName(e)} · {e.employeeCode}</option>)}
                </select>
              </div>
              <div style={{ flex: 1 }}>
                <label style={cu.label}>Period</label>
                <input type="month" style={s.loginInput} value={period} onChange={e => setPeriod(e.target.value)} disabled={saving} />
              </div>
            </div>

            <h4 style={{ fontSize: 12.5, fontWeight: 700, color: '#7A8A9A', textTransform: 'uppercase', letterSpacing: 0.4, margin: '18px 0 8px' }}>Score Matrix (1 – 5)</h4>
            {PERFORMANCE_CRITERIA.map(c => (
              <div key={c.key} style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 8 }}>
                <span style={{ flex: 1, fontSize: 13, color: '#1A3C5E' }}>{c.label}</span>
                <input type="range" min="1" max="5" step="1" value={scores[c.key]} onChange={e => setScores(prev => ({ ...prev, [c.key]: Number(e.target.value) }))} disabled={saving} style={{ flex: 2 }} />
                <span style={{ width: 20, textAlign: 'center', fontWeight: 700, color: '#7C3AED' }}>{scores[c.key]}</span>
              </div>
            ))}
            <p style={{ fontSize: 13, fontWeight: 700, color: '#1A3C5E', margin: '10px 0 0' }}>Overall score: {overall.toFixed(1)} / 5</p>

            <label style={{ ...cu.label, marginTop: 14 }}>Comments</label>
            <textarea style={{ ...s.loginInput, minHeight: 70, resize: 'vertical' }} value={comments} onChange={e => setComments(e.target.value)} disabled={saving} />

            <label style={{ ...cu.label, marginTop: 12 }}>Recommendation</label>
            <select style={cu.select} value={recommendation} onChange={e => setRecommendation(e.target.value)} disabled={saving}>
              {RECOMMENDATIONS.map(r => <option key={r} value={r}>{r}</option>)}
            </select>

            {error && <p style={s.loginErr}>{error}</p>}
          </div>
          <div style={{ ...ms.actionBar, borderTop: '1px solid #E2E8F0', borderBottom: 'none', justifyContent: 'flex-end' }}>
            <button type="button" style={{ ...ms.actionBtn, background: '#F0F4F8', color: '#5A7A9A' }} onClick={onClose}>Cancel</button>
            <button type="submit" style={{ ...ms.actionBtn, background: '#7C3AED', color: '#fff' }} disabled={saving}>{saving ? 'Saving…' : '💾 Save Review'}</button>
          </div>
        </form>
      </div>
    </div>
  );
};

// ═══════════════════════════════════════════════════════════════════════════
// ─── Main Component ───────────────────────────────────────────────────────
// ═══════════════════════════════════════════════════════════════════════════
const HrManager = () => {
  const [user, setUser] = useState(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [loggingOut, setLoggingOut] = useState(false);

  const [profile, setProfile] = useState(null);       // teamUsers/{uid}
  const [profileLoaded, setProfileLoaded] = useState(false);

  const [activeTab, setActiveTab] = useState('dashboard');

  // Employees
  const [employees, setEmployees] = useState([]);
  const [loadingEmployees, setLoadingEmployees] = useState(true);
  const [employeesError, setEmployeesError] = useState(null);
  const [empSearch, setEmpSearch] = useState('');
  const [empDeptFilter, setEmpDeptFilter] = useState('All');
  const [showEmployeeForm, setShowEmployeeForm] = useState(false);
  const [editingEmployee, setEditingEmployee] = useState(null);
  const [profileTarget, setProfileTarget] = useState(null);
  const [idCardTarget, setIdCardTarget] = useState(null);
  const [businessCardTarget, setBusinessCardTarget] = useState(null);
  const [familyTarget, setFamilyTarget] = useState(null);
  // Approved hires (Admin.jsx → HR). hireDraft = the hire currently being onboarded in the employee form.
  const [hires, setHires] = useState([]);
  const [loadingHires, setLoadingHires] = useState(true);
  const [hiresError, setHiresError] = useState(null);
  const [placements, setPlacements] = useState([]); // internship placement letters issued by Admin (download-only for HR)
  const [letters, setLetters] = useState([]);   // appointment letters issued by Admin (download-only for HR)
  const [hireDraft, setHireDraft] = useState(null);
  const [busyEmployeeId, setBusyEmployeeId] = useState(null);

  // Attendance (read-only, for the profile modal)
  const [attendanceRows, setAttendanceRows] = useState([]);
  const [loadingAttendance, setLoadingAttendance] = useState(false);

  // Contracts
  const [contractFilter, setContractFilter] = useState('All');
  const [contractAction, setContractAction] = useState(null); // { employee, action }

  // Leave
  const [leaveRequests, setLeaveRequests] = useState([]);
  const [loadingLeave, setLoadingLeave] = useState(true);
  const [leaveError, setLeaveError] = useState(null);
  const [leaveTab, setLeaveTab] = useState('pending');
  const [showLeaveForm, setShowLeaveForm] = useState(false);
  const [busyLeaveId, setBusyLeaveId] = useState(null);

  // Payroll
  const [payslips, setPayslips] = useState([]);
  const [loadingPayslips, setLoadingPayslips] = useState(true);
  const [payslipsError, setPayslipsError] = useState(null);
  const [payrollPeriod, setPayrollPeriod] = useState(new Date().toISOString().slice(0, 7));
  const [runningPayroll, setRunningPayroll] = useState(false);
  const [payslipTarget, setPayslipTarget] = useState(null);

  // Performance
  const [reviews, setReviews] = useState([]);
  const [loadingReviews, setLoadingReviews] = useState(true);
  const [reviewsError, setReviewsError] = useState(null);
  const [showReviewForm, setShowReviewForm] = useState(false);
  const [busyReviewId, setBusyReviewId] = useState(null);

  // Idle session
  const [idleWarning, setIdleWarning] = useState(false);
  const lastActivityRef = useRef(Date.now());

  const isCeo = !!user && user.email?.toLowerCase() === CEO_EMAIL;
  const hrPerms = profile?.permissions?.hr || {};
  const isHrStaff = !!profile && profile.status !== 'suspended' && (profile.department === 'HR' || Object.values(hrPerms).some(Boolean));
  const isAuthorized = isCeo || isHrStaff;
  const canWrite = isCeo || !!hrPerms.write || profile?.department === 'HR';
  const canEdit = isCeo || !!hrPerms.edit || profile?.department === 'HR';
  const canDelete = isCeo || !!hrPerms.delete;
  const canApprove = isCeo || !!hrPerms.approve || profile?.department === 'HR';

  // ── Auth listener ──────────────────────────────────────────────────────
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (u) => { setUser(u); setAuthLoading(false); });
    return unsub;
  }, []);

  // ── HR profile listener (provisioned by CEO Control Center) ───────────
  useEffect(() => {
    if (!user) { setProfile(null); setProfileLoaded(true); return; }
    setProfileLoaded(false);
    const unsub = onSnapshot(
      doc(db, 'teamUsers', user.uid),
      (snap) => { setProfile(snap.exists() ? snap.data() : null); setProfileLoaded(true); },
      () => { setProfile(null); setProfileLoaded(true); }
    );
    return unsub;
  }, [user]);

  // ── Employees listener ─────────────────────────────────────────────────
  useEffect(() => {
    if (!isAuthorized) { setEmployees([]); return; }
    setLoadingEmployees(true);
    const unsub = onSnapshot(
      collection(db, 'employees'),
      (snap) => { setEmployeesError(null); setEmployees(snap.docs.map(d => ({ id: d.id, ...d.data() }))); setLoadingEmployees(false); },
      (err) => {
        console.error('employees listen error:', err);
        setEmployeesError(err.code === 'permission-denied' ? 'Permission denied reading employee records.' : 'Could not load employees: ' + err.message);
        setLoadingEmployees(false);
      }
    );
    return unsub;
  }, [isAuthorized]);

  // ── Leave requests listener ────────────────────────────────────────────
  useEffect(() => {
    if (!isAuthorized) { setLeaveRequests([]); return; }
    setLoadingLeave(true);
    const unsub = onSnapshot(
      query(collection(db, 'leaveRequests'), orderBy('requestedAt', 'desc'), limit(300)),
      (snap) => { setLeaveError(null); setLeaveRequests(snap.docs.map(d => ({ id: d.id, ...d.data() }))); setLoadingLeave(false); },
      (err) => {
        console.error('leaveRequests listen error:', err);
        setLeaveError(err.code === 'permission-denied' ? 'Permission denied reading leave requests.' : 'Could not load leave requests: ' + err.message);
        setLoadingLeave(false);
      }
    );
    return unsub;
  }, [isAuthorized]);

  // ── Payslips listener ──────────────────────────────────────────────────
  useEffect(() => {
    if (!isAuthorized) { setPayslips([]); return; }
    setLoadingPayslips(true);
    const unsub = onSnapshot(
      query(collection(db, 'payslips'), orderBy('generatedAt', 'desc'), limit(300)),
      (snap) => { setPayslipsError(null); setPayslips(snap.docs.map(d => ({ id: d.id, ...d.data() }))); setLoadingPayslips(false); },
      (err) => {
        console.error('payslips listen error:', err);
        setPayslipsError(err.code === 'permission-denied' ? 'Permission denied reading pay slips.' : 'Could not load pay slips: ' + err.message);
        setLoadingPayslips(false);
      }
    );
    return unsub;
  }, [isAuthorized]);

  // ── Performance reviews listener ───────────────────────────────────────
  useEffect(() => {
    if (!isAuthorized) { setReviews([]); return; }
    setLoadingReviews(true);
    const unsub = onSnapshot(
      query(collection(db, 'performanceReviews'), orderBy('reviewedAt', 'desc'), limit(300)),
      (snap) => { setReviewsError(null); setReviews(snap.docs.map(d => ({ id: d.id, ...d.data() }))); setLoadingReviews(false); },
      (err) => {
        console.error('performanceReviews listen error:', err);
        setReviewsError(err.code === 'permission-denied' ? 'Permission denied reading performance reviews.' : 'Could not load reviews: ' + err.message);
        setLoadingReviews(false);
      }
    );
    return unsub;
  }, [isAuthorized]);

  // ── Attendance for the open profile (read-only, written elsewhere) ─────
  useEffect(() => {
    if (!profileTarget) { setAttendanceRows([]); return; }
    setLoadingAttendance(true);
    const unsub = onSnapshot(
      query(collection(db, 'attendance'), where('employeeId', '==', profileTarget.id), orderBy('date', 'desc'), limit(10)),
      (snap) => { setAttendanceRows(snap.docs.map(d => ({ id: d.id, ...d.data() }))); setLoadingAttendance(false); },
      (err) => { console.warn('attendance listen error (non-fatal):', err.message); setAttendanceRows([]); setLoadingAttendance(false); }
    );
    return unsub;
  }, [profileTarget]);

  // ── Idle auto sign-out ─────────────────────────────────────────────────
  useEffect(() => {
    if (!isAuthorized) return;
    const bump = () => { lastActivityRef.current = Date.now(); if (idleWarning) setIdleWarning(false); };
    ['mousemove', 'keydown', 'click', 'scroll'].forEach(evt => window.addEventListener(evt, bump));
    const interval = setInterval(() => {
      const idleFor = Date.now() - lastActivityRef.current;
      if (idleFor >= IDLE_LIMIT_MS) signOut(auth).catch(() => {});
      else if (idleFor >= IDLE_WARN_MS) setIdleWarning(true);
    }, 30000);
    return () => {
      ['mousemove', 'keydown', 'click', 'scroll'].forEach(evt => window.removeEventListener(evt, bump));
      clearInterval(interval);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAuthorized]);

  const handleLogout = useCallback(async () => {
    const confirmed = window.confirm('Sign out of the HR Control Center?');
    if (!confirmed) return;
    setLoggingOut(true);
    try {
      setEmployees([]); setLeaveRequests([]); setPayslips([]); setReviews([]);
      await signOut(auth);
    } catch (err) {
      alert('Sign out failed: ' + err.message);
    } finally {
      setLoggingOut(false);
    }
  }, []);

  // ── New-hire queue listener (hiringApprovals, written by Admin.jsx) ──────
  useEffect(() => {
    if (!isAuthorized) { setHires([]); return; }
    setLoadingHires(true);
    const unsub = onSnapshot(
      collection(db, HIRING_COLLECTION),
      (snap) => {
        setHiresError(null);
        setHires(snap.docs.map(d => ({ id: d.id, ...d.data() }))
          .sort((a, b) => (b.approvedAt?.toMillis?.() || 0) - (a.approvedAt?.toMillis?.() || 0)));
        setLoadingHires(false);
      },
      (err) => {
        console.error('hiringApprovals listen error:', err);
        setHiresError(err.code === 'permission-denied' ? 'Permission denied reading new hires — publish the updated firestore.rules.' : 'Could not load new hires: ' + err.message);
        setLoadingHires(false);
      }
    );
    return unsub;
  }, [isAuthorized]);

  // ── Appointment letters issued by Admin.jsx (read-only here) ──────────────
  useEffect(() => {
    if (!isAuthorized) { setLetters([]); return undefined; }
    const unsub = onSnapshot(
      collection(db, LETTER_COLLECTION),
      (snap) => setLetters(snap.docs.map(d => ({ id: d.id, ...d.data() }))),
      (err) => console.warn('appointmentLetters listen error:', err.code === 'permission-denied' ? 'permission denied — publish the updated firestore.rules.' : err.message)
    );
    return unsub;
  }, [isAuthorized]);

  // ── Internship placement letters issued by Admin.jsx (read-only here) ───────
  useEffect(() => {
    if (!isAuthorized) { setPlacements([]); return undefined; }
    const unsub = onSnapshot(
      collection(db, PLACEMENT_COLLECTION),
      (snap) => setPlacements(snap.docs.map(d => ({ id: d.id, ...d.data() }))),
      (err) => console.warn('placementLetters listen error:', err.code === 'permission-denied' ? 'permission denied — publish the updated firestore.rules.' : err.message)
    );
    return unsub;
  }, [isAuthorized]);

  const placementIndex = useMemo(() => {
    const byApp = {}, byEmail = {};
    placements.forEach(l => {
      if (l.applicationId) byApp[l.applicationId] = l;
      if (l.email) byEmail[String(l.email).trim().toLowerCase()] = l;
    });
    return { byApp, byEmail };
  }, [placements]);
  const findPlacement = useCallback((emp) => {
    if (!emp) return null;
    return (emp.applicationId && placementIndex.byApp[emp.applicationId])
      || placementIndex.byEmail[String(emp.email || '').trim().toLowerCase()] || null;
  }, [placementIndex]);

  // An employee's letter: matched by the application it was hired from, falling back to email.
  const letterIndex = useMemo(() => {
    const byApp = {}, byEmail = {};
    letters.forEach(l => {
      if (l.applicationId) byApp[l.applicationId] = l;
      if (l.email) byEmail[String(l.email).trim().toLowerCase()] = l;
    });
    return { byApp, byEmail };
  }, [letters]);
  const findLetter = useCallback((emp) => {
    if (!emp) return null;
    return (emp.applicationId && letterIndex.byApp[emp.applicationId])
      || letterIndex.byEmail[String(emp.email || '').trim().toLowerCase()] || null;
  }, [letterIndex]);
  const handleDownloadLetter = useCallback(async (emp) => {
    const letter = findLetter(emp);
    if (!letter) {
      alert('No appointment letter has been issued for this employee yet.\n\nThe CEO/Admin creates it after the in-person interview and emails it to the applicant. Once issued, you can download it here.');
      return;
    }
    try { await downloadAppointmentLetter(letter); }
    catch (err) { alert('Could not build the letter PDF: ' + err.message); }
  }, [findLetter]);

  // Contract of Employment: built from the employee record as a PDF (same style as the appointment letter).
  const handleDownloadContract = useCallback(async (emp) => {
    try { await downloadEmploymentContract(emp); }
    catch (err) { alert('Could not build the contract PDF: ' + err.message); }
  }, []);

  // Independent Service and Task Execution Agreement (PDF). Fee figures come from gradeBreakdown() and
  // the end date from contractEnd or start + SERVICE_TERM_MONTHS, so they match the salary structure.
  const handleDownloadServiceAgreement = useCallback(async (emp) => {
    try {
      const start = toDateObj(emp.contractStart || emp.hireDate);
      const computedEnd = start ? new Date(start.getFullYear(), start.getMonth() + SERVICE_TERM_MONTHS, start.getDate()) : null;
      await downloadServiceAgreement(emp, {
        figures: gradeBreakdown(gradeByCode(emp.jobGradeCode)),
        endDate: emp.contractEnd || (computedEnd ? computedEnd.toISOString().slice(0, 10) : null),
      });
    } catch (err) { alert('Could not build the service agreement PDF: ' + err.message); }
  }, []);

  // Placement letter: the issued PDF (identical to the emailed one) when Admin has created it;
  // otherwise falls back to the HR-generated printable version so nothing is blocked.
  const handleDownloadPlacement = useCallback(async (emp) => {
    const letter = findPlacement(emp);
    if (!letter) { openPrintWindow(`Internship Placement Letter — ${employeeFullName(emp)}`, buildInternshipPlacementLetterHtml(emp)); return; }
    try { await downloadPlacementLetter(letter); }
    catch (err) { alert('Could not build the letter PDF: ' + err.message); }
  }, [findPlacement]);

  // This period's slips with the HFB account resolved (snapshot, else the employee's current account).
  const periodSlips = useMemo(
    () => payslips.filter(p => p.period === payrollPeriod).map(p => slipWithBank(p, employees)),
    [payslips, employees, payrollPeriod]
  );

  // Payroll team summary, computed live from the employee records and their job grade (no manual entry).
  const payrollTeamTable = useMemo(() => {
    const [py, pm] = payrollPeriod.split('-').map(Number);
    const periodEnd = new Date(py, pm, 0, 23, 59, 59);
    const onPayroll = employees.filter(e => isOnPayrollFor(e, periodEnd));
    const graded = onPayroll.filter(e => gradeByCode(e.jobGradeCode));
    const rows = PAYROLL_TEAM_ROWS.map(r => {
      const bd = payrollBreakdown(gradeByCode(r.grade));
      const staff = graded.filter(e => e.jobGradeCode === r.grade && (!r.match || r.match(e))).length;
      return { ...r, staff, gross: bd.gross, paye: bd.payeTax, nssf: bd.nssfEmployee, net: bd.netSalary, totalPaye: staff * bd.payeTax, totalGross: staff * bd.gross, totalNssf: staff * bd.nssfEmployee, totalNet: staff * bd.netSalary };
    });
    const sum = (f) => rows.reduce((t, r) => t + f(r), 0);
    return {
      rows, ungraded: onPayroll.length - graded.length,
      totals: { staff: sum(r => r.staff), gross: sum(r => r.totalGross), paye: sum(r => r.totalPaye), nssf: sum(r => r.totalNssf), net: sum(r => r.totalNet) },
    };
  }, [employees, payrollPeriod]);

  const logAudit = useCallback(async (action, target, details = '') => {
    try {
      await addDoc(collection(db, 'auditLogs'), {
        actorEmail: auth.currentUser?.email || 'unknown',
        actorUid: auth.currentUser?.uid || 'unknown',
        action, target, details,
        timestamp: serverTimestamp(),
      });
    } catch (err) {
      console.error('Audit log write failed:', err);
    }
  }, []);

  // ── Employee CRUD ──────────────────────────────────────────────────────
  const handleSaveEmployee = useCallback(async (form, photoDataUrl, isEdit, familyPayload = null, approval = null) => {
    try {
      familyPayload = familyPayload ? stripUndefined(familyPayload) : null;
      const name = `${form.firstName.trim()} ${form.lastName.trim()}`.trim();
      if (isEdit) {
        const before = employees.find(e => e.id === form.id);
        const gradeChanged = before && before.jobGradeCode !== form.jobGradeCode;
        const historyAdd = gradeChanged
          ? [{ date: new Date().toISOString().slice(0, 10), event: 'Job grade updated', note: `${before.jobGradeCode} → ${form.jobGradeCode}` }]
          : [];
        const empPatch = {
          firstName: form.firstName.trim(), lastName: form.lastName.trim(), email: form.email.trim(),
          phone: form.phone, gender: form.gender, dob: form.dob, department: form.department,
          position: form.position, jobGradeCode: form.jobGradeCode,
          engagementType: form.engagementType || ENGAGEMENT_TYPES[0], contractType: form.contractType,
          hireDate: form.hireDate, contractStart: form.contractStart, contractEnd: form.contractEnd || null,
          placeOfWork: form.placeOfWork, bankAccountNumber: form.bankAccountNumber || '',
          bankName: HFB_BANK_NAME, bankAccountName: form.bankAccountName || '',
          specialConditions: form.specialConditions || '',
          origin: form.origin, reportsTo: form.reportsTo,
          ...internFieldsFromForm(form),
          ...(historyAdd.length ? { employmentHistory: [...(before.employmentHistory || []), ...historyAdd] } : {}),
        };
        if (familyPayload) {
          // Profile changes + background record are saved in ONE atomic batch.
          const email = auth.currentUser?.email;
          if (!email) return { success: false, error: 'You are not signed in. Please sign in again.' };
          const famRef = doc(db, FAMILY_COLLECTION, form.id);
          const famSnap = await getDoc(famRef);
          const famData = {
            ...familyPayload,
            consent: { ...familyPayload.consent, recordedBy: email },
            employeeId: form.id, employeeName: name, employeeCode: before?.employeeCode || form.employeeCode || '',
            updatedAt: serverTimestamp(), updatedBy: email,
          };
          const batch = writeBatch(db);
          batch.update(doc(db, 'employees', form.id), stripUndefined(empPatch));
          if (famSnap.exists()) batch.update(famRef, famData);
          else batch.set(famRef, { ...famData, createdAt: serverTimestamp(), createdBy: email });
          await withTimeout(batch.commit());
          await logAudit(famSnap.exists() ? 'Updated background record' : 'Created background record', name);
        } else {
          await updateDoc(doc(db, 'employees', form.id), stripUndefined(empPatch));
        }
        if (photoDataUrl) savePhotoLocal(form.id, photoDataUrl);
        await logAudit('Updated employee profile', name);
      } else {
        const employeeCode = generateEmployeeCode();
        const ref = doc(collection(db, 'employees'));
        const employeeData = {
          employeeCode, firstName: form.firstName.trim(), lastName: form.lastName.trim(), email: form.email.trim(),
          phone: form.phone, gender: form.gender, dob: form.dob, department: form.department, position: form.position,
          jobGradeCode: form.jobGradeCode, engagementType: form.engagementType || ENGAGEMENT_TYPES[0],
          contractType: form.contractType, hireDate: form.hireDate,
          contractStart: form.contractStart || form.hireDate, contractEnd: form.contractEnd || null,
          placeOfWork: form.placeOfWork, bankAccountNumber: form.bankAccountNumber || '',
          bankName: HFB_BANK_NAME, bankAccountName: form.bankAccountName || '',
          specialConditions: form.specialConditions || '',
          origin: form.origin, reportsTo: form.reportsTo,
          ...internFieldsFromForm(form),
          contractStatus: 'active', status: 'active',
          leaveBalance: { ...DEFAULT_LEAVE_BALANCES }, leaveUsed: { Annual: 0, Sick: 0, Compassionate: 0 },
          employmentHistory: [{ date: form.hireDate, event: isInternContract(form.contractType) ? 'Internship started' : 'Hired', note: `${form.position || form.department} · ${isInternContract(form.contractType) ? 'Learning-Based Internship' : form.jobGradeCode}` }],
          createdAt: serverTimestamp(), createdBy: auth.currentUser?.email || 'unknown',
        };
        if (approval) { employeeData.applicationId = approval.applicationId; employeeData.hiringApprovalId = approval.id; }
        if (familyPayload || approval) {
          // Profile + family record are written as ONE atomic batch, so a new
          // employee can never exist half-captured. (The Firestore rule for the
          // family record uses existsAfter() to accept this batch.)
          const email = auth.currentUser?.email || 'unknown';
          const batch = writeBatch(db);
          batch.set(ref, stripUndefined(employeeData));
          if (familyPayload) batch.set(doc(db, FAMILY_COLLECTION, ref.id), {
            ...familyPayload,
            consent: { ...familyPayload.consent, recordedBy: email },
            employeeId: ref.id, employeeName: name, employeeCode,
            updatedAt: serverTimestamp(), updatedBy: email,
            createdAt: serverTimestamp(), createdBy: email,
          });
          // Onboarding an approved hire: hand the pipeline on to the CEO in the same commit,
          // so an employee can never exist without the hire moving to "awaiting account".
          if (approval) {
            batch.update(doc(db, HIRING_COLLECTION, approval.id), {
              stage: HIRING_STAGES.AWAITING_ACCOUNT,
              employeeId: ref.id, employeeCode,
              hrCompletedAt: serverTimestamp(), hrCompletedBy: email,
            });
          }
          await withTimeout(batch.commit());
        } else {
          await setDoc(ref, stripUndefined(employeeData));
        }
        if (photoDataUrl) savePhotoLocal(ref.id, photoDataUrl);
        await logAudit('Created employee profile', name, employeeCode);
        if (familyPayload) await logAudit('Created background record', name);
        if (approval) await logAudit('Onboarded approved hire', name, `application ${approval.applicationId} → awaiting CEO account`);
      }
      return { success: true };
    } catch (err) {
      console.error('Save employee error:', err);
      // DIAGNOSTIC: a permission-denied from a batch doesn't say WHICH write was refused, so
      // report who Firestore thinks you are and whether a plain employees write is allowed.
      if (err?.code === 'permission-denied' && !isEdit) {
        const detail = await diagnosePermissionDenied(familyPayload);
        return { success: false, error: `${err.message}\n\n${detail}` };
      }
      return { success: false, error: err.message };
    }
  }, [employees, logAudit]);

  const startOnboarding = useCallback((hire) => {
    setEditingEmployee(null);
    // If Admin already issued the appointment letter, start from its terms (position, grade, start date,
    // reporting line, place of work…) so the employee record matches the letter the hire received.
    const issued = letterIndex.byApp[hire.applicationId || hire.id] || null;
    const issuedPlacement = placementIndex.byApp[hire.applicationId || hire.id] || null;
    setHireDraft({
      approval: hire,
      employee: { ...buildEmployeeDraft(hire), ...letterToEmployeeDraft(issued), ...placementLetterToEmployeeDraft(issuedPlacement) },
      background: buildBackgroundDraft(hire),
    });
    setShowEmployeeForm(true);
  }, [letterIndex, placementIndex]);

  const handleDeleteEmployee = useCallback(async (employee) => {
    const confirmed = window.confirm(`Permanently delete ${employeeFullName(employee)}'s profile? This cannot be undone.`);
    if (!confirmed) return;
    setBusyEmployeeId(employee.id);
    try {
      await deleteDoc(doc(db, 'employees', employee.id));
      removePhotoLocal(employee.id);
      // Don't leave an orphaned confidential family/medical record behind.
      try { await deleteDoc(doc(db, FAMILY_COLLECTION, employee.id)); }
      catch (err) { console.warn('Could not remove family record for deleted employee:', err); }
      await logAudit('Deleted employee profile', employeeFullName(employee));
    } catch (err) {
      alert('Delete failed: ' + err.message);
    } finally {
      setBusyEmployeeId(null);
    }
  }, [logAudit]);

  // ── Family & Personal Record (employeeFamilyRecords/{employeeId}) ───────
  // The audit log only records WHO touched WHICH employee's record — never
  // its contents.
  const handleSaveFamilyRecord = useCallback(async (employee, payload) => {
    const ref = doc(db, FAMILY_COLLECTION, employee.id);
    try {
      const email = auth.currentUser?.email;
      if (!email) return { success: false, error: 'You are not signed in. Please sign in again.' };
      // Decide create vs update from the server, not from modal state, so the
      // write always matches what the Firestore rules expect.
      const clean = stripUndefined(payload);
      const snap = await withTimeout(getDoc(ref));
      const isNew = !snap.exists();
      const data = {
        ...clean,
        consent: { ...clean.consent, recordedBy: email },
        employeeId: employee.id,
        employeeName: employeeFullName(employee),
        employeeCode: employee.employeeCode || '',
        updatedAt: serverTimestamp(), updatedBy: email,
      };
      if (isNew) await withTimeout(setDoc(ref, { ...data, createdAt: serverTimestamp(), createdBy: email }));
      else await withTimeout(updateDoc(ref, data));
      // Read it back from the SERVER so the form shows what is really stored (and proves the write landed).
      const saved = await withTimeout(getDocFromServer(ref));
      if (!saved.exists()) throw Object.assign(new Error('The record was not found after saving.'), { code: 'not-saved' });
      await logAudit(isNew ? 'Created background record' : 'Updated background record', employeeFullName(employee));
      return { success: true, data: saved.data() };
    } catch (err) {
      console.error('Save background record error:', err.code, err);
      if (err.code === 'permission-denied') {
        return {
          success: false,
          error: 'Firestore refused this write (permission-denied). Publish the updated firestore.rules, and make sure your account has HR access.\n\n' + await identityReport(),
        };
      }
      return { success: false, error: err.code === 'timeout' ? err.message : `Could not save (${err.code || 'error'}): ${err.message}` };
    }
  }, [logAudit]);

  // ── Contract lifecycle actions ─────────────────────────────────────────
  const handleContractAction = useCallback(async ({ action, effectiveDate, newEndDate, reason }) => {
    const employee = contractAction?.employee;
    if (!employee) return { success: false, error: 'No employee selected.' };
    try {
      const eventLabel = { renew: 'Contract Renewed', terminate: 'Contract Terminated', resign: 'Resigned' }[action];
      const statusValue = { renew: 'active', terminate: 'terminated', resign: 'resigned' }[action];
      const patch = {
        contractStatus: statusValue,
        employmentHistory: [
          ...(employee.employmentHistory || []),
          { date: effectiveDate, event: eventLabel, note: action === 'renew' ? `New end date: ${fmtDate(newEndDate)}` : reason },
        ],
      };
      if (action === 'renew') { patch.contractEnd = newEndDate; }
      if (action === 'terminate' || action === 'resign') { patch.status = 'inactive'; }
      await updateDoc(doc(db, 'employees', employee.id), patch);
      await logAudit(eventLabel, employeeFullName(employee), reason || `Effective ${fmtDate(effectiveDate)}`);
      return { success: true };
    } catch (err) {
      console.error('Contract action error:', err);
      return { success: false, error: err.message };
    }
  }, [contractAction, logAudit]);

  // ── Leave actions ──────────────────────────────────────────────────────
  const handleSubmitLeave = useCallback(async ({ employeeId, type, startDate, endDate, days, reason }) => {
    try {
      const employee = employees.find(e => e.id === employeeId);
      await addDoc(collection(db, 'leaveRequests'), {
        employeeId, employeeName: employee ? employeeFullName(employee) : 'Unknown',
        type, startDate, endDate, days, reason, status: 'pending',
        requestedAt: serverTimestamp(), requestedBy: auth.currentUser?.email || 'unknown',
      });
      await logAudit('Submitted leave request', employee ? employeeFullName(employee) : employeeId, `${type} · ${days} day(s)`);
      return { success: true };
    } catch (err) {
      console.error('Submit leave error:', err);
      return { success: false, error: err.message };
    }
  }, [employees, logAudit]);

  const decideLeave = useCallback(async (request, decision) => {
    setBusyLeaveId(request.id);
    try {
      await updateDoc(doc(db, 'leaveRequests', request.id), {
        status: decision, decidedAt: serverTimestamp(), decidedBy: auth.currentUser?.email || 'unknown',
      });
      if (decision === 'approved' && request.type in DEFAULT_LEAVE_BALANCES) {
        const employee = employees.find(e => e.id === request.employeeId);
        if (employee) {
          const balances = { ...DEFAULT_LEAVE_BALANCES, ...(employee.leaveBalance || {}) };
          const used = { Annual: 0, Sick: 0, Compassionate: 0, ...(employee.leaveUsed || {}) };
          balances[request.type] = Math.max(0, (balances[request.type] ?? 0) - request.days);
          used[request.type] = (used[request.type] ?? 0) + request.days;
          await updateDoc(doc(db, 'employees', employee.id), { leaveBalance: balances, leaveUsed: used });
        }
      }
      await logAudit(decision === 'approved' ? 'Approved leave request' : 'Rejected leave request', request.employeeName, `${request.type} · ${request.days} day(s)`);
    } catch (err) {
      alert('Could not update the leave request: ' + err.message);
    } finally {
      setBusyLeaveId(null);
    }
  }, [employees, logAudit]);

  // ── Payroll engine ─────────────────────────────────────────────────────
  // Rules that keep this URA/NSSF-safe:
  //  • Only genuine employees are paid here. Independent Contractors (paid by voucher in
  //    Accounts) and learning-based interns never get a pay slip — putting a contractor on
  //    PAYE payroll is itself a classification problem.
  //  • PAYE and NSSF are computed on gross cash pay, not on basic alone (payrollBreakdown).
  //  • Re-running a month never duplicates: an employee who already has a slip for the
  //    period is skipped, and every slip has a fixed id (period_employeeId).
  //  • Totals for Accounts are rebuilt from ALL of the period's slips, so the ledger
  //    figures always equal the slips, even after a partial or repeated run.
  const runPayroll = useCallback(async () => {
    const [py, pm] = payrollPeriod.split('-').map(Number);
    const periodEnd = new Date(py, pm, 0, 23, 59, 59);
    const skipped = [];
    const eligible = employees.filter(e => {
      if (!isOnPayrollFor(e, periodEnd)) return false;
      if (!gradeByCode(e.jobGradeCode)) { skipped.push(`${employeeFullName(e)} (no valid job grade)`); return false; }
      return true;
    });
    if (eligible.length === 0) { alert('No eligible salaried employees for this period (contractors, interns, ended contracts and people hired after the period are excluded).' + (skipped.length ? `\n\nSkipped: ${skipped.join(', ')}` : '')); return; }
    const existing = payslips.filter(p => p.period === payrollPeriod);
    const doneIds = new Set(existing.map(p => p.employeeId));
    const toPay = eligible.filter(e => !doneIds.has(e.id));
    if (toPay.length === 0) { alert(`Every eligible employee already has a pay slip for ${payrollPeriod}. Nothing new to generate.`); return; }

    const disbRef = doc(db, 'payrollDisbursements', `payroll_${payrollPeriod}`);
    setRunningPayroll(true);
    try {
      const prior = await getDoc(disbRef);
      if (prior.exists() && prior.data().postedToLedger) {
        alert(`Payroll for ${payrollPeriod} has already been posted to the accounts. Do not add pay slips to a posted period — ask Finance to reverse the posting first.`);
        return;
      }
      const noBank = toPay.filter(e => !isValidBankAccount(e.bankAccountNumber)).map(employeeFullName);
      if (!window.confirm(`Generate ${toPay.length} pay slip(s) for ${payrollPeriod}?${noBank.length ? `\n\n⚠ ${noBank.length} employee(s) have no valid HFB account on file and cannot be paid by bank transfer until it is added: ${noBank.join(', ')}.` : ''}${doneIds.size ? `\n${doneIds.size} employee(s) already have a slip and will be left as they are.` : ''}`)) return;

      const created = [];
      for (const emp of toPay) {
        const bd = payrollBreakdown(gradeByCode(emp.jobGradeCode));
        const slip = {
          employeeId: emp.id, employeeName: employeeFullName(emp), jobGradeCode: emp.jobGradeCode,
          period: payrollPeriod, grossPay: bd.base, allowances: bd.cashAllowances, taxableGross: bd.gross,
          taxAmount: bd.payeTax, otherDeductions: bd.nssfEmployee, netPay: bd.netSalary,
          nssfCompany: bd.nssfCompany,
          bankName: HFB_BANK_NAME, bankAccountNumber: cleanBankAccount(emp.bankAccountNumber),
          bankAccountName: (emp.bankAccountName || '').trim() || employeeFullName(emp),
          generatedAt: serverTimestamp(), generatedBy: auth.currentUser?.email || 'unknown',
        };
        await setDoc(doc(db, 'payslips', `${payrollPeriod}_${emp.id}`), slip);
        created.push(slip);
      }

      // Totals from every slip of the period (existing + new).
      const all = [...existing, ...created];
      const sum = (f) => all.reduce((t, p) => t + (Number(f(p)) || 0), 0);
      const totalGross = sum(p => p.grossPay);
      const totalAllowances = sum(p => p.allowances);
      const totalPAYE = sum(p => p.taxAmount);
      const totalNSSFEmployee = sum(p => p.otherDeductions);
      const totalNSSFCompany = sum(p => p.nssfCompany);
      const totalNetPay = sum(p => p.netPay);
      await logAudit('Ran payroll', payrollPeriod, `${created.length} pay slip(s) generated`);

      // Hand-off to Accounts: ONE record per period (fixed id). Finance picks the bank account
      // that paid salaries and posts the journal (Dr salaries + employer NSSF; Cr PAYE payable,
      // NSSF payable, bank) and later records the PAYE/NSSF remittance. HR needs no chart of accounts.
      await setDoc(disbRef, {
        period: payrollPeriod, employeeCount: all.length,
        totalGross, totalAllowances, totalPAYE, totalNSSFEmployee, totalNSSFCompany, totalNetPay,
        totalCostToCompany: totalGross + totalAllowances + totalNSSFCompany,
        remittanceDueDate: remittanceDueDate(payrollPeriod),
        source: 'payroll', postedToLedger: false, remitted: false,
        generatedAt: serverTimestamp(), generatedBy: auth.currentUser?.email || 'unknown',
      });
      if (skipped.length) alert(`Payroll generated. Skipped (fix and run again): ${skipped.join(', ')}`);
    } catch (err) {
      alert('Payroll run failed: ' + err.message);
    } finally {
      setRunningPayroll(false);
    }
  }, [employees, payslips, payrollPeriod, logAudit]);

  // ── Performance actions ────────────────────────────────────────────────
  const handleSubmitReview = useCallback(async ({ employeeId, period, scores, overallScore, comments, recommendation }) => {
    try {
      const employee = employees.find(e => e.id === employeeId);
      await addDoc(collection(db, 'performanceReviews'), {
        employeeId, employeeName: employee ? employeeFullName(employee) : 'Unknown',
        period, scores, overallScore, comments, recommendation,
        actioned: false, actionTaken: null,
        reviewedAt: serverTimestamp(), reviewedBy: auth.currentUser?.email || 'unknown',
      });
      await logAudit('Logged performance review', employee ? employeeFullName(employee) : employeeId, `${period} · score ${overallScore.toFixed(1)}`);
      return { success: true };
    } catch (err) {
      console.error('Submit review error:', err);
      return { success: false, error: err.message };
    }
  }, [employees, logAudit]);

  const actionReview = useCallback(async (review, action) => {
    const employee = employees.find(e => e.id === review.employeeId);
    if (!employee) { alert('Employee record not found.'); return; }
    const target = action === 'promote' ? nextGrade(employee.jobGradeCode) : prevGrade(employee.jobGradeCode);
    if (!target) { alert(!gradeByCode(employee.jobGradeCode) ? 'This employee is on an old job grade. Edit the profile and choose a current grade first.' : action === 'promote' ? 'Employee is already at the top grade of their career line.' : 'Employee is already at the entry grade of their career line.'); return; }
    const confirmed = window.confirm(
      `${action === 'promote' ? 'Promote' : 'Demote'} ${employeeFullName(employee)} from ${employee.jobGradeCode} to ${target.code} (${target.title}, ${fmtMoney(target.baseSalary)})?`
    );
    if (!confirmed) return;
    setBusyReviewId(review.id);
    try {
      // Keep the job title in step with the grade when it is still the old grade's official title.
      const oldTitle = officialTitleForGrade(employee.jobGradeCode);
      const retitle = oldTitle && (employee.position || '').trim().toLowerCase() === oldTitle.toLowerCase();
      await updateDoc(doc(db, 'employees', employee.id), {
        jobGradeCode: target.code,
        ...(retitle ? { position: target.title } : {}),
        employmentHistory: [
          ...(employee.employmentHistory || []),
          { date: new Date().toISOString().slice(0, 10), event: action === 'promote' ? 'Promoted' : 'Demoted', note: `${employee.jobGradeCode} → ${target.code} (review ${review.period})` },
        ],
      });
      await updateDoc(doc(db, 'performanceReviews', review.id), {
        actioned: true, actionTaken: action === 'promote' ? 'Promote' : 'Demote',
      });
      await logAudit(action === 'promote' ? 'Promoted employee' : 'Demoted employee', employeeFullName(employee), `${target.code} · ${fmtMoney(target.baseSalary)}`);
    } catch (err) {
      alert('Could not apply this action: ' + err.message);
    } finally {
      setBusyReviewId(null);
    }
  }, [employees, logAudit]);

  // ── Derived data ────────────────────────────────────────────────────────
  const filteredEmployees = useMemo(() => {
    const q = empSearch.trim().toLowerCase();
    return employees.filter(e => {
      const matchesQ = !q || employeeFullName(e).toLowerCase().includes(q) || e.employeeCode?.toLowerCase().includes(q) || e.email?.toLowerCase().includes(q);
      const matchesDept = empDeptFilter === 'All' || e.department === empDeptFilter;
      return matchesQ && matchesDept;
    });
  }, [employees, empSearch, empDeptFilter]);

  const employeesWithStatus = useMemo(() => employees.map(e => ({ ...e, _status: deriveContractStatus(e) })), [employees]);
  const expiringSoon = useMemo(() => employeesWithStatus.filter(e => e._status === 'expiring_soon'), [employeesWithStatus]);
  const contractCounts = useMemo(() => {
    const c = { All: employeesWithStatus.length };
    Object.keys(CONTRACT_STATUS_CONFIG).forEach(k => { c[k] = employeesWithStatus.filter(e => e._status === k).length; });
    return c;
  }, [employeesWithStatus]);
  const filteredContracts = useMemo(
    () => contractFilter === 'All' ? employeesWithStatus : employeesWithStatus.filter(e => e._status === contractFilter),
    [employeesWithStatus, contractFilter]
  );

  const filteredLeave = useMemo(() => leaveRequests.filter(l => l.status === leaveTab), [leaveRequests, leaveTab]);
  const leaveCounts = useMemo(() => ({
    pending: leaveRequests.filter(l => l.status === 'pending').length,
    approved: leaveRequests.filter(l => l.status === 'approved').length,
    rejected: leaveRequests.filter(l => l.status === 'rejected').length,
  }), [leaveRequests]);

  const gradeDistribution = useMemo(() => {
    const dist = {};
    JOB_GRADES.forEach(g => { dist[g.code] = 0; });
    employees.forEach(e => { if (dist[e.jobGradeCode] !== undefined) dist[e.jobGradeCode]++; });
    return dist;
  }, [employees]);

  const exportEmployeesCSV = () => downloadCSV('slirus_employees.csv', toCSV(filteredEmployees, [
    { label: 'Employee Code', get: e => e.employeeCode },
    { label: 'Name', get: e => employeeFullName(e) },
    { label: 'Department', get: e => e.department },
    { label: 'Position', get: e => e.position },
    { label: 'Job Grade', get: e => e.jobGradeCode },
    { label: 'Engagement Type', get: e => e.engagementType || ENGAGEMENT_TYPES[0] },
    { label: 'Contract Type', get: e => e.contractType },
    { label: 'Contract Status', get: e => CONTRACT_STATUS_CONFIG[deriveContractStatus(e)]?.label },
    { label: 'Hire Date', get: e => fmtDate(e.hireDate) },
    { label: 'Contract End', get: e => e.contractEnd ? fmtDate(e.contractEnd) : 'Open-ended' },
  ]));

  // Branded Payroll Summary (same financePdfs.js document Accounts prints), built from the period's slips.
  const exportPayrollSummaryPdf = () => {
    const slips = periodSlips;
    if (!slips.length) { alert(`No pay slips for ${payrollPeriod} yet - run payroll first.`); return; }
    const sum = (f) => slips.reduce((t, p) => t + (Number(f(p)) || 0), 0);
    const totalGross = sum(p => p.grossPay), totalAllowances = sum(p => p.allowances), totalNSSFCompany = sum(p => p.nssfCompany);
    downloadPayrollSummaryPdf({
      period: payrollPeriod, employeeCount: slips.length, totalGross, totalAllowances,
      totalPAYE: sum(p => p.taxAmount), totalNSSFEmployee: sum(p => p.otherDeductions), totalNSSFCompany,
      totalNetPay: sum(p => p.netPay), totalCostToCompany: totalGross + totalAllowances + totalNSSFCompany,
    }, slips).catch(err => alert('Could not build the payroll summary PDF: ' + err.message));
  };

  const exportPayslipsCSV = () => downloadCSV(`slirus_payroll_${payrollPeriod}.csv`, toCSV(periodSlips, [
    { label: 'Employee', get: p => p.employeeName },
    { label: 'Grade', get: p => p.jobGradeCode },
    { label: 'Gross Pay', get: p => p.grossPay },
    { label: 'Allowances', get: p => p.allowances },
    { label: 'PAYE Tax', get: p => p.taxAmount },
    { label: 'NSSF (Employee 5%)', get: p => p.otherDeductions },
    { label: 'NSSF (Employer 10%)', get: p => p.nssfCompany },
    { label: 'Net Pay', get: p => p.netPay },
    { label: 'Bank', get: p => p.bankName || HFB_BANK_NAME },
    { label: 'Account Name', get: p => p.bankAccountName || p.employeeName },
    { label: 'Account Number', get: p => p.bankAccountNumber || '' },
  ]));

  // Bank payment schedule: net pay per employee to their HFB account, for the bank transfer / bulk upload.
  // Writes the employee's HFB account onto this period's slips that don't have one yet.
  // Allowed only while the period is not posted to the books (the slip is the record of what was paid).
  const syncSlipBankDetails = async () => {
    const todo = periodSlips.filter(p => {
      const raw = payslips.find(x => x.id === p.id);
      return raw && !isValidBankAccount(raw.bankAccountNumber) && isValidBankAccount(p.bankAccountNumber);
    });
    if (!todo.length) { alert(`Nothing to sync: every slip for ${payrollPeriod} that can have an HFB account already has one.`); return; }
    try {
      const disb = await getDoc(doc(db, 'payrollDisbursements', `payroll_${payrollPeriod}`));
      if (disb.exists() && disb.data().postedToLedger) { alert(`Payroll for ${payrollPeriod} is already posted to the books, so its slips can't be changed. The schedule and slip views still show the employee's current HFB account.`); return; }
      for (const p of todo) {
        await setDoc(doc(db, 'payslips', p.id), { bankName: p.bankName, bankAccountNumber: p.bankAccountNumber, bankAccountName: p.bankAccountName }, { merge: true });
      }
      await logAudit('Synced payslip bank details', payrollPeriod, `${todo.length} slip(s) updated`);
      alert(`HFB account added to ${todo.length} pay slip(s) for ${payrollPeriod}.`);
    } catch (err) {
      alert('Could not sync bank details: ' + err.message);
    }
  };

  const exportHfbScheduleCSV = () => {
    const slips = periodSlips;
    if (!slips.length) { alert(`No pay slips for ${payrollPeriod} yet - run payroll first.`); return; }
    const missing = slips.filter(p => !isValidBankAccount(p.bankAccountNumber)).map(p => p.employeeName);
    if (missing.length && !window.confirm(`${missing.length} employee(s) have no HFB account on the slip and will be listed without one: ${missing.join(', ')}.\n\nDownload the schedule anyway?`)) return;
    downloadCSV(`slirus_hfb_salary_payments_${payrollPeriod}.csv`, toCSV(slips, [
      { label: 'Account Name', get: p => p.bankAccountName || p.employeeName },
      { label: 'Account Number', get: p => p.bankAccountNumber || '' },
      { label: 'Amount (UGX)', get: p => Math.round(Number(p.netPay) || 0) },
      { label: 'Narration', get: p => `Salary ${payrollPeriod}` },
    ]));
  };

  // ── Render gates ────────────────────────────────────────────────────────
  if (authLoading || (user && !profileLoaded)) {
    return <div style={s.loginBg}><p style={{ color: '#5A7A9A' }}>Loading…</p></div>;
  }
  if (!user) return <LoginScreen />;
  if (!isAuthorized) return <AccessDenied email={user.email} onLogout={() => signOut(auth)} />;

  return (
    <Layout>
      <div style={s.page}>
        {idleWarning && <div style={s.errorBanner}>⏳ You've been idle a while — you'll be signed out automatically in a couple of minutes for security.</div>}
        {expiringSoon.length > 0 && activeTab !== 'contracts' && (
          <div style={{ ...s.errorBanner, background: '#FEF3C7', borderColor: '#F59E0B', cursor: 'pointer' }} onClick={() => { setActiveTab('contracts'); setContractFilter('expiring_soon'); }}>
            ⚠️ {expiringSoon.length} contract{expiringSoon.length === 1 ? '' : 's'} expiring within {EXPIRING_SOON_WINDOW_DAYS} days — click to review.
          </div>
        )}
        {employeesError && activeTab === 'employees' && <div style={s.errorBanner}>⚠️ {employeesError}</div>}
        {leaveError && activeTab === 'leave' && <div style={s.errorBanner}>⚠️ {leaveError}</div>}
        {payslipsError && activeTab === 'payroll' && <div style={s.errorBanner}>⚠️ {payslipsError}</div>}
        {reviewsError && activeTab === 'performance' && <div style={s.errorBanner}>⚠️ {reviewsError}</div>}

        <div style={s.topBar}>
          <div>
            <h1 style={s.pageTitle}>HR Control Center</h1>
            <p style={s.pageSub}>{employees.length} employees · {expiringSoon.length} expiring soon · {leaveCounts.pending} leave request(s) pending · signed in as {user.email}</p>
          </div>
          <button style={s.logoutBtn} onClick={handleLogout} disabled={loggingOut}>{loggingOut ? 'Signing out…' : 'Sign Out ⎋'}</button>
        </div>

        <div style={s.dashSwitcher}>
          <button style={{ ...s.dashTab, ...(activeTab === 'dashboard' ? s.dashTabActive : {}) }} onClick={() => setActiveTab('dashboard')}>📊 Dashboard</button>
          <button style={{ ...s.dashTab, ...(activeTab === 'employees' ? s.dashTabActive : {}) }} onClick={() => setActiveTab('employees')}>🧑‍🤝‍🧑 Employees <span style={s.tabCount}>{employees.length}</span></button>
          <button style={{ ...s.dashTab, ...(activeTab === 'onboarding' ? s.dashTabActive : {}) }} onClick={() => setActiveTab('onboarding')}>New Hires {hires.some(h => h.stage === HIRING_STAGES.AWAITING_HR) && <span style={{ ...s.tabCount, background: '#EDE9FE', color: '#5B21B6' }}>{hires.filter(h => h.stage === HIRING_STAGES.AWAITING_HR).length}</span>}</button>
          <button style={{ ...s.dashTab, ...(activeTab === 'contracts' ? s.dashTabActive : {}) }} onClick={() => setActiveTab('contracts')}>📄 Contracts {expiringSoon.length > 0 && <span style={{ ...s.tabCount, background: '#FEF3C7', color: '#92400E' }}>{expiringSoon.length}</span>}</button>
          <button style={{ ...s.dashTab, ...(activeTab === 'payroll' ? s.dashTabActive : {}) }} onClick={() => setActiveTab('payroll')}>💵 Payroll & Grades</button>
          <button style={{ ...s.dashTab, ...(activeTab === 'leave' ? s.dashTabActive : {}) }} onClick={() => setActiveTab('leave')}>🌴 Leave <span style={s.tabCount}>{leaveCounts.pending}</span></button>
          <button style={{ ...s.dashTab, ...(activeTab === 'performance' ? s.dashTabActive : {}) }} onClick={() => setActiveTab('performance')}>📈 Performance</button>
        </div>

        {/* ── Dashboard ── */}
        {activeTab === 'dashboard' && (
          <>
            <h2 style={s.sectionHead}>Workforce Snapshot</h2>
            <div style={{ ...s.trackGrid, marginBottom: 28 }}>
              <StatCard label="Total Employees" value={employees.length} accent="#7C3AED" sub={`${employees.filter(e => (e.status || 'active') === 'active').length} active`} />
              <StatCard label="Expiring Soon" value={expiringSoon.length} accent="#F59E0B" sub={`Within ${EXPIRING_SOON_WINDOW_DAYS} days`} />
              <StatCard label="Pending Leave" value={leaveCounts.pending} accent="#3B82F6" sub={`${leaveCounts.approved} approved this log`} />
              <StatCard label="Pay Slips (this period)" value={periodSlips.length} accent="#059669" sub={payrollPeriod} />
            </div>

            <h2 style={s.sectionHead}>Headcount by Job Grade</h2>
            <div style={{ ...gd.card, textAlign: 'left', marginBottom: 24 }}>
              {JOB_GRADES.map(g => (
                <MetricBar key={g.code} label={`${g.code} · ${g.title}`} value={gradeDistribution[g.code] || 0} max={Math.max(...Object.values(gradeDistribution), 1)} accent="#7C3AED" />
              ))}
            </div>

            <h2 style={s.sectionHead}>Departments</h2>
            <div style={{ ...s.trackGrid }}>
              {DEPARTMENTS.map(d => (
                <StatCard key={d} label={d} value={employees.filter(e => e.department === d).length} accent="#2E6DA4" sub="employees" />
              ))}
            </div>
          </>
        )}

        {/* New Hires (approved in Admin.jsx) */}
        {activeTab === 'onboarding' && (
          <NewHiresPanel hires={hires} loading={loadingHires} error={hiresError} canWrite={canWrite} onOnboard={startOnboarding} />
        )}

        {/* ── Employees ── */}
        {activeTab === 'employees' && (
          <>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14, flexWrap: 'wrap', gap: 10 }}>
              <h2 style={{ ...s.sectionHead, margin: 0 }}>Employee Master Directory</h2>
              <div style={{ display: 'flex', gap: 8 }}>
                <button style={s.tab} onClick={exportEmployeesCSV}>⬇ Export CSV</button>
                {canWrite && (
                  <button style={{ ...s.loginBtn, width: 'auto', padding: '9px 16px', marginTop: 0, background: '#7C3AED' }} onClick={() => { setEditingEmployee(null); setHireDraft(null); setShowEmployeeForm(true); }}>
                    ➕ New Employee
                  </button>
                )}
              </div>
            </div>

            <div style={s.toolbar}>
              <select style={{ ...cu.select, width: 'auto' }} value={empDeptFilter} onChange={e => setEmpDeptFilter(e.target.value)}>
                <option value="All">All Departments</option>
                {DEPARTMENTS.map(d => <option key={d} value={d}>{d}</option>)}
              </select>
              <input style={s.searchInput} placeholder="Search name, code, or email…" value={empSearch} onChange={e => setEmpSearch(e.target.value)} />
            </div>

            <div style={s.tableWrap}>
              {loadingEmployees ? (
                <div style={s.tableMsg}>Loading employees…</div>
              ) : filteredEmployees.length === 0 ? (
                <div style={s.tableMsg}>No employees match your filters.</div>
              ) : (
                <table style={s.table}>
                  <thead>
                    <tr style={s.thead}>
                      <th style={s.th}>Employee</th><th style={s.th}>Department</th><th style={s.th}>Grade</th>
                      <th style={s.th}>Engagement</th><th style={s.th}>Contract</th><th style={s.th}>Status</th><th style={s.th}>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredEmployees.map(e => (
                      <tr key={e.id} style={s.tr}>
                        <td style={s.td}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                            <Avatar employeeId={e.id} name={employeeFullName(e)} size={34} />
                            <div>
                              <span style={{ fontWeight: 700, color: '#1A3C5E', cursor: 'pointer' }} onClick={() => setProfileTarget(e)}>{employeeFullName(e)}</span>
                              <div style={{ fontSize: 12, color: '#7A8A9A' }}>{e.employeeCode}</div>
                            </div>
                          </div>
                        </td>
                        <td style={s.td}>{e.department}</td>
                        <td style={s.td}>{e.jobGradeCode}</td>
                        <td style={s.td}>
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, background: e.engagementType === 'Independent Contractor' ? '#EEF2FF' : '#F0F4F8', color: e.engagementType === 'Independent Contractor' ? '#4338CA' : '#4A6B8A', borderRadius: 20, padding: '3px 10px', fontSize: 12, fontWeight: 600, whiteSpace: 'nowrap' }}>
                            {e.engagementType || ENGAGEMENT_TYPES[0]}
                          </span>
                        </td>
                        <td style={s.td}>{e.contractType}</td>
                        <td style={s.td}><ContractStatusBadge status={deriveContractStatus(e)} /></td>
                        <td style={s.td}>
                          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                            <button style={s.btnView} onClick={() => setProfileTarget(e)}>View</button>
                            {canEdit && <button style={s.btnView} onClick={() => { setEditingEmployee(e); setShowEmployeeForm(true); }}>Edit</button>}
                            <button style={s.btnShortlist} onClick={() => setIdCardTarget(e)}>ID Card</button>
                            <button style={s.btnShortlist} onClick={() => setBusinessCardTarget(e)}>Business Card</button>
                            <button style={s.btnShortlist} onClick={() => setFamilyTarget(e)}>Background</button>
                            {e.engagementType === 'Independent Contractor' ? (
                              <button style={s.btnShortlist} onClick={() => handleDownloadServiceAgreement(e)}>Service Agreement</button>
                            ) : isInternContract(e.contractType) ? (
                              <button style={s.btnShortlist} onClick={() => handleDownloadPlacement(e)}>Placement Letter</button>
                            ) : (
                              <>
                                <button style={s.btnShortlist} onClick={() => handleDownloadContract(e)}>Contract</button>
                                <button
                                  style={{ ...s.btnShortlist, ...(findLetter(e) ? null : { opacity: 0.5, cursor: 'not-allowed' }) }}
                                  disabled={!findLetter(e)}
                                  onClick={() => handleDownloadLetter(e)}
                                  title={findLetter(e) ? 'Download the appointment letter issued by Admin' : 'Not issued yet — the CEO/Admin creates the appointment letter after the in-person interview'}
                                >Letter</button>
                              </>
                            )}
                            {isInternContract(e.contractType) && (
                              <button style={s.btnShortlist} onClick={() => openCertificateWindow(`Certificate of Internship — ${employeeFullName(e)}`, buildInternshipCertificateHtml(e))}>Certificate</button>
                            )}
                            {canDelete && <button style={s.btnDelete} onClick={() => handleDeleteEmployee(e)} disabled={busyEmployeeId === e.id}>Delete</button>}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </>
        )}

        {/* ── Contracts (Lifecycle) ── */}
        {activeTab === 'contracts' && (
          <>
            <h2 style={{ ...s.sectionHead, margin: '0 0 4px' }}>Automated Lifecycle Management</h2>
            <p style={{ ...s.pageSub, margin: '0 0 14px' }}>Contracts &amp; Service Agreements · Active ➔ Expiring Soon ➔ Renewed / Terminated / Resigned / Expired</p>

            <div style={s.toolbar}>
              <div style={s.tabs}>
                {['All', ...Object.keys(CONTRACT_STATUS_CONFIG)].map(k => (
                  <button key={k} style={{ ...s.tab, ...(contractFilter === k ? s.tabActive : {}) }} onClick={() => setContractFilter(k)}>
                    {k === 'All' ? 'All' : CONTRACT_STATUS_CONFIG[k].label} <span style={s.tabCount}>{contractCounts[k] || 0}</span>
                  </button>
                ))}
              </div>
            </div>

            <div style={s.tableWrap}>
              {filteredContracts.length === 0 ? (
                <div style={s.tableMsg}>No contracts in this state.</div>
              ) : (
                <table style={s.table}>
                  <thead>
                    <tr style={s.thead}>
                      <th style={s.th}>Employee</th><th style={s.th}>Engagement</th><th style={s.th}>Contract Type</th><th style={s.th}>Ends</th>
                      <th style={s.th}>Status</th><th style={s.th}>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredContracts.map(e => (
                      <tr key={e.id} style={s.tr}>
                        <td style={s.td}><span style={{ fontWeight: 700, color: '#1A3C5E' }}>{employeeFullName(e)}</span><div style={{ fontSize: 12, color: '#7A8A9A' }}>{e.employeeCode}</div></td>
                        <td style={s.td}>
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, background: e.engagementType === 'Independent Contractor' ? '#EEF2FF' : '#F0F4F8', color: e.engagementType === 'Independent Contractor' ? '#4338CA' : '#4A6B8A', borderRadius: 20, padding: '3px 10px', fontSize: 12, fontWeight: 600, whiteSpace: 'nowrap' }}>
                            {e.engagementType || ENGAGEMENT_TYPES[0]}
                          </span>
                        </td>
                        <td style={s.td}>{e.contractType}</td>
                        <td style={s.td}>{e.contractEnd ? fmtDate(e.contractEnd) : 'Open-ended'}</td>
                        <td style={s.td}><ContractStatusBadge status={e._status} /></td>
                        <td style={s.td}>
                          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                            {e.engagementType === 'Independent Contractor' ? (
                              <button style={s.btnShortlist} onClick={() => handleDownloadServiceAgreement(e)}>Document</button>
                            ) : isInternContract(e.contractType) ? (
                              <button style={s.btnShortlist} onClick={() => handleDownloadPlacement(e)}>Document</button>
                            ) : (
                              <button style={s.btnShortlist} onClick={() => handleDownloadContract(e)}>Document</button>
                            )}
                            {canWrite && e._status !== 'terminated' && e._status !== 'resigned' && (
                              <>
                                <button style={s.btnView} onClick={() => setContractAction({ employee: e, action: 'renew' })}>Renew</button>
                                <button style={s.btnDelete} onClick={() => setContractAction({ employee: e, action: 'terminate' })}>Terminate</button>
                                <button style={s.btnReject} onClick={() => setContractAction({ employee: e, action: 'resign' })}>Resign</button>
                              </>
                            )}
                            {!canWrite && <span style={{ fontSize: 12, color: '#9AAAB8' }}>Read-only</span>}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </>
        )}

        {/* ── Payroll & Grades ── */}
        {activeTab === 'payroll' && (
          <>
            <div style={{ marginBottom: 4 }}>
              <h2 style={{ ...s.sectionHead, margin: 0 }}>Slirus Salary Structure</h2>
              <p style={{ ...s.pageSub, margin: '4px 0 14px' }}>Each grade is paid its own basic salary through payroll ({JOB_GRADES.map((g, i) => `${i ? ', ' : ''}${g.code} ${fmtMoney(g.baseSalary)}`).join('')}). PAYE and NSSF are computed on <strong>total gross cash pay</strong> (no NSSF ceiling). Business running costs are <strong>not</strong> pay: they sit in the shared IT Operations budget in Accounts and are paid to suppliers or reimbursed against receipts. PAYE bands are those in force from 1 July 2026 (nil up to UGX 335,000, then 20% / 25% / 30% / 40%), so grades whose gross exceeds UGX 335,000 pay PAYE every month.</p>
            </div>
            <div style={s.tableWrap}>
              <table style={s.table}>
                <thead>
                  <tr style={s.thead}>
                    <th style={s.th}>Team &amp; Role</th>
                    <th style={s.th}>Staff (n)</th>
                    <th style={s.th}>Gross / Person (UGX)</th>
                    <th style={s.th}>PAYE / Person (UGX)</th>
                    <th style={s.th}>5% NSSF / Person (UGX)</th>
                    <th style={s.th}>Net Pay / Person (UGX)</th>
                    <th style={s.th}>Total Team PAYE (UGX)</th>
                  </tr>
                </thead>
                <tbody>
                  {payrollTeamTable.rows.map(r => (
                    <tr key={r.key} style={s.tr}>
                      <td style={s.td}><strong>{r.label}</strong><div style={{ fontSize: 11, color: '#9AAAB8' }}>{r.grade}</div></td>
                      <td style={{ ...s.td, fontWeight: 700 }}>{r.staff}</td>
                      <td style={s.td}>{r.gross.toLocaleString('en-UG')}</td>
                      <td style={s.td}>{r.paye.toLocaleString('en-UG')}</td>
                      <td style={s.td}>{r.nssf.toLocaleString('en-UG')}</td>
                      <td style={{ ...s.td, fontWeight: 700, color: '#059669' }}>{r.net.toLocaleString('en-UG')}</td>
                      <td style={s.td}>{r.totalPaye.toLocaleString('en-UG')}</td>
                    </tr>
                  ))}
                  <tr style={{ ...s.tr, background: '#F7F9FC' }}>
                    <td style={{ ...s.td, fontWeight: 800 }}>Total</td>
                    <td style={{ ...s.td, fontWeight: 800 }}>{payrollTeamTable.totals.staff}</td>
                    <td style={{ ...s.td, fontWeight: 700 }} title="Total gross pay for all staff">{payrollTeamTable.totals.gross.toLocaleString('en-UG')}</td>
                    <td style={s.td}></td>
                    <td style={{ ...s.td, fontWeight: 700 }} title="Total employee NSSF for all staff">{payrollTeamTable.totals.nssf.toLocaleString('en-UG')}</td>
                    <td style={{ ...s.td, fontWeight: 700, color: '#059669' }} title="Total net pay for all staff">{payrollTeamTable.totals.net.toLocaleString('en-UG')}</td>
                    <td style={{ ...s.td, fontWeight: 800 }}>{payrollTeamTable.totals.paye.toLocaleString('en-UG')}</td>
                  </tr>
                </tbody>
              </table>
            </div>
            <p style={{ fontSize: 12, color: '#7A8A9A', margin: '8px 0 0', lineHeight: 1.6 }}>
              Staff counts come live from the employee records for {payrollPeriod} (active, salaried, not a contractor or intern, contract not ended, hired by period end), grouped by job grade.
              {payrollTeamTable.ungraded > 0 && <strong style={{ color: '#B45309' }}> {payrollTeamTable.ungraded} employee(s) have no valid job grade and are not counted — edit their profile.</strong>}
            </p>
            <div style={{ background: '#F0FDFA', border: '1px solid #99F6E4', borderRadius: 10, padding: '12px 16px', margin: '14px 0 0', fontSize: 13, color: '#115E59', lineHeight: 1.6 }}>
              <strong>Pay and expenses are kept apart.</strong> The UGX 440,000 IT operations budget is a shared company budget (internet, client-site transport, software, equipment maintenance, communication, supplies). It never appears on a pay slip and is not an entitlement. Finance manages it under <em>Accounts → IT Operations Budget</em>.
            </div>

            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', margin: '28px 0 14px', flexWrap: 'wrap', gap: 10 }}>
              <div>
                <h2 style={{ ...s.sectionHead, margin: 0 }}>Automated Payroll Engine</h2>
                <p style={{ ...s.pageSub, margin: '4px 0 0' }}>Gross pay − PAYE − NSSF (employee, 5%) = net pay, per employee. Contractors and learning-based interns are excluded. Re-running a month only adds employees who have no slip yet.</p>
                <p style={{ fontSize: 12, color: '#9AAAB8', margin: '4px 0 0' }}>
                  Running payroll queues the period for Accounts, which posts the salary expense, PAYE and NSSF liabilities and tracks the 15th-of-next-month remittance — see Accounts &gt; Payroll.
                </p>
              </div>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                <input type="month" style={s.loginInput} value={payrollPeriod} onChange={e => setPayrollPeriod(e.target.value)} />
                <button style={s.tab} onClick={exportPayslipsCSV}>⬇ Export CSV</button>
                <button style={s.tab} onClick={exportPayrollSummaryPdf}>⬇ Payroll Summary PDF</button>
                <button style={s.tab} onClick={exportHfbScheduleCSV}>🏦 HFB Payment Schedule</button>
                {canWrite && <button style={s.tab} onClick={syncSlipBankDetails}>🔄 Sync bank details</button>}
                {canWrite && (
                  <button style={{ ...s.loginBtn, width: 'auto', padding: '9px 16px', marginTop: 0, background: '#059669' }} onClick={runPayroll} disabled={runningPayroll}>
                    {runningPayroll ? 'Running…' : '⚙ Run Payroll'}
                  </button>
                )}
              </div>
            </div>

            <div style={s.tableWrap}>
              {loadingPayslips ? (
                <div style={s.tableMsg}>Loading pay slips…</div>
              ) : periodSlips.length === 0 ? (
                <div style={s.tableMsg}>No pay slips generated for {payrollPeriod} yet.</div>
              ) : (
                <table style={s.table}>
                  <thead><tr style={s.thead}><th style={s.th}>Employee</th><th style={s.th}>Grade</th><th style={s.th}>Gross</th><th style={s.th}>Allowances</th><th style={s.th}>PAYE</th><th style={s.th}>NSSF (Employee)</th><th style={s.th}>Net Pay</th><th style={s.th}>HFB Account</th><th style={s.th}></th></tr></thead>
                  <tbody>
                    {periodSlips.map(p => (
                      <tr key={p.id} style={s.tr}>
                        <td style={s.td}>{p.employeeName}</td>
                        <td style={s.td}>{p.jobGradeCode}</td>
                        <td style={s.td}>{fmtMoney(p.grossPay)}</td>
                        <td style={s.td}>{fmtMoney(p.allowances)}</td>
                        <td style={s.td}>{p.taxAmount ? `-${fmtMoney(p.taxAmount)}` : '—'}</td>
                        <td style={s.td}>-{fmtMoney(p.otherDeductions)}</td>
                        <td style={{ ...s.td, fontWeight: 700, color: '#059669' }}>{fmtMoney(p.netPay)}</td>
                        <td style={s.td}>{p.bankAccountNumber ? p.bankAccountNumber : <span style={{ color: '#B45309', fontSize: 12 }}>⚠ Not on file</span>}</td>
                        <td style={s.td}><button style={s.btnView} onClick={() => setPayslipTarget(p)}>View Slip</button></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </>
        )}

        {/* ── Leave ── */}
        {activeTab === 'leave' && (
          <>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14, flexWrap: 'wrap', gap: 10 }}>
              <h2 style={{ ...s.sectionHead, margin: 0 }}>Leave Management Workflow</h2>
              {canWrite && (
                <button style={{ ...s.loginBtn, width: 'auto', padding: '9px 16px', marginTop: 0, background: '#7C3AED' }} onClick={() => setShowLeaveForm(true)}>➕ New Request</button>
              )}
            </div>

            <div style={s.toolbar}>
              <div style={s.tabs}>
                {['pending', 'approved', 'rejected'].map(k => (
                  <button key={k} style={{ ...s.tab, ...(leaveTab === k ? s.tabActive : {}) }} onClick={() => setLeaveTab(k)}>
                    {k[0].toUpperCase() + k.slice(1)} <span style={s.tabCount}>{leaveCounts[k]}</span>
                  </button>
                ))}
              </div>
            </div>

            <div style={s.tableWrap}>
              {loadingLeave ? (
                <div style={s.tableMsg}>Loading leave requests…</div>
              ) : filteredLeave.length === 0 ? (
                <div style={s.tableMsg}>No {leaveTab} requests.</div>
              ) : (
                <table style={s.table}>
                  <thead><tr style={s.thead}><th style={s.th}>Employee</th><th style={s.th}>Type</th><th style={s.th}>Dates</th><th style={s.th}>Days</th><th style={s.th}>Status</th><th style={s.th}>Actions</th></tr></thead>
                  <tbody>
                    {filteredLeave.map(l => (
                      <tr key={l.id} style={s.tr}>
                        <td style={s.td}>{l.employeeName}</td>
                        <td style={s.td}>{l.type}</td>
                        <td style={s.td}>{fmtDate(l.startDate)} → {fmtDate(l.endDate)}</td>
                        <td style={s.td}>{l.days}</td>
                        <td style={s.td}><LeaveStatusBadge status={l.status} /></td>
                        <td style={s.td}>
                          {l.status === 'pending' && canApprove ? (
                            <div style={{ display: 'flex', gap: 6 }}>
                              <button style={s.btnShortlist} onClick={() => decideLeave(l, 'approved')} disabled={busyLeaveId === l.id}>✓ Approve</button>
                              <button style={s.btnReject} onClick={() => decideLeave(l, 'rejected')} disabled={busyLeaveId === l.id}>✕ Reject</button>
                            </div>
                          ) : <span style={{ fontSize: 12, color: '#9AAAB8' }}>{l.decidedBy || '—'}</span>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>

            <h2 style={{ ...s.sectionHead, margin: '28px 0 14px' }}>Leave Balances</h2>
            <div style={s.tableWrap}>
              <table style={s.table}>
                <thead><tr style={s.thead}><th style={s.th}>Employee</th><th style={s.th}>Annual</th><th style={s.th}>Sick</th><th style={s.th}>Compassionate</th></tr></thead>
                <tbody>
                  {employees.map(e => {
                    const b = { ...DEFAULT_LEAVE_BALANCES, ...(e.leaveBalance || {}) };
                    return (
                      <tr key={e.id} style={s.tr}>
                        <td style={s.td}>{employeeFullName(e)}</td>
                        <td style={s.td}>{b.Annual} days</td>
                        <td style={s.td}>{b.Sick} days</td>
                        <td style={s.td}>{b.Compassionate} days</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}

        {/* ── Performance ── */}
        {activeTab === 'performance' && (
          <>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14, flexWrap: 'wrap', gap: 10 }}>
              <h2 style={{ ...s.sectionHead, margin: 0 }}>Performance & Appraisal</h2>
              {canWrite && (
                <button style={{ ...s.loginBtn, width: 'auto', padding: '9px 16px', marginTop: 0, background: '#7C3AED' }} onClick={() => setShowReviewForm(true)}>➕ New Review</button>
              )}
            </div>

            <div style={s.tableWrap}>
              {loadingReviews ? (
                <div style={s.tableMsg}>Loading performance reviews…</div>
              ) : reviews.length === 0 ? (
                <div style={s.tableMsg}>No reviews logged yet.</div>
              ) : (
                <table style={s.table}>
                  <thead><tr style={s.thead}><th style={s.th}>Employee</th><th style={s.th}>Period</th><th style={s.th}>Score</th><th style={s.th}>Recommendation</th><th style={s.th}>Action</th></tr></thead>
                  <tbody>
                    {reviews.map(r => (
                      <tr key={r.id} style={s.tr}>
                        <td style={s.td}>{r.employeeName}</td>
                        <td style={s.td}>{r.period}</td>
                        <td style={s.td}><strong>{Number(r.overallScore).toFixed(1)}</strong> / 5</td>
                        <td style={s.td}>{r.recommendation}</td>
                        <td style={s.td}>
                          {r.actioned ? (
                            <span style={{ fontSize: 12, fontWeight: 700, color: r.actionTaken === 'Promote' ? '#065F46' : '#991B1B' }}>{r.actionTaken}d</span>
                          ) : canApprove ? (
                            <div style={{ display: 'flex', gap: 6 }}>
                              <button style={s.btnShortlist} onClick={() => actionReview(r, 'promote')} disabled={busyReviewId === r.id}>⬆ Promote</button>
                              <button style={s.btnReject} onClick={() => actionReview(r, 'demote')} disabled={busyReviewId === r.id}>⬇ Demote</button>
                            </div>
                          ) : <span style={{ fontSize: 12, color: '#9AAAB8' }}>—</span>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </>
        )}
      </div>

      {showEmployeeForm && (
        <EmployeeFormModal
          key={hireDraft ? `hire-${hireDraft.approval.id}` : (editingEmployee?.id || 'new')}
          initial={editingEmployee}
          prefill={hireDraft}
          onClose={() => { setShowEmployeeForm(false); setEditingEmployee(null); setHireDraft(null); }}
          onSave={handleSaveEmployee}
        />
      )}
      {profileTarget && (
        <EmployeeProfileModal
          employee={profileTarget}
          attendanceRows={attendanceRows}
          loadingAttendance={loadingAttendance}
          onClose={() => setProfileTarget(null)}
          onEdit={(e) => { setProfileTarget(null); setEditingEmployee(e); setShowEmployeeForm(true); }}
          onIdCard={(e) => { setIdCardTarget(e); }}
          onFamilyRecord={(e) => setFamilyTarget(e)}
          onDownloadContract={(e) => handleDownloadContract(e)}
          onDownloadAppointmentLetter={handleDownloadLetter}
          appointmentLetter={findLetter(profileTarget)}
          onDownloadPlacementLetter={(e) => handleDownloadPlacement(e)}
          onDownloadServiceAgreement={(e) => handleDownloadServiceAgreement(e)}
          onDownloadCertificate={(e) => openCertificateWindow(`Certificate of Internship — ${employeeFullName(e)}`, buildInternshipCertificateHtml(e))}
        />
      )}
      {idCardTarget && <IdCardModal employee={idCardTarget} onClose={() => setIdCardTarget(null)} />}
      {businessCardTarget && <BusinessCardModal employee={businessCardTarget} onClose={() => setBusinessCardTarget(null)} />}
      {familyTarget && (
        <FamilyRecordModal
          employee={familyTarget}
          canEdit={canEdit}
          onClose={() => setFamilyTarget(null)}
          onSave={handleSaveFamilyRecord}
          onExported={(e) => logAudit('Exported background record (PDF)', employeeFullName(e))}
        />
      )}
      {contractAction && (
        <ContractActionModal
          employee={contractAction.employee}
          action={contractAction.action}
          onClose={() => setContractAction(null)}
          onConfirm={handleContractAction}
        />
      )}
      {showLeaveForm && (
        <LeaveRequestModal employees={employees} onClose={() => setShowLeaveForm(false)} onSubmit={handleSubmitLeave} />
      )}
      {payslipTarget && <PayslipModal payslip={payslipTarget} onClose={() => setPayslipTarget(null)} />}
      {showReviewForm && (
        <PerformanceReviewModal employees={employees} onClose={() => setShowReviewForm(false)} onSubmit={handleSubmitReview} />
      )}
    </Layout>
  );
};

// ─── Styles ───────────────────────────────────────────────────────────────────
const s = {
  errorBanner: { background: '#FEF3C7', border: '1px solid #F59E0B', borderRadius: 8, padding: '10px 16px', marginBottom: 16, fontSize: 13, color: '#92400E', fontWeight: 600 },

  loginBg:    { minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#F0F4F8' },
  loginCard:  { background: '#fff', borderRadius: 14, padding: '48px 40px', boxShadow: '0 4px 24px rgba(0,0,0,0.10)', textAlign: 'center', width: '100%', maxWidth: 380, border: '1px solid #E2E8F0', borderTop: '4px solid #7C3AED' },
  loginTitle: { fontSize: 22, fontWeight: 700, color: '#1A3C5E', margin: '0 0 8px' },
  loginSub:   { color: '#5A7A9A', fontSize: 14, margin: '0 0 28px' },
  loginInput: { width: '100%', padding: '12px 14px', borderRadius: 8, border: '1.5px solid #D0DCE8', fontSize: 15, outline: 'none', boxSizing: 'border-box', fontFamily: 'inherit' },
  loginErr:   { color: '#EF4444', fontSize: 13, margin: '10px 0 0', textAlign: 'left' },
  loginBtn:   { width: '100%', background: '#7C3AED', color: '#fff', border: 'none', borderRadius: 8, padding: '12px', fontSize: 15, fontWeight: 700, cursor: 'pointer', marginTop: 16 },

  page:        { padding: '36px 5%', maxWidth: 1280, margin: '0 auto' },
  topBar:      { display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 28, flexWrap: 'wrap', gap: 12 },
  pageTitle:   { fontSize: 26, fontWeight: 700, color: '#1A3C5E', margin: 0 },
  pageSub:     { color: '#5A7A9A', margin: '4px 0 0', fontSize: 14 },
  logoutBtn:   { width: 'auto', padding: '8px 16px', background: '#fff', border: '1.5px solid #C5CDD6', color: '#4A6B8A', borderRadius: 8, fontSize: 13, fontWeight: 600, cursor: 'pointer' },

  dashSwitcher: { display: 'flex', gap: 8, marginBottom: 28, borderBottom: '2px solid #E2E8F0', paddingBottom: 0, flexWrap: 'wrap' },
  dashTab:      { display: 'flex', alignItems: 'center', gap: 8, background: 'none', border: 'none', borderBottom: '3px solid transparent', padding: '10px 4px 12px', fontSize: 14, fontWeight: 700, color: '#7A8A9A', cursor: 'pointer', marginBottom: -2 },
  dashTabActive:{ color: '#7C3AED', borderBottomColor: '#7C3AED' },

  sectionHead: { fontSize: 15, fontWeight: 700, color: '#1A3C5E', margin: '0 0 14px' },
  trackGrid:   { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 14 },

  toolbar:     { display: 'flex', flexWrap: 'wrap', gap: 10, marginBottom: 14, alignItems: 'center' },
  tabs:        { display: 'flex', gap: 4, flexWrap: 'wrap' },
  tab:         { width: 'auto', background: 'none', border: '1.5px solid #E2E8F0', borderRadius: 7, padding: '7px 12px', fontSize: 13, color: '#5A7A9A', cursor: 'pointer', fontWeight: 600, display: 'flex', alignItems: 'center', gap: 5 },
  tabActive:   { background: '#7C3AED', color: '#fff', borderColor: '#7C3AED' },
  tabCount:    { background: 'rgba(0,0,0,0.12)', borderRadius: 10, padding: '1px 7px', fontSize: 11 },
  searchInput: { flex: 1, minWidth: 200, padding: '9px 14px', border: '1.5px solid #D0DCE8', borderRadius: 8, fontSize: 14, outline: 'none', fontFamily: 'inherit' },

  tableWrap:   { background: '#fff', borderRadius: 10, border: '1px solid #E2E8F0', boxShadow: '0 1px 4px rgba(0,0,0,0.05)', overflow: 'auto' },
  tableMsg:    { padding: 56, textAlign: 'center', color: '#5A7A9A', fontSize: 14 },
  table:       { width: '100%', borderCollapse: 'collapse', fontSize: 14 },
  thead:       { background: '#F7F9FC' },
  th:          { padding: '11px 14px', textAlign: 'left', fontSize: 11, fontWeight: 700, color: '#7A8A9A', textTransform: 'uppercase', letterSpacing: 0.4, borderBottom: '1px solid #E2E8F0', whiteSpace: 'nowrap' },
  tr:          { borderBottom: '1px solid #F0F4F8' },
  td:          { padding: '11px 14px', verticalAlign: 'middle', color: '#1A3C5E' },
  btnShortlist:{ width: 'auto', background: '#D1FAE5', color: '#065F46', border: 'none', borderRadius: 6, padding: '5px 10px', fontSize: 12, fontWeight: 700, cursor: 'pointer' },
  btnReject:   { background: '#FEE2E2', color: '#991B1B', border: 'none', borderRadius: 6, padding: '5px 10px', fontSize: 12, fontWeight: 700, cursor: 'pointer' },
  btnView:     { background: '#EFF6FF', color: '#1D4ED8', border: 'none', borderRadius: 6, padding: '5px 10px', fontSize: 12, fontWeight: 700, cursor: 'pointer' },
  btnDelete:   { background: '#FEE2E2', color: '#B91C1C', border: 'none', borderRadius: 6, padding: '5px 10px', fontSize: 12, fontWeight: 700, cursor: 'pointer' },
};

const ms = {
  overlay:   { position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.45)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000, padding: 20 },
  modal:     { background: '#fff', borderRadius: 12, width: '100%', maxWidth: 640, maxHeight: '90vh', display: 'flex', flexDirection: 'column', boxShadow: '0 8px 40px rgba(0,0,0,0.18)', overflow: 'hidden' },
  modalForm: { display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 },
  header:    { display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', padding: '18px 24px', borderBottom: '1px solid #E2E8F0', background: '#F7F9FC', borderRadius: '12px 12px 0 0', flexShrink: 0 },
  actionBar: { display: 'flex', gap: 8, padding: '12px 24px', borderBottom: '1px solid #E2E8F0', flexWrap: 'wrap', flexShrink: 0 },
  actionBtn: { width: 'auto', border: 'none', borderRadius: 7, padding: '8px 16px', fontSize: 13, fontWeight: 700, cursor: 'pointer' },
  body:      { overflowY: 'auto', padding: '20px 24px', flex: 1, minHeight: 0 },
  closeBtn:  { width: 'auto', background: 'none', border: 'none', fontSize: 18, cursor: 'pointer', color: '#7A8A9A', lineHeight: 1, padding: 4 },
};

const gd = {
  card:      { background: '#fff', borderRadius: 10, border: '1px solid #E2E8F0', padding: '18px 20px', boxShadow: '0 1px 4px rgba(0,0,0,0.05)', textAlign: 'center' },
  cardLabel: { fontSize: 12, fontWeight: 700, color: '#7A8A9A', textTransform: 'uppercase', letterSpacing: 0.4, margin: '0 0 6px' },
  cardValue: { fontSize: 28, fontWeight: 800, margin: 0 },
  cardSub:   { fontSize: 12, color: '#9AAAB8', margin: '4px 0 0' },
};

const rm = {
  th: { padding: '10px 12px', textAlign: 'left', fontSize: 11, fontWeight: 700, color: '#7A8A9A', textTransform: 'uppercase', letterSpacing: 0.4, borderBottom: '1px solid #E2E8F0' },
};

const cu = {
  label:  { display: 'block', fontSize: 12, fontWeight: 700, color: '#7A8A9A', textTransform: 'uppercase', letterSpacing: 0.4, marginBottom: 6, textAlign: 'left' },
  select: { width: '100%', padding: '11px 14px', borderRadius: 8, border: '1.5px solid #D0DCE8', fontSize: 14, outline: 'none', boxSizing: 'border-box', fontFamily: 'inherit', background: '#fff' },
  credRow:{ display: 'flex', flexDirection: 'column', gap: 3, padding: '10px 0', borderBottom: '1px solid #F0F4F8' },
  credLabel: { fontSize: 11, fontWeight: 700, color: '#7A8A9A', textTransform: 'uppercase', letterSpacing: 0.4 },
  credVal:   { fontSize: 15, fontWeight: 600, color: '#1A3C5E' },
};

export default HrManager;