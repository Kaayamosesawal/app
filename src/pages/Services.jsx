import React, { useState, useEffect } from 'react';
import { Helmet } from 'react-helmet-async';
import Layout from '../components/Layout';

const coreService = {
  icon: 'fas fa-laptop-code',
  title: 'Custom Software Development',
  badge: 'Core Service',
  tagline: 'Tailor-made digital products engineered for performance, scalability, and real-world impact.',
  description:
    'We build tailored web and mobile applications designed around your exact business needs, from Progressive Web Apps and enterprise resource systems to client portals and workflow automation tools. Every solution is optimized for performance across all network conditions and built to scale alongside your organization. Our development process is collaborative and transparent, ensuring the final product reflects your vision while meeting the highest standards of reliability and user experience.',
  offerings: [
    {
      icon: 'fas fa-globe',
      title: 'Web Application Development',
      description:
        'Full-stack web platforms built with modern frameworks, responsive, fast, and production-ready for businesses of any size.',
    },
    {
      icon: 'fas fa-mobile-alt',
      title: 'Mobile App Development',
      description:
        'Cross-platform mobile applications for Android and iOS, built to work seamlessly even on low-bandwidth networks.',
    },
    {
      icon: 'fas fa-cogs',
      title: 'Enterprise Systems & Automation',
      description:
        'ERP, CRM, and custom internal tools that automate repetitive workflows and bring operational clarity across departments.',
    },
    {
      icon: 'fas fa-plug',
      title: 'API & Systems Integration',
      description:
        'Seamless integration of third-party services, cloud platforms, and legacy systems into a unified, efficient tech ecosystem.',
    },
  ],
};

const otherServices = [
  {
    id: 'it-consulting',
    icon: 'fas fa-lightbulb',
    color: '#d97706',
    lightColor: '#fffbeb',
    borderColor: '#fcd34d',
    title: 'IT Consulting & Digital Transformation',
    tagline: 'Helping businesses make smarter technology decisions and transition confidently into the digital era.',
    description:
      'Our consultants work closely with organizations to assess their current technology landscape and chart a clear, strategic path forward. Whether you\'re modernizing legacy systems, adopting cloud infrastructure, or driving organization-wide digital change, we bring the expertise to make it happen, on time and within budget.',
    offerings: [
      {
        icon: 'fas fa-search',
        title: 'IT Audits & System Assessments',
        description:
          'Comprehensive reviews of your existing technology stack to identify gaps, inefficiencies, and opportunities for improvement.',
      },
      {
        icon: 'fas fa-road',
        title: 'Digital Transformation Roadmaps',
        description:
          'Structured, phased strategies that align your IT investments with long-term organizational goals and market demands.',
      },
      {
        icon: 'fas fa-cloud',
        title: 'Cloud Migration & Adoption',
        description:
          'End-to-end support for migrating on-premise systems to cloud environments, securely, efficiently, and with minimal downtime.',
      },
      {
        icon: 'fas fa-chalkboard-teacher',
        title: 'IT Corporate Training',
        description:
          'Hands-on training programs covering software tools, digital literacy, and emerging technologies to upskill your workforce.',
      },
    ],
  },
  {
    id: 'network-infrastructure',
    icon: 'fas fa-network-wired',
    color: '#0891b2',
    lightColor: '#ecfeff',
    borderColor: '#67e8f9',
    title: 'Network Infrastructure Management',
    tagline: 'Reliable, high-performance network foundations that keep your business connected and operational.',
    description:
      'We design, deploy, and manage robust network infrastructures tailored to the demands of modern businesses and institutions. From initial architecture planning to ongoing monitoring and maintenance, our team ensures your connectivity is secure, redundant, and optimized for the workloads you run, whether on-premise, cloud-based, or hybrid.',
    offerings: [
      {
        icon: 'fas fa-project-diagram',
        title: 'Network Design & Architecture',
        description:
          'Custom LAN/WAN designs built for reliability, speed, and future scalability, from small offices to multi-site enterprises.',
      },
      {
        icon: 'fas fa-server',
        title: 'Server Setup & Management',
        description:
          'On-site and cloud server configuration, virtualization, storage solutions, and ongoing performance management.',
      },
      {
        icon: 'fas fa-wifi',
        title: 'Wireless & Structured Cabling',
        description:
          'Professional installation of wireless access points and structured cabling systems for seamless indoor and campus-wide connectivity.',
      },
      {
        icon: 'fas fa-chart-bar',
        title: 'Network Monitoring & Support',
        description:
          '24/7 monitoring, proactive fault detection, and rapid response support to minimize downtime and keep operations running smoothly.',
      },
    ],
  },
  {
    id: 'cybersecurity',
    icon: 'fas fa-shield-alt',
    color: '#dc2626',
    lightColor: '#fef2f2',
    borderColor: '#fca5a5',
    title: 'Cybersecurity & Data Protection',
    tagline: 'Safeguarding your digital assets, systems, and sensitive data from evolving cyber threats.',
    description:
      'In an increasingly connected world, cybersecurity is not optional, it\'s foundational. We provide comprehensive security solutions that protect your organization from external threats, internal vulnerabilities, and data breaches. Our layered approach covers everything from risk assessment and policy development to active threat monitoring and incident response.',
    offerings: [
      {
        icon: 'fas fa-user-shield',
        title: 'Security Audits & Risk Assessments',
        description:
          'In-depth evaluations of your digital environment to identify vulnerabilities, compliance gaps, and high-risk exposure points.',
      },
      {
        icon: 'fas fa-lock',
        title: 'Endpoint & Network Security',
        description:
          'Firewall configuration, intrusion detection, antivirus management, and device-level protection across your entire infrastructure.',
      },
      {
        icon: 'fas fa-database',
        title: 'Data Backup & Disaster Recovery',
        description:
          'Automated backup systems and recovery protocols that ensure business continuity in the event of data loss or system failure.',
      },
      {
        icon: 'fas fa-exclamation-triangle',
        title: 'Incident Response & Monitoring',
        description:
          'Real-time threat monitoring, rapid incident response, and post-breach forensics to contain damage and prevent recurrence.',
      },
    ],
  },
];

// ─── Feedback widget (floating button + rating modal) ────────────────────────
// Sends { rating, feedback } to POST /api/feedback, which emails info@slirus.com.
// Set VITE_API_URL to your email-server origin (e.g. https://your-app.onrender.com).
const FEEDBACK_API_BASE = ((typeof import.meta !== 'undefined' && import.meta.env && import.meta.env.VITE_API_URL) || '').replace(/\/$/, '');
const RATING_LABELS = ['Poor', 'Fair', 'Good', 'Very good', 'Excellent'];

const FeedbackWidget = () => {
  const [open, setOpen]         = useState(false);
  const [rating, setRating]     = useState(0);
  const [hover, setHover]       = useState(0);
  const [feedback, setFeedback] = useState('');
  const [name, setName]         = useState('');
  const [email, setEmail]       = useState('');
  const [phone, setPhone]       = useState('');
  const [status, setStatus]     = useState('idle'); // idle | sending | success | error
  const [errorMsg, setErrorMsg] = useState('');

  // Close on Escape
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => { if (e.key === 'Escape') setOpen(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  // After a successful send, show the thank-you for a moment, then close and reset
  useEffect(() => {
    if (status !== 'success') return undefined;
    const t = setTimeout(() => {
      setOpen(false);
      setRating(0); setHover(0); setFeedback(''); setName(''); setEmail(''); setPhone(''); setStatus('idle');
    }, 2600);
    return () => clearTimeout(t);
  }, [status]);

  const submit = async () => {
    if (!rating || status === 'sending') return;
    const cleanName  = name.trim();
    const cleanEmail = email.trim();
    const cleanPhone = phone.trim();
    if (cleanName.length < 2) { setErrorMsg('Please enter your name.'); setStatus('error'); return; }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) { setErrorMsg('Please enter a valid email address.'); setStatus('error'); return; }
    if (cleanPhone && !/^[+\d][\d\s().-]{5,28}$/.test(cleanPhone)) { setErrorMsg('Please enter a valid phone number, or leave it blank.'); setStatus('error'); return; }
    setStatus('sending'); setErrorMsg('');
    try {
      const res  = await fetch(`${FEEDBACK_API_BASE}/api/feedback`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rating, name: cleanName, email: cleanEmail, phone: cleanPhone, feedback: feedback.trim() }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) throw new Error(data.message || 'Could not send your feedback.');
      setStatus('success');
    } catch (err) {
      setErrorMsg(err.message || 'Could not send your feedback. Please try again.');
      setStatus('error');
    }
  };

  const shown = hover || rating;

  return (
    <>
      <style>{`
        .fb-fab {
          position: fixed; right: 20px; bottom: 40px; z-index: 1000;
          display: flex; align-items: center; justify-content: center;
          width: 56px; height: 56px; padding: 0; border-radius: 50%;
          background: #2563eb; color: #fff; border: none; cursor: pointer;
          font-size: 22px; line-height: 1; font-family: inherit;
          box-shadow: 0 8px 24px rgba(37,99,235,0.35);
          transition: background 0.2s, transform 0.2s;
        }
        .fb-fab .fb-fab-x { font-size: 32px; font-weight: 400; margin-top: -3px; }
        .fb-fab:hover { background: #1d4ed8; transform: translateY(-2px); }
        .fb-fab:focus-visible, .fb-star:focus-visible, .fb-close:focus-visible, .fb-submit:focus-visible {
          outline: 3px solid #93c5fd; outline-offset: 2px;
        }
        .fb-modal {
          position: fixed; right: 20px; bottom: 110px; z-index: 1001;
          width: 330px; max-width: calc(100vw - 40px);
          background: #fff; border: 1px solid #e2e8f0; border-radius: 16px;
          box-shadow: 0 18px 50px rgba(15,23,42,0.22);
          overflow-y: auto; max-height: calc(100vh - 130px); animation: fb-pop 0.18s ease-out;
        }
        @keyframes fb-pop { from { opacity: 0; transform: translateY(10px); } to { opacity: 1; transform: none; } }
        .fb-head {
          display: flex; align-items: flex-start; justify-content: space-between; gap: 10px;
          padding: 16px 18px 12px;
          background: linear-gradient(135deg, #0f172a 0%, #1e3a8a 100%); color: #fff;
        }
        .fb-head h3 { margin: 0; font-size: 16px; font-weight: 800; }
        .fb-head p  { margin: 3px 0 0; font-size: 13px; color: #cbd5e1; line-height: 1.4; }
        .fb-close {
          background: transparent; border: none; color: #cbd5e1; cursor: pointer;
          font-size: 22px; line-height: 1; padding: 0 2px;
        }
        .fb-close:hover { color: #fff; }
        .fb-body { padding: 16px 18px 18px; }
        .fb-stars { display: flex; gap: 4px; justify-content: center; }
        .fb-star {
          background: none; border: none; cursor: pointer; padding: 2px;
          font-size: 34px; line-height: 1; color: #cbd5e1;
          transition: color 0.12s, transform 0.12s;
        }
        .fb-star svg { width: 34px; height: 34px; display: block; fill: transparent; stroke: #94a3b8; stroke-width: 1.6; stroke-linejoin: round; transition: fill 0.12s, stroke 0.12s; }
        .fb-star.on svg { fill: #f59e0b; stroke: #f59e0b; }
        .fb-star:hover { transform: scale(1.12); }
        .fb-rating-label {
          text-align: center; min-height: 20px; margin: 4px 0 12px;
          font-size: 13px; font-weight: 700; color: #475569;
        }
        .fb-label { display: block; font-size: 13px; font-weight: 700; color: #334155; margin-bottom: 6px; }
        .fb-label span { font-weight: 500; color: #94a3b8; }
        .fb-field { margin-bottom: 11px; }
        .fb-input {
          width: 100%; box-sizing: border-box;
          padding: 9px 12px; border: 1px solid #cbd5e1; border-radius: 10px;
          font-size: 14px; font-family: inherit; color: #0f172a;
        }
        .fb-input:focus { outline: none; border-color: #2563eb; box-shadow: 0 0 0 3px rgba(37,99,235,0.15); }
        .fb-textarea {
          width: 100%; box-sizing: border-box; resize: vertical; min-height: 84px; max-height: 200px;
          padding: 10px 12px; border: 1px solid #cbd5e1; border-radius: 10px;
          font-size: 14px; font-family: inherit; color: #0f172a; line-height: 1.5;
        }
        .fb-textarea:focus { outline: none; border-color: #2563eb; box-shadow: 0 0 0 3px rgba(37,99,235,0.15); }
        .fb-count { text-align: right; font-size: 11px; color: #94a3b8; margin-top: 3px; }
        .fb-submit {
          width: 100%; margin-top: 10px; padding: 11px 16px;
          background: #2563eb; color: #fff; border: none; border-radius: 10px; cursor: pointer;
          font-size: 14px; font-weight: 700; font-family: inherit; transition: background 0.2s;
        }
        .fb-submit:hover:not(:disabled) { background: #1d4ed8; }
        .fb-submit:disabled { background: #94a3b8; cursor: not-allowed; }
        .fb-error {
          margin-top: 10px; padding: 9px 12px; border-radius: 8px;
          background: #fef2f2; border: 1px solid #fca5a5; color: #b91c1c; font-size: 13px;
        }
        .fb-success { text-align: center; padding: 28px 18px 30px; }
        .fb-success .fb-tick {
          width: 52px; height: 52px; margin: 0 auto 12px; border-radius: 50%;
          background: #dcfce7; color: #16a34a; font-size: 26px; font-weight: 800;
          display: flex; align-items: center; justify-content: center;
        }
        .fb-success h4 { margin: 0 0 6px; font-size: 17px; font-weight: 800; color: #0f172a; }
        .fb-success p  { margin: 0; font-size: 14px; color: #64748b; line-height: 1.5; }
        @media (max-width: 480px) {
          .fb-fab   { right: 14px; bottom: 40px; }
          .fb-modal { right: 14px; bottom: 110px; max-width: calc(100vw - 28px); }
        }
        @media (prefers-reduced-motion: reduce) {
          .fb-modal { animation: none; }
          .fb-fab, .fb-star { transition: none; }
        }
      `}</style>

      {open && (
        <div className="fb-modal" role="dialog" aria-label="Rate our services">
          <div className="fb-head">
            <div>
              <h3>Rate Our Services</h3>
              <p>Your opinion helps us serve you better.</p>
            </div>
            <button type="button" className="fb-close" onClick={() => setOpen(false)} aria-label="Close feedback form">&times;</button>
          </div>

          {status === 'success' ? (
            <div className="fb-success" role="status">
              <div className="fb-tick">&#10003;</div>
              <h4>Thank you!</h4>
              <p>Your feedback has been sent to the Slirus team.</p>
            </div>
          ) : (
            <div className="fb-body">
              <div className="fb-stars" role="radiogroup" aria-label="Rating out of 5" onMouseLeave={() => setHover(0)}>
                {[1, 2, 3, 4, 5].map((n) => (
                  <button
                    type="button"
                    key={n}
                    role="radio"
                    aria-checked={rating === n}
                    aria-label={`${RATING_LABELS[n - 1]} (${n} of 5 stars)`}
                    className={`fb-star${n <= shown ? ' on' : ''}`}
                    onMouseEnter={() => setHover(n)}
                    onFocus={() => setHover(n)}
                    onBlur={() => setHover(0)}
                    onClick={() => setRating(n)}
                  >
                    <svg viewBox="0 0 24 24" aria-hidden="true">
                      <path d="M12 2.5l2.95 5.98 6.6.96-4.78 4.66 1.13 6.57L12 17.56l-5.9 3.1 1.13-6.57L2.45 9.44l6.6-.96L12 2.5z" />
                    </svg>
                  </button>
                ))}
              </div>
              <div className="fb-rating-label" aria-live="polite">{shown ? RATING_LABELS[shown - 1] : 'Tap a star to rate'}</div>

              <div className="fb-field">
                <label className="fb-label" htmlFor="fb-name">Full name / Company</label>
                <input id="fb-name" className="fb-input" type="text" autoComplete="name" maxLength={100}
                       placeholder="Required" value={name} onChange={(e) => setName(e.target.value)} />
              </div>
              <div className="fb-field">
                <label className="fb-label" htmlFor="fb-email">Email address</label>
                <input id="fb-email" className="fb-input" type="email" autoComplete="email" maxLength={254}
                       placeholder="Required" value={email} onChange={(e) => setEmail(e.target.value)} />
              </div>
              <div className="fb-field">
                <label className="fb-label" htmlFor="fb-phone">Phone number <span>(optional)</span></label>
                <input id="fb-phone" className="fb-input" type="tel" autoComplete="tel" maxLength={30}
                       placeholder="+256 700 000000" value={phone} onChange={(e) => setPhone(e.target.value)} />
              </div>

              <label className="fb-label" htmlFor="fb-text">Feedback <span>(optional)</span></label>
              <textarea
                id="fb-text"
                className="fb-textarea"
                placeholder="Tell us what you liked or what we can improve..."
                value={feedback}
                maxLength={1000}
                onChange={(e) => setFeedback(e.target.value)}
              />
              <div className="fb-count">{feedback.length}/1000</div>

              {status === 'error' && <div className="fb-error" role="alert">{errorMsg}</div>}

              <button type="button" className="fb-submit" onClick={submit} disabled={!rating || !name.trim() || !email.trim() || status === 'sending'}>
                {status === 'sending' ? 'Sending...' : 'Submit Feedback'}
              </button>
            </div>
          )}
        </div>
      )}

      <button
        type="button"
        className="fb-fab"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-label={open ? 'Close feedback form' : 'Rate our services'}
        title={open ? 'Close' : 'Rate our services'}
      >
        {open ? <span className="fb-fab-x" aria-hidden="true">&times;</span> : <i className="fas fa-star" aria-hidden="true"></i>}
      </button>
    </>
  );
};

const Services = () => {
  return (
    <Layout>
      <Helmet>
        <title>IT &amp; Software Services | Slirus Global Limited</title>
        <meta name="description" content="Explore custom software development, enterprise systems, API integrations, and IT consulting from Slirus." />
        <link rel="canonical" href={`https://slirus.com${window.location.pathname}`} />
      </Helmet>
      <style>{`
        /* ── Hero ── */
        .hero-banner {
          background: linear-gradient(135deg, #0f172a 0%, #1e3a8a 100%);
          padding: 56px 8%;
          color: white;
          text-align: center;
        }
        .hero-banner h1 { font-size: 40px; font-weight: 800; margin-bottom: 14px; }
        .hero-banner p { font-size: 19px; color: #cbd5e1; max-width: 600px; margin: 0 auto; line-height: 1.7; }

        /* ── Core Service ── */
        .core-section {
          padding: 60px 8%;
          background: linear-gradient(160deg, #020617 0%, #1e3a8a 60%, #1e40af 100%);
          color: white;
        }

        .core-badge {
          display: inline-flex; align-items: center; gap: 8px;
          background: rgba(255,255,255,0.12);
          color: #93c5fd;
          font-size: 12px; font-weight: 700;
          text-transform: uppercase; letter-spacing: 0.1em;
          padding: 5px 14px; border-radius: 20px;
          margin-bottom: 20px;
        }

        .core-heading {
          font-size: 40px; font-weight: 800;
          color: white; margin-bottom: 10px; line-height: 1.2;
        }
        .core-heading span { color: #60a5fa; }

        .core-tagline {
          font-size: 17px; color: #93c5fd;
          font-weight: 600; margin-bottom: 16px;
        }

        .core-description {
          font-size: 18px; color: #cbd5e1;
          max-width: 780px; line-height: 1.8; margin-bottom: 32px;
        }

        .core-grid {
          display: grid;
          grid-template-columns: repeat(2, 1fr);
          gap: 22px;
        }

        .core-card {
          background: rgba(255,255,255,0.06);
          border: 1px solid rgba(255,255,255,0.12);
          border-radius: 16px;
          padding: 24px;
          transition: background 0.3s, transform 0.3s;
        }

        .core-card:hover {
          background: rgba(255,255,255,0.10);
          transform: translateY(-4px);
        }

        .core-card-icon {
          width: 48px; height: 48px;
          background: rgba(96,165,250,0.15);
          border-radius: 12px;
          display: flex; align-items: center; justify-content: center;
          margin-bottom: 16px;
        }
        .core-card-icon i { font-size: 20px; color: #60a5fa; }
        .core-card h3 { font-size: 16px; font-weight: 700; color: white; margin-bottom: 8px; }
        .core-card p { font-size: 16px; color: #94a3b8; line-height: 1.7; }

        /* ── Other IT Services ── */
        .other-section {
          padding: 60px 8%;
          background: #f8fafc;
        }

        .section-label {
          text-align: center;
          font-size: 12px; font-weight: 700;
          text-transform: uppercase; letter-spacing: 0.1em;
          color: #64748b; margin-bottom: 10px;
        }

        .section-heading {
          text-align: center;
          font-size: 32px; font-weight: 800;
          color: #0f172a; margin-bottom: 12px;
        }

        .section-sub {
          text-align: center;
          color: #64748b; font-size: 18px;
          max-width: 600px; margin: 0 auto 36px;
          line-height: 1.6;
        }

        .service-block {
          background: white;
          border: 1px solid #e2e8f0;
          border-radius: 20px;
          overflow: hidden;
          box-shadow: 0 2px 12px rgba(0,0,0,0.04);
          margin-bottom: 28px;
        }

        .service-block-header {
          padding: 30px 40px 26px;
          border-bottom: 1px solid #f1f5f9;
          display: flex; gap: 20px; align-items: flex-start;
        }

        .service-block-icon {
          width: 58px; height: 58px;
          border-radius: 14px;
          display: flex; align-items: center; justify-content: center;
          flex-shrink: 0;
        }
        .service-block-icon i { font-size: 24px; }

        .service-block-meta { flex: 1; }

        .service-block-title {
          font-size: 22px; font-weight: 800;
          color: #0f172a; margin-bottom: 6px;
        }

        .service-block-tagline {
          font-size: 14px; color: #64748b;
          font-weight: 600; margin-bottom: 10px;
        }

        .service-block-desc {
          font-size: 16px; color: #475569;
          line-height: 1.8; max-width: 800px;
        }

        .service-block-body {
          padding: 26px 40px;
          display: grid;
          grid-template-columns: repeat(2, 1fr);
          gap: 24px;
        }

        .offering-card {
          display: flex; gap: 14px;
        }

        .offering-icon {
          width: 40px; height: 40px;
          border-radius: 10px;
          display: flex; align-items: center; justify-content: center;
          flex-shrink: 0; margin-top: 2px;
        }
        .offering-icon i { font-size: 16px; }

        .offering-card h4 {
          font-size: 15px; font-weight: 700;
          color: #0f172a; margin-bottom: 5px;
        }
        .offering-card p {
          font-size: 15px; color: #64748b; line-height: 1.65;
        }

        /* ── Business Divisions ── */
        .division-section {
          padding: 60px 8%;
          background: white;
        }
        .division-bullets {
          list-style: none;
          margin: 0;
          padding: 26px 40px;
          display: grid;
          grid-template-columns: repeat(2, 1fr);
          gap: 14px 24px;
        }
        .division-bullets li {
          display: flex; gap: 12px; align-items: flex-start;
          font-size: 16px; color: #475569; line-height: 1.65;
        }
        .division-bullets li i {
          font-size: 17px; margin-top: 4px; flex-shrink: 0;
        }
        @media (max-width: 900px) {
          .division-bullets { grid-template-columns: 1fr; }
        }
        @media (max-width: 768px) {
          .division-section { padding: 40px 5%; }
          .division-bullets { padding: 24px; }
        }

        /* ── CTA ── */
        .services-cta {
          text-align: center;
          padding: 52px 8%;
          background: white;
          border-top: 1px solid #e2e8f0;
        }
        .services-cta h2 { font-size: 30px; font-weight: 800; color: #0f172a; margin-bottom: 12px; }
        .services-cta p { font-size: 18px; color: #64748b; margin-bottom: 28px; max-width: 500px; margin-left: auto; margin-right: auto; }
        .services-cta a {
          display: inline-flex; align-items: center; gap: 8px;
          background: #2563eb; color: white;
          padding: 14px 32px; border-radius: 10px;
          font-size: 15px; font-weight: 700;
          text-decoration: none;
          transition: background 0.2s, transform 0.2s;
        }
        .services-cta a:hover { background: #1d4ed8; transform: translateY(-2px); }

        @media (max-width: 900px) {
          .core-grid { grid-template-columns: 1fr; }
          .service-block-body { grid-template-columns: 1fr; }
          .service-block-header { flex-direction: column; }
          .core-heading { font-size: 28px; }
          .section-heading { font-size: 26px; }
        }

        @media (max-width: 768px) {
          .core-section, .other-section { padding: 40px 5%; }
          .service-block-header { padding: 24px 24px 22px; }
          .service-block-body { padding: 24px; }
          .hero-banner { padding: 40px 5%; }
          .hero-banner h1 { font-size: 28px; }
        }
      `}</style>

      {/* Hero */}
      <div className="hero-banner">
        <div className="container">
          <h1>Our Service Portfolios</h1>
          <p>End-to-end technology solutions, from custom software and IT consulting to network infrastructure and cybersecurity.</p>
        </div>
      </div>

      {/* ── CORE: Custom Software Development ── */}
      <section id="custom-software" className="core-section">
        <div className="container">
          <div className="core-badge">
            <i className="fas fa-star"></i> Core Service
          </div>
          <h2 className="core-heading">
            <span>Custom Software</span> Development
          </h2>
          <p className="core-tagline">{coreService.tagline}</p>
          <p className="core-description">{coreService.description}</p>

          <div className="core-grid">
            {coreService.offerings.map((item, i) => (
              <div className="core-card" key={i}>
                <div className="core-card-icon">
                  <i className={item.icon}></i>
                </div>
                <h3>{item.title}</h3>
                <p>{item.description}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ── OTHER IT SERVICES ── */}
      <section className="other-section">
        <div className="container">
          <p className="section-label">What We Also Do</p>
          <h2 className="section-heading">More IT Services</h2>
          <p className="section-sub">
            Beyond software development, we offer specialized technology services to keep your business secure, connected, and future-ready.
          </p>

          {otherServices.map((service) => (
            <div className="service-block" key={service.id} id={service.id}>
              <div className="service-block-header">
                <div
                  className="service-block-icon"
                  style={{ background: service.lightColor, border: `1px solid ${service.borderColor}` }}
                >
                  <i className={service.icon} style={{ color: service.color }}></i>
                </div>
                <div className="service-block-meta">
                  <div className="service-block-title">{service.title}</div>
                  <div className="service-block-tagline">{service.tagline}</div>
                  <p className="service-block-desc">{service.description}</p>
                </div>
              </div>

              <div className="service-block-body">
                {service.offerings.map((offering, i) => (
                  <div className="offering-card" key={i}>
                    <div
                      className="offering-icon"
                      style={{ background: service.lightColor }}
                    >
                      <i className={offering.icon} style={{ color: service.color }}></i>
                    </div>
                    <div>
                      <h4>{offering.title}</h4>
                      <p>{offering.description}</p>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* CTA */}
      <div className="services-cta">
        <h2>Ready to Work With Us?</h2>
        <p>Get in touch and let's discuss how Slirus can support your goals.</p>
        <a href="/start-project">
          Submit Proposal and Service Request <i className="fas fa-arrow-right"></i>
        </a>
      </div>

      {/* Floating feedback button + modal */}
      <FeedbackWidget />
    </Layout>
  );
};

export default Services;