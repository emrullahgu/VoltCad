// R6 — Çizgi tipi yöneticisi (LINETYPE, -LINETYPE) ve ölçekler (LTSCALE, CELTSCALE, PSLTSCALE).
// Saf mantık: src/ltypelib.js (.lin, yerleşik kitaplık) · çizim: src/textltype.js · belge: docs/features/textltype.md
import { registerCommand, registerAction, registerTool, registerMenuItem, getHost, setSysvar } from '../ext-api.js';
import { t, tn, tc, parseNum } from '../i18n.js';
import { prompt, promptTool } from '../prompt.js';
import { wcmatch } from '../ops.js';
import { tableTx } from '../tabletx.js';
import { currentVar } from '../props/common.js';
import { validateName } from '../layerstates.js';
import { mergeSince } from '../undomem.js';
import { settleSide } from '../sidestate.js';
import { parseLin, parsePattern, toLin, builtinLtypes, addLtypes, ltypeUsage, ltypeBlocker, RESERVED } from '../ltypelib.js';

const R2D = 180 / Math.PI;
const H = () => getHost();
const mdoc = (ed) => H()?.modelDoc || ed?.app?.doc || ed?.doc;
const say = (ed, m, err = false) => ed.app?.message?.(m, err);

// ------------------------------------------------------------------ ölçekler
/** LTSCALE ve PSLTSCALE: model ve paftalara birlikte, tek geri alma adımı. active: adımın yazılacağı belge */
export function setLtScales(md, lts, ps, active = md) {
  const old = { lts: md.ltscale, ps: md.psltscale };
  const apply = (v) => {
    md.ltscale = v.lts; md.psltscale = v.ps; md.dirty = true;
    for (const L of md.layouts || []) if (L._doc) { L._doc.psltscale = v.ps; L._doc.ltscale = v.lts; }
    H()?.renderer?.request?.();
  };
  if (old.lts === lts && old.ps === ps) return false;
  apply({ lts, ps });
  active.commit(t('Çizgi tipi ölçeği'), [], { undo: () => apply(old), redo: () => apply({ lts, ps }) });
  return true;
}

registerCommand(['PSLTSCALE'], 'psltscale');
registerAction('psltscale', async (ed) => {
  const md = mdoc(ed);
  let s;
  try { s = await ed.ask('string', t('PSLTSCALE — 1: pafta pencerelerinde çizgi tipi kâğıt birimiyle, 0: model birimiyle <{psltscale}>:', { psltscale: md.psltscale })); } catch { return; }
  s = String(s ?? '').trim();
  if (!s) return;
  if (s !== '0' && s !== '1') { H().toast(t('PSLTSCALE 0 veya 1 olmalı'), true); return; }
  setLtScales(md, md.ltscale || 1, +s, ed.doc);
  H().toast(`PSLTSCALE = ${md.psltscale}`);
});

// ------------------------------------------------------------------ ortak işlemler
const tx = (ed, label, fn) => tableTx({ doc: mdoc(ed), ed, lead: ed.doc, refresh: () => { ed.app?.onLayers?.(); ed.r?.request?.(); } }, label, fn);

/** Tanımları çizime yükler (tek geri alma adımı) ve sonucu bildirir */
export function loadDefs(ed, defs, { replace = false, shapes = null } = {}) {
  let r = { added: [], replaced: [], kept: [] };
  if (defs.length) tx(ed, t('Çizgi tipi yükle'), () => { r = addLtypes(mdoc(ed), defs, { replace }); });
  const parts = [tn('{n} çizgi tipi yüklendi', r.added.length)];
  if (r.replaced.length) parts.push(tn('{n} tanım yenilendi', r.replaced.length));
  if (r.kept.length) parts.push(tn('{n} tanım çizimde zaten var', r.kept.length));
  const drop = shapes ? defs.filter((d) => shapes.has(d.name.toUpperCase())).length : 0;
  if (drop) parts.push(tn('{n} tanımda SHX şekli boşluk olarak kaldı', drop));
  say(ed, parts.join(' · '));
  return r;
}
/** Geçerli çizgi tipi (yeni nesneler) */
export function setCurrentLtype(ed, name) {
  try { setSysvar('CELTYPE', name); } catch (err) { say(ed, err.message, true); return false; }
  say(ed, t('Geçerli çizgi tipi: {name}', { name }));
  return true;
}
export function deleteLtype(ed, name) {
  const doc = mdoc(ed), why = ltypeBlocker(doc, name);
  if (why) { say(ed, why, true); return false; }
  tx(ed, t('Çizgi tipini sil'), () => { doc.ltypes.delete(name.toUpperCase()); });
  say(ed, t('Çizgi tipi silindi: {name}', { name }));
  return true;
}

/** Dosya seç → metin (UTF-8; değilse Windows-1254) */
function pickText(accept) {
  const { h } = H();
  return new Promise((res) => {
    const i = h('input', { type: 'file', accept });
    i.addEventListener('cancel', () => res(null));
    i.onchange = async () => {
      const f = i.files[0];
      if (!f) { res(null); return; }
      const b = await f.arrayBuffer();
      let text;
      try { text = new TextDecoder('utf-8', { fatal: true }).decode(b); } catch { text = new TextDecoder('windows-1254').decode(b); }
      res({ name: f.name, text });
    };
    i.click();
  });
}

// ------------------------------------------------------------------ pencere
const css = 'display:block;width:100%;height:14px';
/** Tek desen örneği (SVG); gömülü yazı kutu yerine metin olarak görünür */
export function previewSvg(def, W = 150) {
  const y = 7, unit = def.total > 0 ? Math.max(def.total * 2, 1) : 1, k = W / unit;
  if (!def.pattern?.length) return `<svg viewBox="0 0 ${W} 14" style="${css}"><path d="M0 ${y}H${W}" stroke="currentColor"/></svg>`;
  let x = 0, d = '', texts = '';
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  for (let n = 0; x < W && n < 400; n++) {
    const i = n % def.pattern.length, v = def.pattern[i], w = Math.abs(v) * k, el = def.elems?.[i];
    if (v >= 0) d += `M${x.toFixed(2)} ${y}h${Math.max(w, 1).toFixed(2)}`;
    x += w;
    if (el?.flag & 2 && el.text) texts += `<text x="${(x + (el.x || 0) * k).toFixed(2)}" y="${y + 3}" font-size="8" fill="currentColor">${esc(el.text)}</text>`;
  }
  return `<svg viewBox="0 0 ${W} 14" preserveAspectRatio="none" style="${css}"><path d="${d}" stroke="currentColor" fill="none"/>${texts}</svg>`;
}
const cellSvg = (h, def) => { const td = h('td', { style: 'min-width:150px' }); td.innerHTML = previewSvg(def); return td; };
function elemText(e) {
  if (e.flag & 2) return t('yazı "{text}" ({style}, S={s}, {v}={v1}°, X={x}, Y={y})', { text: e.text, style: e.style || 'Standard', s: e.s || 1, v: e.flag & 1 ? 'A' : 'R', v1: +((e.r || 0) * R2D).toFixed(2), x: e.x, y: e.y });
  if (e.flag & 4) return t('şekil #{shape} ({style}) — SHX yok, boşluk olarak', { shape: e.shape, style: e.style || '?' });
  return '';
}
const patText = (d) => [d.pattern.map((v) => +v.toFixed(4)).join('; '), ...(d.elems || []).map(elemText).filter(Boolean)].join(' · ');

async function wideDlg(build) {
  const dlg = H().$('#dlg');
  dlg?.classList.add('wide');
  try { return await H().openDlg(build); } finally { dlg?.classList.remove('wide'); }
}
const button = (h, label, onclick, cls = 'btn', disabled = false) => h('button', { class: cls, type: 'button', disabled, onclick }, label);

/** Yükleme penceresi: yerleşik kitaplık ya da .lin dosyası; çoklu seçim */
async function loadDialog(ed) {
  const { h } = H(), doc = mdoc(ed);
  let src = { defs: builtinLtypes(), shapes: null, name: t('Yerleşik kitaplık') };
  const pickd = new Set();
  const res = await wideDlg((f, resolve, close) => {
    const body = h('tbody'), title = h('span', { class: 'muted' }), filter = h('input', { type: 'search', placeholder: t('Süz'), 'aria-label': t('Süz') });
    const rep = h('input', { type: 'checkbox' });
    const draw = () => {
      const q = filter.value.trim().toLocaleUpperCase('tr');
      title.textContent = src.name;
      body.replaceChildren(...src.defs.filter((d) => !q || `${d.name} ${d.desc}`.toLocaleUpperCase('tr').includes(q)).map((d) => {
        const c = h('input', { type: 'checkbox', checked: pickd.has(d.name), 'aria-label': d.name, onchange: () => { if (c.checked) pickd.add(d.name); else pickd.delete(d.name); } });
        return h('tr', { onclick: (ev) => { if (ev.target !== c) c.click(); } }, h('td', {}, c), h('td', { style: 'white-space:nowrap' }, d.name + (doc.ltypes.has(d.name.toUpperCase()) ? ' ✓' : '')), cellSvg(h, d), h('td', {}, d.desc || ''));
      }));
    };
    const fromFile = async () => {
      const x = await pickText('.lin,.LIN');
      if (!x) return;
      const r = parseLin(x.text);
      for (const e of r.errors.slice(0, 3)) H().toast(t('{file}, satır {line}: {name} — {msg}', { file: x.name, line: e.line, name: e.name, msg: e.message }), true);
      if (!r.defs.length) { H().toast(t('Dosyada çizgi tipi bulunamadı: {name}', { name: x.name }), true); return; }
      src = { defs: r.defs, shapes: r.shapes, name: `${x.name} (${r.defs.length})` };
      pickd.clear(); draw();
    };
    filter.addEventListener('input', draw);
    draw();
    f.append(h('h2', {}, t('Çizgi tipi yükle')),
      h('div', { class: 'row' }, button(h, t('.lin dosyası…'), fromFile, 'btn small'), title, filter),
      h('div', { style: 'overflow:auto;max-height:50vh' }, h('table', { class: 'count-table' }, h('thead', {}, h('tr', {}, ...['', t('Ad'), tc('çizgi tipi', 'Görünüm'), t('Açıklama')].map((x) => h('th', {}, x)))), body)),
      h('label', { class: 'chk' }, rep, t('Çizimde aynı adlı tanım varsa yenile')),
      h('div', { class: 'actions' }, button(h, t('Tümünü seç'), () => { for (const d of src.defs) pickd.add(d.name); draw(); }), button(h, t('İptal'), () => { resolve(null); close(); }),
        button(h, t('Yükle'), () => { resolve({ defs: src.defs.filter((d) => pickd.has(d.name)), shapes: src.shapes, replace: rep.checked }); close(); }, 'btn primary')));
  });
  if (res?.defs.length) loadDefs(ed, res.defs, res);
}

registerCommand(['LINETYPE', 'LTYPE', 'CIZGITIPI'], 'ltypeinfo');
registerAction('ltypeinfo', async (ed) => {
  const { h } = H(), doc = mdoc(ed);
  let sel = String(currentVar(doc, 'CELTYPE')).toUpperCase();
  for (;;) {
    const cur = String(currentVar(doc, 'CELTYPE')).toUpperCase(), use = ltypeUsage(doc), descs = new Map();
    const names = ['BYLAYER', 'BYBLOCK', 'CONTINUOUS', ...[...doc.ltypes.keys()].filter((k) => !RESERVED.has(k)).sort((a, b) => a.localeCompare(b))];
    if (!names.includes(sel)) sel = cur;
    const num = (v) => h('input', { type: 'text', inputmode: 'decimal', value: String(v), style: 'width:80px' });
    const lts = num(doc.ltscale || 1), cel = num(currentVar(doc, 'CELTSCALE')), ps = h('input', { type: 'checkbox', checked: doc.psltscale !== 0 });
    const act = await wideDlg((f, resolve, close) => {
      const done = (v) => { resolve(v); close(); };
      const rows = names.map((k) => {
        const d = doc.ltypes.get(k) || { pattern: [], total: 0 }, fixed = RESERVED.has(k) || k.includes('|');
        const desc = fixed ? (d.desc || '') : h('input', { value: d.desc || '', 'aria-label': `${k} — ${t('Açıklama')}`, style: 'width:100%', oninput: (ev) => descs.set(k, ev.target.value) });
        const r = h('input', { type: 'radio', name: 'vc-lt', style: 'width:auto', checked: k === sel, 'aria-label': k, onchange: () => { sel = k; } });
        return h('tr', { title: patText(d), onclick: (ev) => { if (ev.target.tagName !== 'INPUT') { r.checked = true; sel = k; } } },
          h('td', {}, r), h('td', { style: 'white-space:nowrap' + (k === cur ? ';font-weight:600' : '') }, k === cur ? `${k} (${tc('çizgi tipi', 'geçerli')})` : k), cellSvg(h, d), h('td', {}, desc), h('td', { class: 'n' }, RESERVED.has(k) ? '' : String(use.get(k) || 0)));
      });
      f.append(h('h2', {}, t('Çizgi tipleri')),
        h('div', { style: 'overflow:auto;max-height:45vh' }, h('table', { class: 'count-table' }, h('thead', {}, h('tr', {}, ...['', t('Ad'), tc('çizgi tipi', 'Görünüm'), t('Açıklama'), t('Kullanım')].map((x) => h('th', {}, x)))), h('tbody', {}, ...rows))),
        h('div', { class: 'row' }, button(h, t('Yükle…'), () => done('load'), 'btn small'), button(h, t('Geçerli yap'), () => done('current'), 'btn small'), button(h, t('Sil'), () => done('delete'), 'btn small'), button(h, t('.lin olarak kaydet…'), () => done('export'), 'btn small')),
        h('div', { class: 'row' }, h('label', {}, t('Genel ölçek LTSCALE'), lts), h('label', {}, t('Yeni nesne ölçeği CELTSCALE'), cel), h('label', { class: 'chk' }, ps, t('PSLTSCALE: paftada desen kâğıt birimiyle'))),
        h('p', { class: 'muted' }, t('Desen uzunluğu = tanım × LTSCALE × nesne çizgi tipi ölçeği (48). PSLTSCALE açıkken pafta pencerelerinde desen pencere ölçeğine bölünür; kâğıtta her pencerede aynı boyda görünür. ')),
        h('div', { class: 'actions' }, button(h, t('İptal'), () => done(null)), button(h, t('Tamam'), () => done('ok'), 'btn primary')));
    });
    if (!act) return;
    // pencerede yazılanlar her düğmede uygulanır (yükleme penceresine geçince kaybolmaz)
    const a = parseNum(lts.value), b = parseNum(cel.value), st = ed.doc.undoStack, top = st.at(-1);
    if (!(a > 0) || !(b > 0)) { H().toast(t('Ölçek sıfırdan büyük bir sayı olmalı'), true); if (act === 'ok') continue; }
    setLtScales(doc, a > 0 ? a : doc.ltscale || 1, ps.checked ? 1 : 0, ed.doc);
    if (b > 0 && b !== +currentVar(doc, 'CELTSCALE')) setSysvar('CELTSCALE', b);
    if (descs.size) tx(ed, t('Çizgi tipi açıklaması'), () => { for (const [k, v] of descs) { const d = doc.ltypes.get(k); if (d && (d.desc || '') !== v.trim()) doc.ltypes.set(k, { ...d, desc: v.trim() }); } });
    settleSide(ed.doc); mergeSince(ed.doc, st, top); // bir Tamam = bir geri alma adımı
    if (act === 'ok') return;
    if (act === 'load') await loadDialog(ed);
    else if (act === 'current') setCurrentLtype(ed, sel);
    else if (act === 'delete') deleteLtype(ed, sel);
    else if (act === 'export') await H().saveBlob('cizgi-tipleri.lin', toLin([...doc.ltypes.values()].filter((d) => d.pattern?.length)), 'text/plain', [{ name: 'LIN', extensions: ['lin'] }]);
  }
});

// ------------------------------------------------------------------ -LINETYPE
const TITLE = 'LINETYPE';
registerCommand(['-LINETYPE', '-LTYPE'], 'ltypecl');
registerTool('ltypecl', (ed) => {
  const doc = mdoc(ed);
  const root = (z) => prompt(ed, z, t('Seçenek girin'), {
    title: TITLE, or: false, inputKind: 'keyword',
    keywords: [{ key: '?', id: 'list' }, { key: 'Create', tr: 'Oluştur', id: 'create' }, { key: 'Load', tr: 'Yükle', id: 'load' }, { key: 'Set', tr: 'Ayarla', id: 'set' }],
    onKeyword: (id) => { ({ list, create, load, set })[id](z); return true; }, onEnter: () => { ed.finishTool(); return true; },
  });
  const str = (z, text, onValue, opt = {}) => prompt(ed, z, text, { title: TITLE, inputKind: 'string', ...opt, onValue: (v) => { onValue(String(v).trim()); return true; }, onEnter: opt.onEnter || (() => { root(z); return true; }) });
  const match = (names, pat) => names.filter((n) => pat.split(',').some((p) => wcmatch(n.toUpperCase(), p.trim().toUpperCase())));
  const list = (z) => {
    const text = [...doc.ltypes].map(([k, d]) => `${k}  ${d.desc || ''}  [${patText(d)}]`).join('\n');
    if (ed.app?.showText) ed.app.showText(t('Çizgi tipleri'), text); else say(ed, text);
    root(z);
  };
  const create = (z) => str(z, t('Oluşturulacak çizgi tipinin adını girin'), (name) => {
    const bad = validateName(name) || (RESERVED.has(name.toUpperCase()) ? t('{name} çizgi tipi değiştirilemez.', { name }) : doc.ltypes.has(name.toUpperCase()) ? t('"{name}" çizgi tipi zaten var.', { name }) : null);
    if (bad) { say(ed, bad, true); return; }
    const pat = (desc) => str(z, t('Deseni girin (A,çizgi,−boşluk,0=nokta…)'), (v) => {
      let p;
      try { p = parsePattern(/^a\s*,/i.test(v) ? v : `A,${v}`); if (!p.pattern.length) throw new Error(t('Desen uzunluğu sıfır olamaz.')); } catch (err) { say(ed, err.message, true); return; }
      const { shapes, ...def } = p;
      loadDefs(ed, [{ name, desc, ...def }]); root(z);
    });
    str(z, t('Açıklama metni'), pat, { spaces: true, onEnter: () => { pat(''); return true; } });
  });
  const load = (z) => str(z, t('Yüklenecek çizgi tiplerini girin (* tümü)'), (v) => {
    const names = match(builtinLtypes().map((d) => d.name), v);
    if (!names.length) { say(ed, t('Kitaplıkta eşleşen çizgi tipi yok: {v}', { v }), true); return; }
    loadDefs(ed, builtinLtypes().filter((d) => names.includes(d.name))); root(z);
  });
  const set = (z) => str(z, t('Çizgi tipi adını girin'), (v) => {
    if (!RESERVED.has(v.toUpperCase()) && !doc.ltypes.has(v.toUpperCase())) { const d = builtinLtypes().find((x) => x.name === v.toUpperCase()); if (d) loadDefs(ed, [d]); }
    if (setCurrentLtype(ed, v.toUpperCase())) root(z);
  }, { defaultText: String(currentVar(doc, 'CELTYPE')) });
  return promptTool(ed, { start: root });
});

registerMenuItem({ label: t('Çizgi tipleri…'), cmd: 'LINETYPE', run: () => getHost().editor.run('LINETYPE') });
