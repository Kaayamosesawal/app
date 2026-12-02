import React from 'react';
import { Helmet } from 'react-helmet-async';
import Layout from '../components/Layout';

const values = [
  { icon: 'fas fa-lightbulb', title: 'Innovation', desc: 'We embrace emerging technologies and engineering creativity to solve real technology problems for real organizations.' },
  { icon: 'fas fa-handshake', title: 'Integrity', desc: 'We operate with full transparency and hold ourselves accountable to every client and partner.' },
  { icon: 'fas fa-trophy', title: 'Excellence', desc: 'We set a high bar for every project we touch from code quality to client communication.' },
  { icon: 'fas fa-globe-africa', title: 'Local Impact', desc: 'Everything we build is designed to create lasting, measurable value across Uganda.' },
];

const pillars = [
  {
    icon: 'fas fa-laptop-code',
    name: 'Software Hub',
    tagline: 'Custom software & applications',
    mandate: 'Designs, builds, and maintains affordable, reliable, cutting-edge software that helps businesses succeed in an increasingly competitive landscape.',
    capabilities: ['Web & mobile application development', 'Enterprise systems & API integration', 'Post-deployment maintenance'],
    serves: 'Businesses and institutions across Uganda',
  },
  {
    icon: 'fas fa-network-wired',
    name: 'Infrastructure Hub',
    tagline: 'Networks, servers & support',
    mandate: 'Designs, deploys, and manages secure network and server infrastructure, with proactive monitoring and responsive IT support.',
    capabilities: ['Network design & structured cabling', 'Server setup & virtualization', 'Monitoring & IT support'],
    serves: 'Businesses, offices and campuses',
  },
  {
    icon: 'fas fa-shield-alt',
    name: 'Security & Consulting Hub',
    tagline: 'Cybersecurity & IT advisory',
    mandate: 'Protects digital assets through security audits, data protection, and incident response, and guides organizations through IT strategy and digital transformation.',
    capabilities: ['Cybersecurity & data protection', 'IT audits & consultancy', 'Cloud migration & IT training'],
    serves: 'Organizations of every size that run on technology',
  },
];

const matrixRows = [
  { key: 'mandate', label: 'Mandate', icon: 'fas fa-bullseye' },
  { key: 'capabilities', label: 'Core Capabilities', icon: 'fas fa-cubes' },
  { key: 'serves', label: 'Who It Serves', icon: 'fas fa-users' },
];

const backbone = [
  { icon: 'fas fa-balance-scale', title: 'Governance & Strategy', desc: 'Technology roadmap oversight and alignment across every hub.' },
  { icon: 'fas fa-lock', title: 'Security & Compliance', desc: 'Secure-by-design practices and compliance with Uganda\'s data protection law.' },
  { icon: 'fas fa-code-branch', title: 'Engineering & Delivery', desc: 'Shared engineering standards, quality assurance and dependable project delivery.' },
];

const whyUs = [
  { icon: 'fas fa-map-marker-alt', title: 'Uganda-Based Team', desc: 'We understand the local market, infrastructure, and business environment better than anyone because we operate here every day.' },
  { icon: 'fas fa-dollar-sign', title: 'Affordable Quality', desc: 'Enterprise-grade solutions at prices that make sense for growing businesses and institutions across Uganda.' },
  { icon: 'fas fa-cogs', title: 'Tailored Solutions', desc: 'No templates. Every product and service we deliver is built around your specific needs, goals, and constraints.' },
  { icon: 'fas fa-headset', title: '24/7 Support', desc: 'Our team is always reachable. We provide ongoing support and maintenance long after a project goes live.' },
  { icon: 'fas fa-shield-alt', title: 'Trusted & Reliable', desc: 'We meet deadlines, communicate clearly, and deliver what we promise every single time.' },
  { icon: 'fas fa-layer-group', title: 'Full-Stack IT Expertise', desc: 'From software engineering to networks and cybersecurity, one team covers your entire technology stack.' },
];

const About = () => {
  return (
    <>
<Helmet>
  <title>About Us | Slirus Global Limited</title>
  <meta name="description" content="Learn about Slirus Global Limited, our mission, and how we build scalable technology solutions in Uganda." />
  <link rel="canonical" href={`https://slirus.com${window.location.pathname}`} />
</Helmet>

    <Layout>
      <style>{`
        /* ── Hero ── */
        .about-hero {
          background: linear-gradient(135deg, #020617 0%, #1e3a8a 60%, #2563eb 100%);
          padding: 64px 8% 52px;
          color: white;
          position: relative; overflow: hidden;
        }
        .about-hero::after {
          content: '';
          position: absolute; top: -60px; right: -60px;
          width: 400px; height: 400px;
          background: radial-gradient(circle, rgba(96,165,250,0.12) 0%, transparent 70%);
          pointer-events: none;
        }
        .about-hero-inner { max-width: 680px; position: relative; z-index: 1; }
        .about-eyebrow {
          display: inline-flex; align-items: center; gap: 8px;
          background: rgba(255,255,255,0.1);
          border: 1px solid rgba(255,255,255,0.2);
          color: #93c5fd;
          font-size: 11px; font-weight: 700;
          text-transform: uppercase; letter-spacing: 0.1em;
          padding: 5px 14px; border-radius: 20px;
          margin-bottom: 18px;
        }
        .about-hero h1 {
          font-size: clamp(34px, 5vw, 54px);
          font-weight: 800; line-height: 1.15;
          color: white; margin-bottom: 14px;
        }
        .about-hero h1 span {
          background: linear-gradient(90deg, #60a5fa, #a78bfa);
          -webkit-background-clip: text;
          -webkit-text-fill-color: transparent;
        }
        .about-hero p {
          font-size: 19px; color: #cbd5e1;
          line-height: 1.75; max-width: 560px;
        }

        /* ── Section Shell ── */
        .about-section { 
          padding: 60px 8%; 
          display: block;
          width: 100%;
        }
        .about-section.alt { 
          background: #f8fafc; 
        }
        .about-eyebrow-small {
          font-size: 11px; 
          font-weight: 700;
          text-transform: uppercase; 
          letter-spacing: 0.12em;
          color: #2563eb; 
          margin-bottom: 10px;
        }
        .about-h2 {
          font-size: clamp(24px, 3vw, 34px);
          font-weight: 800; color: #0f172a;
          margin-bottom: 14px; line-height: 1.2;
        }

        /* ── Profile Layout ── */
        .profile-layout {
          display: grid;
          grid-template-columns: 1fr 1fr;
          gap: 40px; align-items: start;
        }
        .profile-text p {
          font-size: 18px; color: #475569;
          line-height: 1.75; margin-bottom: 16px;
        }
        .vm-stack { display: flex; flex-direction: column; gap: 16px; }
        .vm-card {
          background: white;
          border: 1px solid #e2e8f0;
          border-radius: 16px; padding: 24px;
          position: relative; overflow: hidden;
        }
        .vm-card::before {
          content: '';
          position: absolute; top: 0; left: 0;
          width: 4px; height: 100%;
          background: #2563eb;
          border-radius: 4px 0 0 4px;
        }
        .vm-card-icon {
          width: 44px; height: 44px;
          background: #eff6ff; border-radius: 10px;
          display: flex; align-items: center; justify-content: center;
          margin-bottom: 12px;
        }
        .vm-card-icon i { color: #2563eb; font-size: 18px; }
        .vm-card h3 { font-size: 17px; font-weight: 700; color: #0f172a; margin-bottom: 8px; }
        .vm-card p { font-size: 16px; color: #64748b; line-height: 1.7; }

        /* ── Values & Why Choose Us Grids ── */
        .values-grid {
          display: grid;
          grid-template-columns: repeat(4, 1fr);
          gap: 20px;
        }
        .why-us-grid {
          display: grid;
          grid-template-columns: repeat(3, 1fr);
          gap: 20px;
        }
        .value-card {
          background: white;
          border: 1px solid #e2e8f0;
          border-radius: 16px; padding: 24px 20px;
          text-align: center;
          transition: transform 0.3s, box-shadow 0.3s;
        }
        .value-card:hover {
          transform: translateY(-5px);
          box-shadow: 0 10px 30px rgba(37,99,235,0.08);
        }
        .value-icon {
          width: 56px; height: 56px;
          background: #eff6ff; border-radius: 14px;
          display: flex; align-items: center; justify-content: center;
          margin: 0 auto 14px;
        }
        .value-icon i { font-size: 22px; color: #2563eb; }
        .value-card h3 { font-size: 16px; font-weight: 700; color: #0f172a; margin-bottom: 8px; }
        .value-card p { font-size: 15.5px; color: #64748b; line-height: 1.65; }

        /* ── Operational Pillars ── */
        .pillars-head { text-align: center; max-width: 640px; margin: 0 auto 32px; }
        .pillars-head .about-h2 { margin-bottom: 12px; }
        .pillars-sub { font-size: 18px; color: #475569; line-height: 1.7; }

        .pillar-matrix {
          display: grid;
          grid-template-columns: 150px repeat(3, 1fr);
          background: white;
          border: 1px solid #e2e8f0;
          border-radius: 20px;
          overflow: hidden;
        }
        .pm-corner { background: #f8fafc; border-bottom: 1px solid #e2e8f0; }
        .pm-col-head {
          padding: 22px 22px 18px;
          background: linear-gradient(135deg, #0f172a, #1e3a8a);
          color: white;
          border-left: 1px solid rgba(255,255,255,0.08);
        }
        .pm-col-icon {
          width: 44px; height: 44px; border-radius: 12px;
          background: rgba(255,255,255,0.12);
          display: flex; align-items: center; justify-content: center;
          margin-bottom: 14px;
        }
        .pm-col-icon i { color: #93c5fd; font-size: 18px; }
        .pm-col-head h3 { font-size: 17px; font-weight: 800; color: white; margin-bottom: 4px; }
        .pm-col-head span { font-size: 12.5px; color: #93c5fd; font-weight: 600; }

        .pm-row-label {
          padding: 20px;
          background: #f8fafc;
          border-top: 1px solid #e2e8f0;
          font-size: 11px; font-weight: 700;
          text-transform: uppercase; letter-spacing: 0.1em;
          color: #2563eb;
          display: flex; align-items: flex-start; gap: 8px;
        }
        .pm-row-label i { font-size: 12px; margin-top: 1px; }
        .pm-cell {
          padding: 20px 22px;
          border-top: 1px solid #e2e8f0;
          border-left: 1px solid #e2e8f0;
          font-size: 16px; color: #475569; line-height: 1.65;
        }
        .pm-cell::before {
          content: attr(data-label);
          display: none;
          font-size: 10.5px; font-weight: 700;
          text-transform: uppercase; letter-spacing: 0.1em;
          color: #2563eb; margin-bottom: 8px;
        }
        .pm-list { list-style: none; padding: 0; margin: 0; display: flex; flex-direction: column; gap: 8px; }
        .pm-list li { display: flex; gap: 10px; align-items: flex-start; color: #334155; font-weight: 500; }
        .pm-list li i { color: #2563eb; font-size: 11px; margin-top: 6px; flex-shrink: 0; }

        .backbone {
          margin-top: 20px;
          background: #0f172a;
          border-radius: 20px;
          padding: 26px 28px;
          color: white;
        }
        .backbone-title {
          font-size: 11px; font-weight: 700; letter-spacing: 0.12em;
          text-transform: uppercase; color: #93c5fd; margin-bottom: 6px;
        }
        .backbone h3 { font-size: 19px; font-weight: 800; color: white; margin-bottom: 16px; }
        .backbone-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 16px; }
        .backbone-item {
          display: flex; gap: 14px; align-items: flex-start;
          background: rgba(255,255,255,0.05);
          border: 1px solid rgba(255,255,255,0.1);
          border-radius: 14px; padding: 18px;
        }
        .backbone-item i { color: #60a5fa; font-size: 18px; margin-top: 2px; }
        .backbone-item h4 { font-size: 15.5px; font-weight: 700; color: white; margin-bottom: 4px; }
        .backbone-item p { font-size: 14.5px; color: #94a3b8; line-height: 1.6; }

        /* ── CTA ── */
        .about-cta {
          background: linear-gradient(135deg, #020617, #1e3a8a);
          padding: 56px 8%; text-align: center; color: white;
        }
        .about-cta h2 {
          font-size: clamp(24px, 3vw, 36px);
          color: #ffffff !important;
          font-weight: 800; margin-bottom: 10px;
        }
        .about-cta p {
          font-size: 18px; color: white;
          max-width: 500px; margin: 0 auto 24px; line-height: 1.7;
        }
        .about-cta-btns { display: flex; justify-content: center; gap: 14px; flex-wrap: wrap; }
        .about-cta-btns a {
          display: inline-flex; align-items: center; gap: 8px;
          padding: 14px 28px; border-radius: 10px;
          font-size: 15px; font-weight: 700;
          text-decoration: none;
          transition: transform 0.2s, box-shadow 0.2s;
        }
        .about-cta-btns a:hover { transform: translateY(-2px); }
        .btn-white { background: white; color: #1e40af; }
        .btn-white:hover { box-shadow: 0 8px 24px rgba(0,0,0,0.25); }
        .btn-outline-white {
          background: transparent;
          border: 1px solid rgba(255,255,255,0.3);
          color: white;
        }
        .btn-outline-white:hover { background: rgba(255,255,255,0.1); }

        /* ── Responsive Overrides ── */
        @media screen and (max-width: 1024px) {
          .why-us-grid {
            grid-template-columns: repeat(2, 1fr);
          }
        }

        @media screen and (max-width: 768px) {
          .about-hero { 
            padding: 48px 5% 40px !important; 
          }
          .about-section { 
            padding: 40px 5% !important; 
          }
          .profile-layout {
            grid-template-columns: 1fr !important; /* Stacks vision/mission cards underneath text */
            gap: 40px;
          }
          .values-grid { 
            grid-template-columns: 1fr 1fr !important; 
            gap: 20px;
          }
          .why-us-grid {
            grid-template-columns: 1fr 1fr !important;
          }
          .pillar-matrix { grid-template-columns: 1fr !important; }
          .pm-corner, .pm-row-label { display: none !important; }
          .pm-col-head { border-left: none; border-top: 1px solid rgba(255,255,255,0.1); }
          .pm-cell { border-left: none; padding: 20px 24px; }
          .pm-cell::before { display: block; }
          .backbone-grid { grid-template-columns: 1fr !important; }
          .backbone { padding: 24px 20px; }
          .about-cta { 
            padding: 40px 5% !important; 
          }
          
          .get-in-touch {
            padding: 36px 5% !important;
          }
          .get-in-touch-grid,
          .pp-contact-grid-inner {
            grid-template-columns: 1fr !important; 
            gap: 16px;
          }
        }

        @media screen and (max-width: 480px) {
          .about-section { 
            padding: 32px 5% !important; 
          }
          .about-hero {
            padding: 40px 5% 32px !important;
          }
          .about-eyebrow-small {
            font-size: 10px !important; 
            letter-spacing: 0.1em !important;
            margin-bottom: 8px !important;
          }
          .values-grid,
          .why-us-grid { 
            grid-template-columns: 1fr !important; 
          }
          .about-cta {
            padding: 32px 5% !important;
          }

          .get-in-touch {
            padding: 36px 5% !important;
          }
          .get-in-touch h2,
          .pp-contact-card h3 {
            font-size: 20px !important; 
            line-height: 1.3 !important;
          }
          .get-in-touch-box,
          .pp-contact-item-box,
          .pp-contact-item {
            padding: 14px !important;
            flex-direction: column !important; 
            align-items: flex-start !important;
            gap: 8px !important;
          }
        }
      `}</style>

      {/* ── Hero ── */}
      <div className="about-hero">
        <div className="about-hero-inner">
          <div className="about-eyebrow">
            <i className="fas fa-building"></i> Uganda
          </div>
          <h1>We are <span>Slirus</span> Global</h1>
          <p>
            A technology company driving Uganda's digital transformation through custom software, IT consulting, network infrastructure, and cybersecurity, built on fresh thinking and professional execution.
          </p>
        </div>
      </div>

      {/* ── Corporate Profile ── */}
      <section className="about-section">
        <div className="profile-layout">
          <div className="profile-text">
            <p className="about-eyebrow-small">Our Profile</p>
            <h2 className="about-h2">Built to power Uganda's next economy</h2>
            <p>
              Slirus Global Limited is a dynamic technology-led company specializing in modern, high-performing digital solutions that empower businesses to succeed in an increasingly competitive landscape.
            </p>
            <p>
              Founded with a clear mission to deliver affordable, reliable, and cutting-edge technology without compromising on quality we combine technical expertise with fresh perspectives to understand each client's unique needs and transform them into scalable digital realities.
            </p>
            <p>
              From custom software development to network infrastructure and cybersecurity, Slirus builds the critical technology frameworks that empower businesses and institutions across Uganda.
            </p>
          </div>

          <div className="vm-stack">
            <div className="vm-card">
              <div className="vm-card-icon"><i className="fas fa-eye"></i></div>
              <h3>Our Vision</h3>
              <p>To be a leading Ugandan technology company, recognized across Africa and beyond, where innovation, engineering excellence, and security come together to build a more prosperous and connected Uganda.</p>
            </div>
            <div className="vm-card">
              <div className="vm-card-icon"><i className="fas fa-bullseye"></i></div>
              <h3>Our Mission</h3>
              <p>To harness technology and transform organizations by delivering software, infrastructure, and security solutions that are affordable, reliable, and built on fresh thinking and professional execution.</p>
            </div>
          </div>
        </div>
      </section>

      {/* ── Values ── */}
      <section className="about-section alt">
        <p className="about-eyebrow-small" style={{ textAlign: 'center' }}>What Drives Us</p>
        <h2 className="about-h2" style={{ textAlign: 'center', marginBottom: 28 }}>Our Core Values</h2>
        <div className="values-grid">
          {values.map((v, i) => (
            <div className="value-card" key={i}>
              <div className="value-icon"><i className={v.icon}></i></div>
              <h3>{v.title}</h3>
              <p>{v.desc}</p>
            </div>
          ))}
        </div>
      </section>

      {/* ── Why Choose Us ── */}
      <section className="about-section">
        <p className="about-eyebrow-small" style={{ textAlign: 'center' }}>Why Choose Us</p>
        <h2 className="about-h2" style={{ textAlign: 'center', marginBottom: 10 }}>What makes Slirus different</h2>
        <p style={{ textAlign: 'center', fontSize: '18px', color: '#475569', lineHeight: '1.7', maxWidth: '600px', margin: '0 auto 28px' }}>
          We don't just deliver projects we build long-term partnerships rooted in trust, quality, and real results.
        </p>
        <div className="why-us-grid">
          {whyUs.map((item, i) => (
            <div className="value-card" key={i}>
              <div className="value-icon"><i className={item.icon}></i></div>
              <h3>{item.title}</h3>
              <p>{item.desc}</p>
            </div>
          ))}
        </div>
      </section>

      {/* ── Operational Pillars ── */}
      <section className="about-section alt">
        <div className="pillars-head">
          <p className="about-eyebrow-small">How We Operate</p>
          <h2 className="about-h2">The Pillars of Slirus</h2>
          <p className="pillars-sub">
            Dedicated technology hubs working together to power Uganda's digital economy.
          </p>
        </div>

        <div className="pillar-matrix" role="table" aria-label="Slirus operational pillars">
          <div className="pm-corner"></div>
          {pillars.map((p, i) => (
            <div className="pm-col-head" key={i}>
              <div className="pm-col-icon"><i className={p.icon}></i></div>
              <h3>{p.name}</h3>
              <span>{p.tagline}</span>
            </div>
          ))}

          {matrixRows.map((row) => (
            <React.Fragment key={row.key}>
              <div className="pm-row-label">
                <i className={row.icon}></i> {row.label}
              </div>
              {pillars.map((p, i) => (
                <div className="pm-cell" data-label={row.label} key={i}>
                  {row.key === 'capabilities' ? (
                    <ul className="pm-list">
                      {p.capabilities.map((c, j) => (
                        <li key={j}><i className="fas fa-circle"></i>{c}</li>
                      ))}
                    </ul>
                  ) : (
                    p[row.key]
                  )}
                </div>
              ))}
            </React.Fragment>
          ))}
        </div>

        <div className="backbone">
          <p className="backbone-title">One Ecosystem</p>
          <h3>Shared corporate backbone connecting every hub</h3>
          <div className="backbone-grid">
            {backbone.map((b, i) => (
              <div className="backbone-item" key={i}>
                <i className={b.icon}></i>
                <div>
                  <h4>{b.title}</h4>
                  <p>{b.desc}</p>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ── CTA ── */}
      <div className="about-cta">
        <h2>Slirus Global Inbound</h2>
        <p>Connect with Slirus Global on LinkedIn and GitHub to explore partnerships, collaborations, and opportunities across software development, IT consulting, infrastructure, and cybersecurity.</p>
        <div className="about-cta-btns">
          {/* TODO: replace "#" with the LinkedIn link */}
          <a href="https://www.linkedin.com/in/slirus-global-limited-216a17449/" className="btn-white" aria-label="LinkedIn" target="_blank" rel="noopener noreferrer">
            <i className="fab fa-linkedin-in" style={{ fontSize: 22 }}></i>
          </a>
          {/* TODO: replace "#" with the GitHub link */}
          <a href="https://github.com/slirus-global/" className="btn-outline-white" aria-label="GitHub" target="_blank" rel="noopener noreferrer">
            <i className="fab fa-github" style={{ fontSize: 22 }}></i>
          </a>
        </div>
      </div>

    </Layout>
    </>
  );
};

export default About;