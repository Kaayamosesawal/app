import React, { useEffect, useState } from 'react';
import { Helmet } from 'react-helmet-async';
import Layout from '../components/Layout';

// ─── Data ─────────────────────────────────────────────────────────────────────
const TIERS = {
  silver:   { label: 'Silver',   sub: 'Basic',                bg: 'linear-gradient(145deg,#FAFBFC,#D3D8DE)', fg: '#2B3138', line: '#B8C0CA' },
  gold:     { label: 'Gold',     sub: 'Dynamic',              bg: 'linear-gradient(145deg,#F8E9B0,#D9B54A)', fg: '#33260A', line: '#C9A53C' },
  platinum: { label: 'Platinum', sub: 'Enterprise + Support', bg: 'linear-gradient(145deg,#20252E,#4A5262)', fg: '#F2F4F8', line: '#4A5262' },
};

const PACKAGES = [
  { service: 'Web & App Development', note: 'Standard websites and simple portals', tiers: {
    silver:   { price: 'UGX 800k – 1.5M', text: '5-page static site, basic SEO, 14-day bug support.' },
    gold:     { price: 'UGX 2M – 4.5M',   text: 'Dynamic web app / CMS, payment API integration, 30-day support.' },
    platinum: { price: 'UGX 5M – 12M+',   text: 'Custom web + mobile app (Android/iOS), cloud hosting, 6-month SLA.' } } },
  { service: 'Network Monitoring & IT Support', note: 'Monthly managed services', tiers: {
    silver:   { price: 'UGX 400k – 700k / mo',   text: 'Remote helpdesk (8am–5pm), basic antivirus & health checks (up to 10 PCs).' },
    gold:     { price: 'UGX 800k – 1.8M / mo',   text: 'Remote support + 2 monthly on-site visits, server/backup checks (up to 25 PCs).' },
    platinum: { price: 'UGX 2M – 4.5M+ / mo',    text: '24/7 monitoring, unlimited emergency callouts, dedicated engineer, full security.' } } },
];

const PROJECTS = [
  { title: 'Enterprise Systems & Automation', note: 'ERP, CRM, school and hospital systems', items: [
    ['Small / SME setup', 'UGX 4M – 10M', 'or SaaS subscription of UGX 150k – 500k per month per institution'],
    ['Mid-to-large enterprise', 'UGX 12M – 35M+', 'depending on custom modules and data migration'] ] },
  { title: 'Cross-Platform Mobile Apps', note: 'Custom business logic', items: [
    ['Custom mobile app', 'UGX 6M – 20M+', 'depending on backend complexity, offline sync and Play Store / App Store deployment'] ] },
  { title: 'Network Design, Wireless & Structured Cabling', note: 'Labor and configuration', items: [
    ['Small office (5–15 drops)', 'UGX 1.5M – 3.5M', 'labor and configuration only'],
    ['Campus / multi-floor building', 'UGX 5M – 15M+', 'installation labor; hardware and cabling quoted separately'] ] },
  { title: 'Cloud Migration & Server Setup', note: 'Per project', items: [
    ['Migration / server setup', 'UGX 1.5M – 6M', 'depending on data volume and acceptable downtime'] ] },
];

const RATES = [
  { title: 'IT Audits, System Assessments & Digital Roadmaps', hourly: 'UGX 100,000 – 250,000', unit: 'per hour', extra: 'UGX 600,000 – 1.2M per day for senior consultants',
    feature: 'SME IT & Security Audit: flat UGX 1.5M – 3M with a formal written report.' },
  { title: 'API & Third-Party Integrations', hourly: 'UGX 80,000 – 150,000', unit: 'per hour', extra: 'or a flat UGX 800k – 2.5M per integration',
    feature: 'MTN MoMo, Airtel Money, URA EFRIS and SMS gateways. Final price depends on the quality of the provider’s API documentation.' },
  { title: 'Cybersecurity Incident Response & Emergency Recovery', hourly: 'UGX 150,000 – 350,000', unit: 'per hour', extra: 'Premium emergency rate',
    feature: 'Malware removal, server recovery and breach containment.' },
];

const TRAINING = [
  { title: 'Workshop (On-site at your office)', price: 'UGX 500,000 – 1.5M', unit: 'per day', text: 'Half-day or full-day session for up to 15 staff.' },
  { title: 'Specialized Tech / Software Training', price: 'UGX 150,000 – 350,000', unit: 'per person', text: 'A 2-to-3-day module with hands-on practice.' },
];

const THIRD_PARTY = ['Domain names', 'Web hosting & cloud servers', 'SSL certificates', 'Software licenses', 'Routers, switches & other hardware', 'Ethernet cables & cabling materials'];

const GROUPS = [
  { id: 'packages', n: '01', name: 'Fixed Packages' },
  { id: 'projects', n: '02', name: 'Custom Projects' },
  { id: 'consulting', n: '03', name: 'Consulting Rates' },
  { id: 'training', n: '04', name: 'Corporate Training' },
];

// ─── Pieces ───────────────────────────────────────────────────────────────────
const Cost = ({ children }) => (
  <div style={s.costNote}>
    <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true" style={{ flex: 'none', marginTop: 2 }}><circle cx="10" cy="10" r="9" fill="none" stroke="#9A6B00" strokeWidth="1.6" /><path d="M10 9v5M10 6.2v.1" stroke="#9A6B00" strokeWidth="1.8" strokeLinecap="round" /></svg>
    <div><b style={{ color: '#6B4A00' }}>Billed separately: </b>{children}</div>
  </div>
);
const GroupTitle = ({ g, title, lead }) => (
  <div style={{ marginBottom: 26 }}>
    <div style={s.groupNum}>{g.n}</div>
    <h2 style={s.h2}>{title}</h2>
    <p style={s.lead2}>{lead}</p>
  </div>
);
const QuoteBtn = ({ label = 'Request a custom quote' }) => (
  <a href="mailto:info@slirus.com" className="prc-btn" style={s.quoteBtn}>{label}</a>
);

// ─── Page ─────────────────────────────────────────────────────────────────────
const Pricing = () => {
  const [active, setActive] = useState('packages');
  useEffect(() => {
    if (!document.getElementById('slr-fonts')) {
      const l = document.createElement('link'); l.id = 'slr-fonts'; l.rel = 'stylesheet';
      l.href = 'https://fonts.googleapis.com/css2?family=Fraunces:opsz,wght@9..144,500;9..144,600&family=Inter:wght@400;500;600;700&display=swap'; document.head.appendChild(l);
    }
    const obs = new IntersectionObserver((es) => es.forEach(e => e.isIntersecting && setActive(e.target.id)), { rootMargin: '-35% 0px -55% 0px' });
    GROUPS.forEach(g => { const el = document.getElementById(g.id); el && obs.observe(el); });
    return () => obs.disconnect();
  }, []);
  const go = (id) => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });

  return (
    <Layout>
      <Helmet>
        <title>Pricing | Slirus – IT Solutions &amp; Software</title>
        <meta name="description" content="Explore Slirus pricing tiers for Membership, RadiExpense, RadiLearn, and RadiLink." />
        <link rel="canonical" href={`https://slirus.com${window.location.pathname}`} />
      </Helmet>
      <style>{css}</style>
      <div className="prc-root" style={s.page}>
        {/* Intro */}
        <div className="prc-block" style={s.hero}>
          <div style={s.eyebrow}>Slirus rate card · Uganda · UGX</div>
          <h1 style={s.h1}>Clear pricing for every kind of IT work</h1>
          <p style={s.lead}>From ready-made packages to large custom builds, here is what our services cost. Prices are ranges because the exact figure depends on your scope.</p>
          <div style={{ display: 'flex', gap: 12, justifyContent: 'center', flexWrap: 'wrap', marginTop: 24 }}>
            <QuoteBtn label="Get a custom quote" />
            <a href="/membership" className="prc-btn prc-ghost" style={s.ghostBtn}>Save 10–20% with membership</a>
          </div>
        </div>

        {/* Sticky category nav */}
        <div style={s.navWrap}>
          <div style={s.nav} role="tablist" aria-label="Pricing categories">
            {GROUPS.map(g => (
              <button key={g.id} role="tab" aria-selected={active === g.id} onClick={() => go(g.id)}
                style={{ ...s.pill, ...(active === g.id ? s.pillOn : null) }}><span style={{ opacity: .6, marginRight: 8 }}>{g.n}</span>{g.name}</button>))}
          </div>
        </div>

        {/* 01 Fixed packages */}
        <div id="packages" style={s.group}>
          <GroupTitle g={GROUPS[0]} title="Fixed Packages" lead="Standardised, repeatable services with a predictable scope. Choose the tier that fits your size." />
          <div style={{ display: 'grid', gap: 22 }}>
            {PACKAGES.map(p => (
              <div key={p.service} style={s.panel}>
                <div style={{ marginBottom: 16 }}><div style={s.panelTitle}>{p.service}</div><div style={s.muted}>{p.note}</div></div>
                <div style={s.tierGrid}>
                  {Object.entries(p.tiers).map(([k, v]) => { const t = TIERS[k]; return (
                    <div key={k} className="prc-lift" style={{ ...s.tier, background: t.bg, color: t.fg }}>
                      <div style={{ fontSize: 13, opacity: .85, fontWeight: 600 }}>{t.label} · {t.sub}</div>
                      <div style={s.tierPrice}>{v.price}</div>
                      <div style={{ fontSize: 14.5, lineHeight: 1.55, opacity: .92 }}>{v.text}</div>
                    </div>); })}
                </div>
              </div>))}
          </div>
          <Cost>domain names, web hosting and cloud servers, SSL certificates, and software licenses are paid by the client directly and are not part of the package price.</Cost>
        </div>

        {/* 02 Custom projects */}
        <div id="projects" style={s.group}>
          <GroupTitle g={GROUPS[1]} title="Custom Projects" lead="Large or unique builds are priced on scope, number of users and complexity, then paid in three milestones." />
          <div style={s.milestones} aria-label="Milestone billing">
            {[['40%', 'Deposit', 'to begin work'], ['30%', 'Mid-build', 'at the agreed milestone'], ['30%', 'Handover', 'on delivery']].map(([a, b, c], i) => (
              <div key={b} style={{ ...s.ms, borderLeft: i ? '1px solid rgba(255,255,255,.18)' : 'none' }}>
                <div style={{ fontFamily: 'Fraunces, Georgia, serif', fontSize: 34, fontWeight: 600, color: '#F5D77A' }}>{a}</div>
                <div style={{ fontWeight: 650 }}>{b}</div><div style={{ fontSize: 13, opacity: .75 }}>{c}</div></div>))}
          </div>
          <div style={s.cardGrid}>
            {PROJECTS.map(p => (
              <div key={p.title} className="prc-lift" style={s.panel}>
                <div style={s.panelTitle}>{p.title}</div><div style={{ ...s.muted, marginBottom: 14 }}>{p.note}</div>
                {p.items.map(([a, b, c]) => (
                  <div key={a} style={s.row}><div style={{ fontSize: 14, color: '#4B5563' }}>{a}</div><div style={s.price}>{b}</div><div style={s.fine}>{c}</div></div>))}
              </div>))}
          </div>
          <Cost>networking hardware (routers, switches, access points), cables and other materials, cloud server fees, and licenses are quoted and paid separately from our project fee.</Cost>
          <div style={{ marginTop: 20 }}><QuoteBtn /></div>
        </div>

        {/* 03 Consulting */}
        <div id="consulting" style={s.group}>
          <GroupTitle g={GROUPS[2]} title="Consulting Rates" lead="For advice, audits and urgent fixes where the scope can change, we charge for the time spent." />
          <div style={s.cardGrid}>
            {RATES.map(r => (
              <div key={r.title} className="prc-lift" style={{ ...s.panel, display: 'flex', flexDirection: 'column' }}>
                <div style={{ ...s.panelTitle, minHeight: 48 }}>{r.title}</div>
                <div style={{ margin: '10px 0 2px' }}><span style={s.bigPrice}>{r.hourly}</span></div>
                <div style={s.muted}>{r.unit}</div>
                <div style={{ fontSize: 14, color: '#17202B', fontWeight: 600, margin: '14px 0 6px' }}>{r.extra}</div>
                <div style={{ ...s.fine, marginTop: 'auto', paddingTop: 10, borderTop: '1px solid #E7EBF0' }}>{r.feature}</div>
              </div>))}
          </div>
          <Cost>any third-party charges that come up during the work, such as SMS bundles, API or gateway fees from MTN, Airtel or URA, and software licenses, are paid by the client directly.</Cost>
        </div>

        {/* 04 Training */}
        <div id="training" style={s.group}>
          <GroupTitle g={GROUPS[3]} title="Corporate Training" lead="Practical IT training for NGOs, schools and companies, priced per day or per participant." />
          <div style={s.cardGrid}>
            {TRAINING.map(t => (
              <div key={t.title} className="prc-lift" style={s.panel}>
                <div style={s.panelTitle}>{t.title}</div>
                <div style={{ margin: '12px 0 2px' }}><span style={s.bigPrice}>{t.price}</span></div>
                <div style={s.muted}>{t.unit}</div>
                <p style={{ ...s.fine, fontSize: 14.5, marginTop: 12 }}>{t.text}</p>
              </div>))}
          </div>
          <Cost>venue hire, participant materials and refreshments, where applicable, unless agreed in the quotation.</Cost>
        </div>

        {/* Not included summary */}
        <div style={s.notIncluded}>
          <div style={{ fontFamily: 'Fraunces, Georgia, serif', fontSize: 24, fontWeight: 600, marginBottom: 6 }}>What our prices do not include</div>
          <p style={{ margin: '0 0 18px', opacity: .8, fontSize: 15, lineHeight: 1.6, maxWidth: 680 }}>Our fees pay for our expertise and labor. Third-party costs go directly to the provider, so you always know what you are paying us for and they never change our quoted price.</p>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
            {THIRD_PARTY.map(x => <span key={x} style={s.chip}>{x}</span>)}
          </div>
        </div>

        <div style={s.cta}>
          <div><div style={{ fontFamily: 'Fraunces, Georgia, serif', fontSize: 26, fontWeight: 600, color: '#121A26' }}>Not sure which option fits?</div>
            <div style={{ color: '#4B5563', marginTop: 6, fontSize: 15 }}>Tell us what you need and we will send a written quotation.</div></div>
          <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}><QuoteBtn label="Request a quote" /><button className="prc-btn prc-ghost" style={s.ghostBtn} onClick={() => window.print()}>Print rate card</button></div>
        </div>
        <p style={{ textAlign: 'center', color: '#6B7684', fontSize: 13, marginTop: 22 }}>All prices are in Ugandan shillings (UGX). Final prices are confirmed in a written quotation.</p>
      </div>
    </Layout>
  );
};

const css = `
.prc-root,.prc-root *{box-sizing:border-box}
.prc-root h1,.prc-root h2,.prc-root p{text-transform:none;letter-spacing:normal}
.prc-root button{font-family:inherit}
.prc-lift{transition:transform .2s ease,box-shadow .2s ease}
.prc-lift:hover{transform:translateY(-4px);box-shadow:0 16px 34px -18px rgba(18,26,38,.45)}
.prc-btn{transition:transform .15s ease,filter .15s ease}.prc-btn:hover{transform:translateY(-2px);filter:brightness(1.08)}
.prc-ghost:hover{background:#F1F4F8!important}
.prc-root a:focus-visible,.prc-root button:focus-visible{outline:3px solid #2563EB;outline-offset:2px}
@media (prefers-reduced-motion:reduce){.prc-lift,.prc-btn{transition:none!important}}
@media print{nav,footer,.prc-btn{display:none!important}.prc-root{padding-top:0!important}.prc-lift{box-shadow:none!important}*{-webkit-print-color-adjust:exact;print-color-adjust:exact}}
`;

const s = {
  page: { width: '100%', maxWidth: 1120, margin: '0 auto', padding: '120px 24px 90px', fontFamily: 'Inter, system-ui, sans-serif', color: '#17202B' },
  hero: { display: 'block', textAlign: 'center', maxWidth: 760, margin: '0 auto 36px' },
  eyebrow: { display: 'inline-block', background: '#FBF4DC', color: '#6B4A00', fontWeight: 600, fontSize: 13, padding: '6px 14px', borderRadius: 20, marginBottom: 18 },
  h1: { fontFamily: 'Fraunces, Georgia, serif', fontSize: 'clamp(32px,5vw,50px)', fontWeight: 600, color: '#121A26', margin: 0, lineHeight: 1.1 },
  lead: { fontSize: 17, color: '#4B5563', lineHeight: 1.65, margin: '18px auto 0', maxWidth: 620 },
  navWrap: { position: 'sticky', top: 76, zIndex: 20, display: 'flex', justifyContent: 'center', padding: '10px 0', marginBottom: 30 },
  nav: { display: 'flex', gap: 6, background: 'rgba(255,255,255,.92)', backdropFilter: 'blur(8px)', border: '1px solid #E3E8EE', borderRadius: 40, padding: 6, boxShadow: '0 8px 24px -14px rgba(18,26,38,.4)', overflowX: 'auto', maxWidth: '100%' },
  pill: { border: 'none', background: 'transparent', color: '#4B5563', fontSize: 14, fontWeight: 600, padding: '10px 18px', borderRadius: 30, cursor: 'pointer', whiteSpace: 'nowrap' },
  pillOn: { background: '#121A26', color: '#fff' },
  group: { marginBottom: 72, scrollMarginTop: 150 },
  groupNum: { fontFamily: 'Fraunces, Georgia, serif', fontSize: 15, color: '#A47A14', fontWeight: 600, marginBottom: 6 },
  h2: { fontFamily: 'Fraunces, Georgia, serif', fontSize: 'clamp(26px,3.4vw,34px)', fontWeight: 600, color: '#121A26', margin: 0 },
  lead2: { color: '#4B5563', fontSize: 16, lineHeight: 1.6, margin: '8px 0 0', maxWidth: 640 },
  panel: { background: '#fff', border: '1px solid #E3E8EE', borderRadius: 18, padding: '24px 26px' },
  panelTitle: { fontFamily: 'Fraunces, Georgia, serif', fontSize: 20, fontWeight: 600, color: '#121A26', lineHeight: 1.25 },
  muted: { fontSize: 13.5, color: '#6B7684', marginTop: 3 },
  tierGrid: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(240px,1fr))', gap: 16 },
  tier: { borderRadius: 16, padding: '22px 22px 24px' },
  tierPrice: { fontFamily: 'Fraunces, Georgia, serif', fontSize: 26, fontWeight: 600, margin: '10px 0 10px', lineHeight: 1.15 },
  cardGrid: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(300px,1fr))', gap: 20 },
  row: { padding: '12px 0', borderTop: '1px solid #EEF1F5' },
  price: { fontFamily: 'Fraunces, Georgia, serif', fontSize: 22, fontWeight: 600, color: '#121A26', margin: '2px 0' },
  bigPrice: { fontFamily: 'Fraunces, Georgia, serif', fontSize: 27, fontWeight: 600, color: '#121A26' },
  fine: { fontSize: 13.5, color: '#6B7684', lineHeight: 1.55 },
  milestones: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(180px,1fr))', background: 'linear-gradient(145deg,#1B2230,#343F55)', color: '#fff', borderRadius: 18, padding: '24px 10px', marginBottom: 20, textAlign: 'center' },
  ms: { padding: '4px 12px' },
  costNote: { display: 'flex', gap: 12, background: '#FFF8E6', border: '1px solid #F1DCA0', borderRadius: 14, padding: '14px 18px', marginTop: 22, fontSize: 14.5, color: '#4A3A10', lineHeight: 1.6 },
  quoteBtn: { display: 'inline-block', background: '#121A26', color: '#fff', textDecoration: 'none', fontWeight: 650, fontSize: 15, padding: '14px 24px', borderRadius: 12 },
  ghostBtn: { display: 'inline-block', background: '#fff', color: '#243041', border: '1.5px solid #D0D7E0', textDecoration: 'none', fontWeight: 650, fontSize: 15, padding: '13px 22px', borderRadius: 12, cursor: 'pointer' },
  notIncluded: { background: 'linear-gradient(145deg,#161C28,#2C374C)', color: '#fff', borderRadius: 22, padding: '34px 34px 36px', marginBottom: 26 },
  chip: { background: 'rgba(255,255,255,.1)', border: '1px solid rgba(255,255,255,.2)', borderRadius: 30, padding: '8px 16px', fontSize: 14 },
  cta: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 20, flexWrap: 'wrap', background: '#F4F6F9', border: '1px solid #E3E8EE', borderRadius: 22, padding: '28px 32px' },
};

export default Pricing;