/**
 * InternshipCertificateVerify — PUBLIC page opened by the QR code on the
 * Certificate of Internship (generated in HrManager.jsx).
 *
 * Route:  /verify-certificate?c=<certificateNumber>
 * The number is created by the system when HR generates the certificate and is
 * saved in Firestore (`internshipCertificates/{certNo}`). The page only shows
 * content when that record exists — any other / made-up number is rejected.
 * Place this file in src/pages/ and register the route OUTSIDE any
 * login-protected / <Layout> wrapper, e.g. with react-router:
 *
 *   import InternshipCertificateVerify from './pages/InternshipCertificateVerify';
 *   <Route path="/verify-certificate" element={<InternshipCertificateVerify />} />
 *
 * Firestore rules (public single-document read, no listing, HR-only writes):
 *
 *   match /internshipCertificates/{certNo} {
 *     allow get: if true;
 *     allow list: if false;
 *     allow create, update: if request.auth != null;   // tighten to your HR/Admin role check
 *     allow delete: if false;
 *   }
 */
import React, { useEffect, useState } from 'react';
import { doc, getDoc } from 'firebase/firestore';
import { db } from '../firebase/firebase';

const COMPANY = {
  name: 'Slirus Global Limited',
  website: 'https://slirus.com',
  email: 'hr@slirus.com',
  logo: '/Slirus.png',
  watermark: '/Slirus-2.png',
};

const longDate = (iso) => {
  const d = iso ? new Date(iso) : null;
  if (!d || isNaN(d)) return '';
  const n = d.getDate();
  const suffix = n % 100 >= 11 && n % 100 <= 13 ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' }[n % 10] || 'th');
  return `${d.toLocaleString('en-GB', { month: 'long' })} ${n}${suffix}, ${d.getFullYear()}`;
};

const InternshipCertificateVerify = () => {
  const [state, setState] = useState({ status: 'loading', data: null });

  useEffect(() => {
    let cancelled = false;
    const certNo = (new URLSearchParams(window.location.search).get('c') || '').trim();
    // Certificate numbers are SH-CERT-XXXX-XXXXXXXXXX; reject anything else without touching the database.
    if (!/^SH-CERT-[A-Z0-9]{1,12}-[A-Z0-9]{10}$/.test(certNo)) {
      setState({ status: 'invalid', data: null });
      return undefined;
    }
    getDoc(doc(db, 'internshipCertificates', certNo))
      .then((snap) => {
        if (cancelled) return;
        if (!snap.exists()) { setState({ status: 'invalid', data: null }); return; }
        const d = snap.data();
        setState({
          status: 'ok',
          data: {
            name: String(d.name || '').trim(),
            certNo,
            start: longDate(d.startDate),
            end: longDate(d.endDate),
            department: String(d.department || '').trim(),
          },
        });
      })
      .catch(() => { if (!cancelled) setState({ status: 'error', data: null }); });
    return () => { cancelled = true; };
  }, []);

  const valid = state.status === 'ok' && !!state.data?.name;
  const data = state.data || { name: '', certNo: '', start: '', end: '', department: '' };
  const firstName = data.name.split(' ')[0];

  useEffect(() => {
    document.title = valid ? `Congratulations ${firstName} — ${COMPANY.name}` : `Certificate — ${COMPANY.name}`;
  }, [valid, firstName]);

  return (
    <div style={st.page}>
      <style>{css}</style>
      <img src={COMPANY.watermark} alt="" style={st.watermark} onError={(e) => { e.currentTarget.style.display = 'none'; }} />

      <div style={st.card} className="cv-card">
        <img src={COMPANY.logo} alt={COMPANY.name} style={st.logo} onError={(e) => { e.currentTarget.style.display = 'none'; }} />

        {valid ? (
          <>
            <div style={st.badge}>✓ Internship Completed</div>
            <p style={st.kicker}>Congratulations</p>
            <h1 style={st.name}>{data.name}</h1>
            <div style={st.rule} />

            <p style={st.lead}>
              Thank you, {firstName}, for successfully completing the <strong>Learning-Based Internship Programme</strong>
              {data.department ? <> in the <strong>{data.department}</strong> department</> : null} at <strong>{COMPANY.name}</strong>.
            </p>
            <p style={st.text}>
              Through structured training, mentorship and supervised hands-on assignments, you showed commendable dedication,
              professionalism and a genuine eagerness to learn. Your commitment has been noticed and deeply appreciated by
              everyone who worked with you.
            </p>
            <p style={st.text}>
              We wish you continued success in all your future endeavors — you will always be part of the Slirus family.
            </p>

            {(data.start || data.end) && (
              <div style={st.meta}>
                {data.start && data.end && (
                  <div style={st.metaItem}><span style={st.metaLabel}>Internship period</span><span style={st.metaValue}>{data.start} – {data.end}</span></div>
                )}
                {data.certNo && (
                  <div style={st.metaItem}><span style={st.metaLabel}>Certificate No.</span><span style={st.metaValue}>{data.certNo}</span></div>
                )}
              </div>
            )}

            <div style={st.signoff}>
              <div style={st.signName}>Kaaya Moses Awal</div>
              <div style={st.signRole}>Executive Director, {COMPANY.name}</div>
            </div>
          </>
        ) : state.status === 'loading' ? (
          <p style={st.text}>Checking certificate…</p>
        ) : state.status === 'error' ? (
          <>
            <h1 style={{ ...st.name, fontSize: 26 }}>Could not load certificate</h1>
            <p style={st.text}>Please check your connection and scan the QR code again, or contact {COMPANY.email}.</p>
          </>
        ) : (
          <>
            <h1 style={{ ...st.name, fontSize: 26 }}>Certificate not found</h1>
            <p style={st.text}>This certificate number was not issued by {COMPANY.name}. If you believe this is a mistake, please contact {COMPANY.email}.</p>
          </>
        )}

        <a href={COMPANY.website} style={st.link}>{COMPANY.website.replace('https://', '')}</a>
      </div>
    </div>
  );
};

const css = `
  @import url('https://fonts.googleapis.com/css2?family=Cinzel:wght@600;700&family=Playfair+Display:ital,wght@0,600;0,700;1,600&display=swap');
  @keyframes cvRise { from { opacity: 0; transform: translateY(18px); } to { opacity: 1; transform: none; } }
  .cv-card { animation: cvRise .7s ease both; }
  @media (max-width: 520px) { .cv-card { padding: 28px 20px !important; } }
`;

const NAVY = '#0B1F4D';
const GOLD = '#A8741F';

const st = {
  page: { minHeight: '100vh', background: 'linear-gradient(180deg,#F4F6FA 0%,#E4E9F2 100%)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '28px 14px', position: 'relative', overflow: 'hidden', fontFamily: 'Arial, Helvetica, sans-serif' },
  watermark: { position: 'absolute', left: '50%', top: '50%', width: 'min(640px, 90vw)', transform: 'translate(-50%,-50%)', opacity: 0.07, pointerEvents: 'none' },
  card: { position: 'relative', width: '100%', maxWidth: 640, background: '#fff', borderRadius: 16, boxShadow: '0 12px 40px rgba(11,31,77,0.18)', borderTop: `6px solid ${NAVY}`, borderBottom: `6px solid ${GOLD}`, padding: '36px 40px', textAlign: 'center' },
  logo: { height: 54, marginBottom: 14 },
  badge: { display: 'inline-block', background: NAVY, color: '#E6C873', fontSize: 12, fontWeight: 700, letterSpacing: 1.5, textTransform: 'uppercase', padding: '7px 16px', borderRadius: 999 },
  kicker: { fontFamily: "'Playfair Display', Georgia, serif", fontStyle: 'italic', fontSize: 26, color: GOLD, margin: '18px 0 2px' },
  name: { fontFamily: "'Cinzel', Georgia, serif", fontSize: 'clamp(24px, 6vw, 36px)', color: NAVY, margin: '0 0 10px', lineHeight: 1.2, wordBreak: 'break-word' },
  rule: { width: 90, height: 2, background: GOLD, margin: '0 auto 20px' },
  lead: { fontSize: 17, lineHeight: 1.65, color: '#222', margin: '0 0 12px' },
  text: { fontSize: 15, lineHeight: 1.7, color: '#444', margin: '0 0 12px' },
  meta: { display: 'flex', flexWrap: 'wrap', justifyContent: 'center', gap: 14, margin: '22px 0 6px' },
  metaItem: { background: '#F4F6FA', border: '1px solid #DDE3EE', borderRadius: 10, padding: '10px 16px', display: 'flex', flexDirection: 'column', gap: 3, minWidth: 180 },
  metaLabel: { fontSize: 10.5, letterSpacing: 1, textTransform: 'uppercase', color: '#7A8A9A' },
  metaValue: { fontSize: 14, fontWeight: 700, color: NAVY },
  signoff: { margin: '26px 0 18px' },
  signName: { fontWeight: 700, color: NAVY, fontSize: 15 },
  signRole: { color: '#6B7A8C', fontSize: 12.5, marginTop: 2 },
  link: { color: GOLD, fontSize: 13, textDecoration: 'none', fontWeight: 700 },
};

export default InternshipCertificateVerify;