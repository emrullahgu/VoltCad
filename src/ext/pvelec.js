// FV elektrik tasarımı (Dalga 2e-7 + 2e-9): DC kablo, DC koruma (gPV, alt dizi, yük ayırıcı, birleştirici kutu), DC / AC SPD,
// FV tek hat şeması ve Türkiye lisanssız GES proje dosyası şablonu. Saf mantık: src/pv/dccable.js, dcprotect.js, spd.js,
// elecdesign.js, sld.js, trreport.js; kural paketi src/rules/pv-protection.js. Belge: docs/features/pvelec.md
//   GESDC, FVDC, DCKABLO, GESKORUMA       DC kablo / koruma / SPD penceresi (STRING tasarımı seçilir; Hesap sekmesinde de)
//   GESSLD, FVTEKHAT, GESTEKHAT           tek hat şemasını çizime yerleştirir (sol üst köşe noktası; sayı = sembol boyu)
//   GESRAPOR, FVRAPOR, LISANSSIZRAPOR     lisanssız GES proje dosyası (PDF) — künye + kontrol listesi işaretleri
// Kalıcılık: pano projesinin eklenti verisi extData('pvelec') = {v, items: {[STRING tasarım kimliği]: ayar}, meta, checklist}
// (.vcad "panels" ve tarayıcı deposu). Tek hat şeması sıradan çizim nesneleridir (INSERT / LINE / TEXT → DXF / DWG).
import {
  registerCommand, registerAction, registerTool, registerMenuItem, registerCalc, registerReportSection, extData, getHost,
} from '../ext-api.js';
import { pvStore } from './pvstrings.js';
import { analyzePvElec, normalizeElec, elecWorst, lpsFromProject, ELEC_DEFAULTS, ELEC_VERSION } from '../pv/elecdesign.js';
import { INSTALLS, INSTALL_LABEL, GROUP_MODES, SECTIONS, cableLabel } from '../pv/dccable.js';
import { EARTHING, FUSE_FACTORS } from '../pv/dcprotect.js';
import { t as tUi, tOut as tOutDoc } from '../i18n.js'; // takma ad: yerel t değişkenleriyle çakışmasın
import { UP_MARGIN, NEAR_LIMIT_M, UW_KV } from '../pv/spd.js';
import { buildPvSld, SLD_LAYERS, SLD_LAYER_COLORS } from '../pv/sld.js';
import { trReportModel, trReportPdf, META_FIELDS, TR_CHECKLIST } from '../pv/trreport.js';
import { registerPvProtPack, PV_PROT_PACK } from '../rules/pv-protection.js';
import { ensureSymbolBlock } from '../symbols.js';
import { linePath } from '../editor.js';

const KEY = 'pvelec';
let fallback = null;
let curId = null;

registerPvProtPack();
export { PV_PROT_PACK };

const clone = (o) => (o == null ? o : JSON.parse(JSON.stringify(o)));

/** Proje kapsamlı durum: {v, items, meta, checklist} */
export function elecStore() {
  const H = getHost();
  const init = () => ({ v: ELEC_VERSION, items: {}, meta: {}, checklist: {} });
  const s = H?.project?.() ? extData(KEY, init()) : (fallback ||= init());
  if (!s.items || typeof s.items !== 'object') s.items = {};
  if (!s.meta || typeof s.meta !== 'object') s.meta = {};
  if (!s.checklist || typeof s.checklist !== 'object') s.checklist = {};
  return s;
}
let saveTimer = null;
function persist() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => { try { getHost()?.saveProject?.(); } catch { /* yok say */ } }, 250);
  import('./rules.js').then((m) => m.schedule?.()).catch(() => false);
}

/** STRING tasarımları */
export const pvDesigns = () => pvStore().designs || [];
/** Seçili tasarım (yoksa null) */
export function currentPvDesign() {
  const ds = pvDesigns();
  return ds.find((d) => d.id === curId) || ds.find((d) => d.id === pvStore().cur) || ds[0] || null;
}
/** Tasarımın GESDC ayarı (yoksa varsayılanla oluşturulur ve saklanır) */
export function elecCfg(designId) {
  const s = elecStore();
  if (!s.items[designId]) { s.items[designId] = normalizeElec({}); persist(); }
  return s.items[designId];
}
/** Hesap sonucu (YKS durumu projeden) */
export function elecResult(design, cfg = null) {
  if (!design) return { ok: false, errors: ['Önce STRING komutuyla bir FV dizi tasarımı oluşturun'], groups: [], checks: [] };
  const c = cfg || elecCfg(design.id);
  try { return analyzePvElec(clone(design), clone(c), { project: getHost()?.project?.() }); }
  catch (err) { return { ok: false, errors: [String(err?.message || err)], groups: [], checks: [] }; }
}

// ---------------- görünüm ----------------
const SEV_STYLE = { ok: 'color:#2e9d57', info: 'color:var(--muted)', unchecked: 'color:#7a6fb0', warning: 'color:#c98a00', error: 'color:#c0392b' };
const SEV_MARK = { ok: '✓', info: 'ℹ', unchecked: '?', warning: '⚠', error: '✗' };
const NOTE = 'Ön tasarım denetimi: IEC 62548-1:2023, IEC 60364-7-712:2017, IEC 61643-32 ve IEC 62305-3 esas alınmıştır; madde numaraları, '
  + `gPV çarpanları (${String(FUSE_FACTORS.lo).replace('.', ',')} / ${String(FUSE_FACTORS.hi).replace('.', ',')}) ve EN 50618 kablo akım taşıma verisi lisanslı metinden / üretici veri sayfasından doğrulanmalıdır. `
  + `Ters akım ölçütünde Np paralel string sayısıdır. Up ≤ ${String(UP_MARGIN).replace('.', ',')}·Uw, ${NEAR_LIMIT_M} m kuralı. Bu hesap onaylı tasarım hesabının yerine geçmez.`;

function view() {
  const H = getHost(), { h, fmt } = H;
  const wrap = h('div', { 'data-pve': 'root' });
  const build = () => {
    const ds = pvDesigns();
    if (!ds.length) { wrap.replaceChildren(h('div', { class: 'bad' }, 'FV dizi tasarımı yok — önce STRING komutuyla modül, evirici ve düzeni girin.'), h('button', { class: 'btn small', type: 'button', onclick: () => H.editor.run('STRING') }, 'STRING penceresini aç')); return; }
    const d = currentPvDesign();
    curId = d.id;
    const c = elecCfg(d.id);
    const res = h('div', { class: 'result', 'data-pve': 'result' });
    const update = () => { persist(); render(); };
    const num = (o, k, a = {}, title = null) => h('input', { type: 'number', step: 'any', value: o[k] === '' || o[k] == null ? '' : String(o[k]), 'data-k': k, title, style: 'width:7em', ...a,
      oninput: (e) => { o[k] = e.target.value === '' ? null : +e.target.value; update(); } });
    const sel = (o, k, opts, rebuild = false) => h('select', { 'data-k': k, onchange: (e) => { o[k] = e.target.value; if (rebuild) { persist(); build(); } else update(); } },
      ...opts.map(([v, l]) => h('option', { value: String(v), selected: String(o[k] ?? '') === String(v) }, l)));
    const g = h('div', { class: 'prop-grid', style: 'margin-top:8px' });
    const secT = (t) => g.append(h('div', { style: 'grid-column:1/-1;margin-top:6px;font-weight:700;font-size:12px' }, t));
    const add = (l, el, title = null) => g.append(h('label', { title }, l), el);
    const full = (el) => g.append(h('div', { style: 'grid-column:1/-1' }, el));
    const sOpts = [['', 'otomatik'], ...SECTIONS.map((S) => [S, `${String(S).replace('.', ',')} mm²`])];
    const spdBox = (o, k, fields, types) => {
      const on = !!o[k];
      full(h('label', { class: 'chk' }, h('input', { type: 'checkbox', checked: on, 'data-k': `${k}-on`, onchange: (e) => { o[k] = e.target.checked ? { type: types[types.length - 1] } : null; persist(); build(); } }), fields.label));
      if (on) {
        add('  Tip', sel(o[k], 'type', types.map((t) => [t, `Tip ${t}`])));
        for (const [fk, fl] of fields.items) add(`  ${fl}`, num(o[k], fk));
      }
    };

    secT('Tasarım');
    add('STRING tasarımı', h('select', { 'data-k': 'design', onchange: (e) => { curId = e.target.value; build(); } }, ...ds.map((x) => h('option', { value: x.id, selected: x.id === d.id }, x.name || x.id))));
    add('Dizi topraklaması', sel(c, 'earthing', Object.entries(EARTHING).map(([k, l]) => [k, tUi(l)])));
    secT('String kablosu (H1Z2Z2-K)');
    add('Uzunluk (tek yön) [m]', num(c.string, 'L', { min: '0' }), 'En uzun string için modülden birleştirici kutuya / eviriciye');
    add('Kesit', sel(c.string, 'S', sOpts));
    add('Döşeme', sel(c.string, 'install', INSTALLS.map((k) => [k, INSTALL_LABEL[k]])));
    add('Ortam sıcaklığı [°C]', num(c.string, 'Tamb'), 'Modül altında / güneşte: 70 °C ve üstü olabilir');
    add('Gruplanan devre sayısı', num(c.string, 'group', { min: '1', step: '1' }));
    add('Gruplama düzeni', sel(c.string, 'groupMode', Object.entries(GROUP_MODES)));
    secT('Birleştirici kutu ve ana DC kablosu');
    add('Birleştirici kutu', sel(c, 'combiner', [['auto', 'otomatik (giriş sayısı / sigorta)'], ['yes', 'var'], ['none', 'yok']], true));
    add('MPPT başına kutu (alt dizi) sayısı', num(c, 'nSub', { min: '1', step: '1' }));
    add('Ana DC kablo uzunluğu [m]', num(c.main, 'L', { min: '0' }), 'Kutu → evirici (0: kutu evirici yanında)');
    add('Ana DC kesit', sel(c.main, 'S', sOpts));
    add('Ana DC döşeme', sel(c.main, 'install', INSTALLS.map((k) => [k, INSTALL_LABEL[k]])));
    add('Ana DC ortam [°C]', num(c.main, 'Tamb'));
    add('Ana DC gruplanan devre', num(c.main, 'group', { min: '1', step: '1' }));
    secT('Gerilim düşümü sınırları [%]');
    add('String / ana / toplam', h('span', { class: 'row', style: 'gap:4px' }, num(c.vd, 'string', { style: 'width:4.5em' }), num(c.vd, 'main', { style: 'width:4.5em' }), num(c.vd, 'total', { style: 'width:4.5em' })));
    secT('DC koruma');
    add('String sigortası (gPV)', sel(c.fuse, 'mode', [['auto', 'otomatik (gerekirse)'], ['fuse', 'her durumda'], ['none', 'yok']]));
    add('Sigorta In [A]', num(c.fuse, 'In', { placeholder: 'otomatik' }));
    add('Sigorta anma gerilimi [V]', num(c.fuse, 'Un', { placeholder: 'denetim için' }));
    add('Alt dizi koruması', sel(c.sub, 'mode', [['auto', 'otomatik'], ['yes', 'var'], ['none', 'yok (kablo ters akıma göre)']]));
    add('Alt dizi In [A]', num(c.sub, 'In', { placeholder: 'otomatik' }));
    full(h('label', { class: 'chk' }, h('input', { type: 'checkbox', checked: c.sw.integrated !== false, 'data-k': 'swInt', onchange: (e) => { c.sw.integrated = e.target.checked; update(); } }), 'DC yük ayırıcı evirici içinde (entegre)'));
    add('Ayırıcı Ue [V] / Ie [A]', h('span', { class: 'row', style: 'gap:4px' }, num(c.sw, 'Ue', { style: 'width:5.5em' }), num(c.sw, 'Ie', { style: 'width:5.5em' })));
    secT('Aşırı gerilim (SPD)');
    const sit = lpsFromProject(H.project?.(), c.spd);
    add('Dış yıldırımlık (YKS)', sel(c.spd, 'lps', [['auto', `projeden (${sit.lps === true ? 'var' : 'bilinmiyor'})`], ['yes', 'var'], ['no', 'yok']]), 'Proje: BOYUTLANDIR koruma ayarı "yapıda yıldırımlık var"');
    add('Ayırma mesafesi sağlanıyor', sel(c.spd, 'sepKept', [['auto', `YILDIRIM verisinden (${sit.sepOk == null ? 'bilinmiyor' : sit.sepOk ? 'evet' : 'hayır'})`], ['yes', 'evet'], ['no', 'hayır']]));
    add('Evirici DC Uw [kV]', num(c.spd, 'UwInv'), 'Evirici veri sayfası (DC girişi darbe dayanımı)');
    add('Modül Uw [kV]', num(c.spd, 'UwMod'));
    add('SPD – modül kablo boyu [m]', num(c.spd, 'Lcable', { placeholder: 'string + ana' }));
    spdBox(c.spd, 'dc', { label: 'Evirici girişi DC SPD tanımlı', items: [['Ucpv', 'Ucpv [V]'], ['Iscpv', 'Iscpv [A]'], ['Up', 'Up [kV]'], ['lead', 'Bağlantı boyu [m]']] }, ['1', '1+2', '2']);
    spdBox(c.spd, 'near', { label: 'Modül / kutu tarafı DC SPD tanımlı', items: [['Ucpv', 'Ucpv [V]'], ['Iscpv', 'Iscpv [A]'], ['Up', 'Up [kV]'], ['lead', 'Bağlantı boyu [m]']] }, ['1', '1+2', '2']);
    secT('AC çıkışı ve bağlantı');
    add('Sistem', sel(c.ac, 'sys', ['TN-S', 'TN-C-S', 'TT', 'IT'].map((x) => [x, x])));
    add('Evirici AC kablo boyu [m]', num(c.ac, 'L', { min: '0' }));
    add('AC kesit', sel(c.ac, 'S', [['', 'otomatik'], ...[1.5, 2.5, 4, 6, 10, 16, 25, 35, 50, 70, 95, 120, 150, 185, 240].map((S) => [S, `${String(S).replace('.', ',')} mm²`])]));
    add('AC kablo tipi (ad)', h('input', { value: c.ac.cableType || '', 'data-k': 'cableType', onchange: (e) => { c.ac.cableType = e.target.value.trim(); update(); } }));
    add('Çıkış kesicisi In [A]', num(c.ac, 'In', { placeholder: 'otomatik' }));
    add('AC ΔU sınırı [%]', num(c.ac, 'vdLimit'));
    add('Aşırı gerilim kategorisi (Uw)', sel(c.ac, 'uwCat', Object.entries(UW_KV).map(([k, v]) => [k, `${k} — ${String(v).replace('.', ',')} kV`])));
    add('Evirici – pano SPD arası [m]', num(c.ac, 'Lspd', { placeholder: 'AC kablo boyu' }));
    spdBox(c.ac, 'spd', { label: 'Bağlantı panosu AC SPD tanımlı', items: [['Uc', 'Uc [V]'], ['Up', 'Up [kV]'], ['lead', 'Bağlantı boyu [m]']] }, ['1', '1+2', '2', '3']);
    spdBox(c.ac, 'spdInv', { label: 'Evirici AC çıkışı SPD tanımlı', items: [['Uc', 'Uc [V]'], ['Up', 'Up [kV]']] }, ['1+2', '2', '3']);
    add('Şebeke bağlantısı', sel(c.ac, 'connection', [['AG', 'AG'], ['OG', 'OG (trafo üzerinden)']]));
    add('Trafo gücü [kVA]', num(c.ac, 'trafo_kVA'));
    full(h('label', { class: 'chk' }, h('input', { type: 'checkbox', checked: !!c.report, 'data-k': 'report', onchange: (e) => { c.report = e.target.checked; persist(); } }), 'Elektrik hesap raporuna ekle (3A. Ek hesaplar)'));

    const render = () => { res.replaceChildren(...resultNodes(elecResult(d, c))); };
    wrap.replaceChildren(g, res,
      h('div', { class: 'row', style: 'gap:6px;margin-top:8px' },
        h('button', { class: 'btn small', type: 'button', onclick: () => H.editor.run('GESSLD') }, 'Tek hat şeması çiz (GESSLD)'),
        h('button', { class: 'btn small', type: 'button', onclick: () => H.editor.run('GESRAPOR') }, 'Proje dosyası (GESRAPOR)'),
        // d3b/pvcomm: topraklama denetimi ve IEC 62446-1 devreye alma formları (src/ext/pvcomm.js)
        h('button', { class: 'btn small', type: 'button', onclick: () => H.editor.run('GESTOPRAK') }, 'Topraklama (GESTOPRAK)'),
        h('button', { class: 'btn small', type: 'button', onclick: () => H.editor.run('GESTEST') }, 'Devreye alma testleri (GESTEST)')),
      h('p', { class: 'note' }, NOTE));
    render();
  };
  build();
  return wrap;
}

function resultNodes(r) {
  const { h, fmt } = getHost();
  if (r.errors?.length) return r.errors.map((e) => h('div', { class: 'bad' }, e));
  const st = elecWorst(r), out = [];
  out.push(h('div', { style: `margin-top:8px;font-weight:700;${SEV_STYLE[st]}` }, `${SEV_MARK[st]} ${r.ok ? (st === 'ok' ? 'DC / AC tasarımı uygun' : 'Uygun (uyarılarla)') : 'UYGUN DEĞİL'}`));
  for (const g of r.groups) {
    out.push(h('div', { style: 'font-size:12px' }, `MPPT ${g.mppt + 1}: ${g.np} × ${g.ns} · string ${g.strCable?.S ? cableLabel(g.strCable.S) : '—'}${g.fuse.provided ? ` · gPV ${fmt(g.fuse.In, 0)} A × ${g.fuse.poles}` : ''}${g.combinerUsed ? ` · ${g.layout.boxes} kutu` : ''}${g.mainCable?.S ? ` · ana ${cableLabel(g.mainCable.S)}` : ''} · ΔU %${fmt(g.vdTotal, 2)}`));
  }
  out.push(h('div', { style: 'margin-top:6px;font-weight:700' }, 'Denetimler'));
  for (const k of r.checks) out.push(h('div', { style: `${SEV_STYLE[k.severity] || ''};font-size:12px`, 'data-code': k.code, title: k.clause }, `${SEV_MARK[k.severity] || '•'} ${k.message}`));
  if (r.totals) out.push(h('div', { style: 'margin-top:6px' }, `DC kablo kaybı ${fmt(r.totals.loss_W, 0)} W (%${fmt(r.totals.loss_pct, 2)}) · ${r.totals.boxes} birleştirici kutu · ${r.totals.fuses} gPV sigorta · string kablosu ${fmt(r.totals.strLen_m, 0)} m, ana DC ${fmt(r.totals.mainLen_m, 0)} m`));
  for (const n of r.notes || []) out.push(h('div', { class: 'muted', style: 'font-size:11px' }, 'Kabul: ' + n));
  return out;
}

registerCalc({ key: 'pvelec', label: 'FV DC kablo, koruma ve SPD (IEC 62548-1)', render: () => view() });
registerCommand(['GESDC', 'FVDC', 'DCKABLO', 'GESKORUMA'], 'pvelec');
registerAction('pvelec', () => {
  const H = getHost(), { h } = H;
  return H.openDlg((f, resolve, close) => {
    f.append(h('h2', {}, 'FV DC kablo, koruma ve SPD — IEC 62548-1:2023 / IEC 60364-7-712'),
      h('div', { style: 'max-height:68vh;overflow:auto;padding-right:6px' }, view()),
      h('div', { class: 'actions' }, h('button', { class: 'btn primary', type: 'button', onclick: () => { resolve(true); close(); } }, 'Kapat')));
  });
});

// ---------------- GESSLD: tek hat şeması ----------------
/**
 * Şemayı belgeye ekler (blok tanımları, katmanlar, tek geri alma adımı). Test edilebilir.
 * @returns {{ids, counts, bbox}|null}
 */
export function placeSld(origin, s, design = currentPvDesign(), doc = getHost()?.doc) {
  const r = elecResult(design);
  if (r.errors?.length) throw new Error(r.errors[0]);
  const out = buildPvSld(r, { s, origin });
  for (const b of out.blocks) ensureSymbolBlock(doc, b);
  for (const [L, col] of Object.entries(SLD_LAYER_COLORS)) if (!doc.layers.has(L)) doc.addLayer(L, col);
  const ids = doc.addEntities(`FV tek hat şeması: ${design.name || design.id}`, out.ents);
  return { ids, counts: out.counts, bbox: out.bbox, ok: r.ok };
}
const drawingOpen = () => { const em = globalThis.document?.getElementById?.('empty'); return !em || em.classList.contains('hidden'); };
registerCommand(['GESSLD', 'FVTEKHAT', 'GESTEKHAT'], 'pvsld');
registerAction('pvsld', () => {
  const H = getHost();
  if (H.app.inLayout) { H.app.message('Tek hat şeması model alanına yerleştirilir — Model sekmesine geçin', true); return; }
  if (!drawingOpen()) { H.app.message('Önce bir çizim açın ya da "Boş çizim" oluşturun', true); return; }
  const d = currentPvDesign();
  if (!d) { H.app.message('FV dizi tasarımı yok — önce STRING ve GESDC', true); return; }
  H.editor.run('pvsldplace');
});
registerTool('pvsldplace', (ed) => {
  const H = getHost();
  const t = {
    s: ed.tol?.(40) || 10,
    text() { return `GESSLD — şemanın sol üst köşesini seçin (sembol boyu ${String(+t.s.toFixed(2)).replace('.', ',')}; yeni boy için sayı yazın)`; },
    setP() { ed.setPrompt?.(t.text()); },
    onValue(v) { const n = +String(v).replace(',', '.'); if (n > 0) { t.s = n; t.setP(); return true; } return false; },
    onPoint(p) {
      try {
        const r = placeSld(p, t.s);
        H.renderLayers?.();
        ed.finishTool(`FV tek hat şeması çizildi: ${r.counts.inserts} sembol, ${r.counts.texts} yazı (${SLD_LAYERS.sym}, ${SLD_LAYERS.text})${r.ok ? '' : ' — uygun olmayan denetimler var (GESDC)'}`);
      } catch (err) { ed.finishTool(`Tek hat şeması çizilemedi: ${err.message}`); }
    },
    finish() { ed.finishTool('İptal edildi'); },
    preview(ctx, r, c) { const w = t.s * 12, hh = t.s * 22; linePath(ctx, r, [c, [c[0] + w, c[1]], [c[0] + w, c[1] - hh], [c[0], c[1] - hh], c]); },
  };
  t.prompt = t.text();
  return t;
});

// ---------------- GESRAPOR: lisanssız GES proje dosyası ----------------
/** PDF baytları (test edilebilir) */
export async function buildTrReport(design = currentPvDesign(), meta = elecStore().meta, checklist = elecStore().checklist) {
  const r = elecResult(design);
  const model = trReportModel({ res: r, meta, checklist });
  return { model, bytes: await trReportPdf(model, { author: meta?.muellif || '', date: meta?.tarih || '' }) };
}
registerCommand(['GESRAPOR', 'FVRAPOR', 'LISANSSIZRAPOR'], 'pvtrreport');
registerAction('pvtrreport', () => {
  const H = getHost(), { h } = H;
  const st = elecStore();
  const d = currentPvDesign();
  if (!d) { H.app?.message?.('FV dizi tasarımı yok — önce STRING ve GESDC', true); return null; }
  elecCfg(d.id);
  return H.openDlg((f, resolve, close) => {
    const msg = h('div', { 'data-pve': 'msg' });
    const g = h('div', { class: 'prop-grid' });
    for (const [k, l] of META_FIELDS) g.append(h('label', {}, l), h('input', { value: st.meta[k] || '', 'data-k': k, onchange: (e) => { st.meta[k] = e.target.value.trim(); persist(); } }));
    const r = elecResult(d);
    let model = null;
    try { model = trReportModel({ res: r, meta: st.meta, checklist: st.checklist }); } catch (err) { msg.replaceChildren(h('div', { class: 'bad' }, err.message)); }
    const list = h('div', { style: 'max-height:30vh;overflow:auto;font-size:12px', 'data-pve': 'checklist' },
      ...(model?.checklist || []).map((it) => h('div', { title: it.refs.join('; ') },
        it.status === 'manual' || it.status === 'done'
          ? h('label', { class: 'chk' }, h('input', { type: 'checkbox', checked: !!st.checklist[it.id]?.done, 'data-k': `cl-${it.id}`, onchange: (e) => { st.checklist[it.id] = { ...(st.checklist[it.id] || {}), done: e.target.checked }; persist(); } }), `${it.id} ${it.metin}`)
          : h('span', {}, `${it.id} ${it.metin} — `, h('b', {}, it.label)))));
    const make = async () => {
      try {
        const { bytes } = await buildTrReport(d, st.meta, st.checklist);
        await H.saveBlob(`${(st.meta.proje || d.name || 'ges').replace(/[^\wçğıöşüÇĞİÖŞÜ-]+/g, '_')}_lisanssiz_ges_proje.pdf`, new Blob([bytes], { type: 'application/pdf' }), 'application/pdf', [{ name: 'PDF', extensions: ['pdf'] }]);
        H.toast?.('Lisanssız GES proje dosyası oluşturuldu (şablon — kullanıcı doğrulamalı)');
      } catch (err) { msg.replaceChildren(h('div', { class: 'bad' }, `Rapor oluşturulamadı: ${err.message}`)); }
    };
    f.append(h('h2', {}, `Lisanssız GES proje dosyası — ${d.name || d.id}`), g,
      h('h3', {}, `Kontrol listesi (${TR_CHECKLIST.items.length} madde; hesapla denetlenenler otomatik)`), list, msg,
      h('p', { class: 'note' }, TR_CHECKLIST.notice),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, 'Kapat'),
        h('button', { class: 'btn primary', type: 'button', onclick: make }, 'PDF oluştur')));
  });
});

registerMenuItem({ label: 'FV DC kablo, koruma ve SPD…', kbd: 'GESDC', run: () => getHost().editor.run('GESDC') });
registerMenuItem({ label: 'FV tek hat şeması çiz…', kbd: 'GESSLD', run: () => getHost().editor.run('GESSLD') });
registerMenuItem({ label: 'Lisanssız GES proje dosyası (PDF)…', kbd: 'GESRAPOR', run: () => getHost().editor.run('GESRAPOR') });

// ---------------- Elektrik hesap raporu ----------------
const BAD = '0.78 0.1 0.1', WARNC = '0.55 0.4 0.05';
const PDF_SEV = { error: BAD, warning: WARNC, unchecked: '0.4 0.35 0.6', info: '0.3 0.3 0.35', ok: '0.05 0.5 0.2' };
/** Rapor bölümü: "rapora ekle" işaretli GESDC ayarları (ctx.designs / ctx.items verilebilir) */
export function reportSection(D, ctx = {}) {
  const P = getHost()?.project?.();
  const designs = ctx.designs || P?.ext?.pvstrings?.designs || [];
  const items = ctx.items || P?.ext?.[KEY]?.items || {};
  const f = (v, d = 2) => (v == null || !isFinite(v) ? '—' : (+v).toLocaleString('tr-TR', { maximumFractionDigits: d }));
  for (const d of designs) {
    const c = items[d?.id];
    if (!c?.report) continue;
    const r = analyzePvElec(clone(d), clone(c), { project: P });
    D.heading(`FV DC kablo ve koruma — ${d.name || d.id}`, 2);
    if (r.errors?.length) { D.para('Hesap yapılamadı: ' + r.errors.join('; '), 9, { color: BAD }); ctx.issues?.push(`FV DC (${d.name || d.id}): girdiler eksik`); continue; }
    D.kv([
      ['Dizi', `${EARTHING[r.cfg.earthing] && tOutDoc(EARTHING[r.cfg.earthing])}; ${r.totals.nInv} evirici; ${f(r.totals.Pdc_W / 1000)} kWp`],
      ['DC kablo kaybı', `${f(r.totals.loss_W, 0)} W (%${f(r.totals.loss_pct)})`],
      ['AC çıkışı', `${r.ac.label}, In ${f(r.ac.In, 0)} A, ΔU %${f(r.ac.vd)}`],
    ], 8.5, 34);
    D.table([{ t: 'Kod', w: 16 }, { t: 'Denetim', w: 70 }, { t: 'Durum', w: 14 }],
      r.checks.map((k) => ({ cells: [k.code, k.message, k.ok === true ? 'uygun' : k.ok === null ? 'denetlenmedi' : k.severity === 'error' ? 'UYGUN DEĞİL' : k.severity === 'warning' ? 'uyarı' : 'bilgi'], colors: [null, null, PDF_SEV[k.ok === true ? 'ok' : k.severity]] })), { pt: 7.2 });
    for (const k of r.checks) if (k.ok === false && k.severity === 'error') ctx.issues?.push(`FV DC (${d.name || d.id}): ${k.message}`);
    for (const n of r.notes || []) D.para('Kabul: ' + n, 7.6, { color: WARNC, gap: 0.3 });
    D.para(NOTE, 7.4, { color: '0.3 0.3 0.35' });
  }
}
registerReportSection(reportSection);
export { ELEC_DEFAULTS };
