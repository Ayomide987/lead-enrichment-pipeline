'use strict';
const assert = require('assert');
const core = require('../src/core');
let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('ok - ' + name); }
  catch (e) { failed++; console.log('FAIL - ' + name + ': ' + e.message); }
}
const lead = (o, i) => core.validateLead(Object.assign(
  { first_name: 'Test', last_name: 'Person', email: 'test@acme.example', title: 'Manager', company: 'Acme', country: 'Nigeria' }, o), i || 0);

// CSV
test('CSV parser handles quotes, commas and CRLF', () => {
  const rows = core.parseCSV('first_name,company\r\n"Ada","PayNest, Ltd"\r\n');
  assert.strictEqual(rows.length, 1); assert.strictEqual(rows[0].company, 'PayNest, Ltd');
});
test('CSV export escapes commas and quotes', () => {
  const csv = core.toCSV([{ a: 'x,y', b: 'say "hi"' }], ['a', 'b']);
  assert.ok(csv.includes('"x,y","say ""hi"""'));
});

// validation
test('validation flags invalid, personal and missing fields', () => {
  assert.ok(lead({ email: 'bad@' }).issues.includes('invalid_email'));
  assert.ok(lead({ email: 'x@gmail.com' }).issues.includes('personal_email'));
  assert.ok(lead({ email: '' }).issues.includes('missing_email'));
  assert.ok(lead({ company: '', title: '' }).issues.includes('missing_company'));
  assert.strictEqual(lead({}).issues.length, 0);
});

// dedupe
test('dedupe merges exact-email duplicates', () => {
  const { leads, merged } = core.dedupe([lead({}, 0), lead({ company: 'Acme Ltd' }, 1)]);
  assert.strictEqual(leads.length, 1); assert.strictEqual(merged, 1);
});
test('dedupe merges fuzzy name on same domain', () => {
  const a = lead({ first_name: 'Tunde', last_name: 'Bakare', email: 't@swift.example' }, 0);
  const b = lead({ first_name: 'Tunde', last_name: 'Bakar', email: 'tunde@swift.example' }, 1);
  assert.strictEqual(core.isDuplicate(a, b), 'fuzzy_name_same_domain');
  assert.strictEqual(core.dedupe([a, b]).leads.length, 1);
});
test('dedupe does NOT merge different people at same company', () => {
  const a = lead({ first_name: 'Adaeze', last_name: 'Okafor', email: 'a@paynest.example' }, 0);
  const b = lead({ first_name: 'Zainab', last_name: 'Aliyu', email: 'z@paynest.example' }, 1);
  assert.strictEqual(core.dedupe([a, b]).leads.length, 2);
});
test('dedupe fills missing fields from the merged record', () => {
  const a = lead({ title: '' }, 0), b = lead({ title: 'CEO' }, 1);
  const { leads } = core.dedupe([a, b]);
  assert.strictEqual(leads[0].title, 'CEO');
  assert.ok(!leads[0].issues.includes('missing_title'));
});
test('company normalisation strips legal suffixes', () => {
  assert.strictEqual(core.normalizeCompany('PayNest Limited'), core.normalizeCompany('PayNest Ltd'));
});

// enrichment / provider fallback
test('enrichment returns mock profile with provider + confidence', () => {
  const l = core.enrich(lead({ email: 'a@paynest.example' }));
  assert.ok(l.enrichment && l.enrichment.synthetic === true);
  assert.ok(l.enrichment.confidence > 0 && l.enrichment.confidence <= 1);
  assert.ok(l.enrichment.industry && l.enrichment.employees > 0);
});
test('provider chain falls back when primary misses', () => {
  // Find a domain where provider A misses but B hits (deterministic search).
  let found = null;
  for (let i = 0; i < 500 && !found; i++) {
    const l = core.enrich(lead({ email: 'x@domain' + i + '.example' }));
    if (l.enrichment && l.enrichment.provider.includes('fallback')) found = l;
  }
  assert.ok(found, 'expected at least one fallback hit');
  assert.ok(found.audit.some(a => a.detail.includes('miss, falling back')));
  assert.strictEqual(found.enrichment.confidence, 0.78);
});
test('enrichment skipped for personal/invalid emails', () => {
  assert.strictEqual(core.enrich(lead({ email: 'x@gmail.com' })).enrichment, null);
  assert.strictEqual(core.enrich(lead({ email: 'bad@' })).enrichment, null);
});
test('enrichment is deterministic for the same domain', () => {
  const a = core.enrich(lead({ email: 'a@paynest.example' })).enrichment;
  const b = core.enrich(lead({ email: 'b@paynest.example' })).enrichment;
  assert.deepStrictEqual(a, b);
});

// scoring
test('ICP weights sum to 100', () => {
  assert.strictEqual(Object.values(core.ICP_WEIGHTS).reduce((a, b) => a + b, 0), 100);
});
test('seniority scoring ranks founder above manager above blank', () => {
  assert.ok(core.seniorityScore('Founder') > core.seniorityScore('Manager'));
  assert.ok(core.seniorityScore('Manager') > core.seniorityScore(''));
});
test('perfect-fit lead scores high, invalid email scores low', () => {
  const good = lead({ title: 'CEO', country: 'Nigeria', email: 'ceo@paynest.example' });
  core.enrich(good); core.scoreLead(good);
  assert.ok(good.score >= 55, 'score ' + good.score);
  const bad = lead({ email: 'bad@', title: '', country: '' });
  core.enrich(bad); core.scoreLead(bad);
  assert.strictEqual(bad.grade, 'D');
});
test('score parts sum to total score', () => {
  const l = lead({}); core.enrich(l); core.scoreLead(l);
  assert.strictEqual(Object.values(l.scoreParts).reduce((a, b) => a + b, 0), l.score);
});

// routing fairness
test('round-robin routing is fair within a territory', () => {
  const leads = [];
  for (let i = 0; i < 6; i++) {
    const l = lead({ first_name: 'P' + i, last_name: 'Q' + i, email: 'p' + i + '@co' + i + '.example', title: 'CEO', country: 'Nigeria' }, i);
    core.enrich(l); l.score = 90; l.grade = 'A'; leads.push(l);
  }
  core.route(leads);
  const counts = {};
  leads.forEach(l => { counts[l.owner] = (counts[l.owner] || 0) + 1; });
  const vals = Object.values(counts);
  assert.strictEqual(vals.length, 2); // two fictional West Africa reps (same segment bucket may split)
  assert.ok(Math.max(...vals) - Math.min(...vals) <= 2, JSON.stringify(counts));
});
test('low-score and invalid leads route to nurture', () => {
  const low = lead({ email: 'a@x.example' }); low.score = 20;
  const inv = lead({ email: 'bad@' }); inv.score = 99; inv.issues = ['invalid_email'];
  core.route([low, inv]);
  assert.strictEqual(low.owner, 'Nurture queue');
  assert.strictEqual(inv.owner, 'Nurture queue');
});
test('territory mapping covers sample countries', () => {
  assert.strictEqual(core.TERRITORIES['Nigeria'], 'West Africa');
  assert.strictEqual(core.TERRITORIES['Germany'], 'Europe');
});

// export + quality + full pipeline
test('export rows carry CRM columns and synthetic label', () => {
  const { leads } = core.runPipeline(core.SAMPLE_CSV);
  const rows = core.exportRows(leads);
  assert.strictEqual(rows.length, leads.length);
  rows.forEach(r => {
    core.EXPORT_COLUMNS.forEach(c => assert.ok(c in r, 'missing ' + c));
    assert.strictEqual(r.data_label, 'SYNTHETIC_FICTIONAL');
  });
  const csv = core.toCSV(rows, core.EXPORT_COLUMNS);
  assert.ok(csv.startsWith(core.EXPORT_COLUMNS.join(',')));
});
test('full pipeline on sample: dedupe, quality metrics, audit trails', () => {
  const { leads, report, synthetic } = core.runPipeline(core.SAMPLE_CSV);
  assert.strictEqual(synthetic, true);
  assert.strictEqual(report.inputRows, 20);
  assert.ok(report.duplicatesMerged >= 2, 'merged ' + report.duplicatesMerged);
  assert.strictEqual(report.uniqueLeads, report.inputRows - report.duplicatesMerged);
  assert.ok(report.invalidEmails >= 1);
  assert.ok(report.personalEmails >= 1);
  assert.ok(report.enrichmentCoveragePct > 50);
  assert.strictEqual(report.qualified + report.nurture, report.uniqueLeads);
  assert.strictEqual(report.grades.A + report.grades.B + report.grades.C + report.grades.D, report.uniqueLeads);
  leads.forEach(l => assert.ok(l.audit.length >= 4, l.id + ' audit ' + l.audit.length));
});
test('pipeline handles empty/garbage CSV without crashing', () => {
  assert.strictEqual(core.runPipeline('').leads.length, 0);
  assert.strictEqual(core.runPipeline('a,b\n1,2').report.uniqueLeads, 1);
});
test('no real-looking emails in sample (example/personal only)', () => {
  const emails = core.parseCSV(core.SAMPLE_CSV).map(r => r.email).filter(e => e.includes('@') && e.split('@')[1]);
  emails.forEach(e => assert.ok(/\.example$|gmail\.com$/.test(e), e));
});

console.log('\n' + passed + ' passed, ' + failed + ' failed, ' + (passed + failed) + ' total');
process.exit(failed ? 1 : 0);
