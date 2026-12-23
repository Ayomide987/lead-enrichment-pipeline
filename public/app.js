'use strict';
const P = window.LeadPipeline;
const $ = id => document.getElementById(id);
let lastResult = null;
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

function render(result) {
  lastResult = result;
  const r = result.report;
  const cards = [
    ['Input rows', r.inputRows], ['Duplicates merged', r.duplicatesMerged], ['Unique leads', r.uniqueLeads],
    ['Invalid emails', r.invalidEmails], ['Personal emails', r.personalEmails],
    ['Missing company', r.missingCompanyPct + '%'], ['Missing title', r.missingTitlePct + '%'],
    ['Enrichment coverage', r.enrichmentCoveragePct + '%'], ['Avg confidence', r.avgEnrichmentConfidence],
    ['Qualified → reps', r.qualified], ['Nurture queue', r.nurture],
    ['Grades A/B/C/D', [r.grades.A, r.grades.B, r.grades.C, r.grades.D].join(' / ')]
  ];
  $('quality').innerHTML = cards.map(([k, v]) => `<div class="card"><b>${esc(v)}</b><span>${esc(k)}</span></div>`).join('');
  const tbody = document.querySelector('#leads tbody');
  tbody.innerHTML = result.leads.slice().sort((a, b) => b.score - a.score).map(l => `
    <tr tabindex="0" data-id="${esc(l.id)}">
      <td><strong>${esc((l.firstName + ' ' + l.lastName).trim() || '(no name)')}</strong><br>${esc(l.email)}<br><small>${esc(l.title || '—')}</small></td>
      <td>${esc(l.company || '—')}<br><small>${esc(l.domain || '—')} · ${esc(l.country || '—')}</small></td>
      <td>${l.enrichment ? `${esc(l.enrichment.industry)} · ${esc(l.enrichment.employees)} emp · ${esc(l.enrichment.revenueBand)}<br><small>${esc(l.enrichment.provider)} · conf ${esc(l.enrichment.confidence)}</small>` : '<small>none</small>'}</td>
      <td><strong>${esc(l.score)}</strong>/100</td>
      <td><span class="pill g${esc(l.grade)}">${esc(l.grade)}</span></td>
      <td>${esc(l.territory)}<br><small>${esc(l.segment)}</small></td>
      <td>${esc(l.owner)}</td>
    </tr>`).join('');
  tbody.querySelectorAll('tr').forEach(tr => {
    const show = () => {
      const lead = result.leads.find(l => l.id === tr.dataset.id);
      const box = $('audit'); box.style.display = 'block';
      box.innerHTML = `<h3>Audit trail — ${esc(lead.email || lead.id)} (synthetic)</h3><ul>` +
        lead.audit.map(a => `<li><strong>${esc(a.step)}</strong>: ${esc(a.detail)}</li>`).join('') + '</ul>';
    };
    tr.addEventListener('click', show);
    tr.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); show(); } });
  });
}
function run() { render(P.runPipeline($('csv').value)); }
$('csv').value = P.SAMPLE_CSV;
$('run').addEventListener('click', run);
$('sample').addEventListener('click', () => { $('csv').value = P.SAMPLE_CSV; run(); });
$('download').addEventListener('click', () => {
  if (!lastResult) run();
  const csv = P.toCSV(P.exportRows(lastResult.leads), P.EXPORT_COLUMNS);
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
  a.download = 'crm-export-synthetic.csv'; a.click(); URL.revokeObjectURL(a.href);
});
run();
