/**
 * Admin.jsx – Slirus Global Limited Applications Dashboard
 *
 * Features:
 *  - Firebase Auth login / logout (email + password)
 *  - Realtime listener on applications collection and settings/applicationStatus
 *  - Toggle open/closed status per career track
 *  - Filter applications by track, status, and free-text search
 *  - Inline status update (Shortlist / Reject) — calls POST /api/send-email
 *    (server.js → Nodemailer + Mailtrap API) to notify the applicant by email
 *  - Detail modal with full applicant data + status actions + PDF download
 *  - Online interview: "Online" button (shortlisted only) emails the applicant a private
 *    link to Interview.jsx via POST /api/interview/invite. When the applicant finishes (or the
 *    30 minutes run out) a score card pops up here and "Select Round 2" appears for the
 *    in-person interview.
 *  - Admin-copy PDF generation (jsPDF, lazy-loaded)
 *  - Hiring approval: once an applicant has passed BOTH interviews (online + in-person) the
 *    "Approve as Employee" button writes hiringApprovals/{applicationId} — a snapshot of the CV
 *    that HrManager.jsx uses to pre-fill the employee profile + background record, and that
 *    CeoManager.jsx uses to provision the login with almost nothing left to type.
 *    Pipeline: Admin approves → HR onboards → CEO provisions the account (see utils/hiringPipeline.js).
 *  - Appointment letter: for an approved hire, the CEO/Admin CREATES the Letter of Appointment here
 *    (position, grade/salary, start date, probation…), the PDF is emailed to the applicant as an
 *    attachment (POST /api/appointment/send) and saved to appointmentLetters/{applicationId}.
 *    HrManager.jsx can only DOWNLOAD that letter, so HR and Admin always hold the same document.
 *
 * No prop drilling issues — state lives at Admin level and is passed explicitly.
 * All Firebase calls are try/catch with user-friendly error feedback.
 */

import React, { useState, useEffect, useCallback, useRef } from 'react';
import { db, auth } from '../firebase/firebase';
import { collection, updateDoc, deleteDoc, doc, setDoc, onSnapshot, serverTimestamp, writeBatch } from 'firebase/firestore';
import { signInWithEmailAndPassword, signOut, onAuthStateChanged } from 'firebase/auth';
import Layout from '../components/Layout';
import { CAREER_TRACKS } from './careerTracks';
import { loadLogoDataUrl, drawLetterhead, drawFooter, hexToRgb } from '../utils/pdfBrand';
import { generateProjectRequestPDF, generateProjectProposalPDF } from '../utils/projectPdf';
import {
  HIRING_COLLECTION, HIRING_STAGES, HIRING_STEPS, HIRING_STAGE_META, HR_DEPARTMENTS, HR_CONTRACT_TYPES,
  SENIORITY_LEVELS, INTERN_CONTRACT, placementForTrack, buildApprovalSnapshot,
} from '../utils/hiringPipeline';
import {
  LETTER_COLLECTION, JOB_GRADES, REPORTS_TO_OPTIONS, DEFAULT_PROBATION_MONTHS,
  fmtMoney, fmtLetterDate, todayISO, letterRefNo, downloadAppointmentLetter, appointmentLetterBase64,
} from '../utils/appointmentLetter';
import {
  PLACEMENT_COLLECTION, INTERN_FOCUS_AREAS, INTERNSHIP_DURATION_WEEKS, addWeeksISO,
  placementRefNo, downloadPlacementLetter, placementLetterBase64,
} from '../utils/placementLetter';
import {
  SERVICE_CATEGORIES, CONTRACT_STATUS_CONFIG, CONTRACT_TYPE_FIELDS, CONTRACT_TYPE_SECTION_TITLE,
  generateContractPDF, generateBothContractCopies,
} from '../utils/contractPdf';

// ─── API Base URL ─────────────────────────────────────────────────────────────
const API_URL = import.meta.env.VITE_API_URL || '';

// ─── PDF Generator (Admin Copy) ───────────────────────────────────────────────
const generateAdminPDF = async (app) => {
  const { jsPDF } = await import('jspdf');
  const track    = CAREER_TRACKS.find(t => t.key === app.trackKey);
  const hexColor = app.trackColor || track?.color || '#1A3C5E';
  const logoDataUrl = await loadLogoDataUrl();
  const pdf = new jsPDF({ unit: 'mm', format: 'a4' });
  const PW = 210, M = 20, CW = PW - M * 2;
  let y = 20;

  const newPage = () => { pdf.addPage(); y = 20; };
  const checkY  = (n = 10) => { if (y + n > 275) newPage(); };

  const submittedDate = app.submittedAt?.toDate
    ? app.submittedAt.toDate().toLocaleDateString('en-UG') : '—';

  // Header (logo + letterhead)
  y = drawLetterhead(pdf, {
    logoDataUrl,
    eyebrow: 'Employment Application — Admin Copy',
    rightLines: [`Position: ${app.program || '—'}`, `Submitted: ${submittedDate}`],
  });
  y += 4;

  const [cr, cg, cb] = hexToRgb(hexColor);
  pdf.setDrawColor(cr, cg, cb); pdf.setLineWidth(0.8);
  pdf.line(M, y, PW - M, y); y += 6;

  // Status badge
  const statusMap = { Shortlisted: [16, 185, 129], Unqualified: [239, 68, 68], Pending: [245, 158, 11] };
  const [sr, sg, sb] = statusMap[app.status] || statusMap.Pending;
  pdf.setFillColor(sr, sg, sb);
  pdf.roundedRect(M, y, 38, 7, 2, 2, 'F');
  pdf.setFontSize(8); pdf.setFont('helvetica', 'bold'); pdf.setTextColor(255, 255, 255);
  pdf.text((app.status || 'Pending').toUpperCase(), M + 19, y + 5, { align: 'center' });
  y += 14;

  const section = (title) => {
    checkY(14);
    pdf.setFillColor(240, 244, 248);
    pdf.rect(M, y, CW, 7, 'F');
    pdf.setFontSize(9); pdf.setFont('helvetica', 'bold'); pdf.setTextColor(26, 60, 94);
    pdf.text(title.toUpperCase(), M + 3, y + 5); y += 10;
  };
  const row = (label, value) => {
    if (!value) return;
    checkY(7);
    pdf.setFontSize(9); pdf.setFont('helvetica', 'bold'); pdf.setTextColor(90, 122, 154);
    pdf.text(label + ':', M, y);
    pdf.setFont('helvetica', 'normal'); pdf.setTextColor(26, 60, 94);
    const lines = pdf.splitTextToSize(String(value), CW - 45);
    pdf.text(lines, M + 44, y); y += lines.length * 5 + 2;
  };
  const multiRow = (label, value) => {
    if (!value) return;
    checkY(10);
    if (label) {
      pdf.setFontSize(9); pdf.setFont('helvetica', 'bold'); pdf.setTextColor(90, 122, 154);
      pdf.text(label + ':', M, y); y += 5;
    }
    pdf.setFont('helvetica', 'normal'); pdf.setTextColor(26, 60, 94);
    pdf.splitTextToSize(String(value), CW).forEach(l => { checkY(5); pdf.text(l, M, y); y += 5; });
    y += 2;
  };

  section('1. Personal Information');
  row('Full Name', app.fullName); row('Date of Birth', app.dob);
  row('Age', app.age); row('Gender', app.gender); y += 2;

  section('2. Contact Information');
  row('Phone', app.phone); row('Email', app.email);
  row('Address', app.physicalAddress); row('District', app.district); y += 2;

  if (app.coverNote?.trim()) { section('3. Cover Note'); multiRow('', app.coverNote); y += 2; }

  section('4. Education History');
  (app.education || []).forEach((e, i) => {
    if (!e.institution) return;
    checkY(18);
    pdf.setFontSize(8.5); pdf.setFont('helvetica', 'bold'); pdf.setTextColor(26, 60, 94);
    pdf.text(`${i + 1}. ${e.institution}`, M + 2, y); y += 5;
    row('  Year', e.year); row('  Level', e.level); row('  Award', e.award); y += 1;
  });

  section('5. Work Experience');
  const hasExp = (app.experience || []).some(e => e.employer);
  if (hasExp) {
    (app.experience || []).forEach((e, i) => {
      if (!e.employer) return;
      checkY(20);
      pdf.setFontSize(8.5); pdf.setFont('helvetica', 'bold'); pdf.setTextColor(26, 60, 94);
      pdf.text(`${i + 1}. ${e.employer} — ${e.role}`, M + 2, y); y += 5;
      row('  Period', e.period);
      if (e.duties) multiRow('  Duties', e.duties); y += 1;
    });
  } else {
    pdf.setFontSize(9); pdf.setFont('helvetica', 'italic'); pdf.setTextColor(150, 150, 150);
    pdf.text('No work experience provided.', M + 2, y); y += 7;
  }

  const hobbies = (app.hobbies || []).filter(Boolean);
  if (hobbies.length) { section('6. Hobbies & Interests'); multiRow('', hobbies.join(', ')); y += 2; }

  section('7. Professional Referees');
  (app.referees || []).forEach((r, i) => {
    if (!r.name) return;
    checkY(18);
    pdf.setFontSize(8.5); pdf.setFont('helvetica', 'bold'); pdf.setTextColor(26, 60, 94);
    pdf.text(`${i + 1}. ${r.name}`, M + 2, y); y += 5;
    row('  Title', r.title); row('  Contact', r.contact); y += 1;
  });

  drawFooter(pdf, { note: 'Slirus Global Limited · Admin Copy', confidential: true });

  const safe = (app.fullName || 'applicant').replace(/\s+/g, '_');
  pdf.save(`Slirus_Admin_${safe}_${app.trackKey || 'app'}.pdf`);
};

// ─── Status Badge ─────────────────────────────────────────────────────────────
const STATUS_CONFIG = {
  Pending:     { bg: '#FEF3C7', color: '#92400E', dot: '#F59E0B' },
  Shortlisted: { bg: '#D1FAE5', color: '#065F46', dot: '#10B981' },
  Unqualified: { bg: '#FEE2E2', color: '#991B1B', dot: '#EF4444' },
};

const Badge = ({ status }) => {
  const cfg = STATUS_CONFIG[status] || STATUS_CONFIG.Pending;
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, background: cfg.bg, color: cfg.color, borderRadius: 20, padding: '3px 10px', fontSize: 12, fontWeight: 600 }}>
      <span style={{ width: 7, height: 7, borderRadius: '50%', background: cfg.dot, flexShrink: 0 }} />
      {status || 'Pending'}
    </span>
  );
};

// ─── Online interview helpers ─────────────────────────────────────────────────
const INTERVIEW_PASS_PERCENT = 60; // guide colour only — the Admin decides who goes to round 2

const interviewTone = (percent) =>
  percent >= INTERVIEW_PASS_PERCENT
    ? { bg: '#D1FAE5', color: '#065F46', dot: '#10B981' }
    : { bg: '#FEF3C7', color: '#92400E', dot: '#F59E0B' };

// Small chip under the status badge in the table.
const InterviewChip = ({ app }) => {
  if (app.secondRound === 'Selected') {
    return (
      <div style={{ marginTop: 5, display: 'flex', gap: 5, flexWrap: 'wrap' }}>
        <span style={{ ...ic.chip, background: '#E0E7FF', color: '#3730A3' }}>★ Round 2 selected</span>
        {app.secondRoundEmailSent === false && <span style={{ ...ic.chip, background: '#FEE2E2', color: '#991B1B' }}>⚠ Email not sent</span>}
      </div>
    );
  }
  if (app.interviewStatus === 'completed') {
    const t = interviewTone(app.interviewPercent);
    return <div style={{ marginTop: 5 }}><span style={{ ...ic.chip, background: t.bg, color: t.color }}>Online {app.interviewScore}/{app.interviewTotal} · {app.interviewPercent}%</span></div>;
  }
  if (app.interviewStatus === 'in_progress') return <div style={{ marginTop: 5 }}><span style={{ ...ic.chip, background: '#DBEAFE', color: '#1D4ED8' }}>Online in progress…</span></div>;
  if (app.interviewStatus === 'invited')     return <div style={{ marginTop: 5 }}><span style={{ ...ic.chip, background: '#F1F5F9', color: '#475569' }}>Online link sent</span></div>;
  return null;
};
// Date / time / venue form shown when the Admin presses "Select Round 2".
const Round2Modal = ({ app, onCancel, onConfirm, busy, initial, isUpdate }) => {
  const today = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  const [form, setForm] = useState(initial || { date: '', time: '', venue: '', note: '' });
  const [err, setErr] = useState('');
  const set = (k) => (e) => setForm(f => ({ ...f, [k]: e.target.value }));

  const submit = (e) => {
    e.preventDefault();
    if (!form.date || form.date < today) { setErr('Choose today or a future date.'); return; }
    if (!form.time)                      { setErr('Choose the interview time.'); return; }
    if (!form.venue.trim())              { setErr('Enter the venue.'); return; }
    setErr('');
    onConfirm({ ...form, venue: form.venue.trim(), note: form.note.trim() });
  };
  const fld = { width: '100%', boxSizing: 'border-box', padding: '10px 12px', fontSize: 14, border: '1.5px solid #CBD5E1', borderRadius: 8, fontFamily: 'inherit', color: '#1A3C5E' };
  const lbl = { display: 'block', fontSize: 12, fontWeight: 700, color: '#5A7A9A', margin: '12px 0 5px' };

  return (
    <div style={{ ...ms.overlay, zIndex: 2100 }} onClick={busy ? undefined : onCancel}>
      <form style={{ ...ms.modal, maxWidth: 480, padding: 24 }} onClick={e => e.stopPropagation()} onSubmit={submit}>
        <h3 style={{ margin: 0, color: '#1A3C5E', fontSize: 17 }}>{isUpdate ? 'Update Round 2 details & resend' : 'Round 2 — in-person interview'}</h3>
        <p style={{ margin: '4px 0 0', color: '#5A7A9A', fontSize: 13 }}>
          {app.fullName} · {app.program}. {isUpdate ? 'The email is sent again marked as an update; change anything that has moved.' : `These details are emailed to ${app.email}.`}
        </p>

        <div style={{ display: 'flex', gap: 12 }}>
          <div style={{ flex: 1 }}>
            <label style={lbl} htmlFor="r2-date">Date</label>
            <input id="r2-date" type="date" min={today} value={form.date} onChange={set('date')} style={fld} required />
          </div>
          <div style={{ flex: 1 }}>
            <label style={lbl} htmlFor="r2-time">Time</label>
            <input id="r2-time" type="time" value={form.time} onChange={set('time')} style={fld} required />
          </div>
        </div>

        <label style={lbl} htmlFor="r2-venue">Venue</label>
        <input id="r2-venue" type="text" maxLength={200} value={form.venue} onChange={set('venue')} style={fld}
               placeholder="e.g. Slirus head office, Plot 12 Main Street, Lira — Boardroom" required />

        <label style={lbl} htmlFor="r2-note">Note to the applicant (optional)</label>
        <textarea id="r2-note" rows={3} maxLength={500} value={form.note} onChange={set('note')} style={{ ...fld, resize: 'vertical' }}
                  placeholder="e.g. Ask for the HR office at reception. Bring a pen." />

        {err && <div style={{ marginTop: 12, background: '#FEE2E2', color: '#991B1B', borderRadius: 8, padding: '8px 12px', fontSize: 13, fontWeight: 600 }}>{err}</div>}

        <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end', marginTop: 20 }}>
          <button type="button" style={{ ...ms.actionBtn, background: '#F1F5F9', color: '#475569' }} onClick={onCancel} disabled={busy}>Cancel</button>
          <button type="submit" style={{ ...ms.actionBtn, background: '#1A3C5E', color: '#fff', opacity: busy ? 0.6 : 1 }} disabled={busy}>
            {busy ? 'Sending…' : isUpdate ? 'Save & resend email' : 'Select & send invitation'}
          </button>
        </div>
      </form>
    </div>
  );
};

const ic = { chip: { display: 'inline-block', borderRadius: 12, padding: '2px 9px', fontSize: 11, fontWeight: 700 } };

// Pop-up result cards, top-right of the dashboard.
const InterviewAlerts = ({ alerts, onSelectRound2, onHire, onView, onDismiss, busyId }) => {
  if (!alerts.length) return null;
  return (
    <div style={{ position: 'fixed', top: 18, right: 18, zIndex: 2000, display: 'flex', flexDirection: 'column', gap: 12, width: 340, maxWidth: 'calc(100vw - 36px)', maxHeight: 'calc(100vh - 36px)', overflowY: 'auto' }}>
      {alerts.map(a => {
        const t = interviewTone(a.percent);
        return (
          <div key={a.id} role="status" style={{ background: '#fff', borderRadius: 12, border: '1px solid #E2E8F0', borderLeft: `5px solid ${t.dot}`, boxShadow: '0 8px 30px rgba(0,0,0,0.18)', padding: '14px 16px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
              <div style={{ fontSize: 12, fontWeight: 700, color: '#7A8A9A' }}>Online interview finished</div>
              <button onClick={() => onDismiss(a.id)} title="Dismiss" style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#7A8A9A', fontSize: 16, lineHeight: 1, padding: 0 }}>✕</button>
            </div>
            <div style={{ fontSize: 15, fontWeight: 800, color: '#1A3C5E', marginTop: 4 }}>{a.name}</div>
            <div style={{ fontSize: 12, color: '#5A7A9A', marginBottom: 8 }}>{a.program}</div>
            <div style={{ display: 'flex', alignItems: 'baseline', gap: 8 }}>
              <span style={{ fontSize: 30, fontWeight: 800, color: t.color }}>{a.score}<span style={{ fontSize: 16, color: '#7A8A9A' }}> / {a.total}</span></span>
              <span style={{ ...ic.chip, background: t.bg, color: t.color }}>{a.percent}%</span>
            </div>
            {(a.autoClosed || a.violations > 0) && (
              <div style={{ fontSize: 12, color: '#92400E', background: '#FFFBEB', borderRadius: 6, padding: '6px 8px', marginTop: 8, lineHeight: 1.5 }}>
                {a.reason === 'timeout' ? 'Closed automatically at the 30-minute limit. ' : a.reason === 'violations' ? 'Closed automatically after repeated rule warnings. ' : ''}
                {a.violations > 0 ? `${a.violations} rule warning${a.violations > 1 ? 's' : ''} recorded.` : ''}
              </div>
            )}
            <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
              <button
                style={{ flex: 1, background: '#1A3C5E', color: '#fff', border: 'none', borderRadius: 7, padding: '8px 10px', fontSize: 12, fontWeight: 700, cursor: 'pointer', opacity: busyId === a.id ? 0.6 : 1 }}
                onClick={() => (a.isIntern ? onHire(a.id) : onSelectRound2(a.id))} disabled={busyId === a.id}
              >{a.isIntern ? 'Approve as Intern (placement letter)' : 'Select for Round 2 (in-person)'}</button>
              <button style={{ background: '#EFF6FF', color: '#1D4ED8', border: 'none', borderRadius: 7, padding: '8px 12px', fontSize: 12, fontWeight: 700, cursor: 'pointer' }} onClick={() => onView(a.id)}>View</button>
            </div>
          </div>
        );
      })}
    </div>
  );
};

// ─── Track Toggle Card ────────────────────────────────────────────────────────
const TrackToggle = ({ track, isOpen, onToggle, toggling, appCount }) => (
  <div style={{ ...tt.card, borderTop: `3px solid ${track.color}` }}>
    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 10 }}>
      {track.tag && <span style={{ ...tt.tag, background: track.lightBg || '#EFF6FF', color: track.color }}>{track.tag}</span>}
      <span style={{ fontSize: 12, color: '#7A8A9A', fontWeight: 600, marginLeft: 'auto' }}>{appCount} applied</span>
    </div>
    <h4 style={{ ...tt.title, color: track.color }}>{track.title}</h4>
    {track.description && <p style={tt.desc}>{track.description}</p>}
    <div style={tt.footer}>
      <span style={{ ...tt.status, color: isOpen ? '#065F46' : '#991B1B' }}>
        {isOpen ? '● Open' : '● Closed'}
      </span>
      <button
        style={{ ...tt.btn, background: isOpen ? '#FEE2E2' : '#D1FAE5', color: isOpen ? '#991B1B' : '#065F46' }}
        onClick={() => onToggle(track.key, isOpen)}
        disabled={toggling === track.key}
      >
        {toggling === track.key ? '…' : isOpen ? 'Close' : 'Open'}
      </button>
    </div>
  </div>
);

// ─── Hiring approval (Admin → HR → CEO) ───────────────────────────────────────
// Access roles offered here are exactly the JOB_ROLES in CeoManager.jsx.
const ACCESS_ROLES = ['Secretary', 'Accountant', 'HR Officer', 'Sales Officer', 'Marketing Officer', 'Operations Officer', 'Technical Staff', 'Executive'];

// Four-step progress strip: Interviews passed → Employee profile → Login account → Onboarded.
const HireStepper = ({ stage }) => {
  const current = stage ? (HIRING_STAGE_META[stage]?.step ?? 2) : 1;
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
      {HIRING_STEPS.map((label, i) => {
        const n = i + 1;
        const done = n < current || (stage === HIRING_STAGES.COMPLETED);
        const active = n === current && stage !== HIRING_STAGES.COMPLETED;
        return (
          <React.Fragment key={label}>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, fontWeight: 700, color: done ? '#065F46' : active ? '#1A3C5E' : '#94A3B8' }}>
              <span style={{ width: 20, height: 20, borderRadius: '50%', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontSize: 11, background: done ? '#10B981' : active ? '#1A3C5E' : '#E2E8F0', color: done || active ? '#fff' : '#64748B' }}>{done ? '✓' : n}</span>
              {label}
            </span>
            {n < HIRING_STEPS.length && <span style={{ width: 14, height: 2, background: done ? '#10B981' : '#E2E8F0' }} />}
          </React.Fragment>
        );
      })}
    </div>
  );
};

// Chip under the status badge in the applications table.
// Interns get a Placement Letter from HR, not an appointment letter.
const isInternHire = (app, approval) => app?.type === 'Internship' || approval?.proposedContractType === INTERN_CONTRACT;

const HireChip = ({ app, approval, letter }) => {
  if (approval) {
    const m = HIRING_STAGE_META[approval.stage] || HIRING_STAGE_META.awaiting_hr;
    return (
      <div style={{ marginTop: 5, display: 'flex', gap: 5, flexWrap: 'wrap' }}>
        <span style={{ ...ic.chip, background: m.bg, color: m.color }}>Hire · {m.short}</span>
        {letter && (letter.emailStatus === 'sent'
          ? <span style={{ ...ic.chip, background: '#FFF7ED', color: '#9A3412' }}>✉ Letter sent</span>
          : <span style={{ ...ic.chip, background: '#FEE2E2', color: '#991B1B' }}>⚠ Letter not emailed</span>)}
      </div>
    );
  }
  if (app.secondRound === 'Selected') return <div style={{ marginTop: 5 }}><span style={{ ...ic.chip, background: '#E0E7FF', color: '#3730A3' }}>Round 2 selected</span></div>;
  return null;
};

// Form for creating / re-issuing the Letter of Appointment of an approved hire.
// Only Admin has this form — HrManager.jsx can just download the result.
const LetterModal = ({ app, approval, letter, onCancel, onConfirm, busy }) => {
  const isUpdate = !!letter;
  const today = todayISO();
  const plusDays = (iso, n) => { const d = new Date(`${iso}T00:00:00`); d.setDate(d.getDate() + n); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };
  const contractTypes = HR_CONTRACT_TYPES.filter(c => c !== INTERN_CONTRACT);

  const [form, setForm] = useState(() => letter ? {
    position: letter.position || '', department: letter.department || '', contractType: letter.contractType || 'Probation',
    startDate: letter.startDate || '', contractEnd: letter.contractEnd || '', probationMonths: letter.probationMonths || DEFAULT_PROBATION_MONTHS,
    jobGradeCode: letter.jobGradeCode || JOB_GRADES[0].code, reportsTo: letter.reportsTo || 'Manager', placeOfWork: letter.placeOfWork || '',
    acceptBy: letter.acceptBy && letter.acceptBy >= today ? letter.acceptBy : plusDays(today, 7),
    specialConditions: letter.specialConditions || '', signatoryName: letter.signatoryName || '', signatoryTitle: letter.signatoryTitle || 'Chief Executive Officer',
  } : {
    position: approval?.proposedPosition || app.program || '',
    department: approval?.proposedDepartment || HR_DEPARTMENTS[0],
    contractType: contractTypes.includes(approval?.proposedContractType) ? approval.proposedContractType : (contractTypes[0] || 'Probation'),
    startDate: approval?.proposedStartDate || '', contractEnd: '', probationMonths: DEFAULT_PROBATION_MONTHS,
    jobGradeCode: JOB_GRADES[0].code, reportsTo: REPORTS_TO_OPTIONS[0], placeOfWork: '',
    acceptBy: plusDays(today, 7), specialConditions: '', signatoryName: '', signatoryTitle: 'Chief Executive Officer',
  });
  const [err, setErr] = useState('');
  const set = (k) => (e) => setForm(f => ({ ...f, [k]: e.target.value }));
  const grade = JOB_GRADES.find(g => g.code === form.jobGradeCode);

  const clean = () => ({
    ...form,
    position: form.position.trim(), placeOfWork: form.placeOfWork.trim(), specialConditions: form.specialConditions.trim(),
    signatoryName: form.signatoryName.trim(), signatoryTitle: form.signatoryTitle.trim(),
    probationMonths: form.contractType === 'Probation' ? Number(form.probationMonths) : null,
    contractEnd: form.contractType === 'Permanent' ? '' : form.contractEnd,
  });
  const check = (f) => {
    if (!f.position)            return 'Enter the position / job title.';
    if (!f.startDate)           return 'Choose the start date.';
    if (!isUpdate && f.startDate < today) return 'The start date cannot be in the past.';
    if (!f.placeOfWork)         return 'Enter the place of work.';
    if (!f.acceptBy || f.acceptBy < today) return 'Choose a reply-by date that is today or later.';
    if (f.contractType === 'Fixed-Term' && !f.contractEnd) return 'A fixed-term contract needs an end date.';
    if (f.contractEnd && f.contractEnd <= f.startDate)     return 'The contract end date must be after the start date.';
    if (f.contractType === 'Probation' && !(f.probationMonths >= 1 && f.probationMonths <= DEFAULT_PROBATION_MONTHS)) return `Probation must be 1 to ${DEFAULT_PROBATION_MONTHS} months.`;
    return '';
  };
  const submit = (e) => { e.preventDefault(); const f = clean(); const m = check(f); if (m) { setErr(m); return; } setErr(''); onConfirm(f); };
  const preview = async () => {
    try {
      await downloadAppointmentLetter({ ...clean(), name: app.fullName, email: app.email, refNo: letter?.refNo || letterRefNo(app.id, today), issueDate: today });
    } catch (e) { setErr('Could not build the preview: ' + e.message); }
  };

  const fld = { width: '100%', boxSizing: 'border-box', padding: '10px 12px', fontSize: 14, border: '1.5px solid #CBD5E1', borderRadius: 8, fontFamily: 'inherit', color: '#1A3C5E', background: '#fff' };
  const lbl = { display: 'block', fontSize: 12, fontWeight: 700, color: '#5A7A9A', margin: '12px 0 5px' };
  const row = { display: 'flex', gap: 12 };

  return (
    <div style={{ ...ms.overlay, zIndex: 2100 }} onClick={busy ? undefined : onCancel}>
      <form style={{ ...ms.modal, maxWidth: 580 }} onClick={e => e.stopPropagation()} onSubmit={submit}>
        <div style={{ ...ms.header, borderTop: '4px solid #EA580C' }}>
          <div>
            <h3 style={{ margin: 0, color: '#1A3C5E', fontSize: 17 }}>{isUpdate ? 'Edit / resend appointment letter' : 'Create appointment letter'}</h3>
            <p style={{ margin: '4px 0 0', color: '#5A7A9A', fontSize: 13 }}>{app.fullName} · {app.email}</p>
          </div>
          <button type="button" style={ms.closeBtn} onClick={onCancel} disabled={busy} title="Close">✕</button>
        </div>

        <div style={ms.body}>
          <p style={{ fontSize: 13, color: '#5A7A9A', lineHeight: 1.6, margin: '0 0 4px' }}>
            The letter is saved for <strong>HR to download</strong> and emailed to the applicant as a <strong>PDF attachment</strong>.
            Salary comes from the official job-grade table, so it always matches what HR records.
            {isUpdate && letter.emailStatus === 'sent' && <> An earlier letter was already emailed; the new one will be marked as an update.</>}
          </p>

          <label style={lbl} htmlFor="lt-pos">Position / job title</label>
          <input id="lt-pos" style={fld} maxLength={200} value={form.position} onChange={set('position')} />

          <div style={row}>
            <div style={{ flex: 1 }}>
              <label style={lbl} htmlFor="lt-dept">Department</label>
              <select id="lt-dept" style={fld} value={form.department} onChange={set('department')}>
                {HR_DEPARTMENTS.map(d => <option key={d} value={d}>{d}</option>)}
              </select>
            </div>
            <div style={{ flex: 1 }}>
              <label style={lbl} htmlFor="lt-ct">Contract type</label>
              <select id="lt-ct" style={fld} value={form.contractType} onChange={set('contractType')}>
                {contractTypes.map(c => <option key={c} value={c}>{c}</option>)}
              </select>
            </div>
          </div>

          <div style={row}>
            <div style={{ flex: 1 }}>
              <label style={lbl} htmlFor="lt-start">Start date</label>
              <input id="lt-start" type="date" min={isUpdate ? undefined : today} style={fld} value={form.startDate} onChange={set('startDate')} />
            </div>
            {form.contractType === 'Probation' && (
              <div style={{ flex: 1 }}>
                <label style={lbl} htmlFor="lt-prob">Probation (months)</label>
                <input id="lt-prob" type="number" min={1} max={DEFAULT_PROBATION_MONTHS} style={fld} value={form.probationMonths} onChange={set('probationMonths')} />
              </div>
            )}
            {form.contractType !== 'Permanent' && form.contractType !== 'Probation' && (
              <div style={{ flex: 1 }}>
                <label style={lbl} htmlFor="lt-end">Contract end date</label>
                <input id="lt-end" type="date" min={form.startDate || today} style={fld} value={form.contractEnd} onChange={set('contractEnd')} />
              </div>
            )}
          </div>

          <div style={row}>
            <div style={{ flex: 1.3 }}>
              <label style={lbl} htmlFor="lt-grade">Job grade</label>
              <select id="lt-grade" style={fld} value={form.jobGradeCode} onChange={set('jobGradeCode')}>
                {JOB_GRADES.map(g => <option key={g.code} value={g.code}>{g.code} · {g.title}</option>)}
              </select>
            </div>
            <div style={{ flex: 1 }}>
              <label style={lbl}>Gross monthly salary</label>
              <div style={{ ...fld, background: '#F7F9FC', fontWeight: 700 }}>{grade ? fmtMoney(grade.baseSalary) : '—'}</div>
            </div>
          </div>

          <div style={row}>
            <div style={{ flex: 1 }}>
              <label style={lbl} htmlFor="lt-rep">Reports to</label>
              <select id="lt-rep" style={fld} value={form.reportsTo} onChange={set('reportsTo')}>
                {REPORTS_TO_OPTIONS.map(r => <option key={r} value={r}>{r}</option>)}
              </select>
            </div>
            <div style={{ flex: 1.4 }}>
              <label style={lbl} htmlFor="lt-place">Place of work</label>
              <input id="lt-place" style={fld} maxLength={200} value={form.placeOfWork} onChange={set('placeOfWork')} placeholder="e.g. Head office, Lira" />
            </div>
          </div>

          <label style={lbl} htmlFor="lt-accept">Applicant must reply by</label>
          <input id="lt-accept" type="date" min={today} style={fld} value={form.acceptBy} onChange={set('acceptBy')} />

          <label style={lbl} htmlFor="lt-special">Special conditions (optional)</label>
          <textarea id="lt-special" rows={2} maxLength={1000} style={{ ...fld, resize: 'vertical' }} value={form.specialConditions} onChange={set('specialConditions')} />

          <div style={row}>
            <div style={{ flex: 1 }}>
              <label style={lbl} htmlFor="lt-sn">Signatory name (optional)</label>
              <input id="lt-sn" style={fld} maxLength={120} value={form.signatoryName} onChange={set('signatoryName')} placeholder="Leave blank to sign by hand" />
            </div>
            <div style={{ flex: 1 }}>
              <label style={lbl} htmlFor="lt-st">Signatory title</label>
              <input id="lt-st" style={fld} maxLength={80} value={form.signatoryTitle} onChange={set('signatoryTitle')} />
            </div>
          </div>

          {err && <div style={{ marginTop: 14, background: '#FEE2E2', color: '#991B1B', borderRadius: 8, padding: '8px 12px', fontSize: 13, fontWeight: 600 }}>{err}</div>}
        </div>

        <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end', padding: '14px 24px', borderTop: '1px solid #E2E8F0', flexWrap: 'wrap' }}>
          <button type="button" style={{ ...ms.actionBtn, background: '#F1F5F9', color: '#475569' }} onClick={onCancel} disabled={busy}>Cancel</button>
          <button type="button" style={{ ...ms.actionBtn, background: '#FFF7ED', color: '#9A3412' }} onClick={preview} disabled={busy}>⬇ Download preview</button>
          <button type="submit" style={{ ...ms.actionBtn, background: '#EA580C', color: '#fff', opacity: busy ? 0.6 : 1 }} disabled={busy}>
            {busy ? 'Sending…' : isUpdate ? 'Save & email letter' : 'Create & email letter'}
          </button>
        </div>
      </form>
    </div>
  );
};

// Form for creating / re-issuing the Internship Placement (acceptance) Letter of an approved intern.
// Interns only sit the ONLINE interview, so this letter is their offer. HrManager.jsx can only download it.
const PlacementLetterModal = ({ app, approval, letter, onCancel, onConfirm, busy }) => {
  const isUpdate = !!letter;
  const today = todayISO();
  const plusDays = (iso, n) => { const d = new Date(`${iso}T00:00:00`); d.setDate(d.getDate() + n); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };

  const [form, setForm] = useState(() => letter ? {
    position: letter.position || '', department: letter.department || '', focusArea: letter.focusArea || '',
    startDate: letter.startDate || '', reportsTo: letter.reportsTo || REPORTS_TO_OPTIONS[0], placeOfWork: letter.placeOfWork || '',
    acceptBy: letter.acceptBy && letter.acceptBy >= today ? letter.acceptBy : plusDays(today, 7),
    specialConditions: letter.specialConditions || '', signatoryName: letter.signatoryName || '', signatoryTitle: letter.signatoryTitle || 'Chief Executive Officer',
  } : {
    position: approval?.proposedPosition || app.program || '',
    department: approval?.proposedDepartment || HR_DEPARTMENTS[0],
    focusArea: INTERN_FOCUS_AREAS.find(f => f.toLowerCase() === String(approval?.internFocusArea || '').trim().toLowerCase()) || '',
    startDate: approval?.proposedStartDate || '', reportsTo: REPORTS_TO_OPTIONS[0], placeOfWork: '',
    acceptBy: plusDays(today, 7), specialConditions: '', signatoryName: '', signatoryTitle: 'Chief Executive Officer',
  });
  const [err, setErr] = useState('');
  const set = (k) => (e) => setForm(f => ({ ...f, [k]: e.target.value }));
  const endDate = form.startDate ? addWeeksISO(form.startDate, INTERNSHIP_DURATION_WEEKS) : '';

  const clean = () => ({
    ...form,
    position: form.position.trim(), placeOfWork: form.placeOfWork.trim(), specialConditions: form.specialConditions.trim(),
    signatoryName: form.signatoryName.trim(), signatoryTitle: form.signatoryTitle.trim(), endDate,
  });
  const check = (f) => {
    if (!f.position)    return 'Enter the internship position / title.';
    if (!f.focusArea)   return 'Choose the focus (learning) area.';
    if (!f.startDate)   return 'Choose the start date.';
    if (!isUpdate && f.startDate < today) return 'The start date cannot be in the past.';
    if (!f.placeOfWork) return 'Enter the place of work.';
    if (!f.acceptBy || f.acceptBy < today) return 'Choose a reply-by date that is today or later.';
    return '';
  };
  const submit = (e) => { e.preventDefault(); const f = clean(); const m = check(f); if (m) { setErr(m); return; } setErr(''); onConfirm(f); };
  const preview = async () => {
    try {
      await downloadPlacementLetter({ ...clean(), name: app.fullName, email: app.email, refNo: letter?.refNo || placementRefNo(app.id, today), issueDate: today });
    } catch (e) { setErr('Could not build the preview: ' + e.message); }
  };

  const fld = { width: '100%', boxSizing: 'border-box', padding: '10px 12px', fontSize: 14, border: '1.5px solid #CBD5E1', borderRadius: 8, fontFamily: 'inherit', color: '#1A3C5E', background: '#fff' };
  const lbl = { display: 'block', fontSize: 12, fontWeight: 700, color: '#5A7A9A', margin: '12px 0 5px' };
  const row = { display: 'flex', gap: 12 };

  return (
    <div style={{ ...ms.overlay, zIndex: 2100 }} onClick={busy ? undefined : onCancel}>
      <form style={{ ...ms.modal, maxWidth: 580 }} onClick={e => e.stopPropagation()} onSubmit={submit}>
        <div style={{ ...ms.header, borderTop: '4px solid #D97706' }}>
          <div>
            <h3 style={{ margin: 0, color: '#1A3C5E', fontSize: 17 }}>{isUpdate ? 'Edit / resend placement letter' : 'Create internship placement letter'}</h3>
            <p style={{ margin: '4px 0 0', color: '#5A7A9A', fontSize: 13 }}>{app.fullName} · {app.email}</p>
          </div>
          <button type="button" style={ms.closeBtn} onClick={onCancel} disabled={busy} title="Close">✕</button>
        </div>

        <div style={ms.body}>
          <p style={{ fontSize: 13, color: '#5A7A9A', lineHeight: 1.6, margin: '0 0 4px' }}>
            Interns only sit the online interview, so this letter is their offer. It is saved for <strong>HR to download</strong> and emailed to the intern as a <strong>PDF attachment</strong>.
            It is a learning placement: no salary, grade, PAYE or NSSF. The programme runs <strong>{INTERNSHIP_DURATION_WEEKS} weeks</strong>.
            {isUpdate && letter.emailStatus === 'sent' && <> An earlier letter was already emailed; the new one will be marked as an update.</>}
          </p>

          <label style={lbl} htmlFor="pl-pos">Position / title</label>
          <input id="pl-pos" style={fld} maxLength={200} value={form.position} onChange={set('position')} />

          <div style={row}>
            <div style={{ flex: 1 }}>
              <label style={lbl} htmlFor="pl-dept">Department</label>
              <select id="pl-dept" style={fld} value={form.department} onChange={set('department')}>
                {HR_DEPARTMENTS.map(d => <option key={d} value={d}>{d}</option>)}
              </select>
            </div>
            <div style={{ flex: 1 }}>
              <label style={lbl} htmlFor="pl-focus">Focus area</label>
              <select id="pl-focus" style={fld} value={form.focusArea} onChange={set('focusArea')}>
                <option value="">Select…</option>
                {INTERN_FOCUS_AREAS.map(a => <option key={a} value={a}>{a}</option>)}
              </select>
            </div>
          </div>

          <div style={row}>
            <div style={{ flex: 1 }}>
              <label style={lbl} htmlFor="pl-start">Start date</label>
              <input id="pl-start" type="date" min={isUpdate ? undefined : today} style={fld} value={form.startDate} onChange={set('startDate')} />
            </div>
            <div style={{ flex: 1 }}>
              <label style={lbl}>End date ({INTERNSHIP_DURATION_WEEKS} weeks)</label>
              <div style={{ ...fld, background: '#F7F9FC', fontWeight: 700 }}>{endDate ? fmtLetterDate(endDate) : '—'}</div>
            </div>
          </div>

          <div style={row}>
            <div style={{ flex: 1 }}>
              <label style={lbl} htmlFor="pl-rep">Reports to</label>
              <select id="pl-rep" style={fld} value={form.reportsTo} onChange={set('reportsTo')}>
                {REPORTS_TO_OPTIONS.map(r => <option key={r} value={r}>{r}</option>)}
              </select>
            </div>
            <div style={{ flex: 1.4 }}>
              <label style={lbl} htmlFor="pl-place">Place of work</label>
              <input id="pl-place" style={fld} maxLength={200} value={form.placeOfWork} onChange={set('placeOfWork')} placeholder="e.g. Head office, Lira" />
            </div>
          </div>

          <label style={lbl} htmlFor="pl-accept">Intern must reply by</label>
          <input id="pl-accept" type="date" min={today} style={fld} value={form.acceptBy} onChange={set('acceptBy')} />

          <label style={lbl} htmlFor="pl-special">Special conditions (optional)</label>
          <textarea id="pl-special" rows={2} maxLength={1000} style={{ ...fld, resize: 'vertical' }} value={form.specialConditions} onChange={set('specialConditions')} />

          <div style={row}>
            <div style={{ flex: 1 }}>
              <label style={lbl} htmlFor="pl-sn">Signatory name (optional)</label>
              <input id="pl-sn" style={fld} maxLength={120} value={form.signatoryName} onChange={set('signatoryName')} placeholder="Leave blank to sign by hand" />
            </div>
            <div style={{ flex: 1 }}>
              <label style={lbl} htmlFor="pl-st">Signatory title</label>
              <input id="pl-st" style={fld} maxLength={80} value={form.signatoryTitle} onChange={set('signatoryTitle')} />
            </div>
          </div>

          {err && <div style={{ marginTop: 14, background: '#FEE2E2', color: '#991B1B', borderRadius: 8, padding: '8px 12px', fontSize: 13, fontWeight: 600 }}>{err}</div>}
        </div>

        <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end', padding: '14px 24px', borderTop: '1px solid #E2E8F0', flexWrap: 'wrap' }}>
          <button type="button" style={{ ...ms.actionBtn, background: '#F1F5F9', color: '#475569' }} onClick={onCancel} disabled={busy}>Cancel</button>
          <button type="button" style={{ ...ms.actionBtn, background: '#FEF3C7', color: '#92400E' }} onClick={preview} disabled={busy}>⬇ Download preview</button>
          <button type="submit" style={{ ...ms.actionBtn, background: '#D97706', color: '#fff', opacity: busy ? 0.6 : 1 }} disabled={busy}>
            {busy ? 'Sending…' : isUpdate ? 'Save & email letter' : 'Create & email letter'}
          </button>
        </div>
      </form>
    </div>
  );
};

// Confirmation form shown by "Approve as Employee" (or "Approve as Intern" for online-only interns).
const HireModal = ({ app, onCancel, onConfirm, busy }) => {
  const placement = placementForTrack(app.trackKey);
  const isIntern = app.type === 'Internship';
  const today = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  const [form, setForm] = useState({
    onlinePassed: app.interviewStatus === 'completed',
    inPersonPassed: isIntern, // interns have no in-person round
    notes: '',
    department: placement.department,
    position: app.program || '',
    contractType: isIntern ? INTERN_CONTRACT : 'Probation',
    startDate: '',
    role: placement.role,
    level: 'Staff',
  });
  const [err, setErr] = useState('');
  const set = (k) => (e) => setForm(f => ({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }));

  const submit = (e) => {
    e.preventDefault();
    if (!form.onlinePassed)   { setErr('Confirm the applicant passed the online interview.'); return; }
    if (!isIntern && !form.inPersonPassed) { setErr('Confirm the applicant passed the in-person interview.'); return; }
    if (!form.position.trim()) { setErr('Enter the position they are being hired into.'); return; }
    if (!form.startDate || form.startDate < today) { setErr('Choose today or a future start date.'); return; }
    setErr('');
    onConfirm({ ...form, position: form.position.trim(), notes: form.notes.trim() });
  };
  const fld = { width: '100%', boxSizing: 'border-box', padding: '10px 12px', fontSize: 14, border: '1.5px solid #CBD5E1', borderRadius: 8, fontFamily: 'inherit', color: '#1A3C5E', background: '#fff' };
  const lbl = { display: 'block', fontSize: 12, fontWeight: 700, color: '#5A7A9A', margin: '12px 0 5px' };
  const chk = { display: 'flex', gap: 10, alignItems: 'flex-start', fontSize: 13.5, color: '#1A3C5E', margin: '8px 0', cursor: 'pointer' };

  return (
    <div style={{ ...ms.overlay, zIndex: 2100 }} onClick={busy ? undefined : onCancel}>
      <form style={{ ...ms.modal, maxWidth: 560 }} onClick={e => e.stopPropagation()} onSubmit={submit}>
        <div style={{ ...ms.header, borderTop: '4px solid #10B981' }}>
          <div>
            <h3 style={{ margin: 0, color: '#1A3C5E', fontSize: 17 }}>{isIntern ? 'Approve as Intern' : 'Approve as Employee'}</h3>
            <p style={{ margin: '4px 0 0', color: '#5A7A9A', fontSize: 13 }}>{app.fullName} · {app.program}</p>
          </div>
          <button type="button" style={ms.closeBtn} onClick={onCancel} disabled={busy} title="Close">✕</button>
        </div>

        <div style={ms.body}>
          <HireStepper stage={null} />
          <p style={{ fontSize: 13, color: '#5A7A9A', lineHeight: 1.6, margin: '14px 0 4px' }}>
            Approving sends this applicant to <strong>HR</strong> with their CV details already filled in. HR then completes the
            employee profile and background record, and the <strong>CEO</strong> provisions the login account last.
          </p>

          <h4 style={{ ...ms.secTitle, color: '#1A3C5E', marginTop: 16 }}>1 · Interview outcome</h4>
          <label style={chk}>
            <input type="checkbox" checked={form.onlinePassed} onChange={set('onlinePassed')} style={{ marginTop: 3 }} />
            <span>Passed the <strong>online interview</strong>{app.interviewStatus === 'completed' ? ` (${app.interviewScore}/${app.interviewTotal} · ${app.interviewPercent}%)` : ''}</span>
          </label>
          {isIntern ? (
            <p style={{ fontSize: 12.5, color: '#92400E', background: '#FFFBEB', border: '1px solid #FDE68A', borderRadius: 8, padding: '8px 10px', margin: '8px 0' }}>
              Interns only sit the online interview — no in-person round. After approval, create their Internship Placement Letter.
            </p>
          ) : (
            <label style={chk}>
              <input type="checkbox" checked={form.inPersonPassed} onChange={set('inPersonPassed')} style={{ marginTop: 3 }} />
              <span>Passed the <strong>in-person interview</strong>{app.secondRoundDate ? ` (${app.secondRoundDate}${app.secondRoundVenue ? ' · ' + app.secondRoundVenue : ''})` : ''}</span>
            </label>
          )}
          <label style={lbl} htmlFor="hire-notes">Panel notes (optional, visible to HR)</label>
          <textarea id="hire-notes" rows={2} maxLength={1000} value={form.notes} onChange={set('notes')} style={{ ...fld, resize: 'vertical' }} placeholder="Strengths, conditions, salary expectations agreed…" />

          <h4 style={{ ...ms.secTitle, color: '#1A3C5E', marginTop: 20 }}>2 · Placement</h4>
          <div style={{ display: 'flex', gap: 12 }}>
            <div style={{ flex: 1 }}>
              <label style={lbl} htmlFor="hire-dept">Department</label>
              <select id="hire-dept" style={fld} value={form.department} onChange={set('department')}>
                {HR_DEPARTMENTS.map(d => <option key={d} value={d}>{d}</option>)}
              </select>
            </div>
            <div style={{ flex: 1 }}>
              <label style={lbl} htmlFor="hire-contract">Contract type</label>
              <select id="hire-contract" style={fld} value={form.contractType} onChange={set('contractType')}>
                {HR_CONTRACT_TYPES.map(c => <option key={c} value={c}>{c}</option>)}
              </select>
            </div>
          </div>
          <label style={lbl} htmlFor="hire-pos">Position / job title</label>
          <input id="hire-pos" style={fld} maxLength={200} value={form.position} onChange={set('position')} />
          <label style={lbl} htmlFor="hire-start">Start date</label>
          <input id="hire-start" type="date" min={today} style={fld} value={form.startDate} onChange={set('startDate')} />

          <h4 style={{ ...ms.secTitle, color: '#1A3C5E', marginTop: 20 }}>3 · Suggested system access (for the CEO)</h4>
          <div style={{ display: 'flex', gap: 12 }}>
            <div style={{ flex: 1.4 }}>
              <label style={lbl} htmlFor="hire-role">Access role</label>
              <select id="hire-role" style={fld} value={form.role} onChange={set('role')}>
                {ACCESS_ROLES.map(r => <option key={r} value={r}>{r}</option>)}
              </select>
            </div>
            <div style={{ flex: 1 }}>
              <label style={lbl} htmlFor="hire-level">Level</label>
              <select id="hire-level" style={fld} value={form.level} onChange={set('level')}>
                {SENIORITY_LEVELS.map(l => <option key={l} value={l}>{l}</option>)}
              </select>
            </div>
          </div>

          {err && <div style={{ marginTop: 14, background: '#FEE2E2', color: '#991B1B', borderRadius: 8, padding: '8px 12px', fontSize: 13, fontWeight: 600 }}>{err}</div>}
        </div>

        <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end', padding: '14px 24px', borderTop: '1px solid #E2E8F0' }}>
          <button type="button" style={{ ...ms.actionBtn, background: '#F1F5F9', color: '#475569' }} onClick={onCancel} disabled={busy}>Cancel</button>
          <button type="submit" style={{ ...ms.actionBtn, background: '#059669', color: '#fff', opacity: busy ? 0.6 : 1 }} disabled={busy}>
            {busy ? 'Approving…' : 'Approve & send to HR'}
          </button>
        </div>
      </form>
    </div>
  );
};

// ─── Detail Modal ─────────────────────────────────────────────────────────────
const DetailModal = ({ app, onClose, onStatusChange, statusUpdating, onOnline, onSecondRound, interviewBusy, approval, onHire, onWithdrawHire, letter, onLetter, onDownloadLetter }) => {
  const [pdfLoading, setPdfLoading] = useState(false);
  const [localStatus, setLocalStatus] = useState(app?.status);

  useEffect(() => { setLocalStatus(app?.status); }, [app?.status]);

  if (!app) return null;

  const track = CAREER_TRACKS.find(t => t.key === app.trackKey);
  const tc = app.trackColor || track?.color || '#2E6DA4';

  const handleStatusChange = async (newStatus) => {
    setLocalStatus(newStatus);
    await onStatusChange(app.id, newStatus);
  };

  const handlePDF = async () => {
    setPdfLoading(true);
    try { await generateAdminPDF({ ...app, status: localStatus }); }
    catch (err) { alert('PDF error: ' + err.message); }
    finally { setPdfLoading(false); }
  };

  const Sec = ({ title, children }) => (
    <div style={ms.section}>
      <h4 style={{ ...ms.secTitle, color: tc }}>{title}</h4>
      {children}
    </div>
  );
  const Row = ({ label, val }) => val
    ? <div style={ms.row}><span style={ms.label}>{label}</span><span style={ms.val}>{val}</span></div>
    : null;

  return (
    <div style={ms.overlay} onClick={onClose}>
      <div style={ms.modal} onClick={e => e.stopPropagation()}>
        {/* Modal header */}
        <div style={{ ...ms.header, borderTop: `4px solid ${tc}` }}>
          <div>
            <h3 style={{ margin: 0, color: '#1A3C5E', fontSize: 17 }}>{app.fullName}</h3>
            <p style={{ margin: '4px 0 0', color: '#5A7A9A', fontSize: 13 }}>
              {app.program}{app.type ? ` · ${app.type}` : ''}
            </p>
          </div>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <Badge status={localStatus} />
            <button style={ms.closeBtn} onClick={onClose} title="Close">✕</button>
          </div>
        </div>

        {/* Action bar */}
        <div style={ms.actionBar}>
          <button
            style={{ ...ms.actionBtn, background: '#D1FAE5', color: '#065F46', opacity: localStatus === 'Shortlisted' ? 0.45 : 1 }}
            onClick={() => handleStatusChange('Shortlisted')}
            disabled={localStatus === 'Shortlisted' || statusUpdating}
          >
            ✅ Shortlist
          </button>
          <button
            style={{ ...ms.actionBtn, background: '#FEE2E2', color: '#991B1B', opacity: localStatus === 'Unqualified' ? 0.45 : 1 }}
            onClick={() => handleStatusChange('Unqualified')}
            disabled={localStatus === 'Unqualified' || statusUpdating}
          >
            ✗ Reject
          </button>
          <button
            style={{ ...ms.actionBtn, background: '#EFF6FF', color: '#1D4ED8' }}
            onClick={handlePDF}
            disabled={pdfLoading}
          >
            {pdfLoading ? '⏳ Generating…' : '⬇ Download PDF'}
          </button>
          {app.interviewStatus !== 'completed' && (
            <button
              style={{ ...ms.actionBtn, background: '#E0F2FE', color: '#075985', opacity: (localStatus !== 'Shortlisted' || app.interviewStatus === 'in_progress') ? 0.4 : 1 }}
              onClick={() => onOnline(app)}
              disabled={localStatus !== 'Shortlisted' || app.interviewStatus === 'in_progress' || interviewBusy === app.id}
              title={localStatus !== 'Shortlisted' ? 'Shortlist the applicant first' : 'Email the online interview link'}
            >
              {interviewBusy === app.id ? '⏳ Sending…' : app.interviewStatus === 'invited' ? '🌐 Online (resend)' : app.interviewStatus === 'in_progress' ? '🌐 Online — in progress' : '🌐 Online'}
            </button>
          )}
          {app.interviewStatus === 'completed' && app.secondRound !== 'Selected' && app.type !== 'Internship' && (
            <button style={{ ...ms.actionBtn, background: '#1A3C5E', color: '#fff' }} onClick={() => onSecondRound(app)} disabled={interviewBusy === app.id}>
              ★ Select Round 2
            </button>
          )}
          {app.secondRound === 'Selected' && (
            <button
              style={{ ...ms.actionBtn, background: app.secondRoundEmailSent === false ? '#FEE2E2' : '#E0E7FF', color: app.secondRoundEmailSent === false ? '#991B1B' : '#3730A3' }}
              onClick={() => onSecondRound(app)} disabled={interviewBusy === app.id}
            >
              ✎ {app.secondRoundEmailSent === false ? 'Resend Round 2 email' : 'Edit / Resend Round 2'}
            </button>
          )}
          {(app.secondRound === 'Selected' || (app.type === 'Internship' && app.interviewStatus === 'completed')) && !approval && (
            <button style={{ ...ms.actionBtn, background: '#059669', color: '#fff' }} onClick={() => onHire(app)} disabled={interviewBusy === app.id}
                    title="Passed both interviews — send to HR for onboarding">
              ✔ {app.type === 'Internship' ? 'Approve as Intern' : 'Approve as Employee'}
            </button>
          )}
          {approval?.stage === HIRING_STAGES.AWAITING_HR && (
            <button style={{ ...ms.actionBtn, background: '#FEE2E2', color: '#991B1B' }} onClick={() => onWithdrawHire(app)} disabled={interviewBusy === app.id}
                    title="Possible only until HR has created the employee profile">
              ↩ Withdraw approval
            </button>
          )}
          {approval && (
            <button style={{ ...ms.actionBtn, background: letter?.emailStatus === 'sent' ? '#FFF7ED' : '#EA580C', color: letter?.emailStatus === 'sent' ? '#9A3412' : '#fff' }}
                    onClick={() => onLetter(app)} disabled={interviewBusy === app.id}
                    title="Create the appointment letter and email it to the applicant (HR can only download it)">
              📨 {letter ? (letter.emailStatus === 'sent' ? 'Edit / Resend Letter' : 'Send Letter') : (isInternHire(app, approval) ? 'Create Placement Letter' : 'Create Appointment Letter')}
            </button>
          )}
          {letter && (
            <button style={{ ...ms.actionBtn, background: '#FFF7ED', color: '#9A3412' }} onClick={() => onDownloadLetter(letter)}>⬇ Letter PDF</button>
          )}
        </div>

        {/* Scrollable body */}
        <div style={ms.body}>
          <Sec title="Personal">
            <Row label="Date of Birth" val={app.dob} />
            <Row label="Age"           val={app.age} />
            <Row label="Gender"        val={app.gender} />
          </Sec>
          <Sec title="Contact">
            <Row label="Phone"   val={app.phone} />
            <Row label="Email"   val={app.email} />
            <Row label="Address" val={app.physicalAddress} />
            <Row label="District" val={app.district} />
          </Sec>
          {app.coverNote?.trim() && (
            <Sec title="Cover Note">
              <p style={{ fontSize: 14, color: '#1A3C5E', lineHeight: 1.7, margin: 0 }}>{app.coverNote}</p>
            </Sec>
          )}
          {(app.education || []).some(e => e.institution) && (
            <Sec title="Education">
              {(app.education || []).map((e, i) =>
                e.institution ? <Row key={i} label={e.year || `#${i + 1}`} val={[e.institution, e.level, e.award].filter(Boolean).join(' · ')} /> : null
              )}
            </Sec>
          )}
          {(app.experience || []).some(e => e.employer) && (
            <Sec title="Experience">
              {(app.experience || []).map((e, i) => e.employer ? (
                <div key={i} style={{ marginBottom: 10 }}>
                  <Row label={e.period || `#${i + 1}`} val={[e.employer, e.role].filter(Boolean).join(' · ')} />
                  {e.duties && <p style={{ fontSize: 13, color: '#5A7A9A', margin: '3px 0 0 124px', lineHeight: 1.5 }}>{e.duties}</p>}
                </div>
              ) : null)}
            </Sec>
          )}
          {(app.hobbies || []).filter(Boolean).length > 0 && (
            <Sec title="Hobbies">
              <p style={{ fontSize: 14, color: '#1A3C5E', margin: 0 }}>{app.hobbies.filter(Boolean).join(', ')}</p>
            </Sec>
          )}
          {(app.referees || []).some(r => r.name) && (
            <Sec title="Referees">
              {(app.referees || []).map((r, i) => r.name
                ? <Row key={i} label={r.name} val={[r.title, r.contact].filter(Boolean).join(' · ')} />
                : null
              )}
            </Sec>
          )}
          {app.interviewStatus && (
            <Sec title="Online Interview">
              <Row label="Status" val={{ invited: 'Link sent — not started', in_progress: 'In progress', completed: 'Completed' }[app.interviewStatus] || app.interviewStatus} />
              {app.interviewStatus === 'completed' && (
                <>
                  <Row label="Score" val={`${app.interviewScore} / ${app.interviewTotal}  (${app.interviewPercent}%)`} />
                  <Row label="Closed" val={app.interviewReason === 'timeout' ? 'Automatically — 30-minute limit' : app.interviewReason === 'violations' ? 'Automatically — repeated rule warnings' : 'Submitted by applicant'} />
                  <Row label="Rule warnings" val={String(app.interviewViolations ?? 0)} />
                  <Row label="Completed" val={app.interviewCompletedAt?.toDate ? app.interviewCompletedAt.toDate().toLocaleString('en-UG') : ''} />
                </>
              )}
              {app.secondRound === 'Selected' && (
                <>
                  <Row label="Round 2" val="Selected for in-person interview" />
                  <Row label="Date"  val={app.secondRoundDate} />
                  <Row label="Time"  val={app.secondRoundTime} />
                  <Row label="Venue" val={app.secondRoundVenue} />
                  <Row label="Note"  val={app.secondRoundNote} />
                  <Row label="Email" val={app.secondRoundEmailSent === true ? 'Sent' : app.secondRoundEmailSent === false ? 'NOT sent — use Resend' : ''} />
                </>
              )}
            </Sec>
          )}
          {approval && (
            <Sec title="Hiring">
              <div style={{ margin: '2px 0 10px' }}><HireStepper stage={approval.stage} /></div>
              <Row label="Stage" val={(HIRING_STAGE_META[approval.stage] || {}).label} />
              <Row label="Position" val={approval.proposedPosition} />
              <Row label="Department" val={approval.proposedDepartment} />
              <Row label="Contract" val={approval.proposedContractType} />
              <Row label="Start date" val={approval.proposedStartDate} />
              <Row label="Access (CEO)" val={`${approval.suggestedRole} · ${approval.suggestedLevel}`} />
              <Row label="Panel notes" val={approval.round2Notes} />
              <Row label="Approved by" val={approval.approvedBy} />
              {letter && (
                <>
                  <Row label={letter.kind === 'placement' ? 'Placement letter' : 'Appointment letter'} val={`${letter.refNo || ''}${letter.version > 1 ? ` · revision ${letter.version}` : ''}`} />
                  <Row label="Letter terms" val={letter.kind === 'placement' ? `${letter.position} · ${letter.focusArea || letter.department} · ${fmtLetterDate(letter.startDate)} to ${fmtLetterDate(letter.endDate)}` : `${letter.position} · ${letter.jobGradeCode} · start ${fmtLetterDate(letter.startDate)}`} />
                  <Row label="Letter email" val={letter.emailStatus === 'sent' ? `Sent to ${letter.emailTo || app.email}` : letter.emailStatus === 'failed' ? `NOT sent${letter.emailError ? ' — ' + letter.emailError : ''} — use Send Letter` : 'Pending'} />
                </>
              )}
            </Sec>
          )}
          <Sec title="Submission">
            <Row label="Reference" val={app.id?.slice(0, 12).toUpperCase()} />
            <Row label="Submitted" val={app.submittedAt?.toDate ? app.submittedAt.toDate().toLocaleString('en-UG') : '—'} />
            <Row label="Status"    val={localStatus} />
          </Sec>
        </div>
      </div>
    </div>
  );
};

// ─── Project Request Status Badge ──────────────────────────────────────────────
const PROJECT_STATUS_CONFIG = {
  New:        { bg: '#DBEAFE', color: '#1D4ED8', dot: '#3B82F6' },
  Reviewing:  { bg: '#FEF3C7', color: '#92400E', dot: '#F59E0B' },
  Accepted:   { bg: '#D1FAE5', color: '#065F46', dot: '#10B981' },
  Declined:   { bg: '#FEE2E2', color: '#991B1B', dot: '#EF4444' },
};

const ProjectBadge = ({ status }) => {
  const cfg = PROJECT_STATUS_CONFIG[status] || PROJECT_STATUS_CONFIG.New;
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, background: cfg.bg, color: cfg.color, borderRadius: 20, padding: '3px 10px', fontSize: 12, fontWeight: 600 }}>
      <span style={{ width: 7, height: 7, borderRadius: '50%', background: cfg.dot, flexShrink: 0 }} />
      {status || 'New'}
    </span>
  );
};

// ─── Project request rate card (same figures as Pricing.jsx / ProjectRequest.jsx) ─────
const PROJECT_SERVICE_GROUPS = [
  'Fixed Packages (Silver, Gold, Platinum)',
  'Custom Projects (Milestone Billing)',
  'Hourly & Daily Consulting',
  'IT Corporate Training',
];
const PROJECT_TIER_PRICES = {
  'Web & App Development': { Silver: 'UGX 800k – 1.5M', Gold: 'UGX 2M – 4.5M', Platinum: 'UGX 5M – 12M+' },
  'Network Monitoring & IT Support': { Silver: 'UGX 400k – 700k / mo', Gold: 'UGX 800k – 1.8M / mo', Platinum: 'UGX 2M – 4.5M+ / mo' },
};
const PROJECT_RATE_CARD = {
  'Web & App Development': 'Silver UGX 800k–1.5M · Gold UGX 2M–4.5M · Platinum UGX 5M–12M+',
  'Network Monitoring & IT Support': 'Silver UGX 400k–700k/mo · Gold UGX 800k–1.8M/mo · Platinum UGX 2M–4.5M+/mo',
  'Enterprise Systems & Automation (ERP, CRM, School/Hospital Systems)': 'SME UGX 4M–10M (or SaaS UGX 150k–500k/mo) · Mid-to-large UGX 12M–35M+',
  'Cross-Platform Mobile Apps (Custom Logic)': 'UGX 6M–20M+',
  'Network Design, Wireless & Structured Cabling': 'Small office (5–15 drops) UGX 1.5M–3.5M · Campus / multi-floor UGX 5M–15M+',
  'Cloud Migration & Server Setup': 'UGX 1.5M–6M per project',
  'IT Audits, System Assessments & Digital Roadmaps': 'UGX 100k–250k/hr · UGX 600k–1.2M/day (senior) · SME IT & Security Audit flat UGX 1.5M–3M',
  'API & Third-Party Integrations': 'UGX 80k–150k/hr or flat UGX 800k–2.5M per integration',
  'Cybersecurity Incident Response & Emergency Recovery': 'UGX 150k–350k/hr (emergency rate)',
  'Half-Day / Full-Day Workshop (On-site at your office)': 'UGX 500k–1.5M per day (up to 15 staff)',
  'Per-Participant Specialized Tech / Software Training': 'UGX 150k–350k per person (2–3 day module)',
};
const PROJECT_MILESTONE_SERVICES = [
  'Enterprise Systems & Automation (ERP, CRM, School/Hospital Systems)',
  'Cross-Platform Mobile Apps (Custom Logic)',
  'Network Design, Wireless & Structured Cabling',
  'Cloud Migration & Server Setup',
];

// ─── Project Request Detail Modal ──────────────────────────────────────────────
const ProjectDetailModal = ({ project, onClose, onStatusChange, statusUpdating }) => {
  const [localStatus, setLocalStatus] = useState(project?.status);
  const [reqPdfLoading, setReqPdfLoading] = useState(false);
  const [propPdfLoading, setPropPdfLoading] = useState(false);

  useEffect(() => { setLocalStatus(project?.status); }, [project?.status]);

  if (!project) return null;

  const tc = '#2E6DA4';

  const handleStatusChange = async (newStatus) => {
    setLocalStatus(newStatus);
    await onStatusChange(project.id, newStatus);
  };

  const handleRequestPDF = async () => {
    setReqPdfLoading(true);
    try { await generateProjectRequestPDF({ ...project, status: localStatus }); }
    catch (err) { alert('PDF error: ' + err.message); }
    finally { setReqPdfLoading(false); }
  };

  const handleProposalPDF = async () => {
    setPropPdfLoading(true);
    try { await generateProjectProposalPDF({ ...project, status: localStatus }); }
    catch (err) { alert('PDF error: ' + err.message); }
    finally { setPropPdfLoading(false); }
  };

  const Sec = ({ title, children }) => (
    <div style={ms.section}>
      <h4 style={{ ...ms.secTitle, color: tc }}>{title}</h4>
      {children}
    </div>
  );
  const Row = ({ label, val }) => val
    ? <div style={ms.row}><span style={ms.label}>{label}</span><span style={ms.val}>{val}</span></div>
    : null;

  return (
    <div style={ms.overlay} onClick={onClose}>
      <div style={ms.modal} onClick={e => e.stopPropagation()}>
        {/* Modal header */}
        <div style={{ ...ms.header, borderTop: `4px solid ${tc}` }}>
          <div>
            <h3 style={{ margin: 0, color: '#1A3C5E', fontSize: 17 }}>{project.projectTitle}</h3>
            <p style={{ margin: '4px 0 0', color: '#5A7A9A', fontSize: 13 }}>
              {project.companyName} · {project.contactName}
            </p>
          </div>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <ProjectBadge status={localStatus} />
            <button style={ms.closeBtn} onClick={onClose} title="Close">✕</button>
          </div>
        </div>

        {/* Action bar */}
        <div style={ms.actionBar}>
          <button
            style={{ ...ms.actionBtn, background: '#FEF3C7', color: '#92400E', opacity: localStatus === 'Reviewing' ? 0.45 : 1 }}
            onClick={() => handleStatusChange('Reviewing')}
            disabled={localStatus === 'Reviewing' || statusUpdating}
          >
            🔍 Reviewing
          </button>
          <button
            style={{ ...ms.actionBtn, background: '#D1FAE5', color: '#065F46', opacity: localStatus === 'Accepted' ? 0.45 : 1 }}
            onClick={() => handleStatusChange('Accepted')}
            disabled={localStatus === 'Accepted' || statusUpdating}
          >
            ✅ Accept
          </button>
          <button
            style={{ ...ms.actionBtn, background: '#FEE2E2', color: '#991B1B', opacity: localStatus === 'Declined' ? 0.45 : 1 }}
            onClick={() => handleStatusChange('Declined')}
            disabled={localStatus === 'Declined' || statusUpdating}
          >
            ✗ Decline
          </button>
          <button
            style={{ ...ms.actionBtn, background: '#EFF6FF', color: '#1D4ED8' }}
            onClick={handleRequestPDF}
            disabled={reqPdfLoading}
          >
            {reqPdfLoading ? '⏳ Generating…' : '⬇ Request PDF'}
          </button>
          <button
            style={{ ...ms.actionBtn, background: '#EDE9FE', color: '#5B21B6' }}
            onClick={handleProposalPDF}
            disabled={propPdfLoading}
          >
            {propPdfLoading ? '⏳ Generating…' : '⬇ Proposal PDF'}
          </button>
          {project.fileUrl && (
            <a
              href={project.fileUrl}
              target="_blank"
              rel="noopener noreferrer"
              style={{ ...ms.actionBtn, background: '#F0F4F8', color: '#4A6B8A', textDecoration: 'none', display: 'inline-flex', alignItems: 'center' }}
            >
              📎 View Attachment
            </a>
          )}
        </div>

        {/* Scrollable body */}
        <div style={ms.body}>
          <Sec title="Client & Contact">
            <Row label="Company"   val={project.companyName} />
            <Row label="Website"   val={project.companyWebsite} />
            <Row label="Contact"   val={`${project.contactName} · ${project.contactEmail} · ${project.contactPhone}`} />
            {project.signatoryName && (
              <Row label="Signatory" val={`${project.signatoryName}${project.signatoryTitle ? ' — ' + project.signatoryTitle : ''}`} />
            )}
          </Sec>

          <Sec title="Project Overview">
            <Row label="Service"      val={project.serviceCategory} />
            <Row label="Specific Services" val={(project.specificServices || []).join(' · ')} />
            <Row label="Description"  val={project.projectDescription} />
            <Row label="Objectives"   val={(project.objectives || []).join(' · ')} />
            <Row label="Audience"     val={project.targetAudience} />
            <Row label="Challenges"   val={project.currentChallenges} />
          </Sec>

          <Sec title="Scope">
            <Row label="Deliverables"     val={(project.deliverables || []).join(' · ')} />
            <Row label="Technical Reqs" val={project.technicalRequirements} />
            <Row label="Brand Assets"     val={project.brandAssets} />
          </Sec>

          <Sec title="Timeline & Budget">
            <Row label="Start Date" val={project.startDate} />
            <Row label="Deadline"   val={project.hardDeadline} />
            <Row label="Budget"     val={project.budgetRange} />
            <Row
              label="Package"
              val={project.packageTier
                ? `${project.packageTier}` + (Object.keys(PROJECT_TIER_PRICES).filter(n => (project.specificServices || []).includes(n)).map(n => ` · ${n}: ${PROJECT_TIER_PRICES[n][project.packageTier]}`).join(''))
                : null}
            />
          </Sec>

          {(project.specificServices || []).some(n => PROJECT_RATE_CARD[n]) && (
            <Sec title="Rate Card Reference">
              {(project.specificServices || []).filter(n => PROJECT_RATE_CARD[n]).map(n => (
                <Row key={n} label={n} val={PROJECT_RATE_CARD[n]} />
              ))}
              {(project.specificServices || []).some(n => PROJECT_MILESTONE_SERVICES.includes(n)) && (
                <Row label="Billing" val="Milestones: 40% deposit · 30% mid-build · 30% on handover" />
              )}
              <Row label="Not included" val="Domains, hosting, cloud servers, SSL, licenses, hardware and cabling, and venue costs are billed separately to the client." />
            </Sec>
          )}

          <Sec title="Success Metrics">
            <Row label="KPIs"        val={project.kpis} />
            <Row label="Inspiration" val={(project.inspirationLinks || []).join(' · ')} />
          </Sec>

          <Sec title="Logistics">
            <Row label="Referral Source" val={project.referralSource} />
            <Row label="Attachment"      val={project.fileName} />
          </Sec>

          <Sec title="Submission">
            <Row label="Reference" val={project.id?.slice(0, 12).toUpperCase()} />
            <Row label="Submitted" val={project.submittedAt?.toDate ? project.submittedAt.toDate().toLocaleString('en-UG') : '—'} />
            <Row label="Status"    val={localStatus} />
          </Sec>
        </div>
      </div>
    </div>
  );
};

// ─── Contract Status Badge ──────────────────────────────────────────────────
const ContractBadge = ({ status }) => {
  const cfg = CONTRACT_STATUS_CONFIG[status] || CONTRACT_STATUS_CONFIG.Draft;
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, background: cfg.bg, color: cfg.color, borderRadius: 20, padding: '3px 10px', fontSize: 12, fontWeight: 600 }}>
      <span style={{ width: 7, height: 7, borderRadius: '50%', background: cfg.dot, flexShrink: 0 }} />
      {status || 'Draft'}
    </span>
  );
};

// ─── Contract / Agreement Detail Modal ─────────────────────────────────────
// Read/manage view over contracts created by the CEO Control Center
// (CeoManager.jsx). Same `contracts` Firestore collection, same
// utils/contractPdf.js generator — so PDFs downloaded here are byte-for-byte
// the same layout as the ones the CEO downloads.
const ContractDetailModal = ({ contract, onClose, onStatusChange, statusUpdating }) => {
  const [localStatus, setLocalStatus] = useState(contract?.status);
  const [clientPdfLoading, setClientPdfLoading] = useState(false);
  const [companyPdfLoading, setCompanyPdfLoading] = useState(false);
  const [bothPdfLoading, setBothPdfLoading] = useState(false);

  useEffect(() => { setLocalStatus(contract?.status); }, [contract?.status]);

  if (!contract) return null;

  const tc = '#1A3C5E';

  const handleStatusChange = async (newStatus) => {
    setLocalStatus(newStatus);
    await onStatusChange(contract.id, newStatus);
  };

  const handleClientPDF = async () => {
    setClientPdfLoading(true);
    try { await generateContractPDF({ ...contract, status: localStatus }, 'Client Copy'); }
    catch (err) { alert('PDF error: ' + err.message); }
    finally { setClientPdfLoading(false); }
  };

  const handleCompanyPDF = async () => {
    setCompanyPdfLoading(true);
    try { await generateContractPDF({ ...contract, status: localStatus }, 'Company Copy'); }
    catch (err) { alert('PDF error: ' + err.message); }
    finally { setCompanyPdfLoading(false); }
  };

  const handleBothPDFs = async () => {
    setBothPdfLoading(true);
    try { await generateBothContractCopies({ ...contract, status: localStatus }); }
    catch (err) { alert('PDF error: ' + err.message); }
    finally { setBothPdfLoading(false); }
  };

  const Sec = ({ title, children }) => (
    <div style={ms.section}>
      <h4 style={{ ...ms.secTitle, color: tc }}>{title}</h4>
      {children}
    </div>
  );
  const Row = ({ label, val }) => val
    ? <div style={ms.row}><span style={ms.label}>{label}</span><span style={ms.val}>{val}</span></div>
    : null;

  return (
    <div style={ms.overlay} onClick={onClose}>
      <div style={ms.modal} onClick={e => e.stopPropagation()}>
        <div style={{ ...ms.header, borderTop: `4px solid ${tc}` }}>
          <div>
            <h3 style={{ margin: 0, color: '#1A3C5E', fontSize: 17 }}>{contract.contractTitle || contract.contractType}</h3>
            <p style={{ margin: '4px 0 0', color: '#5A7A9A', fontSize: 13 }}>
              {contract.clientCompanyName} · {contract.contractType}
            </p>
          </div>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <ContractBadge status={localStatus} />
            <button style={ms.closeBtn} onClick={onClose} title="Close">✕</button>
          </div>
        </div>

        <div style={ms.actionBar}>
          <button
            style={{ ...ms.actionBtn, background: '#D1FAE5', color: '#065F46', opacity: localStatus === 'Active' ? 0.45 : 1 }}
            onClick={() => handleStatusChange('Active')}
            disabled={localStatus === 'Active' || statusUpdating}
          >
            ✅ Activate
          </button>
          <button
            style={{ ...ms.actionBtn, background: '#FEE2E2', color: '#991B1B', opacity: localStatus === 'Terminated' ? 0.45 : 1 }}
            onClick={() => handleStatusChange('Terminated')}
            disabled={localStatus === 'Terminated' || statusUpdating}
          >
            ✗ Terminate
          </button>
          <button
            style={{ ...ms.actionBtn, background: '#EFF6FF', color: '#1D4ED8' }}
            onClick={handleClientPDF}
            disabled={clientPdfLoading}
          >
            {clientPdfLoading ? '⏳ Generating…' : '⬇ Client Copy PDF'}
          </button>
          <button
            style={{ ...ms.actionBtn, background: '#EDE9FE', color: '#5B21B6' }}
            onClick={handleCompanyPDF}
            disabled={companyPdfLoading}
          >
            {companyPdfLoading ? '⏳ Generating…' : '⬇ Company Copy PDF'}
          </button>
          <button
            style={{ ...ms.actionBtn, background: '#F0F4F8', color: '#4A6B8A' }}
            onClick={handleBothPDFs}
            disabled={bothPdfLoading}
          >
            {bothPdfLoading ? '⏳ Generating…' : '⬇ Both Copies'}
          </button>
        </div>

        <div style={ms.body}>
          <Sec title="Agreement">
            <Row label="Type"     val={contract.contractType} />
            <Row label="Category" val={contract.serviceCategory} />
            <Row label="Effective" val={contract.effectiveDate} />
            <Row label="Expiry"    val={contract.expiryDate} />
            <Row label="Value"     val={contract.contractValue} />
            <Row label="Payment Terms" val={contract.paymentTerms} />
          </Sec>

          <Sec title="Client & Contact">
            <Row label="Company"  val={contract.clientCompanyName} />
            <Row label="Contact"  val={[contract.clientContactName, contract.clientEmail, contract.clientPhone].filter(Boolean).join(' · ')} />
            <Row label="Address"  val={contract.clientAddress} />
            <Row label="Client Signatory" val={`${contract.clientSignatoryName || '—'}${contract.clientSignatoryTitle ? ' — ' + contract.clientSignatoryTitle : ''}`} />
            <Row label="Company Signatory" val={`${contract.companySignatoryName || '—'}${contract.companySignatoryTitle ? ' — ' + contract.companySignatoryTitle : ''}`} />
          </Sec>

          {(() => {
            const typeFields = CONTRACT_TYPE_FIELDS[contract.contractType] || [];
            const sectionTitle = CONTRACT_TYPE_SECTION_TITLE[contract.contractType];
            const hasAnyValue = typeFields.some(f => f.type === 'list'
              ? (contract[f.key] || []).some(v => v && v.trim())
              : !!contract[f.key]);
            if (!typeFields.length || !sectionTitle || !hasAnyValue) return null;
            return (
              <Sec title={sectionTitle}>
                {typeFields.map(f => f.type === 'list' ? (
                  (contract[f.key] || []).filter(v => v && v.trim()).length > 0 && (
                    <div key={f.key} style={ms.row}>
                      <span style={ms.label}>{f.label}</span>
                      <ul style={{ margin: '2px 0 0', paddingLeft: 18, color: '#1A3C5E', fontSize: 13.5, lineHeight: 1.6 }}>
                        {contract[f.key].filter(v => v && v.trim()).map((item, i) => <li key={i}>{item}</li>)}
                      </ul>
                    </div>
                  )
                ) : (
                  <Row key={f.key} label={f.label} val={contract[f.key]} />
                ))}
              </Sec>
            );
          })()}

          {contract.scopeSummary && (
            <Sec title="Scope of Work">
              <Row label="Summary" val={contract.scopeSummary} />
            </Sec>
          )}

          {(contract.conditions || []).length > 0 && (
            <Sec title="Terms & Conditions">
              <ul style={{ margin: 0, paddingLeft: 18, color: '#1A3C5E', fontSize: 13.5, lineHeight: 1.7 }}>
                {contract.conditions.map((cond, i) => <li key={i}>{cond}</li>)}
              </ul>
            </Sec>
          )}

          <Sec title="Record">
            <Row label="Reference" val={contract.id?.slice(0, 12).toUpperCase()} />
            <Row label="Created" val={contract.createdAt?.toDate ? contract.createdAt.toDate().toLocaleString('en-UG') : '—'} />
            <Row label="Created By" val={contract.createdBy} />
            <Row label="Status" val={localStatus} />
          </Sec>
        </div>
      </div>
    </div>
  );
};

// ─── Login Screen ─────────────────────────────────────────────────────────────
const LoginScreen = ({ onLogin }) => {
  const [email, setEmail]       = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading]   = useState(false);
  const [error, setError]       = useState('');

  const handleSubmit = async (e) => {
    e?.preventDefault();
    if (!email.trim() || !password) { setError('Please enter your email and password.'); return; }
    setLoading(true); setError('');
    try {
      await signInWithEmailAndPassword(auth, email.trim(), password);
      onLogin?.();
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
        <div style={{ fontSize: 40, marginBottom: 14 }}>🔐</div>
        <h2 style={s.loginTitle}>Admin Portal</h2>
        <p style={s.loginSub}>Enter your credentials to access the dashboard.</p>
        <form onSubmit={handleSubmit} noValidate>
          <input
            type="email"
            placeholder="Admin Email"
            value={email}
            onChange={e => setEmail(e.target.value)}
            style={{ ...s.loginInput, borderColor: error ? '#EF4444' : '#D0DCE8' }}
            disabled={loading}
            autoFocus
            autoComplete="username"
          />
          <input
            type="password"
            placeholder="Password"
            value={password}
            onChange={e => setPassword(e.target.value)}
            style={{ ...s.loginInput, borderColor: error ? '#EF4444' : '#D0DCE8', marginTop: 10 }}
            disabled={loading}
            autoComplete="current-password"
          />
          {error && <p style={s.loginErr}>{error}</p>}
          <button type="submit" style={s.loginBtn} disabled={loading}>
            {loading ? 'Signing in…' : 'Sign In →'}
          </button>
        </form>
      </div>
    </div>
  );
};

// ─── Main Admin Component ─────────────────────────────────────────────────────
const Admin = () => {
  const [user, setUser]               = useState(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [applications, setApplications] = useState([]);
  const [trackStatuses, setTrackStatuses] = useState({});
  const [toggling, setToggling]       = useState(null);
  const [selected, setSelected]       = useState(null);
  const [statusUpdating, setStatusUpdating] = useState(false);
  const [round2Target, setRound2Target] = useState(null);       // applicant whose Round 2 details are being entered
  const [approvals, setApprovals]     = useState({});         // applicationId → hiringApprovals doc
  const [hireTarget, setHireTarget]   = useState(null);       // applicant being approved as an employee
  const [letters, setLetters]         = useState({});         // applicationId → appointmentLetters doc
  const [placements, setPlacements] = useState({});       // applicationId → placementLetters doc (interns)
  const [placementTarget, setPlacementTarget] = useState(null); // intern whose placement letter is being created
  const [letterTarget, setLetterTarget] = useState(null);     // applicant whose appointment letter is being created
  const [interviewBusy, setInterviewBusy] = useState(null);     // application id being invited / promoted
  const [interviewAlerts, setInterviewAlerts] = useState([]);   // pop-up result cards
  const prevInterviewRef   = useRef({});                         // id → last seen interviewStatus
  const interviewSeededRef = useRef(false);                      // skip alerts for the initial load
  const [deletingId, setDeletingId] = useState(null);
  const [loadingApps, setLoadingApps] = useState(true);
  const [trackFilter, setTrackFilter] = useState('All');
  const [statusFilter, setStatusFilter] = useState('All');
  const [search, setSearch]           = useState('');
  const [appsError, setAppsError]     = useState(null);
  const [settingsError, setSettingsError] = useState(null);

  // ── Top-level dashboard tab: Applications vs Project Requests ──────────────
  const [dashTab, setDashTab] = useState('applications'); // 'applications' | 'projects' | 'contracts'

  // ── Project Requests state (mirrors applications state) ───────────────────
  const [projectRequests, setProjectRequests]     = useState([]);
  const [loadingProjects, setLoadingProjects]     = useState(true);
  const [projectsError, setProjectsError]         = useState(null);
  const [selectedProject, setSelectedProject]     = useState(null);
  const [projectStatusFilter, setProjectStatusFilter] = useState('All');
  const [projectSearch, setProjectSearch]         = useState('');
  const [projectServiceFilter, setProjectServiceFilter] = useState('All');
  const [projectStatusUpdating, setProjectStatusUpdating] = useState(false);
  const [deletingProjectId, setDeletingProjectId] = useState(null);

  // ── Contracts & Agreements state (mirrors project requests state) ─────────
  const [contracts, setContracts]                 = useState([]);
  const [loadingContracts, setLoadingContracts]   = useState(true);
  const [contractsError, setContractsError]       = useState(null);
  const [selectedContract, setSelectedContract]   = useState(null);
  const [contractStatusFilter, setContractStatusFilter] = useState('All');
  const [contractCategoryFilter, setContractCategoryFilter] = useState('All');
  const [contractSearch, setContractSearch]       = useState('');
  const [contractStatusUpdating, setContractStatusUpdating] = useState(false);
  const [deletingContractId, setDeletingContractId] = useState(null);

  // Auth state listener
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (u) => { setUser(u); setAuthLoading(false); });
    return unsub;
  }, []);

  // Firestore listeners — only when logged in
  useEffect(() => {
    if (!user) {
      interviewSeededRef.current = false;
      prevInterviewRef.current = {};
      setInterviewAlerts([]);
      setApplications([]);
      setApprovals({});
      setHireTarget(null);
      setTrackStatuses({});
      setAppsError(null);
      setSettingsError(null);
      return;
    }
    setLoadingApps(true);

    const unsubApps = onSnapshot(
      collection(db, 'applications'),
      (snap) => {
        setAppsError(null);
        const docs = snap.docs.map(d => ({ id: d.id, ...d.data() }));

        // Pop a result card when an online interview flips to "completed" while the dashboard is open.
        const prev = prevInterviewRef.current;
        if (interviewSeededRef.current) {
          docs.forEach(a => {
            if (a.interviewStatus === 'completed' && prev[a.id] !== undefined && prev[a.id] !== 'completed' && a.secondRound !== 'Selected') {
              setInterviewAlerts(list => [{
                id: a.id, name: a.fullName, program: a.program,
                score: a.interviewScore, total: a.interviewTotal, percent: a.interviewPercent,
                reason: a.interviewReason, autoClosed: a.interviewAutoClosed, violations: a.interviewViolations || 0,
                isIntern: a.type === 'Internship',
              }, ...list.filter(x => x.id !== a.id)]);
            }
          });
        }
        prevInterviewRef.current = Object.fromEntries(docs.map(a => [a.id, a.interviewStatus || 'none']));
        interviewSeededRef.current = true;

        setApplications(docs);
        setLoadingApps(false);
      },
      (err) => {
        console.error('Applications listen error:', err);
        setAppsError(err.code === 'permission-denied'
          ? 'Permission denied reading applications. Check your Firestore Security Rules.'
          : 'Could not load applications: ' + err.message);
        setLoadingApps(false);
      }
    );

    const unsubApprovals = onSnapshot(
      collection(db, HIRING_COLLECTION),
      (snap) => setApprovals(Object.fromEntries(snap.docs.map(d => [d.id, { id: d.id, ...d.data() }]))),
      (err) => console.warn('hiringApprovals listen error:', err)
    );

    const unsubLetters = onSnapshot(
      collection(db, LETTER_COLLECTION),
      (snap) => setLetters(Object.fromEntries(snap.docs.map(d => [d.id, { id: d.id, ...d.data() }]))),
      (err) => console.warn('appointmentLetters listen error:', err)
    );

    const unsubPlacements = onSnapshot(
      collection(db, PLACEMENT_COLLECTION),
      (snap) => setPlacements(Object.fromEntries(snap.docs.map(d => [d.id, { id: d.id, ...d.data() }]))),
      (err) => console.warn('placementLetters listen error:', err)
    );

    const unsubSettings = onSnapshot(
      doc(db, 'settings', 'applicationStatus'),
      async (snap) => {
        setSettingsError(null);
        const data = snap.exists() ? snap.data() : {};

        // Auto-seed: write false for any CAREER_TRACKS key missing from Firestore.
        // Fixes the case where Firestore only has a subset of keys
        // (e.g. softwareDev + accounts but not sales or internship).
        const missing = {};
        CAREER_TRACKS.forEach(t => { if (!(t.key in data)) missing[t.key] = false; });
        if (Object.keys(missing).length > 0) {
          console.log('[Admin] Seeding missing track keys:', missing);
          try {
            await setDoc(
              doc(db, 'settings', 'applicationStatus'),
              missing,
              { merge: true }
            );
          } catch (seedErr) {
            console.warn('[Admin] Could not seed track keys:', seedErr.message);
          }
          // onSnapshot will fire again with the full data — skip setTrackStatuses here
          return;
        }

        setTrackStatuses(data);
      },
      (err) => {
        console.error('Settings listen error:', err);
        setSettingsError(err.code === 'permission-denied'
          ? 'Permission denied reading settings. Check your Firestore Security Rules.'
          : 'Could not load track settings: ' + err.message);
      }
    );

    return () => { unsubApps(); unsubApprovals(); unsubLetters(); unsubPlacements(); unsubSettings(); };
  }, [user]);

  // ── Project Requests listener — only when logged in ───────────────────────
  useEffect(() => {
    if (!user) {
      setProjectRequests([]);
      setProjectsError(null);
      return;
    }
    setLoadingProjects(true);

    const unsubProjects = onSnapshot(
      collection(db, 'projectRequests'),
      (snap) => {
        setProjectsError(null);
        setProjectRequests(snap.docs.map(d => ({ id: d.id, ...d.data() })));
        setLoadingProjects(false);
      },
      (err) => {
        console.error('Project requests listen error:', err);
        setProjectsError(err.code === 'permission-denied'
          ? 'Permission denied reading project requests. Check your Firestore Security Rules.'
          : 'Could not load project requests: ' + err.message);
        setLoadingProjects(false);
      }
    );

    return () => unsubProjects();
  }, [user]);

  // ── Contracts listener — reads the same `contracts` collection that ───────
  // CeoManager.jsx writes to, so every SLA / Service Contract / agreement
  // created there shows up here immediately.
  useEffect(() => {
    if (!user) {
      setContracts([]);
      setContractsError(null);
      return;
    }
    setLoadingContracts(true);

    const unsubContracts = onSnapshot(
      collection(db, 'contracts'),
      (snap) => {
        setContractsError(null);
        setContracts(snap.docs.map(d => ({ id: d.id, ...d.data() })));
        setLoadingContracts(false);
      },
      (err) => {
        console.error('Contracts listen error:', err);
        setContractsError(err.code === 'permission-denied'
          ? 'Permission denied reading contracts. Check your Firestore Security Rules.'
          : 'Could not load contracts: ' + err.message);
        setLoadingContracts(false);
      }
    );

    return () => unsubContracts();
  }, [user]);

  // ── Secure sign-out ──────────────────────────────────────────────────────
  // 1. Confirms intent (prevents accidental sign-out mid-review).
  // 2. Clears all locally-held sensitive state BEFORE calling signOut, so
  //    no applicant/project data lingers in memory or briefly re-renders
  //    after the auth listener fires.
  // 3. Calls Firebase signOut, which invalidates the session token client-side
  //    and clears Firebase's persisted auth state (IndexedDB/localStorage).
  // 4. onAuthStateChanged (already wired above) will catch the null user and
  //    redirect to <LoginScreen /> automatically.
  const [loggingOut, setLoggingOut] = useState(false);

  const handleLogout = useCallback(async () => {
    const confirmed = window.confirm('Sign out of the Admin Portal?');
    if (!confirmed) return;

    setLoggingOut(true);
    try {
      // Wipe sensitive state immediately — don't wait on the network call.
      setApplications([]);
      setProjectRequests([]);
      setTrackStatuses({});
      setSelected(null);
      setSelectedProject(null);
      setSearch('');
      setProjectSearch('');

      await signOut(auth);
      // user/auth listener will flip `user` to null and render LoginScreen.
    } catch (err) {
      console.error('Logout error:', err);
      alert('Sign out failed: ' + err.message + '\n\nPlease check your connection and try again.');
    } finally {
      setLoggingOut(false);
    }
  }, []);

  const toggleTrackStatus = async (trackKey, currentStatus) => {
    setToggling(trackKey);
    try {
      // Re-read the current Firebase Auth user at call time — never rely on
      // a stale closure. If auth.currentUser is null here the rules will block
      // the write with permission-denied even though the user "appears" logged in.
      const currentUser = auth.currentUser;
      if (!currentUser) {
        alert('Session expired — please sign out and sign in again.');
        setToggling(null);
        return;
      }

      const newValue = !currentStatus;
      console.log(`[Toggle] ${trackKey}: ${currentStatus} → ${newValue} | uid: ${currentUser.uid} | email: ${currentUser.email}`);

      await setDoc(
        doc(db, 'settings', 'applicationStatus'),
        { [trackKey]: newValue },
        { merge: true }
      );

      console.log(`[Toggle] Firestore write success for ${trackKey}`);
    } catch (err) {
      console.error('toggleTrackStatus error:', err.code, err.message);
      if (err.code === 'permission-denied') {
        alert(`Permission denied.\n\nFirebase rejected the write for "${trackKey}".\n\nMake sure:\n1. You are logged in as kaayamosesawal@gmail.com\n2. Your Firestore rules allow this email to write to settings/applicationStatus`);
      } else {
        alert('Toggle failed: ' + err.message);
      }
    } finally {
      setToggling(null);
    }
  };

  const updateStatus = useCallback(async (id, status) => {
    setStatusUpdating(true);
    try {
      // 1. Update status in Firestore. onSnapshot keeps the table in sync.
      await updateDoc(doc(db, 'applications', id), { status });

      // Optimistic update so the modal badge flips instantly.
      setSelected(prev => prev?.id === id ? { ...prev, status } : prev);

      // 2. Send the appropriate email via server (Nodemailer + Mailtrap).
      //    Uses in-memory applications array — no extra Firestore read required.
      const app = applications.find(a => a.id === id);
      if (app && (status === 'Shortlisted' || status === 'Unqualified')) {
        const emailType = status === 'Shortlisted' ? 'shortlisted' : 'unqualified';
        fetch(`${API_URL}/api/send-email`, {
          method:  'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            type:    emailType,
            to:      app.email,
            name:    app.fullName,
            program: app.program,
          }),
        }).catch(err => console.warn('[Email] Status email failed:', err));
      }
    } catch (err) {
      console.error('updateStatus error:', err);
      alert('Status update failed: ' + err.message);
    } finally {
      setStatusUpdating(false);
    }
  }, [applications]);

  // "Online" — emails the shortlisted applicant their private interview link.
  // Runs through server.js so the secret token is created and emailed server-side only.
  const inviteOnline = useCallback(async (app) => {
    if (!app || interviewBusy) return;
    const resend = app.interviewStatus === 'invited';
    if (!window.confirm(`${resend ? 'Resend the' : 'Send the'} online interview link to ${app.fullName} (${app.email})?\n\nThe interview takes 30 minutes and can only be attempted once.`)) return;
    setInterviewBusy(app.id);
    try {
      const idToken = await auth.currentUser.getIdToken();
      const res = await fetch(`${API_URL}/api/interview/invite`, {
        method:  'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${idToken}` },
        body:    JSON.stringify({ applicationId: app.id }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) throw new Error(data.message || `Server error (${res.status})`);
      alert(`Online interview link sent to ${app.email}.`);
    } catch (err) {
      console.error('inviteOnline error:', err);
      alert('Could not send the online interview invitation: ' + err.message);
    } finally {
      setInterviewBusy(null);
    }
  }, [interviewBusy]);

  // "Select Round 2" — opens the date/time/venue form for that applicant.
  const selectSecondRound = useCallback((appOrId) => {
    const id  = typeof appOrId === 'string' ? appOrId : appOrId?.id;
    const app = applications.find(a => a.id === id);
    if (app) setRound2Target(app);
  }, [applications]);

  // Form submitted: record the selection (or the updated details), then email the applicant.
  // Also records whether the email actually went out so a failure stays visible on the dashboard.
  const confirmSecondRound = useCallback(async (details) => {
    const app = round2Target;
    if (!app) return;
    const isUpdate = app.secondRound === 'Selected';
    setInterviewBusy(app.id);
    try {
      await updateDoc(doc(db, 'applications', app.id), {
        ...(isUpdate ? { secondRoundUpdatedAt: serverTimestamp() } : { secondRound: 'Selected', secondRoundAt: serverTimestamp() }),
        secondRoundDate: details.date, secondRoundTime: details.time,
        secondRoundVenue: details.venue, secondRoundNote: details.note || '',
      });
      setInterviewAlerts(list => list.filter(x => x.id !== app.id));
      setRound2Target(null);

      if (!app.email) return;
      let sent = false, msg = '';
      try {
        const res = await fetch(`${API_URL}/api/send-email`, {
          method:  'POST',
          headers: { 'Content-Type': 'application/json' },
          body:    JSON.stringify({
            type: 'second_round', to: app.email, name: app.fullName, program: app.program,
            date: details.date, time: details.time, venue: details.venue, note: details.note,
            isUpdate,
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.success) throw new Error(data.message || `Server error (${res.status})`);
        sent = true;
      } catch (mailErr) {
        console.warn('[Email] Round 2 email failed:', mailErr);
        msg = mailErr.message;
      }
      // Remember the outcome (drives the "Email not sent" chip + the Resend button).
      updateDoc(doc(db, 'applications', app.id), {
        secondRoundEmailSent: sent, secondRoundEmailAt: serverTimestamp(),
      }).catch(e => console.warn('Could not record Round 2 email status:', e));

      alert(sent
        ? `${isUpdate ? 'Updated Round 2 details' : `${app.fullName} is selected for Round 2 and the invitation`} sent to ${app.email}.`
        : `${app.fullName} is ${isUpdate ? 'still' : ''} selected for Round 2, but the email could not be sent: ${msg}\n\nUse "Edit / Resend Round 2" to try again, or contact the applicant directly.`);
    } catch (err) {
      console.error('confirmSecondRound error:', err);
      alert('Could not save the Round 2 details: ' + err.message);
    } finally {
      setInterviewBusy(null);
    }
  }, [round2Target]);


  // "Approve as Employee" — opens the confirmation form (both interviews passed).
  const openHire = useCallback((appOrId) => {
    const id  = typeof appOrId === 'string' ? appOrId : appOrId?.id;
    const app = applications.find(a => a.id === id);
    if (app) setHireTarget(app);
  }, [applications]);

  // Writes the hiring snapshot HR + CEO work from, and flags the application, in ONE atomic batch.
  const confirmHire = useCallback(async (decision) => {
    const app = hireTarget;
    if (!app) return;
    const email = auth.currentUser?.email;
    if (!email) { alert('You are not signed in. Please sign in again.'); return; }
    setInterviewBusy(app.id);
    try {
      const batch = writeBatch(db);
      const isIntern = app.type === 'Internship';
      const snapshot = {
        ...buildApprovalSnapshot(app, decision),
        approvedAt: serverTimestamp(), approvedBy: email,
      };
      batch.set(doc(db, HIRING_COLLECTION, app.id), snapshot);
      batch.update(doc(db, 'applications', app.id), {
        hireStatus: 'Approved', hireApprovedAt: serverTimestamp(), hireApprovedBy: email,
        round2Result: isIntern ? 'Not required' : 'Passed', round2Notes: decision.notes || '',
      });
      await batch.commit();
      setHireTarget(null);
      alert(`${app.fullName} is approved. HR can now onboard them — their CV details are already filled in.`);
    } catch (err) {
      console.error('confirmHire error:', err);
      alert('Could not approve this applicant: ' + (err.code === 'permission-denied' ? 'permission denied — publish the updated firestore.rules.' : err.message));
    } finally {
      setInterviewBusy(null);
    }
  }, [hireTarget]);

  // Only possible before HR has created the employee profile.
  const withdrawHire = useCallback(async (appOrId) => {
    const id  = typeof appOrId === 'string' ? appOrId : appOrId?.id;
    const app = applications.find(a => a.id === id);
    if (!app || approvals[id]?.stage !== HIRING_STAGES.AWAITING_HR) return;
    const lt = placements[id] || letters[id];
    if (lt && (lt.emailedOnce || lt.emailStatus === 'sent')) {
      alert(`An appointment letter has already been emailed to ${app.fullName}.\n\nWithdrawing the approval now would contradict it. Contact the applicant first.`);
      return;
    }
    if (!window.confirm(`Withdraw the hiring approval for ${app.fullName}?\n\nHR has not started onboarding yet, so this simply removes them from the HR queue.`)) return;
    setInterviewBusy(id);
    try {
      const batch = writeBatch(db);
      batch.delete(doc(db, HIRING_COLLECTION, id));
      if (lt) batch.delete(doc(db, lt.kind === 'placement' ? PLACEMENT_COLLECTION : LETTER_COLLECTION, id)); // an unsent draft letter goes with the approval
      batch.update(doc(db, 'applications', id), { hireStatus: null });
      await batch.commit();
    } catch (err) {
      alert('Could not withdraw the approval: ' + err.message);
    } finally {
      setInterviewBusy(null);
    }
  }, [applications, approvals, letters, placements]);

  // ── Appointment letter (Admin creates; HR only downloads) ───────────────────────────────
  const openLetter = useCallback((appOrId) => {
    const id  = typeof appOrId === 'string' ? appOrId : appOrId?.id;
    const app = applications.find(a => a.id === id);
    if (!app || !approvals[id]) return;
    if (isInternHire(app, approvals[id])) setPlacementTarget(app); else setLetterTarget(app);
  }, [applications, approvals]);

  const downloadLetter = useCallback(async (letter) => {
    try { await (letter?.kind === 'placement' ? downloadPlacementLetter(letter) : downloadAppointmentLetter(letter)); }
    catch (err) { alert('Could not build the letter PDF: ' + err.message); }
  }, []);

  // Saves the letter for HR first (so it exists even if the email fails), then emails the PDF.
  const confirmLetter = useCallback(async (form) => {
    const app = letterTarget;
    if (!app) return;
    const adminEmail = auth.currentUser?.email;
    if (!adminEmail) { alert('You are not signed in. Please sign in again.'); return; }
    const existing = letterOf(app.id);
    // Grade + salary text are saved on the letter so the email (server.js) can show them.
    const gradeRow = JOB_GRADES.find(g => g.code === form.jobGradeCode);
    const salaryText = gradeRow ? `${/UGX/i.test(fmtMoney(gradeRow.baseSalary)) ? '' : 'UGX '}${fmtMoney(gradeRow.baseSalary)} / month` : '';
    const record = {
      applicationId: app.id,
      refNo: existing?.refNo || letterRefNo(app.id, todayISO()),
      version: (existing?.version || 0) + 1,
      name: app.fullName, email: app.email,
      position: form.position, department: form.department, contractType: form.contractType,
      startDate: form.startDate, contractEnd: form.contractEnd || '', probationMonths: form.probationMonths ?? null,
      jobGradeCode: form.jobGradeCode, salary: salaryText, reportsTo: form.reportsTo, placeOfWork: form.placeOfWork,
      acceptBy: form.acceptBy, specialConditions: form.specialConditions || '',
      signatoryName: form.signatoryName || '', signatoryTitle: form.signatoryTitle || '',
      issueDate: todayISO(),
    };
    setInterviewBusy(app.id);
    try {
      await setDoc(doc(db, LETTER_COLLECTION, app.id), {
        ...record,
        ...(existing ? { updatedAt: serverTimestamp(), updatedBy: adminEmail } : { issuedAt: serverTimestamp(), issuedBy: adminEmail }),
        emailStatus: 'pending',
      }, { merge: true });
      setLetterTarget(null);

      let sent = false, msg = '';
      try {
        const { base64 } = await appointmentLetterBase64(record);
        const idToken = await auth.currentUser.getIdToken();
        const res = await fetch(`${API_URL}/api/appointment/send`, {
          method:  'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${idToken}` },
          body:    JSON.stringify({ applicationId: app.id, pdfBase64: base64 }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.success) throw new Error(data.message || `Server error (${res.status})`);
        sent = true;
      } catch (mailErr) {
        console.warn('[Appointment] email failed:', mailErr);
        msg = mailErr.message;
        updateDoc(doc(db, LETTER_COLLECTION, app.id), { emailStatus: 'failed', emailError: String(msg).slice(0, 300) }).catch(() => {});
      }
      alert(sent
        ? `The appointment letter was emailed to ${app.email} (PDF attached). HR can now download the same letter.`
        : `The letter is saved and HR can download it, but the email could not be sent: ${msg}\n\nUse "Send Letter" to try again.`);
    } catch (err) {
      console.error('confirmLetter error:', err);
      alert('Could not save the appointment letter: ' + (err.code === 'permission-denied' ? 'permission denied — publish the updated firestore.rules.' : err.message));
    } finally {
      setInterviewBusy(null);
    }
  }, [letterTarget, letters]);

  // Intern equivalent of confirmLetter: saves the placement letter for HR, then emails the PDF to the intern.
  const confirmPlacement = useCallback(async (form) => {
    const app = placementTarget;
    if (!app) return;
    const adminEmail = auth.currentUser?.email;
    if (!adminEmail) { alert('You are not signed in. Please sign in again.'); return; }
    const existing = placements[app.id];
    const record = {
      kind: 'placement',
      applicationId: app.id,
      refNo: existing?.refNo || placementRefNo(app.id, todayISO()),
      version: (existing?.version || 0) + 1,
      name: app.fullName, email: app.email,
      position: form.position, department: form.department, focusArea: form.focusArea,
      startDate: form.startDate, endDate: form.endDate, reportsTo: form.reportsTo, placeOfWork: form.placeOfWork,
      acceptBy: form.acceptBy, specialConditions: form.specialConditions || '',
      signatoryName: form.signatoryName || '', signatoryTitle: form.signatoryTitle || '',
      issueDate: todayISO(),
    };
    setInterviewBusy(app.id);
    try {
      await setDoc(doc(db, PLACEMENT_COLLECTION, app.id), {
        ...record,
        ...(existing ? { updatedAt: serverTimestamp(), updatedBy: adminEmail } : { issuedAt: serverTimestamp(), issuedBy: adminEmail }),
        emailStatus: 'pending', emailError: '',
      }, { merge: true });
      setPlacementTarget(null);

      let sent = false, msg = '';
      try {
        const { base64 } = await placementLetterBase64(record);
        const idToken = await auth.currentUser.getIdToken();
        const res = await fetch(`${API_URL}/api/placement/send`, {
          method:  'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${idToken}` },
          body:    JSON.stringify({ applicationId: app.id, pdfBase64: base64 }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.success) throw new Error(data.message || `Server error (${res.status})`);
        sent = true;
      } catch (mailErr) {
        console.warn('[Placement] email failed:', mailErr);
        msg = mailErr.message;
        updateDoc(doc(db, PLACEMENT_COLLECTION, app.id), { emailStatus: 'failed', emailError: String(msg).slice(0, 300) }).catch(() => {});
      }
      alert(sent
        ? `The placement letter was emailed to ${app.email} (PDF attached). HR can now download the same letter.`
        : `The letter is saved and HR can download it, but the email could not be sent: ${msg}\n\nUse "Send Letter" to try again.`);
    } catch (err) {
      console.error('confirmPlacement error:', err);
      alert('Could not save the placement letter: ' + (err.code === 'permission-denied' ? 'permission denied — publish the updated firestore.rules.' : err.message));
    } finally {
      setInterviewBusy(null);
    }
  }, [placementTarget, placements]);

  const updateProjectStatus = useCallback(async (id, status) => {
    setProjectStatusUpdating(true);
    try {
      await updateDoc(doc(db, 'projectRequests', id), { status });
      setSelectedProject(prev => prev?.id === id ? { ...prev, status } : prev);

      // Optional: notify the client by email on Accept/Decline
      const proj = projectRequests.find(p => p.id === id);
      if (proj && (status === 'Accepted' || status === 'Declined')) {
        const emailType = status === 'Accepted' ? 'project_accepted' : 'project_declined';
        fetch(`${API_URL}/api/send-email`, {
          method:  'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            type:    emailType,
            to:      proj.contactEmail,
            name:    proj.contactName,
            program: proj.projectTitle,
            service: proj.serviceCategory,
          }),
        }).catch(err => console.warn('[Email] Project status email failed:', err));
      }
    } catch (err) {
      console.error('updateProjectStatus error:', err);
      alert('Status update failed: ' + err.message);
    } finally {
      setProjectStatusUpdating(false);
    }
  }, [projectRequests]);

  const deleteApplication = useCallback(async (id, fullName) => {
    if (!window.confirm(`Delete the application from "${fullName || 'this applicant'}"? This cannot be undone.`)) return;
    setDeletingId(id);
    try {
      await deleteDoc(doc(db, 'applications', id));
      // Close the modal if the deleted record is currently open.
      setSelected(prev => prev?.id === id ? null : prev);
    } catch (err) {
      console.error('deleteApplication error:', err);
      alert('Delete failed: ' + err.message);
    } finally {
      setDeletingId(null);
    }
  }, []);

  const deleteProject = useCallback(async (id, companyName) => {
    if (!window.confirm(`Delete the project request from "${companyName || 'this company'}"? This cannot be undone.`)) return;
    setDeletingProjectId(id);
    try {
      await deleteDoc(doc(db, 'projectRequests', id));
      setSelectedProject(prev => prev?.id === id ? null : prev);
    } catch (err) {
      console.error('deleteProject error:', err);
      alert('Delete failed: ' + err.message);
    } finally {
      setDeletingProjectId(null);
    }
  }, []);

  const updateContractStatus = useCallback(async (id, status) => {
    setContractStatusUpdating(true);
    try {
      await updateDoc(doc(db, 'contracts', id), { status });
      setSelectedContract(prev => prev?.id === id ? { ...prev, status } : prev);
    } catch (err) {
      console.error('updateContractStatus error:', err);
      alert('Status update failed: ' + err.message);
    } finally {
      setContractStatusUpdating(false);
    }
  }, []);

  const deleteContract = useCallback(async (id, clientCompanyName) => {
    if (!window.confirm(`Delete the contract for "${clientCompanyName || 'this client'}"? This cannot be undone.`)) return;
    setDeletingContractId(id);
    try {
      await deleteDoc(doc(db, 'contracts', id));
      setSelectedContract(prev => prev?.id === id ? null : prev);
    } catch (err) {
      console.error('deleteContract error:', err);
      alert('Delete failed: ' + err.message);
    } finally {
      setDeletingContractId(null);
    }
  }, []);

  // ── Loading auth ──
  if (authLoading) {
    return (
      <div style={s.loginBg}>
        <div style={{ color: '#1A3C5E', fontWeight: 600, fontSize: 15 }}>Loading Portal…</div>
      </div>
    );
  }

  // ── Not authenticated ──
  if (!user) return <LoginScreen />;

  // ── Derived data ──
  const letterOf = (id) => placements[id] || letters[id];
  const countForTrack = (key) => applications.filter(a => a.trackKey === key).length;

  const displayed = applications
    .filter(a => trackFilter  === 'All' || a.trackKey === trackFilter)
    .filter(a => statusFilter === 'All' || a.status   === statusFilter)
    .filter(a => {
      const q = search.trim().toLowerCase();
      return !q || a.fullName?.toLowerCase().includes(q) || a.email?.toLowerCase().includes(q);
    })
    .sort((a, b) => (b.submittedAt?.toDate?.() || 0) - (a.submittedAt?.toDate?.() || 0));

  const counts = {
    All:         applications.length,
    Pending:     applications.filter(a => a.status === 'Pending').length,
    Shortlisted: applications.filter(a => a.status === 'Shortlisted').length,
    Unqualified: applications.filter(a => a.status === 'Unqualified').length,
  };

  // ── Project Requests derived data ──────────────────────────────────────────
  const displayedProjects = projectRequests
    .filter(p => projectStatusFilter === 'All' || p.status === projectStatusFilter)
    .filter(p => projectServiceFilter === 'All' || p.serviceCategory === projectServiceFilter)
    .filter(p => {
      const q = projectSearch.trim().toLowerCase();
      return !q
        || p.companyName?.toLowerCase().includes(q)
        || p.contactName?.toLowerCase().includes(q)
        || p.contactEmail?.toLowerCase().includes(q)
        || p.projectTitle?.toLowerCase().includes(q)
        || p.serviceCategory?.toLowerCase().includes(q)
        || (p.specificServices || []).some(x => x.toLowerCase().includes(q))
        || p.packageTier?.toLowerCase().includes(q);
    })
    .sort((a, b) => (b.submittedAt?.toDate?.() || 0) - (a.submittedAt?.toDate?.() || 0));

  const projectCounts = {
    All:        projectRequests.length,
    New:        projectRequests.filter(p => p.status === 'New').length,
    Reviewing:  projectRequests.filter(p => p.status === 'Reviewing').length,
    Accepted:   projectRequests.filter(p => p.status === 'Accepted').length,
    Declined:   projectRequests.filter(p => p.status === 'Declined').length,
  };

  // ── Contracts derived data ─────────────────────────────────────────────────
  const displayedContracts = contracts
    .filter(c => contractStatusFilter === 'All' || c.status === contractStatusFilter)
    .filter(c => contractCategoryFilter === 'All' || c.serviceCategory === contractCategoryFilter)
    .filter(c => {
      const q = contractSearch.trim().toLowerCase();
      return !q
        || c.clientCompanyName?.toLowerCase().includes(q)
        || c.contractTitle?.toLowerCase().includes(q)
        || c.clientContactName?.toLowerCase().includes(q);
    })
    .sort((a, b) => (b.createdAt?.toDate?.() || 0) - (a.createdAt?.toDate?.() || 0));

  const contractCounts = {
    All:        contracts.length,
    Draft:      contracts.filter(c => c.status === 'Draft').length,
    Active:     contracts.filter(c => c.status === 'Active').length,
    Expired:    contracts.filter(c => c.status === 'Expired').length,
    Terminated: contracts.filter(c => c.status === 'Terminated').length,
  };

  return (
    <Layout>
      <div style={s.page}>
        {/* Permission / connection error banners */}
        {settingsError && dashTab === 'applications' && (
          <div style={s.errorBanner}>⚠️ Track Settings: {settingsError}</div>
        )}
        {appsError && dashTab === 'applications' && (
          <div style={s.errorBanner}>⚠️ Applications: {appsError}</div>
        )}
        {projectsError && dashTab === 'projects' && (
          <div style={s.errorBanner}>⚠️ Project Requests: {projectsError}</div>
        )}
        {contractsError && dashTab === 'contracts' && (
          <div style={s.errorBanner}>⚠️ Contracts: {contractsError}</div>
        )}

        {/* Top bar */}
        <div style={s.topBar}>
          <div>
            <h1 style={s.pageTitle}>
              {dashTab === 'applications' ? 'Applications Dashboard' : dashTab === 'projects' ? 'Project Proposals Dashboard' : 'Contracts & Agreements'}
            </h1>
            <p style={s.pageSub}>
              {dashTab === 'applications'
                ? `${counts.All} total · ${counts.Shortlisted} shortlisted · ${counts.Pending} pending · ${counts.Unqualified} unqualified`
                : dashTab === 'projects'
                ? `${projectCounts.All} total · ${projectCounts.New} new · ${projectCounts.Reviewing} reviewing · ${projectCounts.Accepted} accepted`
                : `${contractCounts.All} total · ${contractCounts.Active} active · ${contractCounts.Draft} draft · ${contractCounts.Expired} expired`}
            </p>
          </div>
          <button style={s.logoutBtn} onClick={handleLogout} disabled={loggingOut}>
            {loggingOut ? 'Signing out…' : 'Sign Out ⎋'}
          </button>
        </div>

        {/* ── Top-level dashboard switcher ── */}
        <div style={s.dashSwitcher}>
          <button
            style={{ ...s.dashTab, ...(dashTab === 'applications' ? s.dashTabActive : {}) }}
            onClick={() => setDashTab('applications')}
          >
            👤 Applications <span style={s.tabCount}>{counts.All}</span>
          </button>
          <button
            style={{ ...s.dashTab, ...(dashTab === 'projects' ? s.dashTabActive : {}) }}
            onClick={() => setDashTab('projects')}
          >
            📋 Project Proposals <span style={s.tabCount}>{projectCounts.All}</span>
            {projectCounts.New > 0 && <span style={s.newPill}>{projectCounts.New} new</span>}
          </button>
          <button
            style={{ ...s.dashTab, ...(dashTab === 'contracts' ? s.dashTabActive : {}) }}
            onClick={() => setDashTab('contracts')}
          >
            📄 Contracts & Agreements <span style={s.tabCount}>{contractCounts.All}</span>
          </button>
        </div>

        {dashTab === 'applications' ? (
        <>

        {/* Intake control */}
        <h2 style={s.sectionHead}>Position Intake Control</h2>
        <div style={s.trackGrid}>
          {CAREER_TRACKS.map(track => (
            <TrackToggle
              key={track.key}
              track={track}
              isOpen={trackStatuses[track.key] === true}
              onToggle={toggleTrackStatus}
              toggling={toggling}
              appCount={countForTrack(track.key)}
            />
          ))}
        </div>

        {/* Applications table */}
        <h2 style={{ ...s.sectionHead, marginTop: 36 }}>Received Applications</h2>

        {/* Filters toolbar */}
        <div style={s.toolbar}>
          <div style={s.tabs}>
            <button
              style={{ ...s.tab, ...(trackFilter === 'All' ? s.tabActive : {}) }}
              onClick={() => setTrackFilter('All')}
            >
              All Tracks <span style={s.tabCount}>{counts.All}</span>
            </button>
            {CAREER_TRACKS.map(t => (
              <button
                key={t.key}
                style={{ ...s.tab, ...(trackFilter === t.key ? { ...s.tabActive, background: t.color, borderColor: t.color } : {}) }}
                onClick={() => setTrackFilter(t.key)}
              >
                {t.shortTitle || t.title.split(' ')[0]}
                <span style={s.tabCount}>{countForTrack(t.key)}</span>
              </button>
            ))}
          </div>

          <div style={s.tabs}>
            {['All', 'Pending', 'Shortlisted', 'Unqualified'].map(st => {
              const cfg = STATUS_CONFIG[st];
              return (
                <button
                  key={st}
                  style={{ ...s.tab, ...(statusFilter === st ? (cfg ? { background: cfg.bg, color: cfg.color, borderColor: cfg.dot } : s.tabActive) : {}) }}
                  onClick={() => setStatusFilter(st)}
                >
                  {st} <span style={s.tabCount}>{counts[st]}</span>
                </button>
              );
            })}
          </div>

          <input
            style={s.searchInput}
            placeholder="Search name or email…"
            value={search}
            onChange={e => setSearch(e.target.value)}
          />
        </div>

        {/* Table */}
        <div style={s.tableWrap}>
          {loadingApps ? (
            <div style={s.tableMsg}>Loading applications…</div>
          ) : displayed.length === 0 ? (
            <div style={s.tableMsg}>No applications match your filters.</div>
          ) : (
            <table style={s.table}>
              <thead>
                <tr style={s.thead}>
                  <th style={s.th}>Applicant</th>
                  <th style={s.th}>Track</th>
                  <th style={s.th}>Status</th>
                  <th style={s.th}>Submitted</th>
                  <th style={s.th}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {displayed.map(app => {
                  const appTrack = CAREER_TRACKS.find(t => t.key === app.trackKey);
                  return (
                    <tr key={app.id} style={s.tr}>
                      <td style={s.td}>
                        <button style={s.nameBtn} onClick={() => setSelected(app)}>
                          {app.fullName}
                        </button>
                        <div style={{ fontSize: 12, color: '#7A8A9A', marginTop: 2 }}>{app.email}</div>
                      </td>
                      <td style={s.td}>
                        <span style={{ fontSize: 13, color: appTrack?.color || '#1A3C5E', fontWeight: 600 }}>
                          {appTrack?.title || app.program || '—'}
                        </span>
                      </td>
                      <td style={s.td}><Badge status={app.status} /><InterviewChip app={app} /><HireChip app={app} approval={approvals[app.id]} letter={letterOf(app.id)} /></td>
                      <td style={{ ...s.td, fontSize: 12, color: '#7A8A9A', whiteSpace: 'nowrap' }}>
                        {app.submittedAt?.toDate ? app.submittedAt.toDate().toLocaleDateString('en-UG') : '—'}
                      </td>
                      <td style={s.td}>
                        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                          <button
                            style={{ ...s.btnShortlist, opacity: app.status === 'Shortlisted' ? 0.45 : 1 }}
                            onClick={() => updateStatus(app.id, 'Shortlisted')}
                            disabled={app.status === 'Shortlisted' || statusUpdating}
                          >
                            Shortlist
                          </button>
                          <button
                            style={{ ...s.btnReject, opacity: app.status === 'Unqualified' ? 0.45 : 1 }}
                            onClick={() => updateStatus(app.id, 'Unqualified')}
                            disabled={app.status === 'Unqualified' || statusUpdating}
                          >
                            Reject
                          </button>
                          {app.interviewStatus !== 'completed' && (
                            <button
                              style={{ ...s.btnOnline, opacity: (app.status !== 'Shortlisted' || app.interviewStatus === 'in_progress') ? 0.4 : 1 }}
                              onClick={() => inviteOnline(app)}
                              disabled={app.status !== 'Shortlisted' || app.interviewStatus === 'in_progress' || interviewBusy === app.id}
                              title={app.status !== 'Shortlisted' ? 'Shortlist the applicant to enable the online interview' : app.interviewStatus === 'invited' ? 'Resend the interview link' : 'Email the online interview link'}
                            >
                              {interviewBusy === app.id ? '…' : 'Online'}
                            </button>
                          )}
                          {app.interviewStatus === 'completed' && app.secondRound !== 'Selected' && app.type !== 'Internship' && (
                            <button style={s.btnRound2} onClick={() => selectSecondRound(app)} disabled={interviewBusy === app.id}>Select Round 2</button>
                          )}
                          {app.secondRound === 'Selected' && (
                            <button
                              style={{ ...s.btnView, background: app.secondRoundEmailSent === false ? '#FEE2E2' : '#E0E7FF', color: app.secondRoundEmailSent === false ? '#991B1B' : '#3730A3' }}
                              onClick={() => selectSecondRound(app)} disabled={interviewBusy === app.id}
                              title="Change the date, time or venue and email the applicant again"
                            >
                              {app.secondRoundEmailSent === false ? 'Resend Round 2 email' : 'Edit / Resend Round 2'}
                            </button>
                          )}
                          {(app.secondRound === 'Selected' || (app.type === 'Internship' && app.interviewStatus === 'completed')) && !approvals[app.id] && (
                            <button style={s.btnHire} onClick={() => openHire(app)} disabled={interviewBusy === app.id}
                                    title="Passed both interviews — approve as an employee and send to HR">
                              {app.type === 'Internship' ? 'Approve as Intern' : 'Approve as Employee'}
                            </button>
                          )}
                          {approvals[app.id]?.stage === HIRING_STAGES.AWAITING_HR && (
                            <button style={{ ...s.btnView, background: '#FEE2E2', color: '#991B1B' }} onClick={() => withdrawHire(app)} disabled={interviewBusy === app.id}
                                    title="Remove from the HR queue (only before HR starts)">
                              Withdraw
                            </button>
                          )}
                          {approvals[app.id] && (
                            <button
                              style={{ ...s.btnLetter, ...(letterOf(app.id) && letterOf(app.id).emailStatus !== 'sent' ? { background: '#FEE2E2', color: '#991B1B' } : null) }}
                              onClick={() => openLetter(app)} disabled={interviewBusy === app.id}
                              title="Create the appointment letter and email it to the applicant (HR can only download it)"
                            >
                              {letterOf(app.id) ? (letterOf(app.id).emailStatus === 'sent' ? 'Edit / Resend Letter' : 'Send Letter') : (isInternHire(app, approvals[app.id]) ? 'Placement Letter' : 'Appointment Letter')}
                            </button>
                          )}
                          <button style={s.btnView} onClick={() => setSelected(app)}>View</button>
                          <button
                            style={{ ...s.btnDelete, opacity: deletingId === app.id ? 0.5 : 1 }}
                            onClick={() => deleteApplication(app.id, app.fullName)}
                            disabled={deletingId === app.id}
                          >
                            Delete
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
        </>
        ) : dashTab === 'projects' ? (
        <>

        {/* ── PROJECT REQUESTS TAB ── */}
        <h2 style={s.sectionHead}>Received Project Proposals</h2>

        {/* Filters toolbar */}
        <div style={s.toolbar}>
          <div style={s.tabs}>
            {['All', 'New', 'Reviewing', 'Accepted', 'Declined'].map(st => {
              const cfg = PROJECT_STATUS_CONFIG[st];
              return (
                <button
                  key={st}
                  style={{ ...s.tab, ...(projectStatusFilter === st ? (cfg ? { background: cfg.bg, color: cfg.color, borderColor: cfg.dot } : s.tabActive) : {}) }}
                  onClick={() => setProjectStatusFilter(st)}
                >
                  {st} <span style={s.tabCount}>{projectCounts[st]}</span>
                </button>
              );
            })}
          </div>

          <select
            style={{ ...s.searchInput, flex: 'none', minWidth: 220, background: '#fff' }}
            value={projectServiceFilter}
            onChange={e => setProjectServiceFilter(e.target.value)}
            aria-label="Filter by service group"
          >
            <option value="All">All service groups</option>
            {PROJECT_SERVICE_GROUPS.map(g => <option key={g} value={g}>{g}</option>)}
          </select>

          <input
            style={s.searchInput}
            placeholder="Search company, contact, project, or service…"
            value={projectSearch}
            onChange={e => setProjectSearch(e.target.value)}
          />
        </div>

        {/* Project Requests table */}
        <div style={s.tableWrap}>
          {loadingProjects ? (
            <div style={s.tableMsg}>Loading project requests…</div>
          ) : displayedProjects.length === 0 ? (
            <div style={s.tableMsg}>No project proposals match your filters.</div>
          ) : (
            <table style={s.table}>
              <thead>
                <tr style={s.thead}>
                  <th style={s.th}>Company / Project</th>
                  <th style={s.th}>Contact</th>
                  <th style={s.th}>Budget</th>
                  <th style={s.th}>Status</th>
                  <th style={s.th}>Submitted</th>
                  <th style={s.th}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {displayedProjects.map(proj => (
                  <tr key={proj.id} style={s.tr}>
                    <td style={s.td}>
                      <button style={s.nameBtn} onClick={() => setSelectedProject(proj)}>
                        {proj.companyName}
                      </button>
                      <div style={{ fontSize: 12, color: '#7A8A9A', marginTop: 2 }}>{proj.projectTitle}</div>
                      {proj.serviceCategory && (
                        <div style={{ fontSize: 11, color: '#2E6DA4', fontWeight: 600, marginTop: 2 }}>{proj.serviceCategory}</div>
                      )}
                      {(proj.specificServices || []).length > 0 && (
                        <div style={{ fontSize: 11, color: '#7A8A9A', marginTop: 2, maxWidth: 320 }}>{proj.specificServices.join(' · ')}</div>
                      )}
                    </td>
                    <td style={s.td}>
                      <span style={{ fontSize: 13, color: '#1A3C5E', fontWeight: 600 }}>{proj.contactName}</span>
                      <div style={{ fontSize: 12, color: '#7A8A9A', marginTop: 2 }}>{proj.contactEmail}</div>
                    </td>
                    <td style={{ ...s.td, fontSize: 13, whiteSpace: 'nowrap' }}>
                      {proj.budgetRange || '—'}
                      {proj.packageTier && <div style={{ fontSize: 11, color: '#2E6DA4', fontWeight: 600, marginTop: 2 }}>{proj.packageTier} package</div>}
                    </td>
                    <td style={s.td}><ProjectBadge status={proj.status} /></td>
                    <td style={{ ...s.td, fontSize: 12, color: '#7A8A9A', whiteSpace: 'nowrap' }}>
                      {proj.submittedAt?.toDate ? proj.submittedAt.toDate().toLocaleDateString('en-UG') : '—'}
                    </td>
                    <td style={s.td}>
                      <div style={{ display: 'flex', gap: 6 }}>
                        <button
                          style={{ ...s.btnShortlist, opacity: proj.status === 'Accepted' ? 0.45 : 1 }}
                          onClick={() => updateProjectStatus(proj.id, 'Accepted')}
                          disabled={proj.status === 'Accepted' || projectStatusUpdating}
                        >
                          Accept
                        </button>
                        <button
                          style={{ ...s.btnReject, opacity: proj.status === 'Declined' ? 0.45 : 1 }}
                          onClick={() => updateProjectStatus(proj.id, 'Declined')}
                          disabled={proj.status === 'Declined' || projectStatusUpdating}
                        >
                          Decline
                        </button>
                        <button style={s.btnView} onClick={() => setSelectedProject(proj)}>View</button>
                        <button
                          style={{ ...s.btnDelete, opacity: deletingProjectId === proj.id ? 0.5 : 1 }}
                          onClick={() => deleteProject(proj.id, proj.companyName)}
                          disabled={deletingProjectId === proj.id}
                        >
                          Delete
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
        </>
        ) : (
        <>

        {/* ── CONTRACTS & AGREEMENTS TAB ── */}
        {/* Read/manage view — contracts themselves are created from the CEO
            Control Center form; this mirrors the same `contracts` collection
            and PDF-generation logic so nothing here is duplicated. */}
        <h2 style={s.sectionHead}>SLAs, Service Contracts & Professional Agreements</h2>

        {/* Filters toolbar */}
        <div style={s.toolbar}>
          <div style={s.tabs}>
            {['All', 'Draft', 'Active', 'Expired', 'Terminated'].map(st => {
              const cfg = CONTRACT_STATUS_CONFIG[st];
              return (
                <button
                  key={st}
                  style={{ ...s.tab, ...(contractStatusFilter === st ? (cfg ? { background: cfg.bg, color: cfg.color, borderColor: cfg.dot } : s.tabActive) : {}) }}
                  onClick={() => setContractStatusFilter(st)}
                >
                  {st} <span style={s.tabCount}>{st === 'All' ? contractCounts.All : contractCounts[st]}</span>
                </button>
              );
            })}
          </div>

          <select
            style={{ ...s.loginInput, width: 'auto', padding: '9px 12px' }}
            value={contractCategoryFilter}
            onChange={e => setContractCategoryFilter(e.target.value)}
          >
            <option value="All">All Categories</option>
            {SERVICE_CATEGORIES.map(c => <option key={c.key} value={c.label}>{c.label}</option>)}
          </select>

          <input
            style={s.searchInput}
            placeholder="Search client, title, or contact…"
            value={contractSearch}
            onChange={e => setContractSearch(e.target.value)}
          />
        </div>

        {/* Contracts table */}
        <div style={s.tableWrap}>
          {loadingContracts ? (
            <div style={s.tableMsg}>Loading contracts…</div>
          ) : displayedContracts.length === 0 ? (
            <div style={s.tableMsg}>No contracts match your filters.</div>
          ) : (
            <table style={s.table}>
              <thead>
                <tr style={s.thead}>
                  <th style={s.th}>Client / Title</th>
                  <th style={s.th}>Type</th>
                  <th style={s.th}>Category</th>
                  <th style={s.th}>Value</th>
                  <th style={s.th}>Status</th>
                  <th style={s.th}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {displayedContracts.map(c => (
                  <tr key={c.id} style={s.tr}>
                    <td style={s.td}>
                      <button style={s.nameBtn} onClick={() => setSelectedContract(c)}>
                        {c.clientCompanyName}
                      </button>
                      <div style={{ fontSize: 12, color: '#7A8A9A', marginTop: 2 }}>{c.contractTitle}</div>
                    </td>
                    <td style={{ ...s.td, fontSize: 13 }}>{c.contractType}</td>
                    <td style={{ ...s.td, fontSize: 13 }}>{c.serviceCategory}</td>
                    <td style={{ ...s.td, fontSize: 13, whiteSpace: 'nowrap' }}>{c.contractValue || '—'}</td>
                    <td style={s.td}><ContractBadge status={c.status} /></td>
                    <td style={s.td}>
                      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                        <button style={s.btnView} onClick={() => setSelectedContract(c)}>View</button>
                        <button
                          style={{ ...s.btnDelete, opacity: deletingContractId === c.id ? 0.5 : 1 }}
                          onClick={() => deleteContract(c.id, c.clientCompanyName)}
                          disabled={deletingContractId === c.id}
                        >
                          Delete
                        </button>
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
      </div>

      {/* Detail modals */}
      {round2Target && (
        <Round2Modal
          key={round2Target.id}
          app={round2Target}
          isUpdate={round2Target.secondRound === 'Selected'}
          initial={round2Target.secondRound === 'Selected' ? {
            date: round2Target.secondRoundDate || '', time: round2Target.secondRoundTime || '',
            venue: round2Target.secondRoundVenue || '', note: round2Target.secondRoundNote || '',
          } : null}
          busy={interviewBusy === round2Target.id}
          onCancel={() => setRound2Target(null)}
          onConfirm={confirmSecondRound}
        />
      )}
      {letterTarget && (
        <LetterModal
          key={letterTarget.id}
          app={letterTarget}
          approval={approvals[letterTarget.id]}
          letter={letters[letterTarget.id]}
          busy={interviewBusy === letterTarget.id}
          onCancel={() => setLetterTarget(null)}
          onConfirm={confirmLetter}
        />
      )}
      {placementTarget && (
        <PlacementLetterModal
          key={placementTarget.id}
          app={placementTarget}
          approval={approvals[placementTarget.id]}
          letter={placements[placementTarget.id]}
          busy={interviewBusy === placementTarget.id}
          onCancel={() => setPlacementTarget(null)}
          onConfirm={confirmPlacement}
        />
      )}
      {hireTarget && (
        <HireModal
          key={hireTarget.id}
          app={hireTarget}
          busy={interviewBusy === hireTarget.id}
          onCancel={() => setHireTarget(null)}
          onConfirm={confirmHire}
        />
      )}
      <InterviewAlerts
        alerts={interviewAlerts}
        busyId={interviewBusy}
        onSelectRound2={selectSecondRound}
        onHire={openHire}
        onView={(id) => { const a = applications.find(x => x.id === id); if (a) setSelected(a); }}
        onDismiss={(id) => setInterviewAlerts(list => list.filter(x => x.id !== id))}
      />
      <DetailModal
        app={selected ? (applications.find(a => a.id === selected.id) || selected) : null}
        onClose={() => setSelected(null)}
        onStatusChange={updateStatus}
        statusUpdating={statusUpdating}
        onOnline={inviteOnline}
        onSecondRound={selectSecondRound}
        interviewBusy={interviewBusy}
        approval={selected ? approvals[selected.id] : null}
        onHire={openHire}
        onWithdrawHire={withdrawHire}
        letter={selected ? letterOf(selected.id) : null}
        onLetter={openLetter}
        onDownloadLetter={downloadLetter}
      />
      <ProjectDetailModal
        project={selectedProject}
        onClose={() => setSelectedProject(null)}
        onStatusChange={updateProjectStatus}
        statusUpdating={projectStatusUpdating}
      />
      <ContractDetailModal
        contract={selectedContract}
        onClose={() => setSelectedContract(null)}
        onStatusChange={updateContractStatus}
        statusUpdating={contractStatusUpdating}
      />
    </Layout>
  );
};

// ─── Styles ───────────────────────────────────────────────────────────────────
const s = {
  errorBanner: { background: '#FEF3C7', border: '1px solid #F59E0B', borderRadius: 8, padding: '10px 16px', marginBottom: 16, fontSize: 13, color: '#92400E', fontWeight: 600 },

  loginBg:    { minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#F0F4F8' },
  loginCard:  { background: '#fff', borderRadius: 14, padding: '48px 40px', boxShadow: '0 4px 24px rgba(0,0,0,0.10)', textAlign: 'center', width: '100%', maxWidth: 380, border: '1px solid #E2E8F0', borderTop: '4px solid #1A3C5E' },
  loginTitle: { fontSize: 22, fontWeight: 700, color: '#1A3C5E', margin: '0 0 8px' },
  loginSub:   { color: '#5A7A9A', fontSize: 14, margin: '0 0 28px' },
  loginInput: { width: '100%', padding: '12px 14px', borderRadius: 8, border: '1.5px solid #D0DCE8', fontSize: 15, outline: 'none', boxSizing: 'border-box', fontFamily: 'inherit' },
  loginErr:   { color: '#EF4444', fontSize: 13, margin: '10px 0 0', textAlign: 'left' },
  loginBtn:   { width: '100%', background: '#1A3C5E', color: '#fff', border: 'none', borderRadius: 8, padding: '12px', fontSize: 15, fontWeight: 700, cursor: 'pointer', marginTop: 16 },

  page:        { padding: '36px 5%', maxWidth: 1280, margin: '0 auto' },
  topBar:      { display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 28, flexWrap: 'wrap', gap: 12 },
  pageTitle:   { fontSize: 26, fontWeight: 700, color: '#1A3C5E', margin: 0 },
  pageSub:     { color: '#5A7A9A', margin: '4px 0 0', fontSize: 14 },
  logoutBtn:   { padding: '8px 16px', background: '#fff', border: '1.5px solid #C5CDD6', color: '#4A6B8A', borderRadius: 8, fontSize: 13, fontWeight: 600, cursor: 'pointer', opacity: 1, transition: 'opacity 0.15s' },

  dashSwitcher: { display: 'flex', gap: 8, marginBottom: 28, borderBottom: '2px solid #E2E8F0', paddingBottom: 0 },
  dashTab:      { display: 'flex', alignItems: 'center', gap: 8, background: 'none', border: 'none', borderBottom: '3px solid transparent', padding: '10px 4px 12px', fontSize: 14, fontWeight: 700, color: '#7A8A9A', cursor: 'pointer', marginBottom: -2 },
  dashTabActive:{ color: '#1A3C5E', borderBottomColor: '#1A3C5E' },
  newPill:      { background: '#FEE2E2', color: '#991B1B', borderRadius: 20, padding: '2px 8px', fontSize: 10, fontWeight: 800, textTransform: 'uppercase', letterSpacing: 0.4 },

  sectionHead: { fontSize: 15, fontWeight: 700, color: '#1A3C5E', margin: '0 0 14px' },
  trackGrid:   { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 14 },

  toolbar:     { display: 'flex', flexWrap: 'wrap', gap: 10, marginBottom: 14, alignItems: 'center' },
  tabs:        { display: 'flex', gap: 4, flexWrap: 'wrap' },
  tab:         { background: 'none', border: '1.5px solid #E2E8F0', borderRadius: 7, padding: '7px 12px', fontSize: 13, color: '#5A7A9A', cursor: 'pointer', fontWeight: 600, display: 'flex', alignItems: 'center', gap: 5 },
  tabActive:   { background: '#1A3C5E', color: '#fff', borderColor: '#1A3C5E' },
  tabCount:    { background: 'rgba(0,0,0,0.12)', borderRadius: 10, padding: '1px 7px', fontSize: 11 },
  searchInput: { flex: 1, minWidth: 200, padding: '9px 14px', border: '1.5px solid #D0DCE8', borderRadius: 8, fontSize: 14, outline: 'none', fontFamily: 'inherit' },

  tableWrap:   { background: '#fff', borderRadius: 10, border: '1px solid #E2E8F0', boxShadow: '0 1px 4px rgba(0,0,0,0.05)', overflow: 'auto' },
  tableMsg:    { padding: 56, textAlign: 'center', color: '#5A7A9A', fontSize: 14 },
  table:       { width: '100%', borderCollapse: 'collapse', fontSize: 14 },
  thead:       { background: '#F7F9FC' },
  th:          { padding: '11px 14px', textAlign: 'left', fontSize: 11, fontWeight: 700, color: '#7A8A9A', textTransform: 'uppercase', letterSpacing: 0.4, borderBottom: '1px solid #E2E8F0', whiteSpace: 'nowrap' },
  tr:          { borderBottom: '1px solid #F0F4F8' },
  td:          { padding: '11px 14px', verticalAlign: 'middle', color: '#1A3C5E' },
  nameBtn:     { background: 'none', border: 'none', color: '#2E6DA4', fontWeight: 700, fontSize: 14, cursor: 'pointer', textDecoration: 'underline', padding: 0, fontFamily: 'inherit' },
  btnShortlist:{ background: '#D1FAE5', color: '#065F46', border: 'none', borderRadius: 6, padding: '5px 10px', fontSize: 12, fontWeight: 700, cursor: 'pointer' },
  btnReject:   { background: '#FEE2E2', color: '#991B1B', border: 'none', borderRadius: 6, padding: '5px 10px', fontSize: 12, fontWeight: 700, cursor: 'pointer' },
  btnView:     { background: '#EFF6FF', color: '#1D4ED8', border: 'none', borderRadius: 6, padding: '5px 10px', fontSize: 12, fontWeight: 700, cursor: 'pointer' },
  btnDelete:   { background: '#FEE2E2', color: '#B91C1C', border: 'none', borderRadius: 6, padding: '5px 10px', fontSize: 12, fontWeight: 700, cursor: 'pointer' },
  btnOnline:   { background: '#E0F2FE', color: '#075985', border: 'none', borderRadius: 6, padding: '5px 10px', fontSize: 12, fontWeight: 700, cursor: 'pointer' },
  btnHire:     { background: '#059669', color: '#fff', border: 'none', borderRadius: 6, padding: '5px 10px', fontSize: 12, fontWeight: 700, cursor: 'pointer' },
  btnLetter:   { background: '#FFF7ED', color: '#9A3412', border: 'none', borderRadius: 6, padding: '5px 10px', fontSize: 12, fontWeight: 700, cursor: 'pointer' },
  btnRound2:   { background: '#1A3C5E', color: '#fff', border: 'none', borderRadius: 6, padding: '5px 10px', fontSize: 12, fontWeight: 700, cursor: 'pointer' },
};

const tt = {
  card:   { background: '#fff', borderRadius: 10, border: '1px solid #E2E8F0', padding: '18px 20px', boxShadow: '0 1px 4px rgba(0,0,0,0.05)' },
  tag:    { fontSize: 10, fontWeight: 700, borderRadius: 4, padding: '3px 8px', letterSpacing: 0.4, textTransform: 'uppercase' },
  title:  { fontSize: 15, fontWeight: 700, margin: '6px 0 4px' },
  desc:   { fontSize: 12, color: '#5A7A9A', lineHeight: 1.5, margin: '0 0 14px' },
  footer: { display: 'flex', alignItems: 'center', justifyContent: 'space-between' },
  status: { fontSize: 12, fontWeight: 700 },
  btn:    { border: 'none', borderRadius: 6, padding: '6px 14px', fontSize: 12, fontWeight: 700, cursor: 'pointer' },
};

const ms = {
  overlay:   { position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.45)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000, padding: 20 },
  modal:     { background: '#fff', borderRadius: 12, width: '100%', maxWidth: 640, maxHeight: '90vh', display: 'flex', flexDirection: 'column', boxShadow: '0 8px 40px rgba(0,0,0,0.18)' },
  header:    { display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', padding: '18px 24px', borderBottom: '1px solid #E2E8F0', background: '#F7F9FC', borderRadius: '12px 12px 0 0', flexShrink: 0 },
  actionBar: { display: 'flex', gap: 8, padding: '12px 24px', borderBottom: '1px solid #E2E8F0', flexWrap: 'wrap', flexShrink: 0 },
  actionBtn: { border: 'none', borderRadius: 7, padding: '8px 16px', fontSize: 13, fontWeight: 700, cursor: 'pointer' },
  body:      { overflowY: 'auto', padding: '20px 24px', flex: 1 },
  closeBtn:  { background: 'none', border: 'none', fontSize: 18, cursor: 'pointer', color: '#7A8A9A', lineHeight: 1, padding: 4 },
  section:   { marginBottom: 18 },
  secTitle:  { fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: 0.5, margin: '0 0 8px', borderBottom: '1px solid #E8F0F8', paddingBottom: 5 },
  row:       { display: 'flex', gap: 10, padding: '4px 0', fontSize: 14 },
  label:     { minWidth: 120, color: '#7A8A9A', fontWeight: 600, fontSize: 13, flexShrink: 0 },
  val:       { color: '#1A3C5E', flex: 1, wordBreak: 'break-word' },
};

export default Admin;