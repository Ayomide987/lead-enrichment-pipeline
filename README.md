# Lead Enrichment Pipeline — Lab

**Author:** Ayomide Titus Alonge, Ibadan, Nigeria · **Track:** Automation & Data (portfolio phase 2, Lab #31)
**Status: Lab.** All data is **fictional/synthetic** — invented people and companies, `*.example` domains,
fictional sales reps, and mock enrichment providers. No real people, no scraping, no real email addresses,
and no results are claimed.

## The problem

B2B lead lists arrive dirty: duplicate rows from different campaigns, personal Gmail addresses, missing
titles and countries, and no firmographic context for prioritisation. Sales teams then waste time on
duplicates and poor-fit accounts while good leads wait. This lab builds the pipeline that sits between
"raw CSV" and "CRM-ready, scored, routed leads" — with an audit trail explaining every decision.

## Pipeline architecture

```
CSV import ─► validate ─► dedupe ─► enrich (provider chain) ─► ICP score ─► route ─► CRM export
                  │           │              │                     │          │
                  └───────────┴──────────────┴── per-record audit trail ──────┘
                                              │
                                   data-quality report
```

1. **Import & validation** — hand-written CSV parser (quoted fields, CRLF). Flags `invalid_email`,
   `missing_email`, `personal_email` (Gmail/Yahoo/etc.), and missing name/company/title/country.
2. **Dedupe** — exact-email match, plus fuzzy matching: same business domain with name similarity ≥ 0.85
   (Levenshtein), or same name with fuzzy company match after legal-suffix normalisation
   ("PayNest Ltd" = "PayNest Limited"). Merges fill missing fields from the duplicate; different people
   at the same company are **not** merged (tested).
3. **Enrichment (mock provider chain)** — three mock providers tried in order with fallback:
   A (confidence 0.92) → B (0.78) → C (0.61). Each returns industry, employee count, revenue band,
   country and tech stack, deterministically derived from the domain so runs are reproducible.
   Personal/invalid emails are skipped. Every hit/miss is written to the audit trail.
4. **ICP scoring (weights stated, total 100)** — industry 25 (Fintech/SaaS/Logistics/Healthcare full marks),
   company size 25 (sweet spot 20–1,000 employees), country 15, seniority 20 (founder/CEO/director > VP/head
   > manager > specialist), email quality 15. Grades: A ≥ 75, B ≥ 55, C ≥ 35, D below.
5. **Routing** — territory from country (West Africa, East & Southern Africa, Europe, North America, Other),
   segment from headcount (SMB / Mid-market / Enterprise). Qualified leads (score ≥ 50 and valid email)
   are assigned **round-robin within territory+segment** in score order; everyone else goes to a nurture
   queue instead of a rep. Invalid emails never reach a rep, whatever their score.
6. **CRM export** — flat CSV with 19 columns (identity, firmographics, score/grade, territory/segment,
   owner, enrichment provider + confidence, and a `SYNTHETIC_FICTIONAL` data label on every row).
7. **Data-quality report** — input rows, duplicates merged, invalid/personal emails, missing-field
   percentages, enrichment coverage, average confidence, qualified vs nurture, grade distribution.

The same `src/core.js` runs in the browser UI and the Node tests — tested code is shipped code.
Zero dependencies: Node built-ins and vanilla HTML/CSS/JS only.

## Sample run (synthetic sample, senior-heavy by design)

20 input rows → **2 duplicates merged** (one exact-email, one fuzzy-name) → 18 unique leads,
1 invalid email, 1 personal email, **88.9% enrichment coverage** at 0.87 average confidence,
16 qualified and routed, 2 to nurture. Clicking any row in the UI shows its full audit trail.

## Data ethics & consent

This lab deliberately uses **no real personal data**. In production, enrichment must only run on leads
with a lawful basis (consent or legitimate interest assessed per jurisdiction — e.g. NDPA in Nigeria,
GDPR in Europe), from licensed providers with documented data provenance, with suppression/opt-out lists
honoured before any outreach, data-minimisation (collect only fields sales will use), retention limits,
and a way for individuals to access/erase their data. Scraping profiles or buying unverified lists
without provenance is exactly what this pipeline is designed to avoid needing.

## How to run

```bash
cd ~/workspace/portfolio/labs/lead-enrichment-pipeline
npm start          # http://127.0.0.1:4191 — dashboard, paste your own CSV, download export
npm test           # 23 tests
```

API: `GET /api/health`, `GET /api/sample`, `POST /api/run` (CSV body or `{"csv": "..."}`),
`GET /api/export.csv` (sample CRM export).

## Tests actually run

**23 passed, 0 failed** (`npm test`): CSV parsing/escaping, validation flags, exact + fuzzy dedupe
(including the not-merged different-people case and field-filling on merge), provider fallback with
confidence values, enrichment determinism and skip rules, ICP weights summing to 100, seniority ranking,
score-part arithmetic, round-robin fairness, nurture routing for low-score/invalid leads, territory
mapping, export shape + synthetic labelling, full-pipeline quality metrics and audit-trail completeness,
empty/garbage CSV handling, and a guard that the sample contains only example/personal domains.

## Limitations

- Mock providers return deterministic invented firmographics — coverage/confidence numbers demonstrate
  the mechanics, not any real provider's quality.
- Dedupe is pairwise O(n²) and rule-based; at scale it needs blocking keys and a review queue for
  borderline matches. Fuzzy thresholds (0.85) are heuristics, not calibrated probabilities.
- Scoring weights are a stated starting hypothesis, not fitted to win/loss data; the sample is
  senior-heavy, so grade distribution skews high.
- No persistence, auth, scheduling, or CRM API sync; routing pools are fictional and static
  (no rep capacity, holidays, or account ownership rules).

## Production next steps

Licensed enrichment provider(s) with provenance + waterfall logic and per-field confidence; email
verification (syntax → MX → mailbox) before scoring; suppression and consent checks as a hard gate;
queue-based processing with idempotent upserts into the CRM (HubSpot/Salesforce/Zoho) keyed on email/domain;
score calibration against historical conversion data; dedupe review UI; scheduled re-enrichment for
stale records; monitoring on coverage, bounce rate and route fairness.

## Interview points

- Why dedupe before enrichment (don't pay to enrich the same person twice) and why merge must fill
  fields rather than drop the duplicate.
- Fuzzy matching trade-offs: false merges (two people become one) are worse than false splits, hence
  same-domain + high name similarity, and never merging on company alone.
- Provider waterfall design: confidence decay per fallback tier, and recording *which* provider
  supplied each record for later quality analysis.
- Scoring as an explicit, debatable model — stated weights a sales team can argue with beat a black box.
- Routing fairness: round-robin within territory+segment in score order, with a nurture path so
  low-fit leads aren't silently deleted.
- Privacy by design: lawful basis, suppression first, provenance, minimisation (NDPA/GDPR).
