// Komut denetimiyle eklenen AutoCAD komutları: SKETCH, SOLID, BREAKLINE, TCIRCLE, ARCTEXT, TCOUNT, OOPS, ISOLATEOBJECTS, HIDEOBJECTS,
// UNISOLATEOBJECTS, TIME, STATUS, REGENAUTO, PTYPE ve bunların sistem değişkenleri. Belge: docs/features/komut-denetimi.md
import { registerCommand, registerAction, registerTool, registerMenuItem, registerNativeHook, registerLoadHook, registerCommitHook, getHost } from '../ext-api.js';
import { SYSVARS } from '../sysvars.js';
import { t, tn } from '../i18n.js';
import { prompt, promptTool } from '../prompt.js';
import { fmt } from '../editor.js';
import { gv, sv } from '../cmdvars.js';
import { askObjects, msg, clearSel } from '../commands/util.js';
import { sketchTool, solidTool } from '../commands/sketch.js';
import { breaklineTool, tcircleTool, arctextTool } from '../commands/express.js';

const ses = (n, type, init, desc, o = {}) => SYSVARS.define(n, { type, scope: 'session', init, default: init, desc, ...o });
const clone = (o) => structuredClone(o);
const docOf = (c) => { const d = c?.editor?.doc || c?.doc; return d?._model || d || null; }; // paftada da süre çizimindir

// ---------------------------------------------------------------- serbest çizim, dolu alan, Express
ses('SKPOLY', 'int', 0, t('SKETCH çıktısı (0 çizgi, 1 polyline, 2 spline)'), { values: [0, 1, 2] });
ses('SKETCHINC', 'real', 0.1, t('SKETCH kayıt artımı'), { min: 1e-9 });
ses('SKTOLERANCE', 'real', 0.5, t('SKETCH spline uydurma toleransı'), { min: 0 });
const tools = [
  [['SKETCH', 'SERBESTCIZIM'], 'sketch', sketchTool, t('Serbest çizim')], [['SOLID', 'SO', 'DOLUALAN'], 'solid2d', solidTool, t('2B dolu alan (SOLID)')],
  [['BREAKLINE', 'KESMECIZGISI'], 'breakline', breaklineTool, t('Kesme çizgisi')], [['TCIRCLE', 'YAZICERCEVE'], 'tcircle', tcircleTool, t('Yazıyı çerçevele')],
  [['ARCTEXT', 'YAYYAZI'], 'arctext', arctextTool, t('Yaya hizalı yazı')], [['TCOUNT', 'YAZINUMARALA'], 'tcount', tcountTool, t('Yazıları numarala')],
];
for (const [al, name, fn, label] of tools) { registerTool(name, fn); registerCommand(al, name); registerMenuItem({ label, kbd: al[0], run: () => getHost().editor.run(name) }); }

// ---------------------------------------------------------------- TCOUNT: yazılara sıra numarası
const TC = {
  x: { key: 'X', tr: 'X' }, y: { key: 'Y', tr: 'Y' }, sel: { key: 'Select-order', tr: 'Seçim sırası', id: 'select' },
  over: { key: 'Overwrite', tr: 'üzerine Yaz', id: 'overwrite' }, prefix: { key: 'Prefix', tr: 'Ön ek' }, suffix: { key: 'Suffix', tr: 'soN ek' }, find: { key: 'Find', en: 'Find and replace', tr: 'Bul ve değiştir' },
};
export const TC_SETS = [[TC.x, TC.y, TC.sel], [TC.over, TC.prefix, TC.suffix, TC.find]];
export const CMDPARITY_SETS = TC_SETS;
const isText = (it) => it?.e.type === 'TEXT' || it?.e.type === 'MTEXT';
function tcountTool(ed) {
  const title = 'TCOUNT';
  let tl, ids = [], order = 'x', start = 1, inc = 1;
  const ask = (text, o) => prompt(ed, tl, text, { title, ...o });
  const run = (place, find = '') => {
    const pos = (id) => { const b = ed.doc.items.get(id).bbox || [0, 0, 0, 0]; return [b[0], b[1]]; };
    const l = [...ids];
    if (find) { // yalnız aranan metni içerenler numara alır
      const has = l.filter((id) => String(ed.doc.items.get(id).e.text ?? '').includes(find)); l.length = 0; l.push(...has);
      if (!l.length) { ed.finishTool(t('Aranan metin seçilen yazılarda yok')); return; }
    }
    if (order === 'x') l.sort((a, b) => pos(a)[0] - pos(b)[0] || pos(b)[1] - pos(a)[1]);
    if (order === 'y') l.sort((a, b) => pos(b)[1] - pos(a)[1] || pos(a)[0] - pos(b)[0]); // yukarıdan aşağı
    const at = new Map(l.map((id, i) => [id, String(+(start + i * inc).toFixed(8))]));
    ed.doc.commit(t('Yazıları numarala'), l.map((id) => {
      const before = clone(ed.doc.items.get(id).e), after = clone(before), n = at.get(id);
      delete after._fld; delete after._fldv; // canlı alan numarayı geri silerdi
      after.text = find ? before.text.replace(find, () => n) : place === 'overwrite' ? n : place === 'prefix' ? `${n} ${before.text}` : `${before.text} ${n}`;
      return { id, before, after };
    }));
    ed.finishTool(tn('{n} yazı numaralandı', l.length));
  };
  const place = () => ask(t('Numaranın yeri'), { inputKind: 'keyword', keywords: TC_SETS[1], default: 'overwrite', onKeyword: (id) => (id === 'find' ? ask(t('Aranacak metni girin'), { inputKind: 'string', spaces: true, onEnter: place, onValue: (s) => { if (s) run(id, String(s)); else place(); return true; } }) : run(id)) });
  const num = () => ask(t('Başlangıç sayısı ve artım (başlangıç,artım)'), { inputKind: 'string', defaultText: '1,1', onEnter: place, onValue: (s) => {
    const m = String(s).split(/[,;]/).map((x) => Number(x.trim()));
    if (m.length > 2 || !m.every(Number.isFinite) || m[1] === 0) { msg(ed, t('İki sayı bekleniyordu (ör. 1,1)'), true); return true; }
    start = m[0]; inc = m[1] ?? 1; place(); return true;
  } });
  const got = (l) => { ids = l; if (!ids.length) { ed.finishTool(t('Yazı seçilmedi')); return; } ask(t('Seçilenler nasıl sıralansın?'), { inputKind: 'keyword', keywords: TC_SETS[0], default: 'x', onKeyword: (id) => { order = id; num(); } }); };
  return promptTool(ed, { start(tt) { tl = tt; const pre = [...ed.sel].filter((id) => isText(ed.doc.items.get(id))); if (pre.length) got(pre); else askObjects(ed, tl, { title, filter: isText, onDone: got }); } });
}

// ---------------------------------------------------------------- nesne yalıtımı (geçici; dosyaya yazılmaz)
SYSVARS.define('OBJECTISOLATIONMODE', { type: 'int', scope: 'session', init: 0, default: 0, values: [0], readOnly: true, desc: t('Yalıtılan / gizlenen nesneler oturumla sınırlıdır (0: kaydedilmez)') });
function setHidden(ed, next, label) {
  const doc = ed.doc, was = doc._isoHidden || null;
  const put = (s) => { doc._isoHidden = s && s.size ? s : null; ed.r.cacheView = null; ed.r.request?.(); };
  put(next); doc.commit(label, [], { undo: () => put(was), redo: () => put(next) });
  clearSel(ed);
}
const isoTool = (hide) => (ed) => {
  const title = hide ? 'HIDEOBJECTS' : 'ISOLATEOBJECTS';
  const done = (ids) => {
    if (!ids.length) { ed.finishTool(t('Nesne seçilmedi')); return; }
    const h = new Set(ed.doc._isoHidden || []), keep = new Set(ids);
    if (hide) for (const id of ids) h.add(id); else for (const id of ed.doc.order) if (!keep.has(id)) h.add(id);
    const n = h.size - (ed.doc._isoHidden?.size || 0);
    ed.finishTool();
    setHidden(ed, h, hide ? t('Nesneleri gizle') : t('Nesneleri yalıt'));
    msg(ed, tn('{n} nesne gizlendi (UNISOLATEOBJECTS ile geri gelir)', n));
  };
  const pre = [...ed.sel];
  return promptTool(ed, { start(tl) { if (!pre.length) askObjects(ed, tl, { title, onDone: done }); }, autoRun: pre.length ? () => done(pre) : null }); // ön seçim: istemsiz biter
};
registerTool('isolateobjects', isoTool(false)); registerCommand(['ISOLATEOBJECTS', 'NESNEYALIT'], 'isolateobjects');
registerTool('hideobjects', isoTool(true)); registerCommand(['HIDEOBJECTS', 'NESNEGIZLE'], 'hideobjects');
registerAction('unisolateobjects', (ed) => {
  const n = ed.doc._isoHidden?.size || 0;
  if (!n) { msg(ed, t('Gizli nesne yok')); return; }
  setHidden(ed, null, t('Nesne yalıtımını sonlandır')); msg(ed, tn('{n} nesne yeniden gösterildi', n));
});
registerCommand(['UNISOLATEOBJECTS', 'NESNEYALITBITIR'], 'unisolateobjects');
registerMenuItem({ label: t('Nesneleri yalıt'), kbd: 'ISOLATEOBJECTS', run: () => getHost().editor.run('isolateobjects') });
registerMenuItem({ label: t('Nesneleri gizle'), kbd: 'HIDEOBJECTS', run: () => getHost().editor.run('hideobjects') });
registerMenuItem({ label: t('Nesne yalıtımını sonlandır'), kbd: 'UNISOLATEOBJECTS', run: () => getHost().editor.run('unisolateobjects') });

// ---------------------------------------------------------------- OOPS: son silinenleri geri getirir (sonraki işlemler korunur)
// doc._lastErased: son silme adımının {id, before, index} kayıtları (document.js deleteIds; başka bir komutun yalnız silen adımı buradan)
// Kayıt geri alma ile birlikte yürür (oopsAt: adım → {önce, sonra}): SİL geri alınınca ondan önceki silme geçerli olur, OOPS geri alınınca yeniden OOPS yapılabilir
const oopsAt = new WeakMap();
registerCommitHook(({ doc, kind, op }) => {
  if (!op) return;
  if (kind === 'commit') { oopsAt.set(op, { was: doc._lastErased || null }); if (op.changes?.length && op.changes.every((c) => c.before && !c.after)) doc._lastErased = op.changes; return; }
  const q = kind === 'undo' || kind === 'redo' ? oopsAt.get(op) : null;
  if (q && kind === 'undo') { q.now = doc._lastErased; doc._lastErased = q.was; } else if (q) doc._lastErased = q.now ?? null;
});
registerAction('oops', (ed) => {
  const doc = ed.doc, gone = (doc._lastErased || []).filter((c) => !doc.items.has(c.id));
  const l = gone.filter((c) => c.before.type !== 'INSERT' || doc.blocks.has(c.before.name)); // tanımı bu arada temizlenen (PURGE) blok geri gelmez
  if (!gone.length) { msg(ed, t('Geri getirilecek silinmiş nesne yok')); return; }
  // silme sırasının tersiyle ve kayıtlı konumla: nesne çizim sırasındaki eski yerine döner
  if (l.length) doc.commit(t('Silinenleri geri getir'), [...l].reverse().map((c) => ({ id: c.id, before: null, after: clone(c.before), index: c.index })));
  doc._lastErased = null;
  if (l.length) msg(ed, tn('{n} nesne geri getirildi', l.length));
  if (l.length < gone.length) msg(ed, tn('{n} blok geri getirilemedi: tanımı artık çizimde yok', gone.length - l.length), true);
});
registerCommand(['OOPS', 'SILINENIGETIR'], 'oops');
registerMenuItem({ label: t('Son silinenleri geri getir'), kbd: 'OOPS', run: () => getHost().editor.run('oops') });

// ---------------------------------------------------------------- TIME
const times = new WeakMap();
/** Belgenin süre kaydı: oluşturma, son değişiklik, toplam düzenleme (ms) ve kronometre */
export function timeOf(doc, now = Date.now()) {
  let q = times.get(doc);
  if (!q) times.set(doc, q = { created: now, known: true, updated: null, acc: 0, since: now, on: true, tAcc: 0, tSince: now });
  return q;
}
export const editMs = (q, now = Date.now()) => q.acc + Math.max(0, now - q.since);
export const timerMs = (q, now = Date.now()) => q.tAcc + (q.on ? Math.max(0, now - q.tSince) : 0);
const TEMPLATE_TD = 2461372.785474537; // src/dxf-template.js: VoltCAD'in DXF çıktısındaki sabit değer gerçek tarih değildir
const fromJd = (j) => { if (!(j > 2000000 && j < 5000000) || Math.abs(j - TEMPLATE_TD) < 1e-8) return null; const u = new Date((Math.floor(j) - 2440588) * 86400000); return new Date(u.getUTCFullYear(), u.getUTCMonth(), u.getUTCDate()).getTime() + Math.round((j % 1) * 86400000); };
/**
 * Yeni içerik yüklendi: aynı CadDocument yeniden kullanılır; önceki çizimin gizlenenleri, silinenleri ve süresi taşınmaz.
 * td: DWG / DXF başlığındaki {create, update, edit} (Jülyen gün). fresh: dosyadan gelmeyen yeni çizim.
 */
function reset(doc, td = null, fresh = false) {
  const now = Date.now(), c = fresh ? now : fromJd(td?.create);
  doc._isoHidden = null; doc._lastErased = null;
  times.set(doc, { created: c ?? now, known: c != null, updated: c != null && !fresh ? fromJd(td.update) : null, acc: c != null && td?.edit > 0 ? td.edit * 86400000 : 0, since: now, on: true, tAcc: 0, tSince: now });
}
registerNativeHook({
  key: 'time',
  save: (doc) => { const q = doc && times.get(doc); return q ? { v: 1, created: q.known ? q.created : null, updated: q.updated, edit: Math.round(editMs(q)) } : undefined; },
  load: (doc, d) => { if (!doc) return; reset(doc); if (!d) return; const n = (v) => (Number.isFinite(v) && v >= 0 ? v : null), now = Date.now(); times.set(doc, { created: n(d.created) ?? now, known: n(d.created) != null, updated: n(d.updated), acc: n(d.edit) ?? 0, since: now, on: true, tAcc: 0, tSince: now }); },
});
registerLoadHook((db, doc) => reset(doc, db?.times, !db?.times && !db?.entities?.length && Object.keys(db?.header || {}).every((k) => k === 'INSUNITS'))); // main.js newDrawing
registerCommitHook(({ doc }) => { timeOf(doc._model || doc).updated = Date.now(); }); // pafta belgesinin süresi çizimindir
const span = (ms) => { const s = Math.floor(ms / 1000), d = Math.floor(s / 86400), p = (n) => String(n).padStart(2, '0'); return `${d ? tn('{n} gün', d) + ' ' : ''}${p(Math.floor(s / 3600) % 24)}:${p(Math.floor(s / 60) % 60)}:${p(s % 60)}`; };
const when = (ms) => { const d = new Date(ms), p = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`; };
export function timeText(doc, now = Date.now()) {
  const q = timeOf(doc, now), row = (a, b) => `${a}: ${b}`;
  return [
    row(t('Şimdiki zaman'), when(now)), row(t('Oluşturma'), q.known ? when(q.created) : t('bilinmiyor (dosyadan okunmadı)')),
    row(t('Son değişiklik'), q.updated ? when(q.updated) : t('yok')), row(t('Toplam düzenleme süresi'), span(editMs(q, now))),
    row(t('Kronometre'), `${span(timerMs(q, now))} (${q.on ? t('açık') : t('kapalı')})`),
  ].join('\n');
}
const TM = { display: { key: 'Display', tr: 'Göster' }, on: { key: 'ON', tr: 'AÇ', id: 'on' }, off: { key: 'OFF', tr: 'KAPAT', id: 'off' }, reset: { key: 'Reset', tr: 'Sıfırla' } };
export const TM_SETS = [[TM.display, TM.on, TM.off, TM.reset], [TM.on, TM.off]];
const report = (ed, title, s) => { if (!ed.app.showText?.(title, s)) msg(ed, s); };
registerTool('timecmd', (ed) => promptTool(ed, {
  start(tl) {
    const doc = getHost()?.modelDoc || ed.doc, q = timeOf(doc);
    const again = () => prompt(ed, tl, t('Kronometre seçeneği girin'), { title: 'TIME', inputKind: 'keyword', keywords: TM_SETS[0], onEnter: () => ed.finishTool(), onKeyword: (id) => {
      const now = Date.now();
      if (id === 'display') report(ed, 'TIME', timeText(doc));
      if (id === 'on' && !q.on) { q.on = true; q.tSince = now; }
      if (id === 'off' && q.on) { q.tAcc = timerMs(q, now); q.on = false; }
      if (id === 'reset') { q.tAcc = 0; q.tSince = now; }
      if (id !== 'display') msg(ed, `${t('Kronometre')}: ${span(timerMs(q, now))} (${q.on ? t('açık') : t('kapalı')})`);
      again();
    } });
    report(ed, 'TIME', timeText(doc)); again();
  },
}));
registerCommand(['TIME', 'ZAMAN'], 'timecmd');
registerMenuItem({ label: t('Düzenleme süresi (TIME)'), kbd: 'TIME', run: () => getHost().editor.run('timecmd') });

// ---------------------------------------------------------------- STATUS
export function statusText(ed) {
  const d = ed.doc, g = (n) => { try { return SYSVARS.get(n, { editor: ed, app: ed.app, doc: d }); } catch { return undefined; } };
  const f = (v) => (Array.isArray(v) ? v.map((x) => fmt(x)).join(', ') : typeof v === 'number' ? fmt(v) : v == null ? '—' : String(v)), onoff = (v) => (v ? t('açık') : t('kapalı'));
  const lwText = (v) => ({ [-1]: 'BYLAYER', [-2]: 'BYBLOCK', [-3]: t('Varsayılan') }[v] ?? (typeof v === 'number' ? `${fmt(v / 100)} mm` : f(v)));
  const ext = d.extents?.(), V = ed.r.view, W = (ed.r.W || 0) / 2 / V.s, H = (ed.r.H || 0) / 2 / V.s;
  const rows = [
    [t('Dosya'), g('DWGNAME') || t('Adsız çizim')], [t('Nesne sayısı'), d.order.length], [t('Gizlenen nesne'), d._isoHidden?.size || 0],
    [t('Model uzamı'), ext ? `${f([ext[0], ext[1]])}  —  ${f([ext[2], ext[3]])}` : t('çizim boş')], [t('Ekran'), `${f([V.cx - W, V.cy - H])}  —  ${f([V.cx + W, V.cy + H])}`],
    [t('Yakalama aralığı'), f(g('SNAPUNIT'))], [t('Izgara aralığı'), f(g('GRIDUNIT'))], [t('Geçerli katman'), f(g('CLAYER'))], [t('Geçerli renk'), f(g('CECOLOR'))],
    [t('Geçerli çizgi tipi'), f(g('CELTYPE'))], [t('Geçerli çizgi kalınlığı'), lwText(g('CELWEIGHT'))],
    [t('Yardımcılar'), `${t('ızgara')} ${onoff(g('GRIDMODE'))}, ${t('yakalama')} ${onoff(g('SNAPMODE'))}, ortho ${onoff(ed.ortho)}, polar ${onoff(ed.polar)}, osnap ${onoff(ed.osnap)}`],
  ];
  return rows.map(([a, b]) => `${a}: ${b}`).join('\n');
}
registerAction('statuscmd', (ed) => report(ed, 'STATUS', statusText(ed)));
registerCommand(['STATUS', 'DURUM'], 'statuscmd');
registerMenuItem({ label: t('Çizim durumu (STATUS)'), kbd: 'STATUS', run: () => getHost().editor.run('statuscmd') });

// ---------------------------------------------------------------- REGENAUTO
ses('REGENMODE', 'int', 1, t('Otomatik yeniden oluşturma (VoltCAD çizimi her zaman güncel tutar; değer uyumluluk içindir)'), { values: [0, 1] });
registerTool('regenauto', (ed) => promptTool(ed, { start(tl) {
  prompt(ed, tl, t('Kip girin'), { title: 'REGENAUTO', inputKind: 'keyword', keywords: TM_SETS[1], default: gv(ed, 'REGENMODE') ? 'on' : 'off', onKeyword: (id) => { sv(ed, 'REGENMODE', id === 'on' ? 1 : 0); ed.finishTool(t('VoltCAD çizimi her zaman güncel tutar; ayar yalnız uyumluluk için saklanır')); } });
} }));
registerCommand(['REGENAUTO'], 'regenauto');

// ---------------------------------------------------------------- PTYPE: nokta stili
export const PD_STYLES = [0, 1, 2, 3, 4].concat([0, 1, 2, 3, 4].map((b) => b + 32), [0, 1, 2, 3, 4].map((b) => b + 64), [0, 1, 2, 3, 4].map((b) => b + 96));
/** Nokta stili simgesi (24×24 SVG yolu) */
export function pointGlyph(mode) {
  const b = mode & 7, s = ['M11.5 12h1', '', 'M4 12h16M12 4v16', 'M6 6l12 12M18 6L6 18', 'M12 12V5'][b] ?? '';
  return s + (mode & 32 ? 'M18 12a6 6 0 1 0-12 0a6 6 0 1 0 12 0' : '') + (mode & 64 ? 'M6 6h12v12H6z' : '');
}
function ptypeDialog(ed, H) {
  const { h } = H; let mode = gv(ed, 'PDMODE'); const size = gv(ed, 'PDSIZE');
  return H.openDlg((f, resolve, close) => {
    const grid = h('div', { role: 'radiogroup', style: 'display:grid;grid-template-columns:repeat(5,44px);gap:6px' });
    const paint = () => { for (const b of grid.children) { const on = +b.dataset.mode === mode; b.setAttribute('aria-checked', String(on)); b.style.outline = on ? '2px solid currentColor' : ''; } };
    for (const m of PD_STYLES) {
      const b = h('button', { type: 'button', class: 'btn small', role: 'radio', title: `PDMODE ${m}`, 'data-mode': String(m), onclick: () => { mode = m; paint(); } });
      const ns = 'http://www.w3.org/2000/svg', svg = document.createElementNS(ns, 'svg'), p = document.createElementNS(ns, 'path');
      svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('width', '24'); svg.setAttribute('height', '24'); p.setAttribute('d', pointGlyph(m)); p.setAttribute('fill', 'none'); p.setAttribute('stroke', 'currentColor');
      svg.append(p); b.append(svg); grid.append(b);
    }
    const val = h('input', { value: String(Math.abs(size) || 5), style: 'width:90px' }), rel = h('select', {}, h('option', { value: 'rel', selected: size <= 0 }, t('Ekrana göre (%)')), h('option', { value: 'abs', selected: size > 0 }, t('Mutlak (çizim birimi)')));
    const info = h('p', { class: 'muted' });
    const ok = () => {
      const n = Number(String(val.value).trim().replace(',', '.'));
      if (!(n > 0) || !Number.isFinite(n)) { info.textContent = t('Nokta boyutu sıfırdan büyük olmalı'); return; }
      sv(ed, 'PDMODE', mode); sv(ed, 'PDSIZE', rel.value === 'rel' ? (n === 5 ? 0 : -n) : n); resolve(true); close();
    };
    f.append(h('h2', {}, t('Nokta stili (PTYPE)')), grid, h('div', { class: 'row', style: 'gap:6px' }, h('label', {}, t('Nokta boyutu'), val), rel), info,
      h('div', { class: 'actions' }, h('button', { type: 'button', class: 'btn', onclick: () => { resolve(null); close(); } }, t('İptal')), h('button', { type: 'button', class: 'btn primary', onclick: ok }, t('Tamam'))));
    paint();
  });
}
registerAction('ptype', (ed) => { const H = getHost(); if (H?.openDlg) ptypeDialog(ed, H); else msg(ed, `PDMODE = ${gv(ed, 'PDMODE')}  PDSIZE = ${gv(ed, 'PDSIZE')}`); });
registerCommand(['PTYPE', 'DDPTYPE', 'NOKTASTILI'], 'ptype');
registerMenuItem({ label: t('Nokta stili…'), kbd: 'PTYPE', run: () => getHost().editor.run('ptype') });

// ---------------------------------------------------------------- sistem değişkenleri
const ro = (n, type, desc, get) => SYSVARS.define(n, { type, scope: 'session', readOnly: true, desc, get });
/** Jülyen gün sayısı (AutoCAD DATE biçimi; yerel saat, tam sayı kısmı gece yarısında artar) */
export const julian = (ms) => { const d = new Date(ms), day = Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86400000 + 2440588; return day + (d.getHours() * 3600 + d.getMinutes() * 60 + d.getSeconds() + d.getMilliseconds() / 1000) / 86400; };
ro('DATE', 'real', t('Geçerli tarih ve saat (Jülyen gün)'), () => julian(Date.now()));
ro('TDCREATE', 'real', t('Çizimin oluşturulma zamanı (Jülyen gün; bilinmiyorsa 0)'), (c) => { const d = docOf(c); if (!d) return undefined; const q = timeOf(d); return q.known ? julian(q.created) : 0; });
ro('TDUPDATE', 'real', t('Son değişiklik zamanı (Jülyen gün; yoksa 0)'), (c) => { const d = docOf(c); if (!d) return undefined; const q = timeOf(d); return q.updated ? julian(q.updated) : 0; });
ro('TDINDWG', 'real', t('Toplam düzenleme süresi (gün)'), (c) => { const d = docOf(c); return d ? editMs(timeOf(d)) / 86400000 : undefined; });
ro('TDUSRTIMER', 'real', t('Kullanıcı kronometresi (gün)'), (c) => { const d = docOf(c); return d ? timerMs(timeOf(d)) / 86400000 : undefined; });
ro('VIEWSIZE', 'real', t('Görünümün yüksekliği (çizim birimi)'), (c) => { const r = c?.editor?.r; return r?.view?.s > 0 ? r.H / r.view.s : undefined; });
ro('SCREENSIZE', 'point', t('Tuval boyutu (piksel)'), (c) => { const r = c?.editor?.r; return r ? [r.W, r.H] : undefined; });
ro('HANDLES', 'int', t('Nesne tutamaçları (her zaman açık)'), () => 1);
ro('CMDNAMES', 'string', t('Çalışan komutun adı'), (c) => (c?.editor ? String(c.editor.tool?.name || '').toUpperCase() : undefined));
ro('CMDACTIVE', 'int', t('Komut etkin mi (0 yok, 1 var)'), (c) => (c?.editor ? (c.editor.tool ? 1 : 0) : undefined));
const compat = (n, init, values, desc) => ses(n, 'int', init, t('{desc} — LISP / betik uyumluluğu için saklanır, davranışı değiştirmez', { desc }), { values });
compat('CMDECHO', 1, [0, 1], t('LISP komut yankısı'));
compat('CMDDIA', 1, [0, 1], t('Komut diyalogları'));
compat('EXPERT', 0, [0, 1, 2, 3, 4, 5], t('Onay sorularının düzeyi'));
compat('ATTREQ', 1, [0, 1], t('Eklerken öznitelik sorma'));
compat('ATTDIA', 1, [0, 1], t('Öznitelik diyaloğu'));
compat('HIGHLIGHT', 1, [0, 1], t('Seçim vurgusu'));
compat('BLIPMODE', 0, [0, 1], t('İz işaretleri'));
compat('NOMUTT', 0, [0, 1], t('İletileri susturma'));
compat('DRAGMODE', 2, [0, 1, 2], t('Sürükleme gösterimi'));
compat('MENUECHO', 0, Array.from({ length: 16 }, (_, i) => i), t('Menü yankısı'));
