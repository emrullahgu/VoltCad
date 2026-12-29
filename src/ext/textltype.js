// Yazı stilleri (STYLE) — arayüz. Çizgi tipleri: src/ext/linetypes.js
// Hesap/ayrıştırma src/textltype.js içinde; burada yalnız kayıt ve diyaloglar.
import { registerCommand, registerAction, registerMenuItem, registerSysvar, registerDxfFinalizer, registerTool, getHost } from '../ext-api.js';
import { currentTextStyle, findTextStyle, textStyleFinalize } from '../text/curstyle.js';
import { styleUsage } from '../text/styleuse.js';
import { sysvarTool } from './gaptol.js';
import { fontFor, DEFAULT_FONT, DEFAULT_STYLE_FONT, withFont } from '../textltype.js';
import { leaderWidthChanges } from '../mleader.js';
import { commitAcross } from '../multicommit.js';
import { putTable, namesUsed } from '../tablemerge.js';
import { t } from '../i18n.js';
import { sayi } from '../karar.js';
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
  type: 'string', scope: 'drawing', perDoc: true, default: 'Standard', desc: t('Yeni yazıların stili'),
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
  if (!before.has('STANDARD')) before.set('STANDARD', { name: 'Standard', font: DEFAULT_STYLE_FONT, bigFont: '', widthFactor: 1, obliqueAngle: 0, fixedHeight: 0, lastHeight: 2.5, generation: 0, shape: false, vertical: false });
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
  for (const r of rows) if (r.gone && !r.name) after.delete(String(r.st.name).toUpperCase()); // silinen satır tablodan da çıkar
  const seen = new Set();
  let newCur = 'Standard';
  for (const r of rows) {
    if (r.gone) continue;
    const nm = (r.name ? r.name.value : r.st.name).trim();
    if (!nm || nm.includes('|') || seen.has(nm.toUpperCase())) continue;
    seen.add(nm.toUpperCase());
    const wf = sayi(r.wf.value) ?? r.st.widthFactor, ob = sayi(r.ob.value) ?? (r.st.obliqueAngle || 0) * R2D, fh = sayi(r.fh.value) ?? r.st.fixedHeight; // boş alan: stilin değeri
    // u2-9-shx-font: withFont — yazı tipi değiştiyse eski TrueType aile adı (XDATA) atılır
    after.set(nm.toUpperCase(), { ...withFont(r.st, r.font.value.trim() || r.st.font || ''), name: nm, widthFactor: wf > 0 ? wf : 1,
      obliqueAngle: Math.abs(ob) <= 85 ? ob / R2D : (r.st.obliqueAngle || 0), fixedHeight: fh > 0 ? fh : 0, vertical: !!r.ver.checked });
    if (r.cur.checked) newCur = nm;
  }
  const old = snap(), was = namesUsed(md), ml = leaderWidthChanges(md, old, after);
  const set = (m, side, first = false) => { putTable(md.textStyles, m === after ? old : after, m, { records: true, used: first ? null : namesUsed(md, m === old ? was : null).textStyles }); ml.side(side); rebuild(md, true); };
  if (newCur.toUpperCase() !== curKey) { (md.header ||= {}).TEXTSTYLE = newCur; md.dirty = true; } // geçerli stil geri alma dışıdır (AutoCAD gibi)
  if (JSON.stringify([...old]) === JSON.stringify([...after])) { if (newCur.toUpperCase() !== curKey) H.toast(t('Geçerli yazı stili: {name}', { name: newCur })); return; }
  set(after, 'after', true);
  // geri al adımı etkin belgeye (paftadayken pafta belgesi) yazılır: U/REDO bulunulan sekmede çalışır; işlemler model belgesine uygulanır
  commitAcross(H.doc, ml.per, t('Yazı stilleri'), { undo: () => set(old, 'before'), redo: () => set(after, 'after') });
  H.toast(t('{size} yazı stili uygulandı', { size: after.size }));
});

registerMenuItem({ label: t('Yazı stilleri (STYLE)…'), run: () => getHost().editor.run('STYLE') });
