// FV elektrik tasarımı (Dalga 2e-7 + 2e-9): DC kablo, DC koruma (gPV, alt dizi, yük ayırıcı, birleştirici kutu), DC / AC SPD,
// FV tek hat şeması ve Türkiye lisanssız GES proje dosyası şablonu. Saf mantık: src/pv/dccable.js, dcprotect.js, spd.js,
// elecdesign.js, sld.js, trreport.js; kural paketi src/rules/pv-protection.js. Belge: docs/features/pvelec.md
//   GESDC, FVDC, DCKABLO, GESKORUMA       DC kablo / koruma / SPD penceresi (STRING tasarımı seçilir; Hesap sekmesinde de)
//   GESSLD, FVTEKHAT, GESTEKHAT           tek hat şemasını çizime yerleştirir (sol üst köşe noktası; sayı = sembol boyu)
//   GESRAPOR, FVRAPOR, LISANSSIZRAPOR     lisanssız GES proje dosyası (PDF) — künye + kontrol listesi işaretleri
// Kalıcılık: pano projesinin eklenti verisi extData('pvelec') = {v, items: {[STRING tasarım kimliği]: ayar}, meta, checklist}
// (.vcad "panels" ve tarayıcı deposu). Tek hat şeması sıradan çizim nesneleridir (INSERT / LINE / TEXT → DXF / DWG).
import { typedPoint } from '../cmdline/coord.js';
import {
  registerCommand, registerAction, registerTool, registerMenuItem, registerCalc, registerReportSection, extData, extOpen, getHost,
} from '../ext-api.js';
import { registerExtBlank } from '../extblank.js';
import { pvStore } from './pvstrings.js';
import { analyzePvElec, normalizeElec, elecWorst, elecVerdict, lpsFromProject, acSystem, ELEC_DEFAULTS, ELEC_VERSION } from '../pv/elecdesign.js';
import { INSTALLS, INSTALL_LABEL, GROUP_MODES, SECTIONS, cableLabel } from '../pv/dccable.js';
import { EARTHING, FUSE_FACTORS } from '../pv/dcprotect.js';
import { reportUnchecked } from '../rules/calcfind.js';
import { t as tUi, tOut as tOutDoc, tcOut } from '../i18n.js'; // takma ad: yerel t değişkenleriyle çakışmasın
import { toOut, pctOut, pctUi } from '../i18nout.js';
import { UP_MARGIN, NEAR_LIMIT_M, UW_KV } from '../pv/spd.js';
import { buildPvSld, sldDrift, SLD_STALE, SLD_LAYERS, SLD_LAYER_COLORS } from '../pv/sld.js';
import { trReportModel, trReportPdf, META_FIELDS, TR_CHECKLIST, STATUS } from '../pv/trreport.js';
import { registerPvProtPack, PV_PROT_PACK } from '../rules/pv-protection.js';
import { ensureSymbolBlock } from '../symbols.js';
import { linePath } from '../editor.js';
import { t, tOut, tn, tnOut, N_, fmtNum, fmtNumOut, parseNum, numLocale, getOutLang, tc } from '../i18n.js';
import { tData } from '../i18n-data.js';
import { PLACED } from '../panelmark.js';
import { projectElecItems } from '../rules/pv-protection.js';
import { planTextHeight } from '../schemsize.js';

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
registerExtBlank(KEY, elecStore);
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
  if (!design) return { ok: false, errors: [t('Önce STRING komutuyla bir FV dizi tasarımı oluşturun')], groups: [], checks: [] };
  const c = cfg || elecCfg(design.id);
  try { return analyzePvElec(clone(design), clone(c), { project: getHost()?.project?.() }); }
  catch (err) { return { ok: false, errors: [String(err?.message || err)], groups: [], checks: [] }; }
}

// ---------------- görünüm ----------------
const SEV_STYLE = { ok: 'color:var(--ok)', info: 'color:var(--muted)', unchecked: 'color:var(--unchecked)', warning: 'color:var(--warn)', error: 'color:var(--danger)' };
const SEV_MARK = { ok: '✓', info: 'ℹ', unchecked: '?', warning: '⚠', error: '✗' };
const NOTE = N_('Ön tasarım denetimi: IEC 62548-1:2023, IEC 60364-7-712:2017, IEC 61643-32 ve IEC 62305-3 esas alınmıştır; madde numaraları, gPV çarpanları ({lo} / {hi}) ve EN 50618 kablo akım taşıma verisi lisanslı metinden / üretici veri sayfasından doğrulanmalıdır. Ters akım ölçütünde Np paralel string sayısıdır. Up ≤ {margin}·Uw, {near} m kuralı. Bu hesap onaylı tasarım hesabının yerine geçmez.');
/** NOTE yer tutucuları; fmtFn: arayüzde fmtNum, çıktıda fmtNumOut */
const noteParams = (fmtFn) => ({ lo: fmtFn(FUSE_FACTORS.lo), hi: fmtFn(FUSE_FACTORS.hi), margin: fmtFn(UP_MARGIN), near: NEAR_LIMIT_M });

function view() {
  const H = getHost(), { h, fmt } = H;
  const wrap = h('div', { 'data-pve': 'root' });
  const build = () => {
    const ds = pvDesigns();
    if (!ds.length) { wrap.replaceChildren(h('div', { class: 'bad' }, t('FV dizi tasarımı yok — önce STRING komutuyla modül, evirici ve düzeni girin.')), h('button', { class: 'btn small', type: 'button', onclick: () => H.editor.run('STRING') }, t('STRING penceresini aç'))); return; }
    const d = currentPvDesign();
    curId = d.id;
    const c = extOpen([KEY], () => elecCfg(d.id)); // pencereyi açmak çizimi değiştirmiş saymaz
    const res = h('div', { class: 'result', 'data-pve': 'result' });
    const update = () => { persist(); render(); };
    const num = (o, k, a = {}, title = null) => h('input', { type: 'number', step: 'any', value: o[k] === '' || o[k] == null ? '' : String(o[k]), 'data-k': k, title, style: 'width:7em', ...a,
      oninput: (e) => { o[k] = e.target.value === '' ? null : +e.target.value; update(); } });
    const sel = (o, k, opts, rebuild = false) => h('select', { 'data-k': k, onchange: (e) => { o[k] = e.target.value; if (rebuild) { persist(); build(); } else update(); } },
      ...opts.map(([v, l]) => h('option', { value: String(v), selected: String(o[k] ?? '') === String(v) }, l)));
    const g = h('div', { class: 'prop-grid', style: 'margin-top:8px' });
    const secT = (tt) => g.append(h('div', { style: 'grid-column:1/-1;margin-top:6px;font-weight:700;font-size:12px' }, tt));
    const add = (l, el, title = null) => g.append(h('label', { title }, l), el);
    const full = (el) => g.append(h('div', { style: 'grid-column:1/-1' }, el));
    const sOpts = [['', t('otomatik')], ...SECTIONS.map((S) => [S, `${fmtNum(S)} mm²`])];
    const spdBox = (o, k, fields, types) => {
      const on = !!o[k];
      full(h('label', { class: 'chk' }, h('input', { type: 'checkbox', checked: on, 'data-k': `${k}-on`, onchange: (e) => { o[k] = e.target.checked ? { type: types[types.length - 1] } : null; persist(); build(); } }), fields.label));
      if (on) {
        add(t('  Tip'), sel(o[k], 'type', types.map((tt) => [tt, t('Tip {type}', { type: tt })])));
        for (const [fk, fl] of fields.items) add(`  ${fl}`, num(o[k], fk));
      }
    };

    secT(t('Tasarım'));
    add(t('STRING tasarımı'), h('select', { 'data-k': 'design', onchange: (e) => { curId = e.target.value; build(); } }, ...ds.map((x) => h('option', { value: x.id, selected: x.id === d.id }, x.name || x.id))));
    add(t('Dizi topraklaması'), sel(c, 'earthing', Object.entries(EARTHING).map(([k, l]) => [k, tUi(l)])));
    secT(t('String kablosu (H1Z2Z2-K)'));
    add(t('Uzunluk (tek yön) [m]'), num(c.string, 'L', { min: '0' }), t('En uzun string için modülden birleştirici kutuya / eviriciye'));
    const runBox = h('div', {});
    full(runBox);
    add(t('Kesit'), sel(c.string, 'S', sOpts));
    add(t('Döşeme'), sel(c.string, 'install', INSTALLS.map((k) => [k, tData(INSTALL_LABEL[k])])));
    add(t('Ortam sıcaklığı [°C]'), num(c.string, 'Tamb'), t('Modül altında / güneşte: 70 °C ve üstü olabilir'));
    add(t('Gruplanan devre sayısı'), num(c.string, 'group', { min: '1', step: '1' }));
    add(t('Gruplama düzeni'), sel(c.string, 'groupMode', Object.entries(GROUP_MODES)));
    secT(t('Birleştirici kutu ve ana DC kablosu'));
    add(t('Birleştirici kutu'), sel(c, 'combiner', [['auto', t('otomatik (giriş sayısı / sigorta)')], ['yes', t('var')], ['none', t('yok')]], true));
    add(t('MPPT başına kutu (alt dizi) sayısı'), num(c, 'nSub', { min: '1', step: '1' }));
    add(t('Ana DC kablo uzunluğu [m]'), num(c.main, 'L', { min: '0' }), t('Kutu → evirici. Kutu evirici yanındaysa da gerçek kısa boyu yazın; boş ya da 0 girilmemiş sayılır'));
    add(t('Ana DC kesit'), sel(c.main, 'S', sOpts));
    add(t('Ana DC döşeme'), sel(c.main, 'install', INSTALLS.map((k) => [k, tData(INSTALL_LABEL[k])])));
    add(t('Ana DC ortam [°C]'), num(c.main, 'Tamb'));
    add(t('Ana DC gruplanan devre'), num(c.main, 'group', { min: '1', step: '1' }));
    secT(t('Gerilim düşümü sınırları [%]'));
    add(t('String / ana / toplam'), h('span', { class: 'row', style: 'gap:4px' }, num(c.vd, 'string', { style: 'width:4.5em' }), num(c.vd, 'main', { style: 'width:4.5em' }), num(c.vd, 'total', { style: 'width:4.5em' })));
    secT(t('DC koruma'));
    add(t('String sigortası (gPV)'), sel(c.fuse, 'mode', [['auto', t('otomatik (gerekirse)')], ['fuse', t('her durumda')], ['none', t('yok')]]));
    add(t('Sigorta In [A]'), num(c.fuse, 'In', { placeholder: t('otomatik') }));
    add(t('Sigorta anma gerilimi [V]'), num(c.fuse, 'Un', { placeholder: t('denetim için') }));
    add(t('Alt dizi koruması'), sel(c.sub, 'mode', [['auto', t('otomatik')], ['yes', t('var')], ['none', t('yok (kablo ters akıma göre)')]]));
    add(t('Alt dizi In [A]'), num(c.sub, 'In', { placeholder: t('otomatik') }));
    full(h('label', { class: 'chk' }, h('input', { type: 'checkbox', checked: c.sw.integrated !== false, 'data-k': 'swInt', onchange: (e) => { c.sw.integrated = e.target.checked; update(); } }), t('DC yük ayırıcı evirici içinde (entegre)')));
    add(t('Ayırıcı Ue [V] / Ie [A]'), h('span', { class: 'row', style: 'gap:4px' }, num(c.sw, 'Ue', { style: 'width:5.5em' }), num(c.sw, 'Ie', { style: 'width:5.5em' })));
    secT(t('Aşırı gerilim (SPD)'));
    const sit = lpsFromProject(H.project?.(), c.spd);
    add(t('Dış yıldırımlık (YKS)'), sel(c.spd, 'lps', [['auto', t('projeden ({v})', { v: sit.lps === true ? t('var') : t('bilinmiyor') })], ['yes', t('var')], ['no', t('yok')]]), t('Proje: BOYUTLANDIR koruma ayarı "yapıda yıldırımlık var"'));
    add(t('Ayırma mesafesi sağlanıyor'), sel(c.spd, 'sepKept', [['auto', t('YILDIRIM verisinden ({v})', { v: sit.sepOk == null ? t('bilinmiyor') : sit.sepOk ? t('evet') : t('hayır') })], ['yes', t('evet')], ['no', t('hayır')]]));
    add(t('Evirici DC Uw [kV]'), num(c.spd, 'UwInv'), t('Evirici veri sayfası (DC girişi darbe dayanımı)'));
    add(t('Modül Uw [kV]'), num(c.spd, 'UwMod'));
    add(t('SPD – modül kablo boyu [m]'), num(c.spd, 'Lcable', { placeholder: t('string + ana') }));
    spdBox(c.spd, 'dc', { label: t('Evirici girişi DC SPD tanımlı'), items: [['Ucpv', 'Ucpv [V]'], ['Iscpv', 'Iscpv [A]'], ['Up', 'Up [kV]'], ['lead', t('Bağlantı boyu [m]')]] }, ['1', '1+2', '2']);
    spdBox(c.spd, 'near', { label: t('Modül / kutu tarafı DC SPD tanımlı'), items: [['Ucpv', 'Ucpv [V]'], ['Iscpv', 'Iscpv [A]'], ['Up', 'Up [kV]'], ['lead', t('Bağlantı boyu [m]')]] }, ['1', '1+2', '2']);
    secT(t('AC çıkışı ve bağlantı'));
    add(tc('topraklama', 'Sistem'), sel(c.ac, 'sys', [['auto', t('projeden ({v})', { v: acSystem({}, H.project?.()).sys })], ...['TN-S', 'TN-C-S', 'TT', 'IT'].map((x) => [x, x])]));
    add(t('Evirici AC gerilimi [V]'), num(c.ac, 'U', { min: '0' }), t('Hat gerilimi; evirici kaydında AC gerilimi varsa o kullanılır'));
    add(t('Evirici AC kablo boyu [m]'), num(c.ac, 'L', { min: '0' }));
    add(t('AC kesit'), sel(c.ac, 'S', [['', t('otomatik')], ...[1.5, 2.5, 4, 6, 10, 16, 25, 35, 50, 70, 95, 120, 150, 185, 240].map((S) => [S, `${fmtNum(S)} mm²`])]));
    add(t('AC kablo tipi (ad)'), h('input', { value: c.ac.cableType || '', 'data-k': 'cableType', onchange: (e) => { c.ac.cableType = e.target.value.trim(); update(); } }));
    add(t('Çıkış kesicisi In [A]'), num(c.ac, 'In', { placeholder: t('otomatik') }));
    add(t('AC ΔU sınırı [%]'), num(c.ac, 'vdLimit'));
    add(t('Aşırı gerilim kategorisi (Uw)'), sel(c.ac, 'uwCat', Object.entries(UW_KV).map(([k, v]) => [k, `${k} — ${fmtNum(v)} kV`])));
    add(t('Evirici – pano SPD arası [m]'), num(c.ac, 'Lspd', { placeholder: t('AC kablo boyu') }));
    spdBox(c.ac, 'spd', { label: t('Bağlantı panosu AC SPD tanımlı'), items: [['Uc', 'Uc [V]'], ['Up', 'Up [kV]'], ['lead', t('Bağlantı boyu [m]')]] }, ['1', '1+2', '2', '3']);
    spdBox(c.ac, 'spdInv', { label: t('Evirici AC çıkışı SPD tanımlı'), items: [['Uc', 'Uc [V]'], ['Up', 'Up [kV]'], ['lead', t('Bağlantı boyu [m]')]] }, ['1+2', '2', '3']);
    add(t('Şebeke bağlantısı'), sel(c.ac, 'connection', [['AG', 'AG'], ['OG', t('OG (trafo üzerinden)')]]));
    add(t('Trafo gücü [kVA]'), num(c.ac, 'trafo_kVA'));
    full(h('label', { class: 'chk' }, h('input', { type: 'checkbox', checked: !!c.report, 'data-k': 'report', onchange: (e) => { c.report = e.target.checked; persist(); } }), t('Elektrik hesap raporuna ekle (3A. Ek hesaplar)')));

    const render = () => {
      const r = elecResult(d, c), run = r.totals?.drawnStr_m > 0 ? Math.ceil(r.totals.drawnStr_m) : null; // birleştirici kutu varsa ana DC boyu düşülmüş
      runBox.replaceChildren(...(run == null ? [] : [h('button', { class: 'btn small', type: 'button', 'data-pve': 'run-take', onclick: () => { c.string.L = run; persist(); build(); } }, t('Çizimdeki en uzun string hattını al ({L} m)', { L: fmtNum(run) }))]));
      res.replaceChildren(...resultNodes(r));
    };
    wrap.replaceChildren(g, res,
      h('div', { class: 'row', style: 'gap:6px;margin-top:8px' },
        h('button', { class: 'btn small', type: 'button', onclick: () => H.editor.run('GESSLD') }, t('Tek hat şeması çiz (GESSLD)')),
        h('button', { class: 'btn small', type: 'button', onclick: () => H.editor.run('GESRAPOR') }, t('Proje dosyası (GESRAPOR)')),
        // d3b/pvcomm: topraklama denetimi ve IEC 62446-1 devreye alma formları (src/ext/pvcomm.js)
        h('button', { class: 'btn small', type: 'button', onclick: () => H.editor.run('GESTOPRAK') }, t('Topraklama (GESTOPRAK)')),
        h('button', { class: 'btn small', type: 'button', onclick: () => H.editor.run('GESTEST') }, t('Devreye alma testleri (GESTEST)'))),
      h('p', { class: 'note' }, t(NOTE, noteParams(fmtNum))));
    render();
  };
  build();
  return wrap;
}

function resultNodes(r) {
  const { h, fmt } = getHost();
  if (r.errors?.length) return r.errors.map((e) => h('div', { class: 'bad' }, e));
  const st = r.ok == null ? 'unchecked' : elecWorst(r), out = [];
  out.push(h('div', { style: `margin-top:8px;font-weight:700;${SEV_STYLE[st]}` }, `${SEV_MARK[st]} ${elecVerdict(r)}`));
  for (const g of r.groups) {
    out.push(h('div', { style: 'font-size:12px' }, `MPPT ${g.mppt + 1}: ${g.np} × ${g.ns} · string ${g.strCable?.S ? cableLabel(g.strCable.S) : '—'}${g.fuse.provided ? ` · gPV ${fmt(g.fuse.In, 0)} A × ${g.fuse.poles}` : ''}${g.combinerUsed ? t(' · {boxes} kutu', { boxes: g.layout.boxes }) : ''}${g.mainCable?.S ? t(' · ana {S}', { S: cableLabel(g.mainCable.S) }) : ''} · ΔU ${pctUi(fmt(g.vdTotal, 2))}${g.vdDrawn == null ? '' : t(' — çizimdeki {L} m ile %{pct}', { L: fmt(g.drawnL, 1), pct: fmt(g.vdDrawn, 2) })}`));
  }
  out.push(h('div', { style: 'margin-top:6px;font-weight:700' }, t('Denetimler')));
  for (const k of r.checks) out.push(h('div', { style: `${SEV_STYLE[k.severity] || ''};font-size:12px`, 'data-code': k.code, title: k.clause }, `${SEV_MARK[k.severity] || '•'} ${k.message}`));
  if (sldStale(r)) out.push(h('div', { style: SEV_STYLE.warning, 'data-pve': 'sld-stale' }, t(SLD_STALE)));
  if (r.totals) out.push(h('div', { style: 'margin-top:6px' }, t('DC kablo kaybı {loss_W} W (%{loss_pct}) · {boxes} birleştirici kutu · {fuses} gPV sigorta · string kablosu {strLen_m} m, ana DC {mainLen_m} m', { loss_W: fmt(r.totals.loss_W, 0), loss_pct: fmt(r.totals.loss_pct, 2), boxes: r.totals.boxes, fuses: r.totals.fuses, strLen_m: fmt(r.totals.strLen_m, 0), mainLen_m: fmt(r.totals.mainLen_m, 0) })));
  for (const n of r.notes || []) out.push(h('div', { class: 'muted', style: 'font-size:11px' }, t('Kabul: {note}', { note: n })));
  return out;
}

registerCalc({ key: 'pvelec', label: t('FV DC kablo, koruma ve SPD (IEC 62548-1)'), render: () => view() });
registerCommand(['GESDC', 'FVDC', 'DCKABLO', 'GESKORUMA'], 'pvelec');
registerAction('pvelec', () => {
  const H = getHost(), { h } = H;
  return H.openDlg((f, resolve, close) => {
    f.append(h('h2', {}, t('FV DC kablo, koruma ve SPD — IEC 62548-1:2023 / IEC 60364-7-712')),
      h('div', { style: 'max-height:68vh;overflow:auto;padding-right:6px' }, view()),
      h('div', { class: 'actions' }, h('button', { class: 'btn primary', type: 'button', onclick: () => { resolve(true); close(); } }, t('Kapat'))));
  });
});

// ---------------- GESSLD: tek hat şeması ----------------
/** Çizimdeki şema eskidiyse true (şema yoksa null) */
export const sldStale = (r) => { const H = getHost(); return sldDrift(H?.modelDoc || H?.doc, r); };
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
  const ids = doc.addEntities(t('FV tek hat şeması: {name}', { name: design.name || design.id }), out.ents);
  return { ids, counts: out.counts, bbox: out.bbox, ok: r.ok };
}
// yerleştirilen şemanın güncelliği ve yeniden çizimi (src/panelmark.js); ad = "tasarım|en çok evirici", başlık yazısı 0,256·sembol boyu
const placedRes = (ctx, name) => { const x = projectElecItems(ctx.project).find((q) => String(q.design.id) === name.slice(0, name.lastIndexOf('|'))); return x ? analyzePvElec(clone(x.design), clone(x.cfg), { project: ctx.project }) : null; };
PLACED.ges = {
  k: 0.256, whole: true,
  now: (ctx, name) => { const r = placedRes(ctx, name); return !r?.groups?.length ? null : `ges|0${sldDrift(ctx.doc, r) ? 1 : 0}|${name}`; },
  draw: (ctx, name, origin, s) => { const out = buildPvSld(placedRes(ctx, name), { s, origin, maxInv: +name.slice(name.lastIndexOf('|') + 1) || 4 }); for (const b of out.blocks) ensureSymbolBlock(ctx.doc, b); return out.ents; },
};
const drawingOpen = () => { const em = globalThis.document?.getElementById?.('empty'); return !em || em.classList.contains('hidden'); };
registerCommand(['GESSLD', 'FVTEKHAT', 'GESTEKHAT'], 'pvsld');
registerAction('pvsld', () => {
  const H = getHost();
  if (H.app.inLayout) { H.app.message(t('Tek hat şeması model alanına yerleştirilir — Model sekmesine geçin'), true); return; }
  if (!drawingOpen()) { H.app.message(t('Önce bir çizim açın ya da "Boş çizim" oluşturun'), true); return; }
  const d = currentPvDesign();
  if (!d) { H.app.message(t('FV dizi tasarımı yok — önce STRING ve GESDC'), true); return; }
  H.editor.run('pvsldplace');
});
registerTool('pvsldplace', (ed) => {
  const H = getHost();
  const tt = {
    s: ((ed.app?.textHeight || planTextHeight(ed.doc)) / 0.16) || ed.tol?.(40) || 10, // şemanın yazısı sembol boyunun 0,16'sı (pv/sld.js)
    text() { return t('GESSLD — şemanın sol üst köşesini seçin (sembol boyu {v}; yeni boy için sayı yazın)', { v: fmtNum(tt.s, 2) }); },
    setP() { ed.setPrompt?.(tt.text()); },
    onValue(v) { const n = typedPoint(v) ? NaN : parseNum(String(v)); if (n > 0) { tt.s = n; tt.setP(); return true; } return false; },
    onPoint(p) {
      try {
        const r = placeSld(p, tt.s);
        H.renderLayers?.();
        ed.finishTool(t('FV tek hat şeması çizildi: {inserts} sembol, {texts} yazı ({sym}, {text}){v}', { inserts: r.counts.inserts, texts: r.counts.texts, sym: SLD_LAYERS.sym, text: SLD_LAYERS.text, v: r.ok ? '' : r.ok == null ? t(' — denetim eksik, uygunluk kontrol edilemedi (GESDC)') : t(' — uygun olmayan denetimler var (GESDC)') }));
      } catch (err) { ed.finishTool(t('Tek hat şeması çizilemedi: {message}', { message: err.message })); }
    },
    finish() { ed.finishTool(t('İptal edildi')); },
    preview(ctx, r, c) { const w = tt.s * 12, hh = tt.s * 22; linePath(ctx, r, [c, [c[0] + w, c[1]], [c[0] + w, c[1] - hh], [c[0], c[1] - hh], c]); },
  };
  tt.prompt = tt.text();
  return tt;
});

// ---------------- GESRAPOR: lisanssız GES proje dosyası ----------------
/** PDF baytları (test edilebilir) */
export async function buildTrReport(design = currentPvDesign(), meta = elecStore().meta, checklist = elecStore().checklist) {
  const r = elecResult(design);
  const model = trReportModel({ res: r, meta, checklist, sldStale: sldStale(r) });
  return { model, bytes: await trReportPdf(model, { author: meta?.muellif || '', date: meta?.tarih || '' }) };
}
registerCommand(['GESRAPOR', 'FVRAPOR', 'LISANSSIZRAPOR', 'PVREPORT'], 'pvtrreport');
registerAction('pvtrreport', () => {
  const H = getHost(), { h } = H;
  const st = elecStore();
  const d = currentPvDesign();
  if (!d) { H.app?.message?.(t('FV dizi tasarımı yok — önce STRING ve GESDC'), true); return null; }
  elecCfg(d.id);
  return H.openDlg((f, resolve, close) => {
    const msg = h('div', { 'data-pve': 'msg' });
    const g = h('div', { class: 'prop-grid' });
    for (const [k, l] of META_FIELDS) g.append(h('label', {}, l), h('input', { value: st.meta[k] || '', 'data-k': k, onchange: (e) => { st.meta[k] = e.target.value.trim(); persist(); } }));
    const r = elecResult(d);
    let model = null;
    try { model = trReportModel({ res: r, meta: st.meta, checklist: st.checklist, sldStale: sldStale(r) }); } catch (err) { msg.replaceChildren(h('div', { class: 'bad' }, err.message)); }
    const list = h('div', { style: 'max-height:30vh;overflow:auto;font-size:12px', 'data-pve': 'checklist' },
      ...(model?.checklist || []).map((it) => h('div', { title: it.refs.join('; ') },
        it.status === 'manual' || it.status === 'done'
          ? h('label', { class: 'chk' }, h('input', { type: 'checkbox', checked: !!st.checklist[it.id]?.done, 'data-k': `cl-${it.id}`, onchange: (e) => { st.checklist[it.id] = { ...(st.checklist[it.id] || {}), done: e.target.checked }; persist(); } }), `${it.id} ${tData(it.metin)}`)
          : h('span', {}, `${it.id} ${tData(it.metin)} — `, h('b', {}, t(STATUS[it.status]))))));
    const make = async () => {
      try {
        const { bytes } = await buildTrReport(d, st.meta, st.checklist);
        if (await H.saveBlob(`${(st.meta.proje || d.name || 'ges').replace(/[^\wçğıöşüÇĞİÖŞÜ-]+/g, '_')}_lisanssiz_ges_proje.pdf`, new Blob([bytes], { type: 'application/pdf' }), 'application/pdf', [{ name: 'PDF', extensions: ['pdf'] }]) === null) return;
        H.toast?.(t('Lisanssız GES proje dosyası oluşturuldu (şablon — kullanıcı doğrulamalı)'));
      } catch (err) { msg.replaceChildren(h('div', { class: 'bad' }, t('Rapor oluşturulamadı: {message}', { message: err.message }))); }
    };
    f.append(h('h2', {}, t('Lisanssız GES proje dosyası — {name}', { name: d.name || d.id })), g,
      h('h3', {}, tn('Kontrol listesi ({n} madde; hesapla denetlenenler otomatik)', TR_CHECKLIST.items.length)), list, msg,
      h('p', { class: 'note' }, tData(TR_CHECKLIST.notice)),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('Kapat')),
        h('button', { class: 'btn primary', type: 'button', onclick: make }, t('PDF oluştur'))));
  });
});

registerMenuItem({ label: t('FV DC kablo, koruma ve SPD…'), kbd: 'GESDC', run: () => getHost().editor.run('GESDC') });
registerMenuItem({ label: t('FV tek hat şeması çiz…'), kbd: 'GESSLD', run: () => getHost().editor.run('GESSLD') });
registerMenuItem({ label: t('Lisanssız GES proje dosyası (PDF)…'), kbd: 'GESRAPOR', run: () => getHost().editor.run('GESRAPOR') });

// ---------------- Elektrik hesap raporu ----------------
const BAD = '0.78 0.1 0.1', WARNC = '0.55 0.4 0.05';
const PDF_SEV = { error: BAD, warning: WARNC, unchecked: '0.4 0.35 0.6', info: '0.3 0.3 0.35', ok: '0.05 0.5 0.2' };
/** Rapor bölümü: "rapora ekle" işaretli GESDC ayarları (ctx.designs / ctx.items verilebilir) */
export function reportSection(D, ctx = {}) {
  const P = getHost()?.project?.();
  const designs = ctx.designs || P?.ext?.pvstrings?.designs || [];
  const items = ctx.items || P?.ext?.[KEY]?.items || {};
  const f = (v, d = 2) => (v == null || v === '' || !isFinite(v) ? '—' : (+v).toLocaleString(numLocale(getOutLang()), { maximumFractionDigits: d }));
  for (const d of designs) {
    const c = items[d?.id];
    if (!c?.report) continue;
    const r = analyzePvElec(clone(d), clone(c), { project: P });
    D.heading(tOut('FV DC kablo ve koruma — {name}', { name: d.name || d.id }), 2);
    if (r.errors?.length) { D.para(tOut('Hesap yapılamadı: {errors}', { errors: r.errors.map((e) => toOut(e)).join('; ') }), 9, { color: BAD }); reportUnchecked(ctx, tOut('FV DC ({name}): girdiler eksik', { name: d.name || d.id })); continue; }
    D.kv([
      [tcOut('FV', 'Dizi'), tnOut('{earthing}; {n} evirici; {p} kWp', r.totals.nInv, { earthing: EARTHING[r.cfg.earthing] && tOutDoc(EARTHING[r.cfg.earthing]), p: r.totals.Pdc_W == null ? '—' : f(r.totals.Pdc_W / 1000) })],
      [tOut('DC kablo kaybı'), `${f(r.totals.loss_W, 0)} W (${pctOut(f(r.totals.loss_pct))})`],
      [tOut('AC çıkışı'), `${r.ac.label}, In ${f(r.ac.In, 0)} A, ΔU ${pctOut(f(r.ac.vd))}`],
    ], 8.5, 34);
    D.table([{ t: tOut('Kod'), w: 16 }, { t: tOut('Denetim'), w: 70 }, { t: tOut('Durum'), w: 14 }],
      r.checks.map((k) => ({ cells: [k.code, toOut(k.message), k.ok === true ? tOut('uygun') : k.ok === null ? tOut('kontrol edilemedi') : k.severity === 'error' ? tOut('UYGUN DEĞİL') : k.severity === 'warning' ? tOut('uyarı') : tOut('bilgi')], colors: [null, null, PDF_SEV[k.ok === true ? 'ok' : k.severity]] })), { pt: 7.2 });
    D.para(tOut('Sonuç: {v}', { v: elecVerdict(r, { out: true }) }), 9, { bold: true, color: r.ok === true ? PDF_SEV.ok : r.ok === false ? BAD : PDF_SEV.unchecked });
    if (r.ok == null) reportUnchecked(ctx, tOut('FV DC ({name}): {message}', { name: d.name || d.id, message: elecVerdict(r, { out: true }) }));
    for (const k of r.checks) if (k.ok === false && k.severity === 'error') ctx.issues?.push(tOut('FV DC ({name}): {message}', { name: d.name || d.id, message: toOut(k.message) }));
    if (sldStale(r)) { D.para(tOut(SLD_STALE), 8.5, { color: WARNC }); reportUnchecked(ctx, tOut('FV DC ({name}): {message}', { name: d.name || d.id, message: tOut(SLD_STALE) })); }
    for (const n of r.notes || []) D.para(tOut('Kabul: {note}', { note: toOut(n) }), 7.6, { color: WARNC, gap: 0.3 });
    D.para(tOut(NOTE, noteParams(fmtNumOut)), 7.4, { color: '0.3 0.3 0.35' });
  }
}
registerReportSection(reportSection);
export { ELEC_DEFAULTS };
