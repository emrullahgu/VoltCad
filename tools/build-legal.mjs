// Yasal metin üreticisi (Ü6.8). Ayrıntı: docs/features/legal.md · Kaynak: docs/legal/ (TASLAK — avukat onayı gerekli)
//
// Kullanım:
//   node tools/build-legal.mjs              src/legal/texts.generated.js ve public/legal/**.html dosyalarını yeniden üretir
//   node tools/build-legal.mjs --check      üretilen dosyalar güncel değilse çıkış kodu 1 (metin değişti ama üretilmedi)
//   node tools/build-legal.mjs --release    canlı satışa hazır değilse çıkış kodu 1: taslak durum, doldurulmamış şirket bilgisi
//                                           ([DOLDURULACAK: …]), açık [AVUKAT: …] kararı, kalmış TASLAK uyarısı ya da
//                                           YYYY-AA-GG olmayan yürürlük tarihi. Yayın / ödeme canlıya alma kapısı.
//   --root=<dizin>                          başka kök (sınama fikstürleri)
//
// Girdi: docs/legal/<dil>/<kimlik>.md (ön bilgi: id, title, version, status, kind, requires, effective, order) ve
//        docs/legal/sirket.json ({{sirket.*}}, {{hizmet.*}} değerleri). {{siparis.*}} alanları sipariş anında doldurulur.
// Çıktı: src/legal/texts.generated.js — uygulama içi gösterim (masaüstü + web); public/legal/ — web görüntüleyici ve web
//        sitesi için betiksiz, sıkı CSP'li statik sayfalar (Türkçe kökte, İngilizce en/ altında);
//        src/legal/cookie-policy.generated.js — açılışta gereken tek değer (çerez politikası sürümü), metinler tembel kalır.
// Belirlenimci: dosyalar kod noktası sırasıyla okunur, tarih/saat yazılmaz; aynı girdi → aynı bayt.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseFrontMatter, fillTemplate, normDoc, readiness, pickDocs, STATUS_DRAFT } from '../src/legal/model.js';
import { renderMarkdown, escapeHtml } from '../src/legal/markdown.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const DEFAULT_ROOT = path.resolve(HERE, '..');
export const SRC_REL = 'docs/legal';
export const OUT_JS = 'src/legal/texts.generated.js';
export const OUT_COOKIE_JS = 'src/legal/cookie-policy.generated.js';
export const OUT_HTML = 'public/legal';
export const LANGS = ['tr', 'en'];

const sha256 = (s) => crypto.createHash('sha256').update(s, 'utf8').digest('hex');
/** git core.autocrlf=true çalışma kopyasında CRLF olabilir; karşılaştırma satır sonundan bağımsızdır */
const lf = (s) => s.replace(/\r\n/g, '\n');
const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/** Kaynakları okur ve belge listesini döndürür (doldurulmuş gövde, özet, eksik alanlar) */
export function loadDocs(root = DEFAULT_ROOT) {
  const cfgPath = path.join(root, SRC_REL, 'sirket.json');
  const cfg = fs.existsSync(cfgPath) ? JSON.parse(fs.readFileSync(cfgPath, 'utf8')) : {};
  const vars = { sirket: cfg.sirket || {}, hizmet: cfg.hizmet || {} };
  const docs = [];
  for (const lang of LANGS) {
    const dir = path.join(root, SRC_REL, lang);
    if (!fs.existsSync(dir)) continue;
    for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.md')).sort(cmp)) {
      const { meta, body } = parseFrontMatter(fs.readFileSync(path.join(dir, f), 'utf8'));
      if (meta.id !== f.replace(/\.md$/, '')) throw new Error(`${lang}/${f}: ön bilgideki id dosya adıyla aynı olmalı`);
      const { text, missing } = fillTemplate(body.trim() + '\n', vars, { skip: (k) => k.startsWith('siparis.') });
      docs.push(normDoc({ ...meta, lang, body: text, hash: sha256(text), missing }));
    }
  }
  // Türkçe metin bağlayıcıdır: her çeviri için Türkçe aslı aynı sürümde olmalı
  for (const d of docs.filter((x) => x.lang !== 'tr')) {
    const tr = docs.find((x) => x.lang === 'tr' && x.id === d.id);
    if (!tr) throw new Error(`${d.lang}/${d.id}: Türkçe aslı yok`);
    if (tr.version !== d.version || tr.kind !== d.kind || tr.requires.join() !== d.requires.join()) throw new Error(`${d.lang}/${d.id}: sürüm, tür ve akış Türkçe asılla aynı olmalı`);
  }
  return docs;
}

export function jsModule(docs) {
  return '// OTOMATİK ÜRETİLDİ — elle düzenlemeyin. Kaynak: docs/legal/ · Üretici: node tools/build-legal.mjs\n'
    + '// Metinler TASLAKTIR (avukat onayı gerekli); readiness() canlı satışa hazırlığı denetler.\n'
    + 'export const LEGAL_DOCS = ' + JSON.stringify(docs, null, 1) + ';\n';
}

/** Çerez politikası sürümü ayrı küçük modülde: cookieAllowed() metin paketi yüklenmeden, eşzamanlı ve doğru yanıt verir */
export function cookieModule(docs) {
  const d = docs.find((x) => x.id === 'cerez-politikasi' && x.lang === 'tr');
  return '// OTOMATİK ÜRETİLDİ — elle düzenlemeyin. Kaynak: docs/legal/tr/cerez-politikasi.md · Üretici: node tools/build-legal.mjs\n'
    + 'export const COOKIE_POLICY_VERSION = ' + JSON.stringify(d ? d.version : null) + ';\n';
}

/** --release çıktısında bir hazırlık sorununun açıklaması */
export function issueText(i) {
  switch (i.kind) {
    case 'draft': return 'durum taslak (avukat onayı gerekli)';
    case 'missing': return 'doldurulmamış alan ' + i.key;
    case 'open': return 'açık karar / çözülmemiş yer tutucu: ' + i.key;
    case 'draftNotice': return 'durum yürürlükte ama metinde TASLAK uyarısı kalmış';
    case 'effective': return `yürürlük tarihi YYYY-AA-GG değil: ${i.key || '(boş)'}`;
    default: return i.kind;
  }
}

const UI = {
  tr: { draft: 'TASLAK — avukat onayı gerekli. Bu metin yürürlükte değildir.', version: 'Sürüm', effective: 'Yürürlük', digest: 'İçerik özeti', all: 'Yasal metinler', lang: 'English', langHref: 'en/', home: 'Yasal metinler', binding: '' },
  en: { draft: 'DRAFT (TASLAK) — lawyer approval required. This text is not in force.', version: 'Version', effective: 'Effective', digest: 'Content digest', all: 'Legal texts', lang: 'Türkçe', langHref: '../', home: 'Legal texts', binding: 'Translation for information only; the Turkish text governs.' },
};
const CSP = "default-src 'none'; style-src 'unsafe-inline'; img-src 'self'; base-uri 'none'; form-action 'none'";
const STYLE = 'body{font:15px/1.55 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;max-width:820px;margin:0 auto;padding:16px 20px 48px;color:#1b1f24;background:#fff}'
  + 'header,footer{font-size:13px;color:#57606a}header{display:flex;justify-content:space-between;border-bottom:1px solid #d0d7de;padding-bottom:8px}'
  + '.draft{background:#fff3cd;border:1px solid #e0b100;padding:8px 12px;margin:12px 0;font-weight:600}'
  + 'table{border-collapse:collapse;width:100%;margin:8px 0}th,td{border:1px solid #d0d7de;padding:4px 8px;text-align:left;vertical-align:top}'
  + 'blockquote{margin:8px 0;padding:4px 12px;border-left:4px solid #e0b100;background:#fffbea}code{font-size:90%}'
  + 'footer{border-top:1px solid #d0d7de;margin-top:32px;padding-top:8px}footer a{margin-right:12px}'
  + '@media (prefers-color-scheme:dark){body{background:#0d1117;color:#e6edf3}a{color:#58a6ff}.draft{background:#3b2f00;border-color:#9e7a00}blockquote{background:#1f1a00}th,td{border-color:#30363d}}';

function page({ lang, title, body, docs, current }) {
  const u = UI[lang];
  const nav = docs.map((d) => (d.id === current ? `<b>${escapeHtml(d.title)}</b>` : `<a href="${escapeHtml(d.id)}.html">${escapeHtml(d.title)}</a>`)).join(' ');
  return `<!DOCTYPE html>
<html lang="${lang}">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${CSP}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="${docs.some((d) => d.status === STATUS_DRAFT) ? 'noindex' : 'index'}">
<title>${escapeHtml(title)} · VoltCAD</title>
<style>${STYLE}</style>
</head>
<body>
<header><a href="index.html">VoltCAD · ${escapeHtml(u.home)}</a><a href="${current ? u.langHref + escapeHtml(current) + '.html' : u.langHref + 'index.html'}" hreflang="${lang === 'tr' ? 'en' : 'tr'}">${escapeHtml(u.lang)}</a></header>
${body}
<footer>${nav}</footer>
</body>
</html>
`;
}

function docPage(d, docs) {
  const u = UI[d.lang];
  const meta = `<p><small>${escapeHtml(u.version)} ${escapeHtml(d.version)} · ${escapeHtml(u.effective)}: ${escapeHtml(d.effective || '—')} · ${escapeHtml(u.digest)} (SHA-256): <code>${d.hash.slice(0, 16)}</code></small></p>`;
  const banner = d.status === STATUS_DRAFT ? `<div class="draft">${escapeHtml(u.draft)}</div>` : '';
  const binding = u.binding ? `<p><small>${escapeHtml(u.binding)}</small></p>` : '';
  return page({ lang: d.lang, title: d.title, docs, current: d.id, body: banner + binding + meta + '\n' + renderMarkdown(d.body, { linkMode: 'static' }) });
}

function indexPage(lang, docs) {
  const u = UI[lang];
  const banner = docs.some((d) => d.status === STATUS_DRAFT) ? `<div class="draft">${escapeHtml(u.draft)}</div>` : '';
  const rows = docs.map((d) => `<tr><td><a href="${escapeHtml(d.id)}.html">${escapeHtml(d.title)}</a></td><td>${escapeHtml(d.version)}</td><td>${escapeHtml(d.effective || '—')}</td></tr>`).join('');
  return page({ lang, title: u.all, docs, current: null, body: `${banner}<h1>${escapeHtml(u.all)}</h1><table><thead><tr><th></th><th>${escapeHtml(u.version)}</th><th>${escapeHtml(u.effective)}</th></tr></thead><tbody>${rows}</tbody></table>` });
}

/** Üretilecek dosyalar: {göreli yol: içerik} */
export function outputs(docs) {
  const out = { [OUT_JS]: jsModule(docs), [OUT_COOKIE_JS]: cookieModule(docs) };
  for (const lang of LANGS) {
    const list = pickDocs(docs.filter((d) => d.lang === lang), lang);
    if (!list.length) continue;
    const dir = lang === 'tr' ? OUT_HTML : `${OUT_HTML}/${lang}`;
    out[`${dir}/index.html`] = indexPage(lang, list);
    for (const d of list) out[`${dir}/${d.id}.html`] = docPage(d, list);
  }
  return out;
}

export function run(argv = process.argv.slice(2)) {
  const rootArg = argv.find((a) => a.startsWith('--root='));
  const root = rootArg ? path.resolve(rootArg.slice(7)) : DEFAULT_ROOT;
  const docs = loadDocs(root);
  if (argv.includes('--release')) {
    const r = readiness(docs);
    if (!r.ok) {
      for (const i of r.issues) console.error(`${i.lang}/${i.id}: ${issueText(i)}`);
      console.error(`Yasal metinler canlı satışa hazır değil (${r.issues.length} sorun).`);
      return 1;
    }
    console.log('Yasal metinler canlı satışa hazır.');
    return 0;
  }
  const out = outputs(docs);
  if (argv.includes('--check')) {
    const stale = Object.entries(out).filter(([rel, txt]) => { const p = path.join(root, rel); return !fs.existsSync(p) || lf(fs.readFileSync(p, 'utf8')) !== txt; }).map(([rel]) => rel);
    // kaynağı silinmiş eski sayfa
    const htmlDir = path.join(root, OUT_HTML);
    const walk = (d) => (fs.existsSync(d) ? fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)])) : []);
    for (const p of walk(htmlDir)) { const rel = path.relative(root, p).split(path.sep).join('/'); if (!out[rel]) stale.push(rel + ' (fazla)'); }
    if (stale.length) { console.error('Güncel değil: ' + stale.join(', ') + '\nnode tools/build-legal.mjs çalıştırın.'); return 1; }
    console.log(`Yasal metinler güncel (${docs.length} belge).`);
    return 0;
  }
  for (const [rel, txt] of Object.entries(out)) {
    const p = path.join(root, rel);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, txt);
  }
  const r = readiness(docs);
  console.log(`${docs.length} belge üretildi (${Object.keys(out).length} dosya). Canlı satışa hazırlık: ${r.ok ? 'hazır' : r.issues.length + ' sorun (ayrıntı: --release)'}.`);
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) process.exitCode = run();
