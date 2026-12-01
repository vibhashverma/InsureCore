#!/usr/bin/env node
// Builds reports/project-explanation/InsureCore_Complete_Project_Explanation.{md,pdf}
// Pipeline: parts/*.md -> single .md -> HTML (python-markdown) -> Chromium (Mermaid rendered in-page) -> PDF with header/footer/page numbers,
// two passes so the table of contents shows real page numbers (read back from the PDF outline).
import { chromium } from '@playwright/test';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = path.join(root, 'reports/project-explanation');
const py = path.join(root, '.venv/Scripts/python.exe');
const date = new Date().toISOString().slice(0, 10);

const parts = [
  ['Part A — Problem, requirements and architecture', '01-overview.md'],
  ['Part B — Data model, products, pricing and policy lifecycle', '02-data-and-policy.md'],
  ['Part C — Claims, evidence, settlement, analytics and access control', '03-claims.md'],
  ['Part D — Engineering, testing, delivery and operations', '04-engineering.md'],
  ['Part E — Status, evidence, limitations and interview preparation', '05-status-and-interview.md'],
];
let body = '';
for (const [title, f] of parts) body += `\n\n# ${title}\n\n` + fs.readFileSync(path.join(dir, 'parts', f), 'utf8');
const mdFull = `# InsureCore — Complete Project Explanation\n\n_Project 12 · Digital Insurance Policy, Underwriting & Claims Management Platform · ${date}_\n\n> Sections 1 (cover) and 2 (table of contents) are the first pages of the PDF; sections 3–81 follow. Source of truth for status: PROJECT_STATUS.md.\n${body}`;
fs.writeFileSync(path.join(dir, 'InsureCore_Complete_Project_Explanation.md'), mdFull);

// --- HTML ---
fs.writeFileSync(path.join(dir, '.body.md'), body);
const r = spawnSync(py, ['scripts/md2html.py', path.join(dir, '.body.md'), path.join(dir, '.body.html')], { cwd: root, encoding: 'utf8' });
if (r.status !== 0) { console.error(r.stderr); process.exit(1); }
let bodyHtml = fs.readFileSync(path.join(dir, '.body.html'), 'utf8');
bodyHtml = bodyHtml.replace(/src="\.\.\/\.\.\/evidence\//g, `src="file:///${root.replace(/\\/g, '/')}/evidence/`);

const headings = [...bodyHtml.matchAll(/<h([12]) id="([^"]+)">(.*?)<\/h\1>/g)].map((m) => ({ level: +m[1], id: m[2], title: m[3].replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'") }));
const css = `
@page { size: A4; margin: 18mm 16mm 18mm 16mm; }
*{box-sizing:border-box} body{font:10.5pt/1.5 'Segoe UI',Arial,sans-serif;color:#0f172a}
h1{font-size:22pt;color:#312e81;border-bottom:3px solid #4f46e5;padding-bottom:6px;margin:0 0 14px;break-before:page}
h2{font-size:14pt;color:#1e3a8a;margin:20px 0 8px;break-after:avoid}
h3{font-size:11.5pt;margin:12px 0 4px} p{margin:6px 0} ul,ol{margin:6px 0 6px 20px;padding:0} li{margin:2px 0}
table{border-collapse:collapse;width:100%;margin:8px 0;font-size:9pt;break-inside:avoid} th,td{border:1px solid #cbd5e1;padding:4px 6px;vertical-align:top;text-align:left} th{background:#eef2ff}
code{font:9pt Consolas,monospace;background:#f1f5f9;padding:1px 3px;border-radius:3px} pre{background:#0f172a;color:#e2e8f0;padding:8px 10px;border-radius:6px;font:8.5pt/1.4 Consolas,monospace;white-space:pre-wrap;break-inside:avoid} pre code{background:none;color:inherit;padding:0}
pre.mermaid{background:#fff;color:#000;border:1px solid #cbd5e1;text-align:center;break-inside:avoid;font-size:10pt} pre.mermaid svg{max-width:100%;height:auto}
img{max-width:100%;border:1px solid #cbd5e1;border-radius:4px} blockquote{border-left:4px solid #4f46e5;margin:8px 0;padding:2px 12px;background:#f8fafc;color:#334155}
.cover{height:255mm;display:flex;flex-direction:column;justify-content:center;background:linear-gradient(135deg,#312e81,#4f46e5);color:#fff;padding:0 22mm;margin:-18mm -16mm;width:210mm;page-break-after:always}
.cover h1{color:#fff;border:0;font-size:40pt;break-before:auto;margin:0} .cover h2{color:#c7d2fe;font-size:17pt;font-weight:400;margin:10px 0 40px} .cover p{font-size:12pt;margin:3px 0;color:#e0e7ff}
.toc{break-before:page} .toc h1{break-before:auto} .toc ul{list-style:none;margin:0;padding:0} .toc li{display:flex;gap:6px;font-size:9.6pt;margin:1.5px 0;border-bottom:1px dotted #cbd5e1} .toc li.part{font-weight:700;color:#312e81;margin-top:8px;border:0;font-size:10.5pt}
.toc li span.t{flex:1} .toc a{color:inherit;text-decoration:none;display:flex;width:100%}`;
const tocHtml = (pages) => `<section class="toc"><h1 style="break-before:auto">Table of contents</h1><ul>${headings.map((h) => `<li class="${h.level === 1 ? 'part' : ''}"><a href="#${h.id}"><span class="t">${h.title}</span><span>${pages?.[h.title] ?? '000'}</span></a></li>`).join('')}</ul></section>`;
const cover = `<section class="cover"><h1>InsureCore</h1><h2>Complete Project Explanation</h2><p><b>Project 12</b> · Digital Insurance Policy, Underwriting &amp; Claims Management Platform</p><p>Insurance / Policy &amp; Claims · Advanced / Very Difficult · 15 mandatory assessments</p><p style="margin-top:28px">Synthetic data only · sandbox/mock integrations · educational project</p><p>Version 1.0 · ${date}</p></section>`;
const page = (pages) => `<!doctype html><html><head><meta charset="utf-8"><base href="file:///${root.replace(/\\/g, '/')}/"><style>${css}</style></head><body>${cover}${tocHtml(pages)}${bodyHtml}</body></html>`;

const header = `<div style="font:8pt Segoe UI,Arial;color:#64748b;width:100%;padding:0 16mm;display:flex;justify-content:space-between"><span>InsureCore — Complete Project Explanation</span><span>Project 12 · synthetic data · educational</span></div>`;
const footer = `<div style="font:8pt Segoe UI,Arial;color:#64748b;width:100%;padding:0 16mm;display:flex;justify-content:space-between"><span>Status: see PROJECT_STATUS.md — mocked/unverified items are labelled</span><span>Page <span class="pageNumber"></span> of <span class="totalPages"></span></span></div>`;

const browser = await chromium.launch();
async function render(pages, out) {
  const htmlFile = path.join(dir, '.render.html'); fs.writeFileSync(htmlFile, page(pages));
  const p = await browser.newPage(); await p.goto('file:///' + htmlFile.replace(/\\/g, '/'));
  await p.addScriptTag({ path: path.join(root, 'node_modules/mermaid/dist/mermaid.min.js') });
  const mer = await p.evaluate(async () => { mermaid.initialize({ startOnLoad: false, theme: 'default', securityLevel: 'loose', flowchart: { useMaxWidth: true } }); const nodes = [...document.querySelectorAll('pre.mermaid')]; let ok = 0; const errs = [];
    for (const n of nodes) { try { const { svg } = await mermaid.render('m' + Math.random().toString(36).slice(2), n.textContent); n.innerHTML = svg; ok++; } catch (e) { errs.push(String(e).slice(0, 120)); } } return { total: nodes.length, ok, errs }; });
  await p.evaluate(() => Promise.all([...document.images].map((i) => (i.complete ? 1 : new Promise((r) => { i.onload = i.onerror = r; })))));
  await p.pdf({ path: out, format: 'A4', printBackground: true, displayHeaderFooter: true, headerTemplate: header, footerTemplate: footer, margin: { top: '18mm', bottom: '18mm', left: '16mm', right: '16mm' }, outline: true, tagged: true, preferCSSPageSize: true });
  await p.close(); return mer;
}
const tmp = path.join(dir, '.pass1.pdf');
const m1 = await render(null, tmp);
const o = JSON.parse(spawnSync(py, ['-I', 'scripts/pdf-outline.py', tmp], { cwd: root, encoding: 'utf8' }).stdout);
const pages = {}; for (const h of headings) { const hit = Object.entries(o.outline).find(([t]) => t.replace(/\s+/g, ' ') === h.title.replace(/\s+/g, ' ')); if (hit) pages[h.title] = hit[1]; }
// Part (H1) headings may not match the outline text exactly: a part starts on a new page, so it shares the page of its first section
for (let i = headings.length - 1; i >= 0; i--) if (!pages[headings[i].title] && pages[headings[i + 1]?.title]) pages[headings[i].title] = pages[headings[i + 1].title];
const final = path.join(dir, 'InsureCore_Complete_Project_Explanation.pdf');
const m2 = await render(pages, final);
await browser.close();
for (const f of ['.pass1.pdf', '.render.html', '.body.md', '.body.html']) fs.rmSync(path.join(dir, f), { force: true });
const o2 = JSON.parse(spawnSync(py, ['-I', 'scripts/pdf-outline.py', final], { cwd: root, encoding: 'utf8' }).stdout);
const mismatches = headings.filter((h) => pages[h.title] && o2.outline[h.title] && pages[h.title] !== o2.outline[h.title]).length;
console.log(`PDF: ${final}\npages: ${o2.pages} (pass1 ${o.pages}); headings: ${headings.length}; mermaid diagrams rendered ${m2.ok}/${m2.total} ${m2.errs.length ? JSON.stringify(m2.errs) : ''}; TOC page-number mismatches after pass 2: ${mismatches}; headings without page: ${headings.filter((h) => !pages[h.title]).length}`);
