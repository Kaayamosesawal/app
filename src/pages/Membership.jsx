/**
 * Membership.jsx – Slirus Priority Membership Club
 *
 * Flow: Plans (3 cards) → Plan modal (features + Join) → Member details
 *       → creates memberships/{id} → Mobile Money payment (MTN / Airtel)
 *       → confirmation pop-up → Membership Portal.
 *
 * Firebase : writes/reads `memberships` collection.
 * Payments : POST  {API_URL}/api/membership/pay            { memberId, plan, amount, phone, network }
 *                  -> { reference }
 *            GET   {API_URL}/api/membership/pay-status/:reference
 *                  -> { status: 'pending' | 'success' | 'failed', message? }
 *            Your server.js must call the MTN MoMo / Airtel Money Collection APIs and,
 *            on success, set memberships/{id}.status = 'active' (server-side, via webhook).
 *            For UI testing without a backend set VITE_MEMBERSHIP_DEMO=true.
 *
 * Route suggestion: <Route path="/membership" element={<Membership />} />
 */
import React, { useState, useEffect, useRef, useMemo } from 'react';
import { db } from '../firebase/firebase';
import { collection, addDoc, doc, getDoc, updateDoc, query, where, getDocs, serverTimestamp } from 'firebase/firestore';
import Layout from '../components/Layout';

const API_URL = import.meta.env.VITE_API_URL || '';
const DEMO = import.meta.env.VITE_MEMBERSHIP_DEMO === 'true';
const STORE_KEY = 'slirus_member_id';
const UGX = (n) => 'UGX ' + Number(n).toLocaleString('en-UG');

// ─── Plan catalogue ───────────────────────────────────────────────────────────
const PLANS = [
  {
    key: 'silver', name: 'Slirus Silver', tier: 'Basic', fee: 250000, discount: 10, cap: 5000000, maxSave: '500,000',
    accent: '#8A939E', soft: '#F1F3F5', ink: '#2B3138', grad: 'linear-gradient(145deg,#FAFBFC 0%,#D3D8DE 50%,#A9B1BB 100%)',
    tagline: 'Priority access for everyday IT and web needs.',
    rows: [
      ['Member discount', '10% OFF standard labor, hourly consulting & web packages.'],
      ['Annual discount cap', 'Discount applies up to UGX 5,000,000 in total annual service spend (max UGX 500k savings).'],
      ['Eligible services', 'Website updates, basic IT support, and minor troubleshooting.'],
      ['Queue priority & SLA', 'Priority Queue: within 24 business hours (ahead of non-members).'],
      ['Emergency & after-hours', 'Standard emergency rates apply (no surcharge waiver).'],
      ['Periodic check-ins', 'Discounted annual IT & website health check.'],
    ],
    sla: '24 business hours', queue: 'Priority Queue',
  },
  {
    key: 'gold', name: 'Slirus Gold', tier: 'Pro', fee: 550000, discount: 15, cap: 15000000, maxSave: '2.25M', popular: true,
    accent: '#A47A14', soft: '#FBF4DC', ink: '#33260A', grad: 'linear-gradient(145deg,#F8E9B0 0%,#D9B54A 48%,#A47A14 100%)',
    tagline: 'Faster delivery and wider coverage for growing teams.',
    rows: [
      ['Member discount', '15% OFF standard labor, hourly consulting, software & cabling.'],
      ['Annual discount cap', 'Discount applies up to UGX 15,000,000 in total annual service spend (max UGX 2.25M savings).'],
      ['Eligible services', 'Web/mobile apps, network setup, IT audits, and routine maintenance.'],
      ['Queue priority & SLA', 'Fast-Track Queue: within 4 business hours + priority project scheduling.'],
      ['Emergency & after-hours', '25% OFF weekend/after-hours emergency callout surcharges.'],
      ['Periodic check-ins', 'Discounted semi-annual system & security review.'],
    ],
    sla: '4 business hours', queue: 'Fast-Track Queue',
  },
  {
    key: 'platinum', name: 'Slirus Platinum', tier: 'Enterprise VIP', fee: 950000, discount: 20, cap: 40000000, maxSave: 'Uncapped on standard hourly rates',
    accent: '#5B6B84', soft: '#EAEEF5', ink: '#10192B', grad: 'linear-gradient(145deg,#20252E 0%,#3A4252 50%,#7C8798 100%)', dark: true,
    tagline: 'Dedicated, always-on support across the full portfolio.',
    rows: [
      ['Member discount', '20% OFF standard labor, hourly consulting, ERP, audits & training.'],
      ['Annual discount cap', 'Discount applies up to UGX 40,000,000+ in total annual service spend (or uncapped on standard hourly rates).'],
      ['Eligible services', 'All portfolio services: custom software, ERP systems, cybersecurity, cloud migration, and corporate training.'],
      ['Queue priority & SLA', '24/7 Express VIP: within 1 hour for critical issues + dedicated account manager.'],
      ['Emergency & after-hours', 'Zero after-hours surcharge (billed at standard discounted hourly rate).'],
      ['Periodic check-ins', 'Priority quarterly strategy & infrastructure review session.'],
    ],
    sla: '1 hour (critical, 24/7)', queue: '24/7 Express VIP',
  },
];
const PLAN = Object.fromEntries(PLANS.map(p => [p.key, p]));

// ─── Helpers ──────────────────────────────────────────────────────────────────
const normPhone = (v) => {
  const d = String(v).replace(/\D/g, '');
  if (d.startsWith('256') && d.length === 12) return d;
  if (d.startsWith('0') && d.length === 10) return '256' + d.slice(1);
  if (d.length === 9) return '256' + d;
  return null;
};
const detectNetwork = (v) => {
  const n = normPhone(v); if (!n) return null;
  const p = n.slice(3, 5);
  if (['77', '78', '76', '39'].includes(p)) return 'MTN';
  if (['70', '75', '74', '20'].includes(p)) return 'AIRTEL';
  return null;
};
const emailOk = (v) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);
const toDate = (t) => (t?.toDate ? t.toDate() : t ? new Date(t) : null);
const fmtDate = (d) => d ? d.toLocaleDateString('en-UG', { day: 'numeric', month: 'long', year: 'numeric' }) : '—';
const memberNo = () => 'SLR-' + Date.now().toString(36).toUpperCase().slice(-6) + Math.floor(Math.random() * 90 + 10);
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

// ─── Payment service (server-side integration point) ─────────────────────────
const startPayment = async ({ memberId, plan, phone, network }) => {
  if (DEMO) { await sleep(900); return { reference: 'DEMO-' + Date.now() }; }
  const res = await fetch(`${API_URL}/api/membership/pay`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ memberId, plan: plan.key, amount: plan.fee, phone, network }),
  });
  if (!res.ok) throw new Error('We could not start the payment. Please try again.');
  return res.json();
};
const checkPayment = async (reference) => {
  if (DEMO) { await sleep(5000); return { status: 'success' }; }
  const res = await fetch(`${API_URL}/api/membership/pay-status/${encodeURIComponent(reference)}`);
  if (!res.ok) return { status: 'pending' };
  return res.json();
};

// ─── Small UI atoms ───────────────────────────────────────────────────────────
const Check = ({ c = '#1F7A4D' }) => (
  <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" style={{ flex: 'none', marginTop: 3 }}>
    <circle cx="8" cy="8" r="8" fill={c} opacity=".14" /><path d="M4.5 8.3l2.2 2.2 4.8-4.9" fill="none" stroke={c} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);
const Field = ({ label, error, hint, children }) => (
  <label style={s.fieldWrap}><span style={s.label}>{label}</span>{children}
    {error ? <span style={s.err} role="alert">{error}</span> : hint ? <span style={s.hint}>{hint}</span> : null}
  </label>
);
const Modal = ({ onClose, children, width = 720, locked }) => {
  useEffect(() => {
    const k = (e) => { if (e.key === 'Escape' && !locked) onClose(); };
    document.addEventListener('keydown', k);
    const prev = document.body.style.overflow; document.body.style.overflow = 'hidden';
    return () => { document.removeEventListener('keydown', k); document.body.style.overflow = prev; };
  }, [onClose, locked]);
  return (
    <div style={s.overlay} onMouseDown={(e) => { if (e.target === e.currentTarget && !locked) onClose(); }}>
      <div role="dialog" aria-modal="true" className="slr-pop" style={{ ...s.modal, maxWidth: width }}>{children}</div>
    </div>
  );
};

// ─── Plan card ────────────────────────────────────────────────────────────────
const PlanCard = ({ p, onOpen }) => {
  const fg = p.dark ? '#F2F4F8' : p.ink;
  return (
    <div className="slr-card" style={{ ...s.planCard, background: p.grad, color: fg, boxShadow: `0 18px 40px -18px ${p.accent}` }}
      tabIndex={0} role="button" aria-label={`View ${p.name} plan`} onClick={() => onOpen(p)}
      onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), onOpen(p))}>
      {p.popular && <span style={s.popular}>Most chosen</span>}
      <div style={{ fontFamily: 'Fraunces, Georgia, serif', fontSize: 28, fontWeight: 600, lineHeight: 1.1 }}>{p.name}</div>
      <div style={{ fontSize: 14, opacity: .8, marginTop: 4 }}>{p.tier}</div>
      <div style={{ margin: '26px 0 4px', display: 'flex', alignItems: 'baseline', gap: 6 }}>
        <span style={{ fontFamily: 'Fraunces, Georgia, serif', fontSize: 40, fontWeight: 600 }}>{UGX(p.fee)}</span>
      </div>
      <div style={{ fontSize: 13, opacity: .8 }}>per year</div>
      <div style={{ ...s.divider, background: p.dark ? 'rgba(255,255,255,.22)' : 'rgba(0,0,0,.14)' }} />
      <div style={{ fontSize: 15, lineHeight: 1.55, marginBottom: 18 }}>{p.tagline}</div>
      <ul style={s.cardList}>
        <li><b>{p.discount}% off</b> company rates</li>
        <li>Response within <b>{p.sla}</b></li>
        <li>Discounts up to <b>{UGX(p.cap)}</b> spend{p.key === 'platinum' ? '+' : ''}</li>
      </ul>
      <button style={{ ...s.cardBtn, background: p.dark ? '#F2F4F8' : '#1B1B1B', color: p.dark ? '#10192B' : '#fff' }}
        onClick={(e) => { e.stopPropagation(); onOpen(p); }}>View {p.name.split(' ')[1]} plan</button>
    </div>
  );
};

// ─── Plan detail modal ────────────────────────────────────────────────────────
const PlanModal = ({ p, onClose, onJoin }) => (
  <Modal onClose={onClose} width={760}>
    <div style={{ ...s.modalHead, background: p.grad, color: p.dark ? '#F2F4F8' : p.ink }}>
      <button style={{ ...s.close, color: 'inherit' }} onClick={onClose} aria-label="Close">×</button>
      <div style={{ fontFamily: 'Fraunces, Georgia, serif', fontSize: 30, fontWeight: 600 }}>{p.name} <span style={{ fontWeight: 400, fontSize: 18, opacity: .8 }}>({p.tier})</span></div>
      <div style={{ marginTop: 6, fontSize: 22, fontWeight: 600 }}>{UGX(p.fee)} <span style={{ fontSize: 14, fontWeight: 400, opacity: .8 }}>/ year</span></div>
    </div>
    <div style={s.modalBody}>
      <p style={{ margin: '0 0 18px', color: '#4B5563', fontSize: 15 }}>Everything included with your annual membership:</p>
      <div style={{ display: 'grid', gap: 14 }}>
        {p.rows.map(([k, v]) => (
          <div key={k} style={{ display: 'flex', gap: 12 }}>
            <Check c={p.accent} />
            <div><div style={{ fontWeight: 650, color: '#17202B', fontSize: 15 }}>{k}</div><div style={{ color: '#4B5563', fontSize: 14, lineHeight: 1.55 }}>{v}</div></div>
          </div>
        ))}
      </div>
      <div style={{ ...s.note, background: p.soft, borderColor: p.accent + '55' }}>
        Pay securely by MTN Mobile Money or Airtel Money. Your membership activates as soon as payment is confirmed.
      </div>
    </div>
    <div style={s.modalFoot}>
      <button style={s.ghostBtn} onClick={onClose}>Compare plans</button>
      <button style={{ ...s.primaryBtn, background: p.dark ? '#1C2638' : p.accent }} onClick={() => onJoin(p)}>Join {p.name.split(' ')[1]} · {UGX(p.fee)}</button>
    </div>
  </Modal>
);

// ─── Member details form ──────────────────────────────────────────────────────
const DetailsModal = ({ p, onBack, onClose, onCreated }) => {
  const [f, setF] = useState({ fullName: '', phone: '', email: '' });
  const [err, setErr] = useState({}); const [busy, setBusy] = useState(false); const [fail, setFail] = useState('');
  const set = (k) => (e) => { setF({ ...f, [k]: e.target.value }); setErr({ ...err, [k]: '' }); };

  const submit = async (e) => {
    e.preventDefault();
    const er = {};
    if (f.fullName.trim().split(/\s+/).length < 2) er.fullName = 'Enter your first and last name.';
    if (!normPhone(f.phone)) er.phone = 'Enter a valid Ugandan number, e.g. 0772 123 456.';
    if (!emailOk(f.email.trim())) er.email = 'Enter an active email address.';
    setErr(er); if (Object.keys(er).length) return;
    setBusy(true); setFail('');
    try {
      const email = f.email.trim().toLowerCase();
      const dup = await getDocs(query(collection(db, 'memberships'), where('email', '==', email), where('status', '==', 'active')));
      if (!dup.empty) { setErr({ email: 'This email already has an active membership. Use “Member portal” to sign in.' }); setBusy(false); return; }
      const data = { memberNo: memberNo(), fullName: f.fullName.trim(), phone: normPhone(f.phone), email, plan: p.key, planName: p.name, fee: p.fee, status: 'pending_payment', spendToDate: 0, createdAt: serverTimestamp() };
      const ref = await addDoc(collection(db, 'memberships'), data);
      onCreated({ id: ref.id, ...data });
    } catch (x) { console.error(x); setFail('We could not create your account. Check your connection and try again.'); }
    setBusy(false);
  };

  return (
    <Modal onClose={onClose} width={520} locked={busy}>
      <Steps at={1} color={p.accent} />
      <form onSubmit={submit} style={s.modalBody} noValidate>
        <h2 style={s.h2}>Create your membership account</h2>
        <p style={s.sub}>You are joining <b>{p.name}</b> at {UGX(p.fee)} per year.</p>
        <Field label="Full name" error={err.fullName}><input style={s.input} value={f.fullName} onChange={set('fullName')} autoComplete="name" placeholder="e.g. Grace Nakato" /></Field>
        <Field label="Phone number" error={err.phone} hint="Use the number you want to receive support calls on.">
          <input style={s.input} value={f.phone} onChange={set('phone')} inputMode="tel" autoComplete="tel" placeholder="0772 123 456" /></Field>
        <Field label="Active email" error={err.email} hint="Your portal access and receipt are linked to this email.">
          <input style={s.input} value={f.email} onChange={set('email')} type="email" autoComplete="email" placeholder="you@company.com" /></Field>
        {fail && <div style={s.failBox} role="alert">{fail}</div>}
        <div style={{ display: 'flex', gap: 10, justifyContent: 'space-between', marginTop: 8 }}>
          <button type="button" style={s.ghostBtn} onClick={onBack} disabled={busy}>Back</button>
          <button type="submit" style={{ ...s.primaryBtn, background: p.dark ? '#1C2638' : p.accent }} disabled={busy}>{busy ? 'Creating account…' : 'Create account & continue to payment'}</button>
        </div>
      </form>
    </Modal>
  );
};

// ─── Payment modal (MTN / Airtel Mobile Money) ───────────────────────────────
const PaymentModal = ({ p, member, onClose, onPaid }) => {
  const guess = detectNetwork(member.phone) || 'MTN';
  const [network, setNetwork] = useState(guess);
  const [phone, setPhone] = useState('0' + member.phone.slice(3));
  const [stage, setStage] = useState('form'); // form | waiting | failed
  const [msg, setMsg] = useState(''); const [perr, setPerr] = useState('');
  const alive = useRef(true); useEffect(() => () => { alive.current = false; }, []);

  const pay = async () => {
    const n = normPhone(phone), det = detectNetwork(phone);
    if (!n) return setPerr('Enter a valid mobile money number.');
    if (det && det !== network) return setPerr(`That number looks like ${det === 'MTN' ? 'an MTN' : 'an Airtel'} line. Switch network or use another number.`);
    setPerr(''); setStage('waiting'); setMsg('');
    try {
      const { reference } = await startPayment({ memberId: member.id, plan: p, phone: n, network });
      for (let i = 0; i < 40 && alive.current; i++) {         // ~2 minutes
        const r = await checkPayment(reference);
        if (r.status === 'success') {
          if (DEMO) { await updateDoc(doc(db, 'memberships', member.id), { status: 'active', activatedAt: serverTimestamp(), paidVia: network, paymentRef: reference }); }
          return onPaid(reference, network);
        }
        if (r.status === 'failed') throw new Error(r.message || 'The payment was declined or cancelled.');
        await sleep(3000);
      }
      if (alive.current) throw new Error('We did not receive a confirmation in time. If money left your account, contact us with your member number.');
    } catch (x) { if (alive.current) { setMsg(x.message); setStage('failed'); } }
  };

  const brand = { MTN: { bg: '#FFCC00', fg: '#1A1A1A' }, AIRTEL: { bg: '#E40000', fg: '#fff' } };
  return (
    <Modal onClose={onClose} width={520} locked={stage === 'waiting'}>
      <Steps at={2} color={p.accent} />
      <div style={s.modalBody}>
        <h2 style={s.h2}>Pay with mobile money</h2>
        <p style={s.sub}>{p.name} · annual fee <b>{UGX(p.fee)}</b> · Member {member.memberNo}</p>
        {stage === 'waiting' ? (
          <div style={{ textAlign: 'center', padding: '26px 0 10px' }}>
            <div className="slr-spin" style={s.spinner} />
            <div style={{ fontWeight: 650, fontSize: 17, color: '#17202B', marginTop: 18 }}>Check your phone</div>
            <p style={{ ...s.sub, maxWidth: 360, margin: '8px auto 0' }}>A {network === 'MTN' ? 'MTN MoMo' : 'Airtel Money'} prompt for {UGX(p.fee)} has been sent to {phone}. Enter your PIN to approve. Do not close this window.</p>
          </div>
        ) : (<>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, margin: '4px 0 18px' }}>
            {['MTN', 'AIRTEL'].map(n => (
              <button key={n} type="button" onClick={() => setNetwork(n)} aria-pressed={network === n}
                style={{ ...s.netBtn, borderColor: network === n ? '#17202B' : '#D8DEE6', boxShadow: network === n ? '0 0 0 2px #17202B' : 'none' }}>
                <span style={{ ...s.netDot, background: brand[n].bg, color: brand[n].fg }}>{n === 'MTN' ? 'MTN' : 'Air'}</span>
                <span style={{ fontWeight: 650 }}>{n === 'MTN' ? 'MTN MoMo' : 'Airtel Money'}</span>
              </button>))}
          </div>
          <Field label="Mobile money number" error={perr} hint="You will receive a PIN prompt on this number.">
            <input style={s.input} value={phone} onChange={(e) => { setPhone(e.target.value); setPerr(''); }} inputMode="tel" /></Field>
          {stage === 'failed' && <div style={s.failBox} role="alert">{msg}</div>}
          <button style={{ ...s.primaryBtn, width: '100%', background: p.dark ? '#1C2638' : p.accent }} onClick={pay}>{stage === 'failed' ? 'Try again' : `Pay ${UGX(p.fee)}`}</button>
          <p style={{ ...s.hint, textAlign: 'center', marginTop: 12 }}>{DEMO ? 'Demo mode: no real money is charged.' : 'Payments are processed by the mobile money provider. We never see your PIN.'}</p>
        </>)}
      </div>
    </Modal>
  );
};

const Steps = ({ at, color }) => (
  <div style={s.stepsBar} aria-label="Progress">
    {['Plan', 'Your details', 'Payment'].map((l, i) => (
      <div key={l} style={{ display: 'flex', alignItems: 'center', gap: 8, opacity: i <= at ? 1 : .45 }}>
        <span style={{ ...s.stepDot, background: i <= at ? color : '#CBD2DA' }}>{i < at ? '✓' : i + 1}</span>
        <span style={{ fontSize: 13, fontWeight: 600, color: '#17202B' }}>{l}</span>
      </div>))}
  </div>
);

// ─── Confirmation pop-up ──────────────────────────────────────────────────────
const ConfirmModal = ({ p, member, ref_, network, onContinue }) => (
  <Modal onClose={onContinue} width={460} locked>
    <div style={{ padding: '36px 32px 28px', textAlign: 'center' }}>
      <svg width="68" height="68" viewBox="0 0 68 68" aria-hidden="true"><circle cx="34" cy="34" r="32" fill="#1F7A4D" opacity=".12" /><circle cx="34" cy="34" r="24" fill="#1F7A4D" />
        <path className="slr-tick" d="M23 35l8 8 15-17" fill="none" stroke="#fff" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" /></svg>
      <h2 style={{ ...s.h2, marginTop: 16 }}>Payment confirmed</h2>
      <p style={s.sub}>Welcome to {p.name}, {member.fullName.split(' ')[0]}. Your membership is now active.</p>
      <div style={s.receipt}>
        {[['Member number', member.memberNo], ['Plan', p.name], ['Amount paid', UGX(p.fee)], ['Paid via', network === 'MTN' ? 'MTN MoMo' : 'Airtel Money'], ['Reference', ref_]].map(([k, v]) => (
          <div key={k} style={{ display: 'flex', justifyContent: 'space-between', gap: 12, padding: '6px 0', fontSize: 14 }}><span style={{ color: '#6B7684' }}>{k}</span><b style={{ color: '#17202B', wordBreak: 'break-all', textAlign: 'right' }}>{v}</b></div>))}
      </div>
      <button style={{ ...s.primaryBtn, width: '100%', background: p.dark ? '#1C2638' : p.accent }} onClick={onContinue}>Open my membership portal</button>
    </div>
  </Modal>
);

// ─── Membership portal ────────────────────────────────────────────────────────
const Portal = ({ m, onSignOut }) => {
  const p = PLAN[m.plan]; const fg = p.dark ? '#F2F4F8' : p.ink;
  const start = toDate(m.activatedAt) || new Date();
  const end = useMemo(() => { const d = new Date(start); d.setFullYear(d.getFullYear() + 1); return d; }, [m.id]);
  const daysLeft = Math.max(0, Math.ceil((end - new Date()) / 864e5));
  const spent = Number(m.spendToDate || 0);
  const pct = Math.min(100, (spent / p.cap) * 100);
  const remaining = Math.max(0, p.cap - spent);
  const saved = Math.round(Math.min(spent, p.cap) * p.discount / 100);

  return (
    <div style={s.portalWrap}>
      <div style={{ ...s.memberCard, background: p.grad, color: fg }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 16 }}>
          <div>
            <div style={{ fontSize: 13, opacity: .8 }}>Slirus Priority Membership Club</div>
            <div style={{ fontFamily: 'Fraunces, Georgia, serif', fontSize: 34, fontWeight: 600, marginTop: 4 }}>{p.name}</div>
            <div style={{ opacity: .85, fontSize: 14 }}>{p.tier}</div>
          </div>
          <span style={{ ...s.activePill, background: p.dark ? 'rgba(255,255,255,.16)' : 'rgba(255,255,255,.65)' }}>● Active</span>
        </div>
        <div style={{ marginTop: 34, display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 16, alignItems: 'flex-end' }}>
          <div><div style={{ fontSize: 22, fontWeight: 600 }}>{m.fullName}</div><div style={{ fontSize: 14, opacity: .85, letterSpacing: '.06em' }}>{m.memberNo}</div></div>
          <div style={{ textAlign: 'right', fontSize: 13, opacity: .9 }}>Valid until<br /><b style={{ fontSize: 16 }}>{fmtDate(end)}</b></div>
        </div>
      </div>

      <div style={s.statGrid}>
        {[[`${p.discount}%`, 'Discount on company rates'], [p.sla, 'Guaranteed response'], [`${daysLeft} days`, 'Until renewal'], [UGX(saved), 'Saved so far']].map(([a, b]) => (
          <div key={b} style={s.stat}><div style={{ fontFamily: 'Fraunces, Georgia, serif', fontSize: 24, fontWeight: 600, color: '#17202B' }}>{a}</div><div style={{ fontSize: 13, color: '#6B7684', marginTop: 2 }}>{b}</div></div>))}
      </div>

      <div style={s.portalCols}>
        <div style={s.panel}>
          <h3 style={s.h3}>Annual discount allowance</h3>
          <div style={{ height: 12, borderRadius: 8, background: '#E7EBF0', overflow: 'hidden', margin: '14px 0 10px' }} role="progressbar" aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100}>
            <div style={{ width: pct + '%', height: '100%', background: p.dark ? '#34425C' : p.accent, transition: 'width .8s ease' }} /></div>
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 14, color: '#4B5563', flexWrap: 'wrap', gap: 6 }}>
            <span>{UGX(spent)} used</span><span>{UGX(remaining)} remaining of {UGX(p.cap)}{p.key === 'platinum' ? '+' : ''}</span></div>
          <p style={{ ...s.hint, marginTop: 12 }}>Service spend is updated by our team after each completed job. Maximum savings: {p.key === 'platinum' ? p.maxSave : 'UGX ' + p.maxSave}.</p>
        </div>

        <div style={s.panel}>
          <h3 style={s.h3}>Request priority support</h3>
          <p style={{ ...s.sub, margin: '8px 0 14px' }}>Quote your member number so you are placed in the {p.queue}.</p>
          <a style={{ ...s.primaryBtn, background: p.dark ? '#1C2638' : p.accent, display: 'block', textAlign: 'center', textDecoration: 'none', boxSizing: 'border-box' }}
            href={`mailto:support@slirus.com?subject=${encodeURIComponent('Priority request – ' + m.memberNo)}`}>Email priority desk</a>
          <p style={{ ...s.hint, marginTop: 10 }}>Account: {m.email} · {'0' + String(m.phone).slice(3)}</p>
        </div>
      </div>

      <div style={s.panel}>
        <h3 style={s.h3}>Your benefits</h3>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(280px,1fr))', gap: '14px 28px', marginTop: 14 }}>
          {p.rows.map(([k, v]) => (<div key={k} style={{ display: 'flex', gap: 10 }}><Check c={p.accent} /><div><div style={{ fontWeight: 650, fontSize: 14, color: '#17202B' }}>{k}</div><div style={{ fontSize: 14, color: '#4B5563', lineHeight: 1.5 }}>{v}</div></div></div>))}
        </div>
      </div>
      <div style={{ textAlign: 'center', marginTop: 20 }}><button style={s.ghostBtn} onClick={onSignOut}>Sign out of portal</button></div>
    </div>
  );
};

// ─── Portal sign-in (existing members) ───────────────────────────────────────
const SignInModal = ({ onClose, onFound }) => {
  const [email, setEmail] = useState(''); const [num, setNum] = useState(''); const [e, setE] = useState(''); const [busy, setBusy] = useState(false);
  const go = async (ev) => {
    ev.preventDefault(); setBusy(true); setE('');
    try {
      const q = await getDocs(query(collection(db, 'memberships'), where('email', '==', email.trim().toLowerCase()), where('memberNo', '==', num.trim().toUpperCase())));
      const d = q.docs.find(x => x.data().status === 'active');
      d ? onFound({ id: d.id, ...d.data() }) : setE('No active membership matches those details.');
    } catch { setE('Could not sign in right now. Please try again.'); }
    setBusy(false);
  };
  return (
    <Modal onClose={onClose} width={440}>
      <form onSubmit={go} style={s.modalBody}>
        <h2 style={s.h2}>Member portal</h2><p style={s.sub}>Enter the email and member number from your receipt.</p>
        <Field label="Email"><input style={s.input} type="email" value={email} onChange={(x) => setEmail(x.target.value)} required /></Field>
        <Field label="Member number"><input style={s.input} value={num} onChange={(x) => setNum(x.target.value)} placeholder="SLR-XXXXXX00" required /></Field>
        {e && <div style={s.failBox} role="alert">{e}</div>}
        <button style={{ ...s.primaryBtn, width: '100%', background: '#17202B' }} disabled={busy}>{busy ? 'Checking…' : 'Open portal'}</button>
      </form>
    </Modal>
  );
};

// ─── Page ─────────────────────────────────────────────────────────────────────
const Membership = () => {
  const [view, setView] = useState('plans');       // plans | portal
  const [modal, setModal] = useState(null);         // plan | details | pay | confirm | signin
  const [plan, setPlan] = useState(null);
  const [member, setMember] = useState(null);
  const [paid, setPaid] = useState({});
  const [booting, setBooting] = useState(true);

  useEffect(() => {
    if (!document.getElementById('slr-fonts')) {
      const l = document.createElement('link'); l.id = 'slr-fonts'; l.rel = 'stylesheet';
      l.href = 'https://fonts.googleapis.com/css2?family=Fraunces:opsz,wght@9..144,500;9..144,600&family=Inter:wght@400;500;600;700&display=swap'; document.head.appendChild(l);
    }
    (async () => {
      const id = localStorage.getItem(STORE_KEY);
      if (id) { try { const d = await getDoc(doc(db, 'memberships', id)); if (d.exists() && d.data().status === 'active') { setMember({ id, ...d.data() }); setView('portal'); } } catch {} }
      setBooting(false);
    })();
  }, []);

  const closeAll = () => { setModal(null); };
  const openPortal = (m) => { localStorage.setItem(STORE_KEY, m.id); setMember(m); setModal(null); setView('portal'); window.scrollTo({ top: 0, behavior: 'smooth' }); };
  const onPaid = async (ref_, network) => {
    let fresh = { ...member, status: 'active', paymentRef: ref_ };
    try { const d = await getDoc(doc(db, 'memberships', member.id)); if (d.exists()) fresh = { id: member.id, ...d.data() }; } catch {}
    setMember(fresh); setPaid({ ref_, network }); setModal('confirm');
  };

  if (booting) return <Layout><div style={{ minHeight: '60vh' }} /></Layout>;
  return (
    <Layout>
      <style>{css}</style>
      <div className="slr-root" style={s.page}>
        {view === 'portal' && member ? (
          <Portal m={member} onSignOut={() => { localStorage.removeItem(STORE_KEY); setMember(null); setView('plans'); }} />
        ) : (<>
          <div className="slr-hero" style={s.hero}>
            <h1 style={s.h1}>The Slirus Priority Membership Club</h1>
            <p style={s.lead}>Pay once a year and get discounted rates, a place at the front of the queue, and guaranteed response times on every Slirus service.</p>
            <button style={s.linkBtn} onClick={() => setModal('signin')}>Already a member? Open your portal</button>
          </div>
          <div style={s.grid}>{PLANS.map(p => <PlanCard key={p.key} p={p} onOpen={(x) => { setPlan(x); setModal('plan'); }} />)}</div>
          <p style={{ textAlign: 'center', color: '#6B7684', fontSize: 13, marginTop: 28 }}>Fees are in Ugandan shillings and cover 12 months from activation. Payment by MTN Mobile Money or Airtel Money only.</p>
        </>)}
      </div>

      {modal === 'plan' && plan && <PlanModal p={plan} onClose={closeAll} onJoin={() => setModal('details')} />}
      {modal === 'details' && plan && <DetailsModal p={plan} onBack={() => setModal('plan')} onClose={closeAll} onCreated={(m) => { setMember(m); setModal('pay'); }} />}
      {modal === 'pay' && plan && member && <PaymentModal p={plan} member={member} onClose={closeAll} onPaid={onPaid} />}
      {modal === 'confirm' && plan && member && <ConfirmModal p={plan} member={member} ref_={paid.ref_} network={paid.network} onContinue={() => openPortal(member)} />}
      {modal === 'signin' && <SignInModal onClose={closeAll} onFound={openPortal} />}
    </Layout>
  );
};

const css = `
.slr-root,.slr-root *{box-sizing:border-box}
.slr-root h1,.slr-root h2,.slr-root h3,.slr-root p,.slr-root ul,.slr-root li{text-transform:none;letter-spacing:normal}
.slr-root button,.slr-root input{font-family:inherit}
.slr-root .slr-hero{display:block!important;position:static!important;background:none!important;box-shadow:none!important;height:auto!important;width:auto!important}
.slr-card{transition:transform .2s ease, box-shadow .2s ease;cursor:pointer;outline:none}
.slr-card:hover,.slr-card:focus-visible{transform:translateY(-6px)}
.slr-card:focus-visible,button:focus-visible,input:focus-visible,a:focus-visible{outline:3px solid #2563EB;outline-offset:2px}
.slr-pop{animation:slrPop .22s ease-out}
@keyframes slrPop{from{opacity:0;transform:translateY(14px) scale(.98)}to{opacity:1;transform:none}}
.slr-spin{animation:slrSpin .9s linear infinite}
@keyframes slrSpin{to{transform:rotate(360deg)}}
.slr-tick{stroke-dasharray:50;stroke-dashoffset:50;animation:slrTick .5s .15s ease forwards}
@keyframes slrTick{to{stroke-dashoffset:0}}
@media (prefers-reduced-motion:reduce){.slr-card,.slr-pop,.slr-spin,.slr-tick{animation:none!important;transition:none!important}.slr-tick{stroke-dashoffset:0}}
`;

const s = {
  page: { width: '100%', maxWidth: 1120, margin: '0 auto', padding: '120px 24px 90px', fontFamily: 'Inter, system-ui, sans-serif' },
  hero: { display: 'block', textAlign: 'center', maxWidth: 720, margin: '0 auto 56px' },
  h1: { fontFamily: 'Fraunces, Georgia, serif', fontSize: 'clamp(32px,5vw,50px)', fontWeight: 600, color: '#121A26', margin: 0, lineHeight: 1.1 },
  lead: { fontSize: 17, color: '#4B5563', lineHeight: 1.65, margin: '18px auto 14px', maxWidth: 600 },
  linkBtn: { background: 'none', border: 'none', color: '#1D4ED8', fontWeight: 600, fontSize: 15, cursor: 'pointer', textDecoration: 'underline', padding: 6 },
  grid: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(290px,1fr))', gap: 24, alignItems: 'stretch' },
  planCard: { position: 'relative', borderRadius: 22, padding: '34px 30px 30px', display: 'flex', flexDirection: 'column', minHeight: 470, border: '1px solid rgba(255,255,255,.35)' },
  popular: { position: 'absolute', top: 18, right: 18, background: '#1B1B1B', color: '#FFE08A', fontSize: 12, fontWeight: 600, padding: '5px 12px', borderRadius: 20 },
  divider: { height: 1, margin: '22px 0 18px' },
  cardList: { listStyle: 'none', padding: 0, margin: '0 0 26px', display: 'grid', gap: 9, fontSize: 14.5, flex: 1 },
  cardBtn: { border: 'none', borderRadius: 12, padding: '14px 18px', fontSize: 15, fontWeight: 650, cursor: 'pointer', fontFamily: 'inherit' },
  overlay: { position: 'fixed', inset: 0, background: 'rgba(12,18,28,.62)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16, zIndex: 5000, overflowY: 'auto', fontFamily: 'Inter, system-ui, sans-serif' },
  modal: { background: '#fff', borderRadius: 20, width: '100%', maxHeight: '94vh', overflowY: 'auto', boxShadow: '0 30px 80px rgba(0,0,0,.35)' },
  modalHead: { padding: '30px 32px 26px', position: 'relative', borderRadius: '20px 20px 0 0' },
  close: { position: 'absolute', top: 12, right: 16, background: 'none', border: 'none', fontSize: 30, cursor: 'pointer', lineHeight: 1 },
  modalBody: { padding: '26px 32px 8px' },
  modalFoot: { display: 'flex', justifyContent: 'space-between', gap: 12, padding: '18px 32px 26px', flexWrap: 'wrap' },
  note: { border: '1px solid', borderRadius: 12, padding: '12px 14px', fontSize: 14, color: '#374151', marginTop: 22, lineHeight: 1.5 },
  primaryBtn: { color: '#fff', border: 'none', borderRadius: 12, padding: '14px 22px', fontSize: 15, fontWeight: 650, cursor: 'pointer', fontFamily: 'inherit' },
  ghostBtn: { background: '#fff', color: '#374151', border: '1.5px solid #D0D7E0', borderRadius: 12, padding: '13px 20px', fontSize: 15, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit' },
  h2: { fontFamily: 'Fraunces, Georgia, serif', fontSize: 26, fontWeight: 600, color: '#121A26', margin: '0 0 6px' },
  h3: { fontFamily: 'Fraunces, Georgia, serif', fontSize: 20, fontWeight: 600, color: '#121A26', margin: 0 },
  sub: { color: '#4B5563', fontSize: 15, margin: '0 0 18px', lineHeight: 1.55 },
  fieldWrap: { display: 'flex', flexDirection: 'column', marginBottom: 16 },
  label: { fontSize: 14, fontWeight: 600, color: '#243041', marginBottom: 6 },
  input: { width: '100%', boxSizing: 'border-box', padding: '13px 14px', borderRadius: 10, border: '1.5px solid #CBD3DD', fontSize: 16, color: '#121A26', background: '#FAFBFC', fontFamily: 'inherit' },
  hint: { fontSize: 13, color: '#6B7684', marginTop: 5 },
  err: { fontSize: 13, color: '#B42318', marginTop: 5 },
  failBox: { background: '#FEF3F2', border: '1px solid #FDA29B', color: '#912018', borderRadius: 10, padding: '11px 14px', fontSize: 14, marginBottom: 14 },
  stepsBar: { display: 'flex', gap: 22, padding: '20px 32px 0', flexWrap: 'wrap' },
  stepDot: { width: 24, height: 24, borderRadius: '50%', color: '#fff', fontSize: 12, fontWeight: 700, display: 'flex', alignItems: 'center', justifyContent: 'center' },
  netBtn: { display: 'flex', alignItems: 'center', gap: 10, padding: '14px', background: '#fff', border: '1.5px solid', borderRadius: 12, cursor: 'pointer', fontSize: 15, fontFamily: 'inherit', color: '#17202B' },
  netDot: { width: 38, height: 38, borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 11, fontWeight: 800 },
  spinner: { width: 44, height: 44, borderRadius: '50%', border: '4px solid #E2E8F0', borderTopColor: '#17202B', margin: '0 auto' },
  receipt: { background: '#F6F8FA', borderRadius: 12, padding: '10px 16px', margin: '20px 0 22px', textAlign: 'left' },
  portalWrap: { maxWidth: 980, margin: '0 auto' },
  memberCard: { borderRadius: 24, padding: '32px 34px', boxShadow: '0 22px 50px -24px rgba(0,0,0,.45)' },
  activePill: { alignSelf: 'flex-start', padding: '6px 14px', borderRadius: 20, fontSize: 13, fontWeight: 650, color: '#14532D' },
  statGrid: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(200px,1fr))', gap: 16, margin: '20px 0' },
  stat: { background: '#fff', border: '1px solid #E3E8EE', borderRadius: 16, padding: '18px 20px' },
  portalCols: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(300px,1fr))', gap: 16, marginBottom: 16 },
  panel: { background: '#fff', border: '1px solid #E3E8EE', borderRadius: 16, padding: '22px 24px', marginBottom: 0 },
};

export default Membership;