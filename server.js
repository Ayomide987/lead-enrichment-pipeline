'use strict';
/* Zero-dependency static + API server. Synthetic/fictional data only. */
const http = require('http');
const fs = require('fs');
const path = require('path');
const core = require('./src/core');

const PORT = process.env.PORT || 4191;
const PUBLIC = path.join(__dirname, 'public');
const TYPES = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript' };

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  const json = (code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); };

  if (url.pathname === '/api/health') return json(200, { ok: true, synthetic: true, lab: 'lead-enrichment-pipeline' });
  if (url.pathname === '/api/sample') return json(200, { synthetic: true, csv: core.SAMPLE_CSV });
  if (url.pathname === '/api/run' && req.method === 'POST') {
    let body = '';
    req.on('data', c => { body += c; if (body.length > 1e6) req.destroy(); });
    req.on('end', () => {
      try {
        const csv = body.trim().startsWith('{') ? (JSON.parse(body).csv || '') : body;
        const result = core.runPipeline(csv || core.SAMPLE_CSV);
        json(200, result);
      } catch (e) { json(400, { error: String(e.message || e) }); }
    });
    return;
  }
  if (url.pathname === '/api/export.csv') {
    const { leads } = core.runPipeline(core.SAMPLE_CSV);
    res.writeHead(200, { 'Content-Type': 'text/csv', 'Content-Disposition': 'attachment; filename="crm-export-synthetic.csv"' });
    return res.end(core.toCSV(core.exportRows(leads), core.EXPORT_COLUMNS));
  }
  if (url.pathname === '/core.js') {
    res.writeHead(200, { 'Content-Type': 'text/javascript' });
    return res.end(fs.readFileSync(path.join(__dirname, 'src', 'core.js')));
  }
  const rel = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
  const file = path.normalize(path.join(PUBLIC, rel));
  if (!file.startsWith(PUBLIC) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    res.writeHead(404, { 'Content-Type': 'text/plain' }); return res.end('Not found');
  }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' });
  res.end(fs.readFileSync(file));
});
server.listen(PORT, '127.0.0.1', () => console.log('Lead Enrichment Pipeline (synthetic lab) at http://127.0.0.1:' + PORT));
