// Yazı stilleri (STYLE) ve çizgi tipleri (LTYPE, PSLTSCALE) — arayüz.
// Hesap/ayrıştırma src/textltype.js içinde; burada yalnız kayıt ve diyaloglar.
import { registerCommand, registerAction, registerMenuItem, registerSysvar, registerDxfFinalizer, registerTool, getHost } from '../ext-api.js';
import { currentTextStyle, findTextStyle, textStyleFinalize } from '../text/curstyle.js';
import { styleUsage } from '../text/styleuse.js';
import { sysvarTool } from './gaptol.js';
import { fontFor, DEFAULT_FONT, withFont } from '../textltype.js';
import { t } from '../i18n.js';
import { shxEnabled, resolveShx, mappedTtf, BUILTIN_KEY } from '../shx/registry.js'; // Ü2.9

const R2D = 180 / Math.PI;

/** Pafta belgeleri model değerleriyle eşitlenir; full: yazı ilkelleri yeniden üretilir (stil tablosu paylaşılır) */
function rebuild(md, full) {
  if (full) md.rebuildAll();
  for (const L of md.layouts || []) if (L._doc) { L._doc.psltscale = md.psltscale; L._doc.ltscale = md.ltscale; if (full) L._doc.rebuildAll(); }
  getHost().renderer.request();
}

function fontLabel(file) {
  const f = fontFor(file);
  // Ü2.9: SHX tek çizgili çizim açıkken gerçekte kullanılan yazı tipi (yüklü dosya, eşleme, FONTALT ya da yerleşik)
  if ((f.kind === 'shx' || f.kind === 'shx?') && shxEnabled()) {
    const r = resolveShx(file);
    const used = r.key === BUILTIN_KEY ? t('yerleşik çizgi yazı tipi') : r.key + '.shx';
    return `${used} · ${{ file: t('SHX bulundu'), map: t('eşleme'), alt: 'FONTALT', builtin: t('SHX bulunamadı') }[r.via]}`;
  }
  if (f.kind === 'ttf' && mappedTtf(file)) return `${mappedTtf(file)} · TrueType (${t('eşleme')})`;
  const fam = f.family === DEFAULT_FONT ? 'Arial' : f.family.split(',')[0].replace(/['"]/g, '').trim();
  const kind = { shx: t('SHX yaklaşımı'), 'shx?': t('bilinmeyen SHX'), ttf: 'TrueType', none: t('varsayılan') }[f.kind];
  // bilinmeyen TrueType: dosya adı aile adı olarak denenir; sistemde yoksa tarayıcı Arial'a düşer
  const guess = f.kind === 'ttf' && f.family.startsWith(`"${f.base}"`) ? t(' (yüklü değilse Arial)') : '';
  return `${fam}${f.italic ? t(' italik') : ''} · ${kind}${guess}`;
}
/** Geniş diyalog (tablo); kapanınca normal genişliğe döner */
async function wideDlg(H, build) {
  const dlg = H.$('#dlg');
  dlg?.classList.add('wide');
  try { return await H.openDlg(build); } finally { dlg?.classList.remove('wide'); }
}

// ---------------- TEXTSTYLE: geçerli yazı stili ----------------
registerSysvar('TEXTSTYLE', {
  type: 'string', scope: 'drawing', default: 'Standard', desc: t('Yeni yazıların stili'),
  normalize: (v) => { const n = findTextStyle(getHost()?.modelDoc, v); if (!n) throw new Error(t('Yazı stili yok: {name}', { name: String(v ?? '') })); return n; },
  get: (c) => (c?.doc && typeof c.doc === 'object' ? currentTextStyle(c.doc) : undefined),
  set: (v, c) => { const d = c?.doc; if (d && typeof d === 'object' && currentTextStyle(d) !== v) { (d.header ||= {}).TEXTSTYLE = v; d.dirty = true; } }, // aynı değer (açılışta geri yükleme) çizimi kirletmez
});
registerCommand(['TEXTSTYLE'], 'sv_textstyle');
registerTool('sv_textstyle', (ed) => sysvarTool(ed, 'TEXTSTYLE'));
registerDxfFinalizer(textStyleFinalize);

// ---------------- STYLE: yazı stilleri ----------------
registerCommand(['STYLE', 'ST', 'YAZISTILI'], 'textstyle');
registerAction('textstyle', async () => {
  const H = getHost(), md = H.modelDoc, { h } = H;
  const snap = () => new Map([...md.textStyles].map(([k, v]) => [k, { ...v }]));
  const before = snap();
  if (!before.has('STANDARD')) before.set('STANDARD', { name: 'Standard', font: 'txt', bigFont: '', widthFactor: 1, obliqueAngle: 0, fixedHeight: 0, lastHeight: 2.5, generation: 0, shape: false, vertical: false });
  const rows = [], used = styleUsage(md), curKey = currentTextStyle(md).toUpperCase();
  const num = (v, step = 'any') => h('input', { type: 'number', step, value: String(+(+v).toFixed(6)), style: 'width:72px' });
  const addRow = (st, isNew = false) => {
    const name = isNew ? h('input', { value: st.name, style: 'width:110px' }) : null;
    const font = h('input', { value: st.font || '', style: 'width:110px', disabled: st.shape });
    const fam = h('span', { class: 'muted' }, st.shape ? t('şekil dosyası (çizilmez)') : fontLabel(st.font));
    font.addEventListener('input', () => { fam.textContent = fontLabel(font.value); });
    const ver = h('input', { type: 'checkbox', checked: !!st.vertical, disabled: st.shape, title: t('Düşey yazı (yalnız SHX yazı tipinde çizilir)') });
    const key = String(st.name).toUpperCase(), cur = h('input', { type: 'radio', name: 'vc-curstyle', disabled: st.shape, checked: !isNew && key === curKey, title: t('Yeni yazılar bu stille eklenir') });
    const row = { st, name, font, cur, ver };
    const canDel = isNew || !(used.has(key) || key === 'STANDARD');
    const del = h('button', { class: 'btn small', type: 'button', disabled: !canDel, title: canDel ? t('Stili sil') : t('Stil kullanılıyor; silinemez'), onclick: () => { row.gone = true; if (cur.checked) { const s0 = rows.find((r) => String(r.st.name).toUpperCase() === 'STANDARD'); if (s0) s0.cur.checked = true; } row.tr.remove(); } }, '×');
    const fh = num(st.fixedHeight || 0), wf = num(st.widthFactor || 1), ob = num((st.obliqueAngle || 0) * R2D);
    Object.assign(row, { fh, wf, ob });
    rows.push(row);
    return row.tr = h('tr', {}, h('td', {}, cur), h('td', {}, name || st.name), h('td', {}, font), h('td', { style: 'white-space:nowrap' }, fam), h('td', {}, fh), h('td', {}, wf), h('td', {}, ob), h('td', {}, ver), h('td', {}, del));
  };
  const res = await wideDlg(H, (f, resolve, close) => {
    const body = h('tbody', {}, ...[...before].filter(([k]) => !k.includes('|')).map(([, s]) => addRow(s)) /* dış referansın stilleri dosyasından gelir */);
    f.append(h('h2', {}, t('Yazı stilleri (STYLE)')),
      h('div', { style: 'overflow:auto;max-height:50vh' }, h('table', { class: 'count-table panel-table' },
        h('thead', {}, h('tr', {}, ...[t('Geçerli'), t('Stil'), t('Yazı tipi dosyası'), t('Ekranda kullanılan'), t('Sabit yük.'), t('Genişlik'), t('Eğiklik °'), t('Düşey'), ''].map((tt) => h('th', {}, tt)))), body)),
      h('p', { class: 'muted' }, t('Autodesk SHX dosyaları programla gelmez: yüklediğiniz SHX dosyası (EKSIKFONT / SHXYUKLE) yoksa SHX stilleri yerleşik tek çizgili yazı tipiyle çizilir (VCSHXDRAW 0: eski TrueType yaklaşımı). '),
        t('Tek satırlı yazı (TEXT/ATTRIB) genişlik ve eğikliği nesnenin kendi değeridir; stili değiştirmek mevcut tek satırlı yazıları değiştirmez (yalnız yazı tipi). Çok satırlı yazı (MTEXT) stilin genişlik ve eğikliğini kullanır. Sabit yükseklik 0 ise yükseklik serbesttir. Bir yazının stili (ve TEXT için genişlik/eğiklik) Özellik panelinden değiştirilir.')),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => body.append(addRow({ name: `Stil${rows.length + 1}`, font: 'romans.shx', widthFactor: 1, obliqueAngle: 0, fixedHeight: 0 }, true)) }, t('Yeni stil')),
        h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('Kapat')),
        h('button', { class: 'btn primary', type: 'button', onclick: () => { resolve(true); close(); } }, t('Uygula'))));
  });
  if (!res) return;
  const after = new Map([...before].filter(([k]) => k.includes('|') || md.textStyles.has(k))); // sıra ve bağımlı stiller korunur
  const seen = new Set();
  let newCur = 'Standard';
  for (const r of rows) {
    if (r.gone) continue;
    const nm = (r.name ? r.name.value : r.st.name).trim();
    if (!nm || nm.includes('|') || seen.has(nm.toUpperCase())) continue;
    seen.add(nm.toUpperCase());
    const wf = +r.wf.value, ob = +r.ob.value, fh = +r.fh.value;
    // u2-9-shx-font: withFont — yazı tipi değiştiyse eski TrueType aile adı (XDATA) atılır
    after.set(nm.toUpperCase(), { ...withFont(r.st, r.font.value.trim() || r.st.font || ''), name: nm, widthFactor: wf > 0 ? wf : 1,
      obliqueAngle: Math.abs(ob) <= 85 ? ob / R2D : (r.st.obliqueAngle || 0), fixedHeight: fh > 0 ? fh : 0, vertical: !!r.ver.checked });
    if (r.cur.checked) newCur = nm;
  }
  const set = (m) => { md.textStyles.clear(); for (const [k, v] of m) md.textStyles.set(k, { ...v }); rebuild(md, true); };
  const old = snap();
  if (newCur.toUpperCase() !== curKey) { (md.header ||= {}).TEXTSTYLE = newCur; md.dirty = true; } // geçerli stil geri alma dışıdır (AutoCAD gibi)
  if (JSON.stringify([...old]) === JSON.stringify([...after])) { if (newCur.toUpperCase() !== curKey) H.toast(t('Geçerli yazı stili: {name}', { name: newCur })); return; }
  set(after);
  // geri al adımı etkin belgeye (paftadayken pafta belgesi) yazılır: U/REDO bulunulan sekmede çalışır; işlemler model belgesine uygulanır
  H.doc.commit(t('Yazı stilleri'), [], { undo: () => set(old), redo: () => set(after) });
  H.toast(t('{size} yazı stili uygulandı', { size: after.size }));
});

// ---------------- Çizgi tipleri: liste, LTSCALE, PSLTSCALE ----------------
function elemText(e) {
  if (e.flag & 2) return t('yazı "{text}" ({style}, S={s}, {v}={v1}°, X={x}, Y={y})', { text: e.text, style: e.style || 'Standard', s: e.s || 1, v: e.flag & 1 ? 'A' : 'R', v1: +((e.r || 0) * R2D).toFixed(2), x: e.x, y: e.y });
  if (e.flag & 4) return t('şekil #{shape} ({style}) — SHX yok, boşluk olarak', { shape: e.shape, style: e.style || '?' });
  return '';
}
function setLtScales(md, lts, ps, active = md) {
  const old = { lts: md.ltscale, ps: md.psltscale };
  const apply = (v) => { md.ltscale = v.lts; md.psltscale = v.ps; md.dirty = true; rebuild(md, false); };
  if (old.lts === lts && old.ps === ps) return false;
  apply({ lts, ps });
  active.commit(t('Çizgi tipi ölçeği'), [], { undo: () => apply(old), redo: () => apply({ lts, ps }) });
  return true;
}

registerCommand(['LINETYPE', 'LTYPE', 'CIZGITIPI'], 'ltypeinfo');
registerAction('ltypeinfo', async () => {
  const H = getHost(), md = H.modelDoc, { h } = H;
  const used = new Map();
  const count = (n) => { if (n) used.set(n, (used.get(n) || 0) + 1); };
  for (const it of md.items.values()) count((it.e.lineType || '').toUpperCase());
  for (const L of md.layers.values()) count(L.lt);
  const lts = h('input', { type: 'number', step: 'any', min: '0', value: String(md.ltscale || 1), style: 'width:90px' });
  const ps = h('input', { type: 'checkbox', checked: md.psltscale !== 0 });
  const res = await wideDlg(H, (f, resolve, close) => {
    const rows = [...md.ltypes.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([k, d]) => h('tr', {},
      h('td', {}, k), h('td', {}, d.desc || ''), h('td', { class: 'n', style: 'white-space:nowrap' }, d.pattern.map((v) => +v.toFixed(4)).join('; ')),
      h('td', {}, (d.elems || []).map(elemText).filter(Boolean).join('; ') || '—'), h('td', { class: 'n' }, String(used.get(k) || 0))));
    f.append(h('h2', {}, t('Çizgi tipleri')),
      h('div', { style: 'overflow:auto;max-height:45vh' }, h('table', { class: 'count-table' },
        h('thead', {}, h('tr', {}, ...[t('Ad'), t('Açıklama'), t('Desen (birim)'), t('Gömülü öğe'), t('Kullanım')].map((tt) => h('th', {}, tt)))), h('tbody', {}, ...rows))),
      h('div', { class: 'row' }, h('label', {}, t('Genel ölçek LTSCALE'), lts), h('label', { class: 'chk' }, ps, t('PSLTSCALE: paftada desen kâğıt birimiyle'))),
      h('p', { class: 'muted' }, t('Desen uzunluğu = tanım × LTSCALE × nesne çizgi tipi ölçeği (48). PSLTSCALE açıkken pafta pencerelerinde desen pencere ölçeğine bölünür; kâğıtta her pencerede aynı boyda görünür. '),
        t('Gömülü yazılar, taşıyan öğenin sonundan X/Y kaydırmasıyla, yükseklik S × ölçek olarak çizilir. Şekil (SHX) öğeleri çizilmez.')),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('Kapat')),
        h('button', { class: 'btn primary', type: 'button', onclick: () => { resolve(true); close(); } }, t('Uygula'))));
  });
  if (!res) return;
  const v = +lts.value;
  if (setLtScales(md, v > 0 ? v : md.ltscale || 1, ps.checked ? 1 : 0, H.doc)) H.toast(`LTSCALE=${md.ltscale}, PSLTSCALE=${md.psltscale}`);
});

registerCommand(['PSLTSCALE'], 'psltscale');
registerAction('psltscale', async (ed) => {
  const H = getHost(), md = H.modelDoc;
  let s;
  try { s = await ed.ask('string', t('PSLTSCALE — 1: pafta pencerelerinde çizgi tipi kâğıt birimiyle, 0: model birimiyle <{psltscale}>:', { psltscale: md.psltscale })); } catch { return; }
  s = String(s ?? '').trim();
  if (!s) return;
  if (s !== '0' && s !== '1') { H.toast(t('PSLTSCALE 0 veya 1 olmalı'), true); return; }
  setLtScales(md, md.ltscale || 1, +s, H.doc);
  H.toast(`PSLTSCALE = ${md.psltscale}`);
});

registerMenuItem({ label: t('Yazı stilleri (STYLE)…'), run: () => getHost().editor.run('STYLE') });
registerMenuItem({ label: t('Çizgi tipleri / PSLTSCALE…'), cmd: 'LINETYPE', run: () => getHost().editor.run('LINETYPE') });
