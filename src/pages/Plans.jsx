/**
 * Plans.jsx – Slirus product pricing (UGX)
 *
 * Sections: RadiExpense, RadiLearn, RadiLink – nothing else.
 * Each product has three ranked plans: Silver (basic), Gold (pro), Platinum (enterprise).
 * All pricing lives in ONE catalog (PRICING_CATALOG); the backend should hold the same
 * catalog and compute amounts itself. `unlock` is the action applied after a successful payment.
 *
 * Route suggestion: <Route path="/plans" element={<Plans />} />
 */
import React, { useState } from 'react';
import { Helmet } from 'react-helmet-async';
import Layout from '../components/Layout';

const UGX = (n) => 'UGX ' + Number(n).toLocaleString('en-UG');

// ─── Ranking styles (same metals as Membership) ───────────────────────────────
const RANK = {
  silver:   { name: 'Silver',   level: 'Basic',      grad: 'linear-gradient(145deg,#FAFBFC 0%,#D3D8DE 50%,#A9B1BB 100%)', ink: '#2B3138', btnBg: '#1B1B1B', btnFg: '#fff',    accent: '#8A939E' },
  gold:     { name: 'Gold',     level: 'Pro',        grad: 'linear-gradient(145deg,#F8E9B0 0%,#D9B54A 48%,#A47A14 100%)', ink: '#33260A', btnBg: '#1B1B1B', btnFg: '#fff',    accent: '#A47A14' },
  platinum: { name: 'Platinum', level: 'Enterprise', grad: 'linear-gradient(145deg,#20252E 0%,#3A4252 50%,#7C8798 100%)', ink: '#F2F4F8', btnBg: '#F2F4F8', btnFg: '#10192B', accent: '#5B6B84', dark: true },
};

// ─── Unified Pricing Catalog ──────────────────────────────────────────────────
// rule.type: 'flat' -> amount | 'perHead' -> rate × studentCount
export const PRICING_CATALOG = [
  {
    id: 'radi-expense', name: 'RadiExpense', icon: 'fas fa-wallet', tag: 'Finance & Budgeting',
    accent: '#ea580c', soft: '#fff7ed', ctaHref: 'https://radiexpense.slirus.com',
    plans: [
      { rank: 'silver',   cycle: '1 Month',   rule: { type: 'flat', amount: 35000 },  unlock: { action: 'extendSubscription', days: 30 } },
      { rank: 'gold',     cycle: '3 Months',  rule: { type: 'flat', amount: 95000 },  unlock: { action: 'extendSubscription', days: 90 },  saves: 10000, popular: true },
      { rank: 'platinum', cycle: '12 Months', rule: { type: 'flat', amount: 325000 }, unlock: { action: 'extendSubscription', days: 365 }, saves: 95000 },
    ],
  },
  {
    id: 'radi-learn', name: 'RadiLearn', icon: 'fas fa-graduation-cap', tag: 'Education & Training',
    accent: '#3b82f6', soft: '#eff6ff', ctaHref: 'https://radilearn.slirus.com', perStudent: true,
    plans: [
      { rank: 'silver',   cycle: 'Per Term (~4 months)', range: 'Up to 300 students',  min: 1,   max: 300,      rule: { type: 'flat', amount: 500000 }, unlock: { action: 'activateSchoolERP', students: 'upTo300' } },
      { rank: 'gold',     cycle: 'Per Term (~4 months)', range: '301–800 students',    min: 301, max: 800,      rule: { type: 'perHead', rate: 3000 }, unlock: { action: 'activateSchoolERP', students: 'studentCount' }, popular: true },
      { rank: 'platinum', cycle: 'Per Term (~4 months)', range: '801+ students',       min: 801, max: Infinity, rule: { type: 'perHead', rate: 2000 }, unlock: { action: 'activateSchoolERP', students: 'studentCount' } },
    ],
  },
  {
    id: 'radi-link', name: 'RadiLink', icon: 'fas fa-network-wired', tag: 'Clubs & Associations',
    accent: '#0d9488', soft: '#f0fdfa', ctaHref: 'https://radilink.slirus.com',
    plans: [
      { rank: 'silver',   cycle: '1 Month',   rule: { type: 'flat', amount: 150000 },  unlock: { action: 'extendLinkService', days: 30 } },
      { rank: 'gold',     cycle: '3 Months',  rule: { type: 'flat', amount: 425000 },  unlock: { action: 'extendLinkService', days: 90 },  saves: 25000, popular: true },
      { rank: 'platinum', cycle: '12 Months', rule: { type: 'flat', amount: 1500000 }, unlock: { action: 'extendLinkService', days: 365 }, saves: 300000 },
    ],
  },
];

export const priceFor = (plan, studentCount) =>
  plan.rule.type === 'flat' ? plan.rule.amount : plan.rule.rate * Number(studentCount || 0);

const unlockText = (u) => {
  if (u.action === 'extendSubscription') return `Extends your subscription by ${u.days} days`;
  if (u.action === 'extendLinkService') return `Extends your link service by ${u.days} days`;
  if (u.students === 'upTo300') return 'Activates your school ERP for up to 300 students';
  return 'Activates your school ERP for your exact student count';
};

// ─── Section ──────────────────────────────────────────────────────────────────
const ProductSection = ({ product }) => {
  const [count, setCount] = useState('');
  const n = Math.max(0, Math.floor(Number(count) || 0));
  const match = product.perStudent && n > 0 ? product.plans.find((p) => n >= p.min && n <= p.max) : null;

  return (
    <section id={product.id} className="pl-block">
      <div className="pl-head">
        <div className="pl-icon" style={{ background: product.soft, color: product.accent }}><i className={product.icon}></i></div>
        <div>
          <h2 className="pl-name">{product.name}</h2>
          <div className="pl-tag" style={{ background: product.soft, color: product.accent }}>{product.tag}</div>
        </div>
      </div>

      {product.perStudent && (
        <div className="pl-count" style={{ borderColor: product.accent + '55', background: product.soft }}>
          <label htmlFor="studentCount">Number of students</label>
          <input id="studentCount" type="number" min="1" inputMode="numeric" placeholder="Enter total"
            value={count} onChange={(e) => setCount(e.target.value)} />
          {match && <span className="pl-est">{RANK[match.rank].name} plan · <b>{UGX(priceFor(match, n))}</b> per term</span>}
        </div>
      )}

      <div className="pl-grid">
        {product.plans.map((p) => {
          const r = RANK[p.rank];
          const isPerHead = p.rule.type === 'perHead';
          const active = match && match.rank === p.rank;
          const divider = r.dark ? 'rgba(255,255,255,.22)' : 'rgba(0,0,0,.14)';
          return (
            <div key={p.rank} className="pl-card"
              style={{ background: r.grad, color: r.ink, boxShadow: active ? `0 0 0 3px ${product.accent}, 0 18px 40px -18px ${r.accent}` : `0 18px 40px -18px ${r.accent}` }}>
              {p.popular && <span className="pl-badge">Most chosen</span>}
              <div className="pl-rank">{r.name}</div>
              <div className="pl-level">{r.level}</div>

              <div className="pl-price">
                {isPerHead ? UGX(p.rule.rate) : UGX(p.rule.amount)}
                {isPerHead && <small> / student</small>}
              </div>
              <div className="pl-cycle">{p.cycle}</div>
              <div className="pl-divider" style={{ background: divider }} />

              <ul className="pl-list">
                {p.range && <li><i className="fas fa-users"></i> {p.range}</li>}
                <li><i className="fas fa-check-circle"></i> {unlockText(p.unlock)}</li>
                {p.saves && <li><i className="fas fa-tag"></i> You save <b>{UGX(p.saves)}</b></li>}
              </ul>

              <a href={product.ctaHref} target="_blank" rel="noopener noreferrer" className="pl-btn"
                style={{ background: r.btnBg, color: r.btnFg }}>Get Started</a>
            </div>
          );
        })}
      </div>
    </section>
  );
};

// ─── Page ─────────────────────────────────────────────────────────────────────
const Plans = () => (
  <Layout>
      <Helmet>
        <title>Service Plans &amp; Packages | Slirus Global Limited</title>
        <meta name="description" content="Compare monthly, quarterly, termly, and annual software plans tailored for businesses and schools." />
        <link rel="canonical" href={`https://slirus.com${window.location.pathname}`} />
      </Helmet>
    <style>{`
      .pl-hero { background: linear-gradient(135deg,#020617 0%,#1e3a8a 60%,#2563eb 100%); padding: 64px 8% 56px; color: #fff; }
      .pl-hero h1 { font-size: clamp(32px,5vw,50px); font-weight: 800; line-height: 1.15; color: #fff; margin-bottom: 14px; }
      .pl-hero h1 span { background: linear-gradient(90deg,#60a5fa,#a78bfa); -webkit-background-clip: text; -webkit-text-fill-color: transparent; }
      .pl-hero p { font-size: 18px; color: #cbd5e1; line-height: 1.7; max-width: 560px; }

      .pl-nav { background: #fff; border-bottom: 1px solid #e2e8f0; padding: 0 8%; display: flex; gap: 4px; position: sticky; top: 75px; z-index: 100; }
      .pl-nav a { display: inline-flex; align-items: center; gap: 8px; padding: 16px 20px; font-size: 14px; font-weight: 600; color: #64748b; text-decoration: none; border-bottom: 2px solid transparent; white-space: nowrap; transition: color .2s, border-color .2s; }

      .pl-block { padding: 56px 8%; border-bottom: 1px solid #e2e8f0; scroll-margin-top: 130px; }
      .pl-block:nth-of-type(even) { background: #f8fafc; }
      .pl-head { display: flex; align-items: center; gap: 16px; margin-bottom: 28px; }
      .pl-icon { width: 54px; height: 54px; border-radius: 14px; display: flex; align-items: center; justify-content: center; font-size: 22px; }
      .pl-name { font-size: clamp(26px,3.5vw,36px); font-weight: 800; color: #0f172a; margin: 0 0 6px; line-height: 1.1; }
      .pl-tag { display: inline-block; font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: .1em; padding: 4px 12px; border-radius: 20px; }

      .pl-count { display: flex; align-items: center; gap: 14px; flex-wrap: wrap; border: 1px solid; border-radius: 14px; padding: 14px 18px; margin-bottom: 24px; }
      .pl-count label { font-size: 14px; font-weight: 700; color: #0f172a; }
      .pl-count input { width: 140px; padding: 10px 12px; border-radius: 10px; border: 1.5px solid #cbd5e1; font-size: 16px; font-weight: 600; background: #fff; color: #0f172a; }
      .pl-est { font-size: 14px; color: #334155; }

      .pl-grid { display: grid; grid-template-columns: repeat(3,1fr); gap: 24px; align-items: stretch; }
      .pl-card { position: relative; border-radius: 22px; padding: 32px 28px 28px; display: flex; flex-direction: column; border: 1px solid rgba(255,255,255,.35); transition: transform .2s; }
      .pl-card:hover { transform: translateY(-6px); }
      .pl-badge { position: absolute; top: 18px; right: 18px; background: #1B1B1B; color: #FFE08A; font-size: 12px; font-weight: 600; padding: 5px 12px; border-radius: 20px; }
      .pl-rank { font-size: 28px; font-weight: 700; line-height: 1.1; }
      .pl-level { font-size: 14px; opacity: .8; margin-top: 4px; }
      .pl-price { font-size: 30px; font-weight: 800; line-height: 1.15; margin-top: 24px; }
      .pl-price small { font-size: 14px; font-weight: 600; opacity: .8; }
      .pl-cycle { font-size: 14px; opacity: .8; margin-top: 4px; }
      .pl-divider { height: 1px; margin: 22px 0 18px; }
      .pl-list { list-style: none; padding: 0; margin: 0 0 26px; display: grid; gap: 10px; font-size: 14.5px; line-height: 1.5; flex: 1; }
      .pl-list li { display: flex; gap: 10px; }
      .pl-list i { margin-top: 4px; opacity: .85; width: 14px; flex: none; }
      .pl-btn { display: block; text-align: center; text-decoration: none; font-weight: 700; font-size: 15px; padding: 14px; border-radius: 12px; transition: opacity .2s; }
      .pl-btn:hover { opacity: .9; }
      .pl-btn:focus-visible { outline: 3px solid #2563EB; outline-offset: 2px; }

      .pl-foot { text-align: center; color: #64748b; font-size: 13px; padding: 28px 8% 120px; }

      @media (max-width: 900px) { .pl-grid { grid-template-columns: 1fr; } .pl-block { padding: 40px 5%; } .pl-hero { padding: 48px 5% 40px; } .pl-nav { padding: 0 5%; overflow-x: auto; } }
      @media (prefers-reduced-motion: reduce) { .pl-card { transition: none; } }
    `}</style>

    <div className="pl-hero">
      <h1>Simple, <span>transparent pricing</span></h1>
      <p>Three plans for every product: Silver for getting started, Gold for growing teams, and Platinum for enterprise. All prices are in Ugandan shillings (UGX).</p>
    </div>

    <nav className="pl-nav">
      {PRICING_CATALOG.map((p) => (
        <a key={p.id} href={`#${p.id}`}
          onMouseEnter={(e) => { e.currentTarget.style.color = p.accent; e.currentTarget.style.borderBottomColor = p.accent; }}
          onMouseLeave={(e) => { e.currentTarget.style.color = '#64748b'; e.currentTarget.style.borderBottomColor = 'transparent'; }}>
          <i className={p.icon} style={{ color: p.accent }}></i> {p.name}
        </a>
      ))}
    </nav>

    {PRICING_CATALOG.map((p) => <ProductSection key={p.id} product={p} />)}

    <p className="pl-foot">All prices are in UGX. RadiLearn is billed per school term (about 4 months).</p>
  </Layout>
);

export default Plans;