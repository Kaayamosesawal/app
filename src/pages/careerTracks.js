/**
 * careerTracks.js – single source of truth for all career track data.
 *
 * Fields used by Apply.jsx:   key, type, title, description, tag, color, lightBg,
 *                               division, location, employment, duration,
 *                               rolePlaceholder, coverPlaceholder, extraFields
 *   extraFields item: { key, label, type: 'text'|'select'|'textarea', placeholder?, options?, required? }
 *   Answers are saved on each application as `extras` and `extraAnswers`.
 * Fields added for Career.jsx: icon, location, employment, duration,
 *                               qualifications, experience, responsibilities,
 *                               eligibility, benefits
 * Salary fields (jobs only):   grade (e.g. 'SSD-1'), salary (display text),
 *                               salaryAmount (number, UGX), salaryPeriod, currency.
 *                               `employment` also carries the salary text so it shows on
 *                               the advert card even where only `employment` is rendered.
 *
 * Keep this file in sync with the TRACK_KEYS array in functions/index.js:
 *   const TRACK_KEYS = ['softwareLead', 'softwareJunior', 'itLead', 'itJunior',
 *                     'accountsLead', 'accountsJunior', 'receptionist', 'support',
 *                     'corporateLawyer', 'internship'];
 */


/* ════════════════════════════════════════════════════════════════════════
 * SALARIED POSITIONS
 * Grade codes and monthly salaries (UGX) as approved by management.
 * ════════════════════════════════════════════════════════════════════════ */
const fmtUGX = (n) => `UGX ${n.toLocaleString('en-US')}`;

function makeJob(def) {
  const salaryText = def.salaryAmount ? `${fmtUGX(def.salaryAmount)} / month` : null;
  return {
    type:   'Job',
    tag:    'Job Opening',
    location: 'Lira City, Uganda',
    currency: 'UGX',
    salaryPeriod: 'per month',
    ...def,
    salary: salaryText,
    employment: salaryText ? `${def.employmentType || 'Full-time'} · ${salaryText}` : (def.employmentType || 'Full-time'),
  };
}

const SALARIED_JOBS = [
  /* ─────────────────────────── Slirus Technologies ──────────────────────── */
  {
    key: 'softwareLead', shortTitle: 'Software Lead', grade: 'SSD-1', salaryAmount: 800000,
    title: 'Software Lead Engineer',
    color: '#2E6DA4', lightBg: '#EBF4FF', icon: 'fas fa-code',
    division: 'Slirus Technologies',
    rolePlaceholder: 'e.g. Senior Full-Stack Developer',
    coverPlaceholder: 'Tell us about the systems you have architected or led and the teams you have mentored…',
    extraFields: [
      { key: 'primaryStack', label: 'Main technologies / frameworks', type: 'text', placeholder: 'e.g. React, Node.js, Laravel', required: true },
      { key: 'teamLed', label: 'Largest team you have led', type: 'select', options: ['Never led a team', '1–3 people', '4–8 people', 'More than 8 people'], required: true },
      { key: 'portfolioUrl', label: 'GitHub / portfolio link', type: 'text', placeholder: 'https://github.com/yourname' },
    ],
    description:
      'We are looking for an experienced Software Lead Engineer to own the technical direction of our web and mobile products, lead the development team, and deliver scalable, secure software for clients across Uganda and the region.',
    qualifications: [
      "Bachelor's Degree in Computer Science, Information Technology, or Software Engineering.",
      'Strong command of modern web stacks, databases, REST APIs, and version control.',
      'Relevant certifications or a record of shipped, production-grade systems are an advantage.',
    ],
    experience: [
      'Minimum of 3 years of hands-on software development experience, including leading projects or mentoring developers.',
    ],
    responsibilities: [
      'Lead the design and architecture of web and mobile applications and backend services.',
      'Review code, set engineering standards, and ensure quality, security, and performance.',
      'Break down client requirements into tasks and guide the team to deliver on time.',
      'Mentor junior developers and run knowledge-sharing sessions.',
      'Oversee deployments, testing, and technical documentation.',
      'Work with project managers and clients to scope features and estimate effort.',
      'Troubleshoot complex production issues and drive long-term fixes.',
    ],
  },
  {
    key: 'softwareJunior', shortTitle: 'Software Jr', grade: 'SSD-2', salaryAmount: 630000,
    title: 'Software Junior Officer',
    color: '#3B82F6', lightBg: '#EFF6FF', icon: 'fas fa-laptop-code',
    division: 'Slirus Technologies',
    rolePlaceholder: 'e.g. Junior Web Developer',
    coverPlaceholder: 'Tell us about the apps or projects you have built and the stack you enjoy working with…',
    extraFields: [
      { key: 'primaryStack', label: 'Main technologies / frameworks', type: 'text', placeholder: 'e.g. React, Node.js, PHP', required: true },
      { key: 'portfolioUrl', label: 'GitHub / portfolio link', type: 'text', placeholder: 'https://github.com/yourname' },
    ],
    description:
      'We are hiring a Software Junior Officer to help build, test, and maintain web and mobile applications under the guidance of our Software Lead Engineer, growing into a confident developer on real client projects.',
    qualifications: [
      "Bachelor's Degree or Diploma in Computer Science, Information Technology, or Software Engineering.",
      'Working knowledge of HTML, CSS, JavaScript, and at least one backend language or framework.',
      'Strong project or internship work will be considered.',
    ],
    experience: [
      'Up to 1 year of software development experience; fresh graduates with solid projects are welcome.',
    ],
    responsibilities: [
      'Develop and test features for web and mobile applications under supervision.',
      'Build and consume RESTful APIs and integrate with databases.',
      'Fix bugs, write clean documented code, and follow team coding standards.',
      'Take part in code reviews and learn from senior engineers.',
      'Support deployments and basic system maintenance.',
    ],
  },
  {
    key: 'itLead', shortTitle: 'IT Lead', grade: 'SID-1', salaryAmount: 750000,
    title: 'IT Lead Officer',
    color: '#1E3A8A', lightBg: '#EFF6FF', icon: 'fas fa-shield-alt',
    division: 'Slirus Technologies',
    rolePlaceholder: 'e.g. Systems & Network Administrator',
    coverPlaceholder: 'Tell us about the networks, systems, or security environments you have managed…',
    extraFields: [
      { key: 'certifications', label: 'IT certifications', type: 'text', placeholder: 'e.g. CCNA, Security+, AWS Cloud Practitioner' },
      { key: 'itAreas', label: 'Areas of strength', type: 'text', placeholder: 'e.g. Networking, servers, cloud, cybersecurity', required: true },
    ],
    description:
      'We are looking for an IT Lead Officer to manage our IT infrastructure, networks, cloud environments, and security, and to lead the IT support team in keeping systems reliable and protected for the company and its clients.',
    qualifications: [
      "Bachelor's Degree in Information Technology, Computer Science, Networking, or Information Security.",
      'Solid understanding of networking, Linux/Windows servers, cloud platforms, and cybersecurity basics.',
      'Certifications such as CCNA, CompTIA Security+, AWS, or Azure are an added advantage.',
    ],
    experience: [
      'Minimum of 3 years of experience in IT support, systems administration, networking, or security, including leading or supervising others.',
    ],
    responsibilities: [
      'Plan, deploy, and maintain networks, servers, and cloud infrastructure.',
      'Implement firewalls, access controls, backups, and incident response procedures.',
      'Monitor systems for threats and outages and respond to incidents.',
      'Lead and guide IT Junior Officers and manage the support queue.',
      'Manage hardware, software licences, and IT asset records.',
      'Prepare IT and security reports and advise management on improvements.',
      'Support client infrastructure and systems-integration projects.',
    ],
  },
  {
    key: 'itJunior', shortTitle: 'IT Jr', grade: 'SID-2', salaryAmount: 610000,
    title: 'IT Junior Officer',
    color: '#0369A1', lightBg: '#F0F9FF', icon: 'fas fa-network-wired',
    division: 'Slirus Technologies',
    rolePlaceholder: 'e.g. IT Support Technician',
    coverPlaceholder: 'Tell us about the IT support, networking, or hardware work you have done…',
    extraFields: [
      { key: 'certifications', label: 'IT certifications (if any)', type: 'text', placeholder: 'e.g. CCNA, CompTIA A+' },
      { key: 'itAreas', label: 'Areas you are comfortable with', type: 'text', placeholder: 'e.g. Troubleshooting, networking, Windows, Linux', required: true },
    ],
    description:
      'We are hiring an IT Junior Officer to provide day-to-day IT support, help maintain networks and equipment, and assist the IT Lead Officer in keeping our systems running smoothly and securely.',
    qualifications: [
      "Diploma or Bachelor's Degree in Information Technology, Computer Science, Networking, or a related field.",
      'Good knowledge of computer hardware, operating systems, and basic networking.',
      'Entry-level certifications such as CompTIA A+ or CCNA are an advantage.',
    ],
    experience: [
      'Up to 1 year of IT support experience; fresh graduates with relevant internship or attachment experience are welcome.',
    ],
    responsibilities: [
      'Provide first-line support for hardware, software, and network issues.',
      'Install, configure, and maintain computers, printers, and network equipment.',
      'Set up user accounts, email, and system access under supervision.',
      'Carry out backups and routine system checks.',
      'Log issues and resolutions and escalate complex problems to the IT Lead Officer.',
    ],
  },

  /* ───────────────────────────── Corporate Services ─────────────────────── */
  {
    key: 'accountsLead', shortTitle: 'Accounts Lead', grade: 'SAD-1', salaryAmount: 700000,
    title: 'Lead Accounts Officer',
    color: '#0F766E', lightBg: '#F0FDFA', icon: 'fas fa-calculator',
    division: 'Corporate Services',
    rolePlaceholder: 'e.g. Senior Accountant',
    coverPlaceholder: 'Describe your accounting experience, tax filing exposure (VAT, PAYE, NSSF) and tools you use…',
    extraFields: [
      { key: 'professionalQual', label: 'Professional qualification', type: 'select', options: ['None yet', 'CPA (Uganda)', 'ACCA', 'CIMA', 'Other'] },
      { key: 'accountingSoftware', label: 'Accounting software used', type: 'text', placeholder: 'e.g. QuickBooks, Sage, Tally' },
    ],
    description:
      'We are seeking a Lead Accounts Officer to oversee the financial operations of our growing company, supervise the accounts function, and ensure accurate reporting and full compliance with Ugandan tax regulations.',
    qualifications: [
      "Bachelor's Degree in Accounting, Finance, or Business Administration.",
      'Professional qualifications such as CPA or ACCA are strongly preferred.',
      'Strong knowledge of URA tax requirements and accounting software.',
    ],
    experience: [
      'Minimum of 3 years of accounting or finance experience, including supervising or reviewing the work of others.',
    ],
    responsibilities: [
      'Oversee accounts payable, receivable, and daily financial transactions.',
      'Prepare monthly, quarterly, and annual financial statements and management reports.',
      'Ensure timely filing of tax returns (VAT, PAYE, NSSF) in line with URA regulations.',
      'Lead budgeting, forecasting, and cash flow management.',
      'Review bank reconciliations and supervise the Junior Accounts Officer.',
      'Oversee payroll processing and statutory deductions.',
      'Coordinate internal and external audits.',
    ],
  },
  {
    key: 'accountsJunior', shortTitle: 'Accounts Jr', grade: 'SAD-2', salaryAmount: 550000,
    title: 'Junior Accounts Officer',
    color: '#14B8A6', lightBg: '#F0FDFA', icon: 'fas fa-file-invoice-dollar',
    division: 'Corporate Services',
    rolePlaceholder: 'e.g. Accounts Assistant',
    coverPlaceholder: 'Describe your bookkeeping or accounting experience and the tools you use…',
    extraFields: [
      { key: 'professionalQual', label: 'Professional qualification', type: 'select', options: ['None yet', 'CPA (Uganda) – in progress', 'CPA (Uganda)', 'ACCA – in progress', 'ACCA', 'Other'] },
      { key: 'accountingSoftware', label: 'Accounting software used', type: 'text', placeholder: 'e.g. QuickBooks, Sage, Excel' },
    ],
    description:
      'We are hiring a Junior Accounts Officer to support daily bookkeeping, record transactions accurately, and assist the Lead Accounts Officer with reporting and tax compliance.',
    qualifications: [
      "Diploma or Bachelor's Degree in Accounting, Finance, or Business Administration.",
      'Good working knowledge of Excel and basic accounting software.',
      'CPA or ACCA studies in progress are an advantage.',
    ],
    experience: [
      'Up to 1 year of bookkeeping or accounting experience; fresh graduates with relevant internships are welcome.',
    ],
    responsibilities: [
      'Record daily financial transactions and maintain accurate ledgers.',
      'Process invoices, receipts, and payment vouchers.',
      'Prepare bank reconciliations for review.',
      'Support preparation of VAT, PAYE, and NSSF returns.',
      'File and organise financial documents and records.',
      'Assist during audits and month-end closing.',
    ],
  },
  {
    key: 'receptionist', shortTitle: 'Receptionist', grade: 'SSO-1', salaryAmount: 550000,
    title: 'Receptionist',
    color: '#BE185D', lightBg: '#FDF2F8', icon: 'fas fa-concierge-bell',
    division: 'Corporate Services',
    rolePlaceholder: 'e.g. Front Desk Officer',
    coverPlaceholder: 'Tell us about your front-office experience and how you welcome and assist visitors…',
    extraFields: [
      { key: 'typingSpeed', label: 'Typing speed (words per minute)', type: 'text', placeholder: 'e.g. 45 WPM' },
      { key: 'msOffice', label: 'Microsoft Office proficiency', type: 'select', options: ['Basic', 'Intermediate', 'Advanced'], required: true },
    ],
    description:
      'We are looking for a polished and organised Receptionist to be the first point of contact for our clients and visitors, manage calls and correspondence, and keep the front office running smoothly.',
    qualifications: [
      'Diploma or Bachelor’s Degree in Secretarial Studies, Office Administration, Business Administration, or a related field.',
      'Proficiency in Microsoft Office (Word, Excel, Outlook).',
      'Excellent verbal and written communication skills in English.',
    ],
    experience: [
      'Minimum of 1 year in a reception, secretarial, or front-office role; fresh graduates with relevant internships may be considered.',
    ],
    responsibilities: [
      'Welcome visitors and clients professionally and direct them appropriately.',
      'Answer, screen, and route phone calls and emails.',
      'Manage appointments, meeting rooms, and visitor records.',
      'Receive and dispatch mail, parcels, and documents.',
      'Prepare, format, and file letters and routine documents.',
      'Monitor office supplies and support day-to-day office operations.',
    ],
  },
  {
    key: 'support', shortTitle: 'Support', grade: 'SSE-1', salaryAmount: 300000,
    title: 'Support Officer',
    color: '#0EA5E9', lightBg: '#F0F9FF', icon: 'fas fa-headset',
    division: 'Corporate Services',
    rolePlaceholder: 'e.g. Customer Care Agent',
    coverPlaceholder: 'Describe a time you turned a difficult situation into a positive one…',
    extraFields: [
      { key: 'languages', label: 'Languages spoken', type: 'text', placeholder: 'e.g. English, Luganda, Lango', required: true },
      { key: 'shift', label: 'Available for shift work / weekends?', type: 'select', options: ['Yes', 'No'], required: true },
    ],
    description:
      'We are seeking a friendly and dependable Support Officer to assist our clients and staff, handle inquiries, and provide general office and customer support across the company.',
    qualifications: [
      'Certificate, Diploma, or Degree in Business Administration, Communications, Information Technology, or a related field.',
      'Good communication skills in English; knowledge of local languages is an advantage.',
      'Basic computer skills.',
    ],
    experience: [
      'No prior experience required; experience in customer service or office support is an added advantage.',
    ],
    responsibilities: [
      'Respond to customer inquiries by phone, email, and in person.',
      'Record customer requests and follow up until they are resolved.',
      'Provide general office and administrative support to departments.',
      'Run errands and assist with deliveries and basic logistics when required.',
      'Escalate issues to the right department when needed.',
    ],
  },

  /* ──────────────────────────── Legal (Part-time) ───────────────────────── */
  {
    key: 'corporateLawyer', shortTitle: 'Lawyer', employmentType: 'Part-time',
    title: 'Corporate Lawyer (Part-time)',
    color: '#7C3AED', lightBg: '#F5F3FF', icon: 'fas fa-balance-scale',
    division: 'Corporate Services',
    rolePlaceholder: 'e.g. Corporate Advocate',
    coverPlaceholder: 'Tell us about your corporate and commercial legal experience and the matters you have handled…',
    extraFields: [
      { key: 'practisingCert', label: 'Valid practising certificate?', type: 'select', options: ['Yes', 'No', 'In process'], required: true },
      { key: 'practiceAreas', label: 'Areas of practice', type: 'text', placeholder: 'e.g. Contracts, company law, employment, IP', required: true },
      { key: 'availability', label: 'Days / hours you can offer each week', type: 'text', placeholder: 'e.g. Tuesdays and Thursdays, or 15 hours a week', required: true },
    ],
    description:
      'We are looking for a Corporate Lawyer on a part-time basis to advise Slirus Global Limited on contracts, compliance, and day-to-day legal matters across our technology, financial services, and trade operations.',
    qualifications: [
      'Bachelor of Laws (LLB) and a Post-Graduate Diploma in Legal Practice from the Law Development Centre.',
      'Admitted advocate of the High Court of Uganda with a valid practising certificate.',
      'Strong knowledge of company, contract, employment, and commercial law.',
    ],
    experience: [
      'Minimum of 3 years of post-admission experience in corporate or commercial law, in private practice or in-house.',
    ],
    responsibilities: [
      'Draft, review, and negotiate client contracts, service level agreements, and employment contracts.',
      'Advise management on legal risks, regulatory compliance, and corporate governance.',
      'Handle company registration, licensing, and filings with relevant authorities.',
      'Advise on intellectual property, data protection, and software licensing matters.',
      'Support dispute resolution and represent the company where required.',
      'Maintain a register of company legal documents and key contract dates.',
    ],
  },
].map(makeJob);


/* ════════════════════════════════════════════════════════════════════════
 * LEARNING-BASED INTERNSHIP  (one programme, IT + Accounts/Finance)
 * Open to any qualifying academic programme matching the company's IT-related
 * and Accounts / Finance departments.
 * ════════════════════════════════════════════════════════════════════════ */
const INTERNSHIP = {
  key:        'internship',
  shortTitle: 'Internship',
  type:       'Internship',
  title:      'Learning-Based Internship Programme',
  tag:        'Learning-Based Internship',
  color:      '#B45309',
  lightBg:    '#FFFBEB',
  icon:       'fas fa-user-graduate',
  division:   'Internship Programme',
  location:   'Lira City, Uganda',
  employment: 'Learning-Based Internship (non-salaried)',
  duration:   '10 Weeks',
  coversTracks: ['softwareLead', 'softwareJunior', 'itLead', 'itJunior', 'accountsLead', 'accountsJunior'],
  description:
    'Learn by doing in our IT and Accounts / Finance departments. Students and recent graduates from any qualifying academic programme in these fields get hands-on experience on real company and client work, guided by experienced professionals.',
  rolePlaceholder:  'e.g. IT Support Intern / Accounts Intern',
  coverPlaceholder: 'Tell us what you want to learn in the 10 weeks and any projects or experience you have…',
  extraFields: [
    { key: 'studyStatus',  label: 'Current status', type: 'select', options: ['Currently enrolled', 'Recent graduate'], required: true },
    { key: 'institution',  label: 'Institution', type: 'text', placeholder: 'e.g. Lira University', required: true },
    { key: 'programme',    label: 'Programme / course of study', type: 'text', placeholder: 'e.g. BSc Computer Science, Diploma in Accounting', required: true },
    { key: 'focusArea',    label: 'Area you want to learn in', type: 'select',
      options: ['Software Development', 'IT Support & Networking', 'Cybersecurity & Cloud', 'Accounts & Finance'], required: true },
    { key: 'portfolioUrl', label: 'Portfolio / project link (optional)', type: 'text', placeholder: 'https://' },
  ],
  eligibility: [
    'Studying or graduated (within the last 2 years) in any programme relevant to our IT-related or Accounts / Finance departments, for example Computer Science, Information Technology, Information Systems, Software Engineering, Networking, Cybersecurity, Accounting, Finance, Banking, or Business Administration.',
    'Currently enrolled at, or a recent graduate of, a university, college, or vocational institute.',
    'Genuine interest in learning, with a good academic or practical-training record.',
    'Good communication skills, a positive attitude, and willingness to take guidance and feedback.',
    'Available for the full 10-week programme (full-time, or an agreed schedule around studies).',
    'An introduction or placement letter from the institution, where required for academic credit.',
  ],
  responsibilities: [
    'Shadow and support experienced staff in day-to-day departmental work.',
    'IT: assist with developing and testing applications, IT support, networks, and basic security checks.',
    'Accounts / Finance: assist with bookkeeping, reconciliations, and tax filing support.',
    'Complete assigned learning tasks and small projects under supervision.',
    'Keep a weekly logbook of activities, lessons learned, and progress.',
    'Attend team meetings, training sessions, and knowledge-sharing sessions.',
    'Follow company policies, confidentiality rules, and professional conduct.',
    'Present a short end-of-internship report or presentation on what was learned.',
  ],
  benefits: [
    'Structured on-the-job training and one-on-one mentorship from experienced professionals.',
    'Hands-on exposure to real company and client work in your chosen department.',
    'Certificate of completion at the end of the programme.',
    'Logbook and assessment sign-off to meet your institution’s internship requirements.',
    'Recommendation letter for interns who perform well.',
    'Priority consideration when full-time vacancies open.',
    'Transport / lunch support or a performance-based allowance may be offered at the company’s discretion.',
  ],
};
INTERNSHIP.compensation = INTERNSHIP.benefits;   // Apply.jsx reads `compensation`; Career.jsx reads `benefits`

export const CAREER_TRACKS = [
  ...SALARIED_JOBS,
  INTERNSHIP,
];

/**
 * Business divisions – controls grouping on the Apply page (in this order).
 * A track's `division` must match one of these names.
 */
export const DIVISIONS = [
  { name: 'Slirus Technologies',  blurb: 'Software, IT, networks, cloud and cybersecurity.' },
  { name: 'Corporate Services',   blurb: 'Finance, legal, administration and customer care across the group.' },
  { name: 'Internship Programme', blurb: 'Learning-based placements across our IT and Accounts / Finance departments.' },
];