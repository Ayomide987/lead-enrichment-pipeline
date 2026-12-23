'use strict';
/* Lead Enrichment Pipeline — shared core (browser + Node).
   All data is fictional/synthetic. Mock providers only: no scraping,
   no real people, no real email addresses (example domains only). */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.LeadPipeline = factory();
})(typeof self !== 'undefined' ? self : this, function () {

  // ---------- utilities ----------
  function hashCode(str) { // FNV-1a, deterministic
    let h = 0x811c9dc5;
    for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193); }
    return h >>> 0;
  }
  const PERSONAL_DOMAINS = ['gmail.com','yahoo.com','hotmail.com','outlook.com','icloud.com','proton.me'];
  const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

  function parseCSV(text) {
    const rows = []; let row = [], field = '', inQ = false;
    const s = String(text).replace(/\r\n/g, '\n').replace(/\r/g, '\n');
    for (let i = 0; i < s.length; i++) {
      const c = s[i];
      if (inQ) {
        if (c === '"') { if (s[i + 1] === '"') { field += '"'; i++; } else inQ = false; }
        else field += c;
      } else if (c === '"') inQ = true;
      else if (c === ',') { row.push(field); field = ''; }
      else if (c === '\n') { row.push(field); field = ''; if (row.some(v => v.trim() !== '')) rows.push(row); row = []; }
      else field += c;
    }
    row.push(field);
    if (row.some(v => v.trim() !== '')) rows.push(row);
    if (!rows.length) return [];
    const headers = rows[0].map(h => h.trim().toLowerCase().replace(/\s+/g, '_'));
    return rows.slice(1).map(r => {
      const o = {}; headers.forEach((h, i) => { o[h] = (r[i] || '').trim(); }); return o;
    });
  }

  function toCSV(rows, columns) {
    const esc = v => {
      const s = v === null || v === undefined ? '' : String(v);
      return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
    };
    return [columns.join(',')].concat(rows.map(r => columns.map(c => esc(r[c])).join(','))).join('\n') + '\n';
  }

  function normalizeCompany(name) {
    return String(name || '').toLowerCase()
      .replace(/&/g, ' and ')
      .replace(/[^a-z0-9 ]/g, ' ')
      .replace(/\b(ltd|limited|inc|llc|plc|gmbh|bv|sa|company|co|group|holdings|the)\b/g, ' ')
      .replace(/\s+/g, ' ').trim();
  }
  function levenshtein(a, b) {
    const m = a.length, n = b.length;
    const d = Array.from({ length: m + 1 }, (_, i) => [i].concat(new Array(n).fill(0)));
    for (let j = 0; j <= n; j++) d[0][j] = j;
    for (let i = 1; i <= m; i++) for (let j = 1; j <= n; j++)
      d[i][j] = Math.min(d[i-1][j] + 1, d[i][j-1] + 1, d[i-1][j-1] + (a[i-1] === b[j-1] ? 0 : 1));
    return d[m][n];
  }
  function similarity(a, b) {
    if (!a && !b) return 1; if (!a || !b) return 0;
    return 1 - levenshtein(a, b) / Math.max(a.length, b.length);
  }
  function domainOf(email) {
    const m = String(email || '').toLowerCase().match(/@([^\s@]+)$/);
    return m ? m[1] : '';
  }

  // ---------- validation ----------
  function validateLead(raw, idx) {
    const lead = {
      id: 'lead-' + (idx + 1),
      firstName: raw.first_name || '', lastName: raw.last_name || '',
      email: (raw.email || '').toLowerCase(), title: raw.title || '',
      company: raw.company || '', country: raw.country || '',
      source: raw.source || 'unknown', audit: [], issues: []
    };
    lead.domain = domainOf(lead.email);
    if (!lead.email) lead.issues.push('missing_email');
    else if (!EMAIL_RE.test(lead.email)) lead.issues.push('invalid_email');
    else if (PERSONAL_DOMAINS.includes(lead.domain)) lead.issues.push('personal_email');
    if (!lead.firstName && !lead.lastName) lead.issues.push('missing_name');
    if (!lead.company) lead.issues.push('missing_company');
    if (!lead.title) lead.issues.push('missing_title');
    if (!lead.country) lead.issues.push('missing_country');
    lead.audit.push({ step: 'validate', detail: lead.issues.length ? 'issues: ' + lead.issues.join(', ') : 'clean' });
    return lead;
  }

  // ---------- dedupe ----------
  function isDuplicate(a, b) {
    if (a.email && b.email && a.email === b.email) return 'exact_email';
    if (a.domain && a.domain === b.domain && !PERSONAL_DOMAINS.includes(a.domain)) {
      const nameA = (a.firstName + ' ' + a.lastName).trim().toLowerCase();
      const nameB = (b.firstName + ' ' + b.lastName).trim().toLowerCase();
      if (nameA && nameB && similarity(nameA, nameB) >= 0.85) return 'fuzzy_name_same_domain';
      const compA = normalizeCompany(a.company), compB = normalizeCompany(b.company);
      if (nameA && nameA === nameB && compA && similarity(compA, compB) >= 0.85) return 'fuzzy_company_same_name';
    }
    return null;
  }
  function dedupe(leads) {
    const kept = []; let merged = 0;
    for (const lead of leads) {
      const target = kept.find(k => isDuplicate(k, lead));
      if (target) {
        merged++;
        ['firstName','lastName','title','company','country'].forEach(f => { if (!target[f] && lead[f]) target[f] = lead[f]; });
        target.issues = target.issues.filter(i => !['missing_name','missing_company','missing_title','missing_country'].includes(i)
          || (i === 'missing_name' && !target.firstName && !target.lastName)
          || (i === 'missing_company' && !target.company)
          || (i === 'missing_title' && !target.title)
          || (i === 'missing_country' && !target.country));
        target.audit.push({ step: 'dedupe', detail: 'merged ' + lead.id + ' (' + (isDuplicate(target, lead) || 'duplicate') + ')' });
      } else kept.push(lead);
    }
    return { leads: kept, merged };
  }

  // ---------- mock enrichment providers (deterministic, fictional) ----------
  const INDUSTRIES = ['Fintech','Logistics','Healthcare','Retail','Manufacturing','SaaS','Education','Hospitality'];
  const COUNTRIES = ['Nigeria','Ghana','Kenya','Germany','United Kingdom','United States','Netherlands','South Africa'];
  const TECH = [['HubSpot','Slack'],['Salesforce','Zoom'],['Zoho','WhatsApp Business'],['Pipedrive','Google Workspace'],['Dynamics','Teams']];
  function mockProfile(domain, salt) {
    const h = hashCode(domain + ':' + salt);
    const employees = [8, 24, 47, 85, 160, 340, 720, 1500][h % 8];
    return {
      industry: INDUSTRIES[h % INDUSTRIES.length],
      employees,
      revenueBand: employees < 50 ? '<$1m' : employees < 200 ? '$1m-$10m' : employees < 1000 ? '$10m-$50m' : '$50m+',
      country: COUNTRIES[(h >>> 3) % COUNTRIES.length],
      techStack: TECH[(h >>> 5) % TECH.length].join('; ')
    };
  }
  // Provider chain: each may miss (deterministic by domain hash). Fallback in order.
  const PROVIDERS = [
    { name: 'MockProviderA (primary)', confidence: 0.92, missRate: 3 },   // misses ~1/3
    { name: 'MockProviderB (fallback)', confidence: 0.78, missRate: 4 },
    { name: 'MockProviderC (last resort)', confidence: 0.61, missRate: 10 }
  ];
  function enrich(lead) {
    lead.enrichment = null;
    if (!lead.domain || PERSONAL_DOMAINS.includes(lead.domain) || lead.issues.includes('invalid_email')) {
      lead.audit.push({ step: 'enrich', detail: 'skipped: no business domain' });
      return lead;
    }
    for (let i = 0; i < PROVIDERS.length; i++) {
      const p = PROVIDERS[i];
      const hit = hashCode(lead.domain + ':provider' + i) % p.missRate !== 0;
      if (hit) {
        lead.enrichment = Object.assign(mockProfile(lead.domain, 'profile'),
          { provider: p.name, confidence: p.confidence, synthetic: true });
        if (!lead.country) lead.country = lead.enrichment.country;
        lead.audit.push({ step: 'enrich', detail: p.name + ' hit, confidence ' + p.confidence });
        return lead;
      }
      lead.audit.push({ step: 'enrich', detail: p.name + ' miss' + (i < PROVIDERS.length - 1 ? ', falling back' : '') });
    }
    lead.audit.push({ step: 'enrich', detail: 'no provider returned data' });
    return lead;
  }

  // ---------- ICP scoring (weights stated, total 100) ----------
  const ICP_WEIGHTS = { industry: 25, companySize: 25, country: 15, seniority: 20, emailQuality: 15 };
  const TARGET_INDUSTRIES = ['Fintech','SaaS','Logistics','Healthcare'];
  const TARGET_COUNTRIES = ['Nigeria','Ghana','Kenya','Germany','United Kingdom','Netherlands'];
  function seniorityScore(title) {
    const t = String(title || '').toLowerCase();
    if (/\b(ceo|founder|owner|chief|partner|director)\b/.test(t)) return 20;
    if (/\b(vp|vice president|head of)\b/.test(t)) return 17;
    if (/\b(manager|lead)\b/.test(t)) return 13;
    if (/\b(executive|specialist|officer)\b/.test(t)) return 8;
    if (t) return 5;
    return 0;
  }
  function scoreLead(lead) {
    const e = lead.enrichment || {};
    const parts = {
      industry: e.industry ? (TARGET_INDUSTRIES.includes(e.industry) ? 25 : 8) : 0,
      companySize: e.employees ? (e.employees >= 20 && e.employees <= 1000 ? 25 : e.employees < 20 ? 10 : 15) : 0,
      country: lead.country ? (TARGET_COUNTRIES.includes(lead.country) ? 15 : 5) : 0,
      seniority: seniorityScore(lead.title),
      emailQuality: lead.issues.includes('invalid_email') || lead.issues.includes('missing_email') ? 0
        : lead.issues.includes('personal_email') ? 4 : 15
    };
    lead.scoreParts = parts;
    lead.score = Object.values(parts).reduce((a, b) => a + b, 0);
    lead.grade = lead.score >= 75 ? 'A' : lead.score >= 55 ? 'B' : lead.score >= 35 ? 'C' : 'D';
    lead.audit.push({ step: 'score', detail: lead.score + '/100 grade ' + lead.grade + ' ' + JSON.stringify(parts) });
    return lead;
  }

  // ---------- routing ----------
  const TERRITORIES = {
    'Nigeria': 'West Africa', 'Ghana': 'West Africa',
    'Kenya': 'East & Southern Africa', 'South Africa': 'East & Southern Africa',
    'Germany': 'Europe', 'United Kingdom': 'Europe', 'Netherlands': 'Europe',
    'United States': 'North America'
  };
  const REPS = { // fictional reps
    'West Africa': ['Rep WA-1 (fictional)', 'Rep WA-2 (fictional)'],
    'East & Southern Africa': ['Rep ESA-1 (fictional)'],
    'Europe': ['Rep EU-1 (fictional)', 'Rep EU-2 (fictional)'],
    'North America': ['Rep NA-1 (fictional)'],
    'Other': ['Rep GEN-1 (fictional)']
  };
  function segmentOf(lead) {
    const n = (lead.enrichment || {}).employees;
    if (!n) return 'Unknown';
    return n < 50 ? 'SMB' : n <= 1000 ? 'Mid-market' : 'Enterprise';
  }
  function route(leads, qualifyAt) {
    const threshold = qualifyAt === undefined ? 50 : qualifyAt;
    const counters = {};
    // Highest score first so round-robin fairness is over qualified order.
    const sorted = leads.slice().sort((a, b) => b.score - a.score);
    for (const lead of sorted) {
      lead.territory = TERRITORIES[lead.country] || 'Other';
      lead.segment = segmentOf(lead);
      if (lead.score < threshold || lead.issues.includes('invalid_email') || lead.issues.includes('missing_email')) {
        lead.owner = 'Nurture queue';
        lead.audit.push({ step: 'route', detail: 'nurture (score ' + lead.score + ' < ' + threshold + ' or invalid email)' });
      } else {
        const pool = REPS[lead.territory] || REPS.Other;
        const key = lead.territory + '|' + lead.segment;
        counters[key] = counters[key] || 0;
        lead.owner = pool[counters[key] % pool.length];
        counters[key]++;
        lead.audit.push({ step: 'route', detail: lead.territory + ' / ' + lead.segment + ' -> ' + lead.owner + ' (round-robin #' + counters[key] + ')' });
      }
    }
    return leads;
  }

  // ---------- quality report ----------
  function qualityReport(inputCount, leads, merged) {
    const pct = n => leads.length ? Math.round(1000 * n / leads.length) / 10 : 0;
    const count = fn => leads.filter(fn).length;
    const enriched = leads.filter(l => l.enrichment);
    return {
      synthetic: true,
      inputRows: inputCount,
      duplicatesMerged: merged,
      uniqueLeads: leads.length,
      invalidEmails: count(l => l.issues.includes('invalid_email')),
      missingEmails: count(l => l.issues.includes('missing_email')),
      personalEmails: count(l => l.issues.includes('personal_email')),
      missingCompanyPct: pct(count(l => !l.company)),
      missingTitlePct: pct(count(l => !l.title)),
      missingCountryPct: pct(count(l => !l.country)),
      enrichmentCoveragePct: pct(enriched.length),
      avgEnrichmentConfidence: enriched.length
        ? Math.round(100 * enriched.reduce((a, l) => a + l.enrichment.confidence, 0) / enriched.length) / 100 : 0,
      qualified: count(l => l.owner && l.owner !== 'Nurture queue'),
      nurture: count(l => l.owner === 'Nurture queue'),
      grades: { A: count(l => l.grade === 'A'), B: count(l => l.grade === 'B'),
                C: count(l => l.grade === 'C'), D: count(l => l.grade === 'D') }
    };
  }

  // ---------- CRM export ----------
  const EXPORT_COLUMNS = ['first_name','last_name','email','title','company','domain','country',
    'industry','employees','revenue_band','tech_stack','icp_score','grade','territory','segment',
    'owner','enrichment_provider','enrichment_confidence','data_label'];
  function exportRows(leads) {
    return leads.map(l => ({
      first_name: l.firstName, last_name: l.lastName, email: l.email, title: l.title,
      company: l.company, domain: l.domain, country: l.country,
      industry: l.enrichment ? l.enrichment.industry : '',
      employees: l.enrichment ? l.enrichment.employees : '',
      revenue_band: l.enrichment ? l.enrichment.revenueBand : '',
      tech_stack: l.enrichment ? l.enrichment.techStack : '',
      icp_score: l.score, grade: l.grade, territory: l.territory, segment: l.segment,
      owner: l.owner,
      enrichment_provider: l.enrichment ? l.enrichment.provider : '',
      enrichment_confidence: l.enrichment ? l.enrichment.confidence : '',
      data_label: 'SYNTHETIC_FICTIONAL'
    }));
  }

  // ---------- synthetic sample data (fictional people, example domains) ----------
  const SAMPLE_CSV = [
    'first_name,last_name,email,title,company,country,source',
    'Adaeze,Okafor,adaeze.okafor@paynest.example,Head of Growth,PayNest Ltd,Nigeria,webinar',
    'Adaeze,Okafor,adaeze.okafor@paynest.example,Head of Growth,PayNest Limited,Nigeria,ads',
    'Tunde,Bakare,t.bakare@swiftlogistics.example,Operations Manager,Swift Logistics,Ghana,referral',
    'Tunde,Bakar,tunde@swiftlogistics.example,Operations Manager,Swift Logistics Ltd,Ghana,ads',
    'Chiamaka,Nwosu,chiamaka@medbridge.example,CEO,MedBridge,Nigeria,event',
    'Jonas,Weber,jonas.weber@klarwerk.example,Director of Sales,KlarWerk GmbH,Germany,webinar',
    'Priya,Sharma,priya@cloudhaven.example,VP Marketing,CloudHaven,United Kingdom,ads',
    'Emeka,Obi,emeka.obi@gmail.com,Founder,Obi Ventures,Nigeria,referral',
    'Fatima,Bello,fatima.bello@,Manager,Bello Retail,Nigeria,ads',
    'Kofi,Mensah,kofi.mensah@agrolink.example,,AgroLink,Ghana,event',
    'Wanjiru,Kamau,wanjiru@finserve.example,Chief Executive,FinServe,Kenya,webinar',
    'Lukas,Braun,lukas@braunbau.example,Owner,Braun Bau,Germany,referral',
    'Sofia,Rossi,sofia.rossi@hotelaria.example,Marketing Lead,Hotelaria,,ads',
    'David,Osei,david.osei@shipmate.example,Logistics Director,ShipMate,Ghana,webinar',
    'Aisha,Bello,aisha@healthplus.example,Head of Operations,HealthPlus,Nigeria,event',
    'Mark,Thompson,mark@retailgroup.example,VP Sales,RetailGroup,United States,ads',
    ',,noname@stealth.example,Manager,Stealth Co,Nigeria,ads',
    'Ngozi,Eze,ngozi.eze@edulearn.example,Founder,EduLearn,Nigeria,webinar',
    'Pieter,van Dam,pieter@logiq.example,Sales Manager,LogiQ,Netherlands,referral',
    'Zainab,Aliyu,zainab@paynest.example,Product Manager,PayNest,Nigeria,ads'
  ].join('\n');

  function runPipeline(csvText) {
    const raw = parseCSV(csvText);
    const validated = raw.map(validateLead);
    const { leads, merged } = dedupe(validated);
    leads.forEach(enrich);
    leads.forEach(scoreLead);
    route(leads);
    return { leads, report: qualityReport(raw.length, leads, merged), synthetic: true };
  }

  return { parseCSV, toCSV, normalizeCompany, similarity, domainOf, validateLead, isDuplicate,
    dedupe, enrich, PROVIDERS, scoreLead, seniorityScore, ICP_WEIGHTS, route, segmentOf,
    qualityReport, exportRows, EXPORT_COLUMNS, runPipeline, SAMPLE_CSV, REPS, TERRITORIES };
});
