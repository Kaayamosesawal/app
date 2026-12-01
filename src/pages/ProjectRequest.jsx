/**
 * ProjectRequest.jsx – Slirus Global Limited Project Request / Proposal Intake
 *
 * Multi-step client intake form covering:
 *  1. Your Details
 *  2. Your Project
 *  3. What You Need
 *  4. Timeline & Budget
 *  5. What Success Looks Like
 *  6. A Few Last Things
 *  7. Review & Submit
 *
 * Services & prices: all services from the Slirus rate card, in its four groups, with the same UGX prices as Pricing.jsx
 * (PRICE_GUIDE below). Budget ranges and the optional Silver/Gold/Platinum package follow it.
 *
 * Firebase: writes to `projectRequests` collection (Firestore).
 * Mirrors Apply.jsx's architecture so Admin.jsx can list these the same way
 * it lists `applications`.
 *
 * Email: after submission, fires POST /api/send-email (type: project_request_received)
 * — fire-and-forget, does not block the success screen.
 *
 * Dependencies: firebase/firestore, Layout
 */

import React, { useState, useCallback, useRef } from 'react';
import { db } from '../firebase/firebase';
import { collection, addDoc, serverTimestamp } from 'firebase/firestore';
import Layout from '../components/Layout';
import { generateProjectRequestPDF, generateProjectProposalPDF } from '../utils/projectPdf';

// ─── API Base URL ─────────────────────────────────────────────────────────────
const API_URL = import.meta.env.VITE_API_URL || '';

// ─── Brand color (matches Slirus palette used across Apply.jsx / Admin.jsx) ──
const BRAND = '#1A3C5E';
const ACCENT = '#2E6DA4';

// ─── Field helpers (same pattern as Apply.jsx) ────────────────────────────────
const Field = ({ label, required, hint, error, children }) => (
  <div style={s.fieldWrap}>
    <label style={s.label}>
      {label}{required && <span style={{ color: '#C0392B' }}> *</span>}
    </label>
    {hint && <span style={s.hint}>{hint}</span>}
    {children}
    {error && <span style={s.errMsg}>{error}</span>}
  </div>
);

const Input = ({ error, ...props }) => (
  <input style={{ ...s.input, borderColor: error ? '#C0392B' : '#D0DCE8' }} {...props} />
);

const Select = ({ error, children, ...props }) => (
  <select style={{ ...s.input, borderColor: error ? '#C0392B' : '#D0DCE8' }} {...props}>
    {children}
  </select>
);

const Textarea = ({ error, ...props }) => (
  <textarea style={{ ...s.input, ...s.textarea, borderColor: error ? '#C0392B' : '#D0DCE8' }} {...props} />
);

// ─── Step Bar ─────────────────────────────────────────────────────────────────
const STEPS = ['Your Details', 'Your Project', 'What You Need', 'Timeline & Budget', 'What Success Looks Like', 'Last Step', 'Review'];

// ─── Service catalogue – the four groups and every service on the Slirus rate card ──
const SERVICE_CATEGORIES = [
  {
    id: 'Fixed Packages (Silver, Gold, Platinum)',
    blurb: 'Standardized, repeatable services with a predictable scope. Pick the tier that fits you.',
    subServices: ['Web & App Development', 'Network Monitoring & IT Support'],
  },
  {
    id: 'Custom Projects (Milestone Billing)',
    blurb: 'Large or unique builds, priced on scope, number of users and complexity.',
    subServices: [
      'Enterprise Systems & Automation (ERP, CRM, School/Hospital Systems)',
      'Cross-Platform Mobile Apps (Custom Logic)',
      'Network Design, Wireless & Structured Cabling',
      'Cloud Migration & Server Setup',
    ],
  },
  {
    id: 'Hourly & Daily Consulting',
    blurb: 'Advisory, audits, integrations and emergency fixes, charged for the time spent.',
    subServices: [
      'IT Audits, System Assessments & Digital Roadmaps',
      'API & Third-Party Integrations',
      'Cybersecurity Incident Response & Emergency Recovery',
    ],
  },
  {
    id: 'IT Corporate Training',
    blurb: 'Practical IT training for NGOs, schools and companies, priced per day or per participant.',
    subServices: [
      'Half-Day / Full-Day Workshop (On-site at your office)',
      'Per-Participant Specialized Tech / Software Training',
    ],
  },
];

// ─── Rate card (UGX) – same figures as the public Pricing page ────────────────
const TIER_NAMES = ['Silver', 'Gold', 'Platinum'];
const B_WEB     = 'Domain names, web hosting, cloud servers, SSL certificates and software licenses are paid by the client directly.';
const B_NET     = 'Hardware (routers, switches, access points), cables and other materials, and software licenses are quoted and paid separately.';
const B_CLOUD   = 'Cloud server fees, hosting, SSL certificates and licenses are paid by the client directly.';
const B_THIRD   = 'Third-party fees (SMS bundles, API or gateway charges, licenses) are paid by the client directly.';
const B_TRAIN   = 'Venue hire, participant materials and refreshments, where applicable, unless agreed in the quotation.';
const MILESTONE = 'Billed in milestones: 40% deposit, 30% mid-build, 30% on handover.';

const PRICE_GUIDE = {
  'Web & App Development': {
    tiers: { Silver: ['UGX 800k – 1.5M', '5-page static site, basic SEO, 14-day bug support.'], Gold: ['UGX 2M – 4.5M', 'Dynamic web app / CMS, payment API integration, 30-day support.'], Platinum: ['UGX 5M – 12M+', 'Custom web + mobile app (Android/iOS), cloud hosting, 6-month SLA.'] },
    billed: B_WEB,
  },
  'Network Monitoring & IT Support': {
    tiers: { Silver: ['UGX 400k – 700k / mo', 'Remote helpdesk (8am–5pm), basic antivirus & health checks (up to 10 PCs).'], Gold: ['UGX 800k – 1.8M / mo', 'Remote support + 2 monthly on-site visits, server/backup checks (up to 25 PCs).'], Platinum: ['UGX 2M – 4.5M+ / mo', '24/7 monitoring, unlimited emergency callouts, dedicated engineer, full security.'] },
    billed: B_NET,
  },
  'Enterprise Systems & Automation (ERP, CRM, School/Hospital Systems)': {
    lines: [['Small / SME setup', 'UGX 4M – 10M', 'Or a SaaS subscription of UGX 150k – 500k per month per institution.'], ['Mid-to-large enterprise', 'UGX 12M – 35M+', 'Depends on custom modules and data migration.']],
    note: MILESTONE, billed: B_CLOUD,
  },
  'Cross-Platform Mobile Apps (Custom Logic)': {
    lines: [['Custom mobile app', 'UGX 6M – 20M+', 'Depends on backend complexity, offline sync and Play Store / App Store deployment.']],
    note: MILESTONE, billed: B_WEB,
  },
  'Network Design, Wireless & Structured Cabling': {
    lines: [['Small office (5–15 drops)', 'UGX 1.5M – 3.5M', 'Labor and configuration only.'], ['Campus / multi-floor building', 'UGX 5M – 15M+', 'Installation labor; hardware and cabling quoted separately.']],
    note: MILESTONE, billed: B_NET,
  },
  'Cloud Migration & Server Setup': {
    lines: [['Per project', 'UGX 1.5M – 6M', 'Depends on data volume and acceptable downtime.']],
    note: MILESTONE, billed: B_CLOUD,
  },
  'IT Audits, System Assessments & Digital Roadmaps': {
    lines: [['Hourly rate', 'UGX 100,000 – 250,000 / hour', 'Or UGX 600,000 – 1.2M per day for senior consultants.'], ['SME IT & Security Audit', 'UGX 1.5M – 3M flat', 'A flat package that delivers a formal written report.']],
    billed: B_THIRD,
  },
  'API & Third-Party Integrations': {
    lines: [['Hourly rate', 'UGX 80,000 – 150,000 / hour', 'MTN MoMo, Airtel Money, URA EFRIS, SMS gateways and more.'], ['Flat rate per integration', 'UGX 800k – 2.5M', 'Depends on the quality of the provider’s API documentation.']],
    billed: B_THIRD,
  },
  'Cybersecurity Incident Response & Emergency Recovery': {
    lines: [['Emergency rate', 'UGX 150,000 – 350,000 / hour', 'Premium rate for malware removal, server recovery and breach containment.']],
    billed: B_NET,
  },
  'Half-Day / Full-Day Workshop (On-site at your office)': {
    lines: [['Per day', 'UGX 500,000 – 1.5M', 'For up to 15 staff, at your office.']],
    billed: B_TRAIN,
  },
  'Per-Participant Specialized Tech / Software Training': {
    lines: [['Per person', 'UGX 150,000 – 350,000', 'For a 2-to-3-day module.']],
    billed: B_TRAIN,
  },
};

// Guide entries for what the client has picked (or the whole category when nothing is ticked yet)
const guideEntries = (form) => {
  const cat = SERVICE_CATEGORIES.find(c => c.id === form.serviceCategory);
  if (!cat) return [];
  const names = form.specificServices.length ? form.specificServices : cat.subServices;
  return names.filter(n => PRICE_GUIDE[n]).map(n => ({ name: n, ...PRICE_GUIDE[n] }));
};

const PriceGuide = ({ form }) => {
  const entries = guideEntries(form);
  if (!entries.length) return null;
  const billed = [...new Set(entries.map(e => e.billed))];
  const notes  = [...new Set(entries.map(e => e.note).filter(Boolean))];
  return (
    <div style={s.priceBox}>
      <div style={s.priceHead}>Rate card · {form.specificServices.length ? 'your selection' : 'all services in this category'} (UGX)</div>
      {entries.map(e => (
        <div key={e.name} style={s.priceGroup}>
          <div style={s.priceName}>{e.name}</div>
          {e.tiers && TIER_NAMES.map(t => (
            <div key={t} style={s.priceRow}>
              <span style={s.priceTier}>{t}</span>
              <span style={s.priceVal}>{e.tiers[t][0]}</span>
              <span style={s.priceDetail}>{e.tiers[t][1]}</span>
            </div>
          ))}
          {e.lines && e.lines.map(([a, b, c]) => (
            <div key={a} style={s.priceRow}>
              <span style={s.priceTier}>{a}</span>
              <span style={s.priceVal}>{b}</span>
              <span style={s.priceDetail}>{c}</span>
            </div>
          ))}
        </div>
      ))}
      {notes.map(n => <div key={n} style={s.priceNote}>{n}</div>)}
      <div style={s.billedNote}><strong>Billed separately: </strong>{billed.join(' ')}</div>
      <div style={{ ...s.priceDetail, marginTop: 8 }}>These are starting ranges. The final price is confirmed in a written quotation.</div>
    </div>
  );
};


const StepBar = ({ step }) => (
  <div style={s.stepBar}>
    {STEPS.map((label, i) => {
      const done = i < step, active = i === step;
      const circleColor = done || active ? BRAND : '#CBD5E0';
      const textColor   = done || active ? BRAND : '#94A3B8';
      return (
        <React.Fragment key={label}>
          {i > 0 && <div style={{ ...s.stepLine, background: i <= step ? BRAND : '#E2E8F0' }} />}
          <div style={s.stepItem}>
            <div style={{ ...s.stepCircle, background: done ? BRAND : active ? '#EFF6FF' : '#F8FAFC', border: `2px solid ${circleColor}`, color: done ? '#fff' : textColor }}>
              {done ? '✓' : i + 1}
            </div>
            <span style={{ ...s.stepLabel, color: textColor, fontWeight: active ? 700 : 400 }}>{label}</span>
          </div>
        </React.Fragment>
      );
    })}
  </div>
);

// ─── Success Screen ───────────────────────────────────────────────────────────
const SuccessScreen = ({ form, docId, onReset }) => {
  const [reqLoading, setReqLoading] = useState(false);
  const [propLoading, setPropLoading] = useState(false);

  const buildProject = () => ({
    ...form,
    objectives: form.objectives.filter(Boolean),
    deliverables: form.deliverables.filter(Boolean),
    inspirationLinks: form.inspirationLinks.filter(Boolean),
    id: docId,
    status: 'New',
    submittedAt: new Date(),
  });

  const handleRequestPDF = async () => {
    setReqLoading(true);
    try { await generateProjectRequestPDF(buildProject()); }
    catch (err) { alert('Could not generate PDF: ' + err.message); }
    finally { setReqLoading(false); }
  };

  const handleProposalPDF = async () => {
    setPropLoading(true);
    try { await generateProjectProposalPDF(buildProject()); }
    catch (err) { alert('Could not generate PDF: ' + err.message); }
    finally { setPropLoading(false); }
  };

  return (
    <div style={s.centreWrap}>
      <div style={{ ...s.noticeCard, borderTop: `4px solid ${BRAND}` }}>
        <div style={{ fontSize: 52, marginBottom: 14 }}>🎉</div>
        <h2 style={{ ...s.noticeTitle, color: '#065F46' }}>Thanks — we got your request!</h2>
        <p style={s.noticeBody}>
          Thank you, <strong>{form.contactName}</strong>. We've received your request for{' '}
          <strong>{form.companyName || 'your organization'}</strong>.
          Our team will look it over and get in touch at <strong>{form.contactEmail}</strong> soon.
        </p>
        <div style={{ ...s.refBox, margin: '0 auto 20px', display: 'inline-flex' }}>
          <span style={s.refLabel}>Reference&nbsp;</span>
          <span style={s.refValue}>{docId?.slice(0, 12).toUpperCase()}</span>
        </div>

        <div style={{ display: 'flex', gap: 10, justifyContent: 'center', flexWrap: 'wrap', marginBottom: 22 }}>
          <button style={s.pdfBtn} onClick={handleRequestPDF} disabled={reqLoading}>
            {reqLoading ? '⏳ Preparing…' : '⬇ Download Request Summary (PDF)'}
          </button>
          <button style={{ ...s.pdfBtn, background: '#EFF6FF', color: '#1D4ED8' }} onClick={handleProposalPDF} disabled={propLoading}>
            {propLoading ? '⏳ Preparing…' : '⬇ Download Project Proposal (PDF)'}
          </button>
        </div>

        <button style={{ ...s.submitBtn, width: 'auto', padding: '10px 24px' }} onClick={onReset}>
          ← Send Another Request
        </button>
      </div>
    </div>
  );
};

// ─── Step 1: Your Details ─────────────────────────────────────────────────────
const StepClient = ({ form, errors, onChange }) => (
  <div>
    <h3 style={s.sectionTitle}>Your Details</h3>
    <p style={s.sectionHint}>So we know who we're talking to, and how to reach you.</p>

    <div style={s.row2}>
      <Field label="Company or Business Name" required error={errors.companyName}>
        <Input value={form.companyName} error={errors.companyName} onChange={e => onChange('companyName', e.target.value)} placeholder="e.g. Acme Retail Ltd" />
      </Field>
      <Field label="Website" hint="Leave blank if you don't have one yet">
        <Input value={form.companyWebsite} onChange={e => onChange('companyWebsite', e.target.value)} placeholder="https://example.com" />
      </Field>
    </div>

    <h4 style={s.subHead}>Who Should We Talk To?</h4>
    <div style={s.row3}>
      <Field label="Your Name" required error={errors.contactName}>
        <Input value={form.contactName} error={errors.contactName} onChange={e => onChange('contactName', e.target.value)} placeholder="e.g. Jane Doe" />
      </Field>
      <Field label="Email Address" required error={errors.contactEmail}>
        <Input type="email" value={form.contactEmail} error={errors.contactEmail} onChange={e => onChange('contactEmail', e.target.value)} placeholder="you@company.com" />
      </Field>
      <Field label="Phone Number" required error={errors.contactPhone}>
        <Input type="tel" value={form.contactPhone} error={errors.contactPhone} onChange={e => onChange('contactPhone', e.target.value)} placeholder="+256 7XX XXX XXX" />
      </Field>
    </div>

    <h4 style={s.subHead}>Who Will Sign the Agreement? <span style={{ fontWeight: 400, color: '#94A3B8' }}>(only if it's someone else)</span></h4>
    <div style={s.row2}>
      <Field label="Their Name">
        <Input value={form.signatoryName} onChange={e => onChange('signatoryName', e.target.value)} placeholder="Who will sign on your behalf?" />
      </Field>
      <Field label="Their Job Title">
        <Input value={form.signatoryTitle} onChange={e => onChange('signatoryTitle', e.target.value)} placeholder="e.g. CEO, Operations Manager" />
      </Field>
    </div>
  </div>
);

// ─── Step 2: Your Project ──────────────────────────────────────────────────────
const StepOverview = ({ form, errors, onChange, onChangeArr }) => {
  const activeCategory = SERVICE_CATEGORIES.find(c => c.id === form.serviceCategory);

  const toggleSubService = (name) => {
    const has = form.specificServices.includes(name);
    onChange('specificServices', has ? form.specificServices.filter(name2 => name2 !== name) : [...form.specificServices, name]);
  };

  return (
  <div>
    <h3 style={s.sectionTitle}>Your Project</h3>
    <p style={s.sectionHint}>Tell us what you're trying to do, in your own words.</p>

    <Field label="Which Service Are You Interested In?" required hint="Fixed packages, custom projects, hourly consulting, or corporate training." error={errors.serviceCategory}>
      <Select
        value={form.serviceCategory}
        error={errors.serviceCategory}
        onChange={e => { onChange('serviceCategory', e.target.value); onChange('specificServices', []); }}
      >
        <option value="">Pick the service that fits best…</option>
        {SERVICE_CATEGORIES.map(c => <option key={c.id} value={c.id}>{c.id}</option>)}
      </Select>
      {activeCategory && <span style={s.hint}>{activeCategory.blurb}</span>}
    </Field>

    {activeCategory && (
      <Field label="Specific Service(s) You Need" hint="Pick one or more, or leave blank if you're not sure yet — we can help you figure it out.">
        <div style={s.checkGrid}>
          {activeCategory.subServices.map(name => (
            <label key={name} style={s.checkItem}>
              <input type="checkbox" checked={form.specificServices.includes(name)} onChange={() => toggleSubService(name)} />
              <span>{name}</span>
            </label>
          ))}
        </div>
      </Field>
    )}

    <PriceGuide form={form} />

    <Field label="Give Your Project a Name" required error={errors.projectTitle}>
      <Input value={form.projectTitle} error={errors.projectTitle} onChange={e => onChange('projectTitle', e.target.value)} placeholder="A short name so we both know what to call this" />
    </Field>

    <Field label="What Do You Want to Achieve?" required error={errors.projectDescription}>
      <Textarea
        value={form.projectDescription}
        error={errors.projectDescription}
        onChange={e => onChange('projectDescription', e.target.value)}
        placeholder="Describe what you're looking for, as simply as you like…"
        rows={5}
      />
    </Field>

    <Field label="What Are Your Main Goals?" hint="List up to 3. For example: get more customers, launch a new product, fix a problem you're having." error={errors.obj_0}>
      {form.objectives.map((obj, i) => (
        <div key={i} style={{ display: 'flex', gap: 8, marginBottom: 8 }}>
          <span style={s.numBadge}>{i + 1}</span>
          <Input
            value={obj}
            error={i === 0 ? errors.obj_0 : null}
            onChange={e => onChangeArr('objectives', i, null, e.target.value)}
            placeholder={`Goal #${i + 1}`}
          />
        </div>
      ))}
    </Field>

    <Field label="Who Is This For?" required error={errors.targetAudience}>
      <Textarea value={form.targetAudience} error={errors.targetAudience} onChange={e => onChange('targetAudience', e.target.value)} placeholder="Who will use this, or who is it aimed at?" rows={3} />
    </Field>

    <Field label="What Problem Are You Trying to Solve?" hint="Optional — but it helps us understand the full picture.">
      <Textarea value={form.currentChallenges} onChange={e => onChange('currentChallenges', e.target.value)} placeholder="What's going wrong, or what's missing right now?" rows={3} />
    </Field>
  </div>
  );
};

// ─── Step 3: What You Need ─────────────────────────────────────────────────────
const StepScope = ({ form, errors, onChangeArr, onAddRow, onRemoveRow, onChange }) => (
  <div>
    <h3 style={s.sectionTitle}>What You Need</h3>
    <p style={s.sectionHint}>This helps us stay focused on exactly what you're asking for.</p>

    <Field label="What Should We Create or Deliver?" hint={'Be as specific as you can — e.g. "A new homepage and 3 landing pages" instead of "some website work."'} error={errors.deliv_0}>
      {form.deliverables.map((d, i) => (
        <div key={i} style={{ display: 'flex', gap: 8, marginBottom: 8, alignItems: 'flex-start' }}>
          <span style={s.numBadge}>{i + 1}</span>
          <Input
            value={d}
            error={i === 0 ? errors.deliv_0 : null}
            onChange={e => onChangeArr('deliverables', i, null, e.target.value)}
            placeholder={`Item #${i + 1}`}
          />
          {form.deliverables.length > 1 && (
            <button style={s.removeBtnInline} onClick={() => onRemoveRow('deliverables', i)}>✕</button>
          )}
        </div>
      ))}
      <button style={s.addBtn} onClick={() => onAddRow('deliverables', '')}>+ Add Another</button>
    </Field>

    <Field
      label="Anything It Needs to Work With?"
      hint="For example, a certain website platform, the number of computers or users, or a certain file type it needs to be delivered in. Leave blank if you're not sure — we can figure it out together."
    >
      <Textarea value={form.technicalRequirements} onChange={e => onChange('technicalRequirements', e.target.value)} placeholder="Any specific platforms, number of users or devices, formats, or tools this needs to work with…" rows={4} />
    </Field>

    <Field label="Do You Already Have a Logo or Brand Materials?" hint="Colors, fonts, existing text, anything you'd like us to use.">
      <Textarea value={form.brandAssets} onChange={e => onChange('brandAssets', e.target.value)} placeholder="Tell us what you already have, or let us know if you're starting from scratch…" rows={3} />
    </Field>
  </div>
);

// ─── Step 4: Timeline & Budget ─────────────────────────────────────────────────
const BUDGET_RANGES = [
  'Below UGX 800,000',
  'UGX 800,000 – 1.5M',
  'Above UGX 1.5M – 4.5M',
  'Above UGX 4.5M – 12M',
  'Above UGX 12M – 35M+',
  'Not sure yet — please advise me',
];

const StepTimeline = ({ form, errors, onChange }) => {
  const tiered = guideEntries(form).filter(e => e.tiers);
  return (
  <div>
    <h3 style={s.sectionTitle}>Timeline & Budget</h3>
    <p style={s.sectionHint}>This helps us plan and make sure we're a good fit.</p>

    <div style={s.row2}>
      <Field label="When Would You Like to Start?" required error={errors.startDate}>
        <Input type="date" value={form.startDate} error={errors.startDate} onChange={e => onChange('startDate', e.target.value)} />
      </Field>
      <Field label="Any Date You Need This Done By?" hint="Is there a launch date or event you need to hit? Leave blank if not.">
        <Input type="date" value={form.hardDeadline} onChange={e => onChange('hardDeadline', e.target.value)} />
      </Field>
    </div>

    {tiered.length > 0 && (
      <Field label="Preferred Package" hint="Optional — pick the tier that fits you best. We'll confirm it with you.">
        <div style={s.tierGrid}>
          {['', ...TIER_NAMES].map(t => (
            <div key={t || 'none'} role="button" tabIndex={0}
              style={{ ...s.tierCard, ...(form.packageTier === t ? s.tierCardOn : null) }}
              onClick={() => onChange('packageTier', t)}
              onKeyDown={e => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), onChange('packageTier', t))}>
              <div style={{ fontWeight: 700, fontSize: 14 }}>{t || 'Not sure yet'}</div>
              {t ? tiered.map(e => (
                <div key={e.name} style={{ fontSize: 12, marginTop: 6, color: '#4A6B8A' }}>{e.name}<br /><strong style={{ color: BRAND }}>{e.tiers[t][0]}</strong></div>
              )) : <div style={{ fontSize: 12, marginTop: 6, color: '#4A6B8A' }}>We'll recommend one</div>}
            </div>
          ))}
        </div>
      </Field>
    )}

    <PriceGuide form={form} />

    <Field label="What's Your Budget?" required hint="All amounts are in Uganda Shillings (UGX). For monthly support packages, pick the range that matches the monthly fee." error={errors.budgetRange}>
      <Select value={form.budgetRange} error={errors.budgetRange} onChange={e => onChange('budgetRange', e.target.value)}>
        <option value="">Pick the range that fits best…</option>
        {BUDGET_RANGES.map(r => <option key={r}>{r}</option>)}
      </Select>
    </Field>
  </div>
  );
};

// ─── Step 5: What Success Looks Like ───────────────────────────────────────────
const StepMetrics = ({ form, errors, onChange, onChangeArr, onAddRow, onRemoveRow }) => (
  <div>
    <h3 style={s.sectionTitle}>What Success Looks Like</h3>
    <p style={s.sectionHint}>So we both know what "done and working" means to you.</p>

    <Field label="How Will You Know This Worked?" required hint="For example: more people signing up, more sales, more visitors, or simply that you're happy with the end result." error={errors.kpis}>
      <Textarea value={form.kpis} error={errors.kpis} onChange={e => onChange('kpis', e.target.value)} placeholder="Describe what success looks like to you…" rows={4} />
    </Field>

    <Field label="Any Examples You Like?" hint="Share 1–3 links to things you've seen and like the look or feel of.">
      {form.inspirationLinks.map((link, i) => (
        <div key={i} style={{ display: 'flex', gap: 8, marginBottom: 8 }}>
          <span style={s.numBadge}>{i + 1}</span>
          <Input
            value={link}
            onChange={e => onChangeArr('inspirationLinks', i, null, e.target.value)}
            placeholder="https://example.com"
          />
          {form.inspirationLinks.length > 1 && (
            <button style={s.removeBtnInline} onClick={() => onRemoveRow('inspirationLinks', i)}>✕</button>
          )}
        </div>
      ))}
      {form.inspirationLinks.length < 3 && (
        <button style={s.addBtn} onClick={() => onAddRow('inspirationLinks', '')}>+ Add Another Link</button>
      )}
    </Field>
  </div>
);

// ─── Step 6: A Few Last Things ─────────────────────────────────────────────────
const REFERRAL_SOURCES = [
  'Google Search', 'Social Media', 'A Friend or Colleague Told Me',
  'LinkedIn', 'I\'ve Worked With You Before', 'Your Website', 'An Event or Conference', 'Other',
];

const StepLogistics = ({ form, errors, onChange }) => (
  <div>
    <h3 style={s.sectionTitle}>A Few Last Things</h3>

    <Field label="How Did You Hear About Us?" required error={errors.referralSource}>
      <Select value={form.referralSource} error={errors.referralSource} onChange={e => onChange('referralSource', e.target.value)}>
        <option value="">Pick one…</option>
        {REFERRAL_SOURCES.map(r => <option key={r}>{r}</option>)}
      </Select>
    </Field>
  </div>
);

// ─── Step 7: Review ─────────────────────────────────────────────────────────────
const RR = ({ label, value }) => value ? (
  <div style={s.rrRow}>
    <span style={s.rrLabel}>{label}</span>
    <span style={s.rrVal}>{value}</span>
  </div>
) : null;

const StepReview = ({ form }) => (
  <div>
    <h3 style={s.sectionTitle}>Check Your Answers</h3>
    <p style={s.sectionHint}>Take a quick look below, then submit when you're ready.</p>

    <div style={s.rrSection}>
      <h4 style={s.rrHead}>Your Details</h4>
      <RR label="Company" value={form.companyName} />
      <RR label="Website" value={form.companyWebsite} />
      <RR label="Contact" value={`${form.contactName} · ${form.contactEmail} · ${form.contactPhone}`} />
      {form.signatoryName && <RR label="Signs Agreement" value={`${form.signatoryName}${form.signatoryTitle ? ' — ' + form.signatoryTitle : ''}`} />}
    </div>

    <div style={s.rrSection}>
      <h4 style={s.rrHead}>Your Project</h4>
      <RR label="Service" value={form.serviceCategory} />
      <RR label="Specific Services" value={form.specificServices.join(' · ')} />
      <RR label="Name" value={form.projectTitle} />
      <RR label="Description" value={form.projectDescription} />
      <RR label="Goals" value={form.objectives.filter(Boolean).join(' · ')} />
      <RR label="Who It's For" value={form.targetAudience} />
      <RR label="Problem to Solve" value={form.currentChallenges} />
    </div>

    <div style={s.rrSection}>
      <h4 style={s.rrHead}>What You Need</h4>
      <RR label="To Deliver" value={form.deliverables.filter(Boolean).join(' · ')} />
      <RR label="Needs to Work With" value={form.technicalRequirements} />
      <RR label="Brand Materials" value={form.brandAssets} />
    </div>

    <div style={s.rrSection}>
      <h4 style={s.rrHead}>Timeline & Budget</h4>
      <RR label="Start Date" value={form.startDate} />
      <RR label="Deadline" value={form.hardDeadline} />
      <RR label="Budget" value={form.budgetRange} />
      <RR label="Preferred Package" value={form.packageTier} />
    </div>

    <div style={s.rrSection}>
      <h4 style={s.rrHead}>Success</h4>
      <RR label="Looks Like" value={form.kpis} />
      <RR label="Examples" value={form.inspirationLinks.filter(Boolean).join(' · ')} />
    </div>

    <div style={s.rrSection}>
      <h4 style={s.rrHead}>Last Things</h4>
      <RR label="Heard About Us" value={form.referralSource} />
    </div>
  </div>
);

// ─── Main Component ─────────────────────────────────────────────────────────────
const ProjectRequest = () => {
  const [step, setStep]             = useState(0);
  const [submitted, setSubmitted]   = useState(false);
  const [submittedDocId, setSubmittedDocId] = useState(null);
  const [loading, setLoading]       = useState(false);
  const [errors, setErrors]         = useState({});
  const topRef = useRef(null);

  const [form, setForm] = useState({
    // Step 1 — Your Details
    companyName: '', companyWebsite: '',
    contactName: '', contactEmail: '', contactPhone: '',
    signatoryName: '', signatoryTitle: '',
    // Step 2 — Your Project
    serviceCategory: '', specificServices: [],
    projectTitle: '', projectDescription: '',
    objectives: ['', '', ''],
    targetAudience: '', currentChallenges: '',
    // Step 3 — What You Need
    deliverables: [''],
    technicalRequirements: '', brandAssets: '',
    // Step 4 — Timeline & Budget
    startDate: '', hardDeadline: '', budgetRange: '', packageTier: '',
    // Step 5 — What Success Looks Like
    kpis: '', inspirationLinks: [''],
    // Step 6 — A Few Last Things
    referralSource: '',
  });

  const set = useCallback((k, v) => setForm(p => ({ ...p, [k]: v })), []);

  const changeArr = useCallback((sec, idx, field, val) => {
    setForm(p => {
      const arr = [...p[sec]];
      arr[idx] = field === null ? val : { ...arr[idx], [field]: val };
      return { ...p, [sec]: arr };
    });
  }, []);

  const addRow    = useCallback((sec, empty) => setForm(p => ({ ...p, [sec]: [...p[sec], empty] })), []);
  const removeRow = useCallback((sec, idx)   => setForm(p => ({ ...p, [sec]: p[sec].filter((_, i) => i !== idx) })), []);

  const scrollTop = () => topRef.current?.scrollIntoView({ behavior: 'smooth' });

  // ── Validation per step ──────────────────────────────────────────────────
  const validate = () => {
    const e = {};
    if (step === 0) {
      if (!form.companyName.trim())  e.companyName  = 'Please tell us your company or business name.';
      if (!form.contactName.trim())  e.contactName  = 'Please tell us your name.';
      if (!form.contactEmail.trim()) e.contactEmail = 'Please add an email address.';
      else if (!/\S+@\S+\.\S+/.test(form.contactEmail)) e.contactEmail = 'That email doesn\'t look quite right.';
      if (!form.contactPhone.trim()) e.contactPhone = 'Please add a phone number.';
    }
    if (step === 1) {
      if (!form.serviceCategory)           e.serviceCategory    = 'Please pick which service you\'re interested in.';
      if (!form.projectTitle.trim())       e.projectTitle       = 'Please give your project a name.';
      if (!form.projectDescription.trim()) e.projectDescription = 'Please tell us what you want to achieve.';
      if (!form.objectives[0]?.trim())     e.obj_0              = 'Please add at least one goal.';
      if (!form.targetAudience.trim())     e.targetAudience     = 'Please tell us who this is for.';
    }
    if (step === 2) {
      if (!form.deliverables[0]?.trim()) e.deliv_0 = 'Please add at least one thing you need.';
    }
    if (step === 3) {
      if (!form.startDate)   e.startDate   = 'Please pick a start date.';
      if (!form.budgetRange) e.budgetRange = 'Please pick a budget range.';
    }
    if (step === 4) {
      if (!form.kpis.trim()) e.kpis = 'Please tell us how you\'ll know this worked.';
    }
    if (step === 5) {
      if (!form.referralSource) e.referralSource = 'Please tell us how you heard about us.';
    }
    setErrors(e);
    return Object.keys(e).length === 0;
  };

  const next = () => { if (validate()) { setStep(s => s + 1); scrollTop(); } };
  const back = () => { setStep(s => s - 1); setErrors({}); scrollTop(); };

  const handleSubmit = async () => {
    if (!validate()) return;
    setLoading(true);
    try {
      // Save the project request to Firestore
      const docRef = await addDoc(collection(db, 'projectRequests'), {
        ...form,
        objectives:       form.objectives.filter(Boolean),
        deliverables:      form.deliverables.filter(Boolean),
        inspirationLinks:  form.inspirationLinks.filter(Boolean),
        status:            'New',
        submittedAt:       serverTimestamp(),
      });

      // Send confirmation email — fire-and-forget
      fetch(`${API_URL}/api/send-email`, {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          type:    'project_request_received',
          to:      form.contactEmail,
          name:    form.contactName,
          program: form.projectTitle,
          service: form.serviceCategory,
        }),
      }).catch(err => console.warn('[Email] Confirmation email failed:', err));

      setSubmittedDocId(docRef.id);
      setSubmitted(true);
      scrollTop();
    } catch (err) {
      alert('Submission failed: ' + err.message);
    } finally {
      setLoading(false);
    }
  };

  const resetForm = () => {
    setForm({
      companyName: '', companyWebsite: '',
      contactName: '', contactEmail: '', contactPhone: '',
      signatoryName: '', signatoryTitle: '',
      serviceCategory: '', specificServices: [],
      projectTitle: '', projectDescription: '',
      objectives: ['', '', ''],
      targetAudience: '', currentChallenges: '',
      deliverables: [''],
      technicalRequirements: '', brandAssets: '',
      startDate: '', hardDeadline: '', budgetRange: '', packageTier: '',
      kpis: '', inspirationLinks: [''],
      referralSource: '',
    });
    setStep(0);
    setSubmitted(false);
    setSubmittedDocId(null);
    setErrors({});
  };

  // ── Success screen ──────────────────────────────────────────────────────
  if (submitted) {
    return (
      <Layout>
        <SuccessScreen form={form} docId={submittedDocId} onReset={resetForm} />
      </Layout>
    );
  }

  const stepContent = [
    <StepClient    key="client"    form={form} errors={errors} onChange={set} />,
    <StepOverview  key="overview"  form={form} errors={errors} onChange={set} onChangeArr={changeArr} />,
    <StepScope     key="scope"     form={form} errors={errors} onChangeArr={changeArr} onAddRow={addRow} onRemoveRow={removeRow} onChange={set} />,
    <StepTimeline  key="timeline"  form={form} errors={errors} onChange={set} />,
    <StepMetrics   key="metrics"   form={form} errors={errors} onChange={set} onChangeArr={changeArr} onAddRow={addRow} onRemoveRow={removeRow} />,
    <StepLogistics key="logistics" form={form} errors={errors} onChange={set} />,
    <StepReview    key="review"    form={form} />,
  ];

  const isLastStep = step === STEPS.length - 1;

  return (
    <Layout>
      <div style={s.pageWrap} ref={topRef}>
        {/* Page header */}
        <div style={s.pageHeader}>
          <h1 style={s.pageTitle}>Start a Project</h1>
          <p style={s.pageSub}>Tell us a bit about what you need, and we'll get back to you with a plan.</p>
        </div>

        <div style={s.formCard}>
          <div style={{ ...s.formAccent, background: BRAND }} />
          <StepBar step={step} />

          <div style={s.formBody}>
            {stepContent[step]}
          </div>

          <div style={s.navBar}>
            <div style={{ flex: 1 }}>
              {step > 0 && <button style={s.backBtn} onClick={back}>← Back</button>}
            </div>
            <span style={{ fontSize: 12, color: '#94A3B8' }}>Step {step + 1} of {STEPS.length}</span>
            <div style={{ flex: 1, display: 'flex', justifyContent: 'flex-end' }}>
              {isLastStep ? (
                <button style={{ ...s.submitBtn, minWidth: 150 }} onClick={handleSubmit} disabled={loading}>
                  {loading ? '⏳ Sending…' : '✓ Send Request'}
                </button>
              ) : (
                <button style={s.submitBtn} onClick={next}>Continue →</button>
              )}
            </div>
          </div>
        </div>
      </div>
    </Layout>
  );
};

// ─── Styles (mirrors Apply.jsx's design system) ────────────────────────────────
const s = {
  centreWrap:   { minHeight: '70vh', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: '40px 20px' },
  noticeCard:   { maxWidth: 520, width: '100%', background: '#fff', borderRadius: 14, boxShadow: '0 4px 24px rgba(0,0,0,0.10)', border: '1px solid #E2E8F0', padding: '48px 40px', textAlign: 'center' },
  noticeTitle:  { fontSize: 22, fontWeight: 700, color: BRAND, margin: '0 0 12px' },
  noticeBody:   { fontSize: 15, color: '#4A6B8A', lineHeight: 1.7, margin: '0 0 24px' },
  refBox:       { display: 'inline-flex', alignItems: 'center', gap: 10, background: '#F0F4F8', borderRadius: 8, padding: '10px 18px', marginBottom: 20 },
  refLabel:     { fontSize: 12, fontWeight: 600, color: '#7A8A9A', textTransform: 'uppercase', letterSpacing: 0.5 },
  refValue:     { fontSize: 14, fontWeight: 700, color: BRAND, fontFamily: 'monospace' },

  pageWrap:     { maxWidth: 880, margin: '0 auto', padding: '40px 20px 80px' },
  pageHeader:   { marginBottom: 24 },
  pageTitle:    { fontSize: 30, fontWeight: 700, color: BRAND, margin: 0 },
  pageSub:      { color: '#5A7A9A', marginTop: 8, fontSize: 15 },

  formCard:     { background: '#fff', borderRadius: 12, boxShadow: '0 2px 16px rgba(0,0,0,0.08)', border: '1px solid #E2E8F0', overflow: 'hidden' },
  formAccent:   { height: 4 },
  formBody:     { padding: '28px 32px' },
  navBar:       { display: 'flex', alignItems: 'center', padding: '16px 32px', borderTop: '1px solid #E2E8F0', background: '#F7F9FC', gap: 12 },

  stepBar:      { display: 'flex', alignItems: 'center', padding: '18px 32px 14px', borderBottom: '1px solid #E2E8F0', background: '#F7F9FC', overflowX: 'auto', gap: 0 },
  stepItem:     { display: 'flex', flexDirection: 'column', alignItems: 'center', minWidth: 70 },
  stepCircle:   { width: 28, height: 28, borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 12, fontWeight: 700, marginBottom: 4 },
  stepLabel:    { fontSize: 10, textAlign: 'center', whiteSpace: 'nowrap', color: '#94A3B8' },
  stepLine:     { flex: 1, height: 2, minWidth: 16, margin: '0 2px 14px' },

  sectionTitle: { fontSize: 15, fontWeight: 700, color: BRAND, marginBottom: 6, marginTop: 0 },
  sectionHint:  { fontSize: 13, color: '#7A8A9A', marginBottom: 16, marginTop: 0 },
  subHead:      { fontSize: 13, fontWeight: 700, color: BRAND, margin: '20px 0 10px' },

  row2:         { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 14, marginBottom: 0 },
  row3:         { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 14, marginBottom: 0 },
  checkGrid:    { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 10 },
  checkItem:    { display: 'flex', alignItems: 'center', gap: 8, fontSize: 13.5, color: BRAND, background: '#F7F9FC', border: '1.5px solid #E2E8F0', borderRadius: 7, padding: '9px 12px', cursor: 'pointer' },
  fieldWrap:    { display: 'flex', flexDirection: 'column', marginBottom: 16 },
  label:        { fontSize: 12, fontWeight: 600, color: '#4A6B8A', marginBottom: 4, letterSpacing: 0.3 },
  hint:         { fontSize: 11.5, color: '#94A3B8', marginBottom: 6, lineHeight: 1.5 },
  input:        { width: '100%', boxSizing: 'border-box', padding: '10px 12px', borderRadius: 7, border: '1.5px solid #D0DCE8', fontSize: 14, color: BRAND, background: '#F8FAFC', outline: 'none', fontFamily: 'inherit' },
  textarea:     { resize: 'vertical', minHeight: 90 },
  errMsg:       { fontSize: 11, color: '#C0392B', marginTop: 4, display: 'block' },

  numBadge:     { width: 26, height: 38, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 12, fontWeight: 700, color: ACCENT, background: '#EFF6FF', borderRadius: 7, flexShrink: 0 },
  addBtn:       { background: 'none', border: `1.5px dashed ${ACCENT}`, color: ACCENT, borderRadius: 7, padding: '8px 16px', fontSize: 13, fontWeight: 600, cursor: 'pointer', marginTop: 2 },
  removeBtnInline: { background: '#FEE2E2', border: 'none', color: '#C0392B', borderRadius: 7, width: 38, height: 38, fontSize: 13, cursor: 'pointer', fontWeight: 700, flexShrink: 0 },

  backBtn:      { background: 'none', border: '1.5px solid #C5CDD6', color: '#4A6B8A', borderRadius: 8, padding: '9px 20px', fontSize: 14, fontWeight: 600, cursor: 'pointer' },
  submitBtn:    { color: '#fff', background: BRAND, border: 'none', borderRadius: 8, padding: '9px 26px', fontSize: 14, fontWeight: 700, cursor: 'pointer' },
  pdfBtn:       { background: '#D1FAE5', color: '#065F46', border: 'none', borderRadius: 8, padding: '10px 18px', fontSize: 13.5, fontWeight: 700, cursor: 'pointer' },

  rrSection:    { background: '#F7F9FC', borderRadius: 8, border: '1px solid #E2E8F0', padding: '14px 18px', marginBottom: 10 },
  rrHead:       { fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: 0.5, margin: '0 0 8px', color: '#7A8A9A' },
  rrRow:        { display: 'flex', gap: 10, padding: '4px 0', fontSize: 14, borderBottom: '1px solid #EEF2F7' },
  rrLabel:      { minWidth: 130, color: '#7A8A9A', fontWeight: 600, fontSize: 13, flexShrink: 0 },
  rrVal:        { color: BRAND, flex: 1, wordBreak: 'break-word' },

  priceBox:     { background: '#F7F9FC', border: '1px solid #D0DCE8', borderLeft: `4px solid ${ACCENT}`, borderRadius: 10, padding: '16px 18px', marginBottom: 18 },
  priceHead:    { fontSize: 12, fontWeight: 700, color: BRAND, marginBottom: 10, textTransform: 'uppercase', letterSpacing: 0.5 },
  priceGroup:   { padding: '10px 0', borderTop: '1px solid #E2E8F0' },
  priceName:    { fontSize: 13.5, fontWeight: 700, color: BRAND, marginBottom: 6 },
  priceRow:     { display: 'grid', gridTemplateColumns: 'minmax(110px, 170px) minmax(150px, 210px) 1fr', gap: 10, padding: '3px 0', fontSize: 13, alignItems: 'baseline' },
  priceTier:    { color: '#4A6B8A', fontWeight: 600 },
  priceVal:     { color: BRAND, fontWeight: 700 },
  priceDetail:  { color: '#7A8A9A', fontSize: 12, lineHeight: 1.5 },
  priceNote:    { fontSize: 12.5, color: '#4A6B8A', marginTop: 10, fontWeight: 600 },
  billedNote:   { marginTop: 12, background: '#FFF8E6', border: '1px solid #F1DCA0', borderRadius: 8, padding: '10px 12px', fontSize: 12.5, color: '#6B4A00', lineHeight: 1.55 },
  tierGrid:     { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 10 },
  tierCard:     { border: '1.5px solid #D0DCE8', borderRadius: 9, padding: '12px 14px', background: '#F8FAFC', cursor: 'pointer', color: BRAND },
  tierCardOn:   { borderColor: BRAND, background: '#EFF6FF', boxShadow: `0 0 0 2px ${BRAND}` },
};

export default ProjectRequest;