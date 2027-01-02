// Bara kısa devre kuvvetleri (IEC 60865-1), bara kanalı (IEC 61439-6, S12) ve yangın dayanımı (S13) — arayüz (Dalga 3B, busbar).
//   BARAKUVVET / BUSBARFORCE     pano barası kuvvet, gerilme, doğal frekans, mesnet kuvveti ve ısıl dayanım (ip pano Ipk/Icw alanından,
//                                bara boyutu PANOISI bara kaydından — ikisi de salt okunur)
//   BARAKANALI / BUSWAY          bara kanalı tip tablosu (kullanıcı / katalog BUSWAY / KURGUSAL örnek), pano beslemesine ya da devreye
//                                atama, ΔU (kabloyla aynı bağıntı), uç kısa devre, Icw / Ipk ve anma denetimi
//   YANGINKURAL / FIRERULE       güvenlik servisi devreleri için proje yangın dayanım kuralı ve devre sınıfı tablosu
//   Hesap sekmesi                "Bara kuvvetleri (IEC 60865-1)"
//   Elektrik raporu              işaretli panoların bara hesabı ve bara kanalı tablosu
//   Kural paketleri              "busbar" (BARA.*) — src/rules/busbar.js · "fire" (YANGIN.*) — src/rules/fire.js
// Saf mantık: src/busbar-calc.js, src/net/busway.js, src/rules/fire.js. Belge: docs/features/busbar.md
import { registerCommand, registerAction, registerMenuItem, registerCalc, registerReportSection, extData, extPart, getHost } from '../ext-api.js';
import { busbarForces, panelBusbarInput, summaryText, SUPPORTS, MATERIALS, DEFAULTS as BB_DEFAULTS, REFS as BB_REFS } from '../busbar-calc.js';
import { SAMPLE_TYPES, normalizeBuswayStore, normalizeBuswayType, buswayRefFromType, buswayFromRecord, projectBusways, BUSWAY_KEY, REFS as BW_REFS } from '../net/busway.js';
import { FIRE_KEY, SAFETY_CATS, SAFETY_IDS, normalizeFireRule, defaultFireRule, fireFindings, safetyCategory, panelSafety, mediaClass, parseFireClass, registerFirePack, FIRE_PACK } from '../rules/fire.js';
import { BUSBAR_KEY, registerBusbarPack, BUSBAR_PACK } from '../rules/busbar.js';
import { computeProject, computePanel, setPanelBusway } from '../panel.js';
import { calcInputChanged } from './findings.js';
import { uncheckedText } from '../verdict.js';
import { geriAl } from '../karar.js';
import { t, tOut, getOutLang, numLocale } from '../i18n.js';
import { rowKey } from '../loadwords.js';
import { toOut } from '../i18nout.js';
import { reportFinding, reportUnchecked, sectionFailed } from '../rules/calcfind.js';
import { dict, own } from '../safeobj.js'; // Ü7 O-1: pano adı anahtarları

setPanelBusway(() => normalizeBuswayStore(getHost()?.project?.()?.ext?.[BUSWAY_KEY]).settings); // pano ve boyutlandırma aynı kT, kH, kM ile
registerFirePack();
registerBusbarPack();
export { FIRE_PACK, BUSBAR_PACK };

let saveTimer = null;
const persist = () => { clearTimeout(saveTimer); saveTimer = setTimeout(() => { try { getHost()?.saveProject?.(); } catch { /* yok say */ } calcInputChanged(); }, 250); };
const clone = (o) => JSON.parse(JSON.stringify(o));
const WARN = 'color:var(--warn)', BADC = 'color:var(--danger)', OKC = 'color:var(--ok)';
const project = () => getHost()?.project?.() || null;
const panelList = () => project()?.list || [];
function panelsResult() {
  const P = project();
  if (!P) return new Map();
  try { return computeProject(P.list, P.source); } catch { const m = new Map(); for (const pn of P.list || []) { try { m.set(pn.name, computePanel(pn)); } catch { /* yok say */ } } return m; }
}

// =====================================================================================
// Proje durumu
// =====================================================================================
let fbBusbar = null;
/** ext.busbar.panels[pano] (create = false: yoksa varsayılan kopya döner, proje değişmez) */
export function busbarState(name, create = false) {
  const p = project();
  if (!p) return ((fbBusbar ||= dict())[name] ||= clone(BB_DEFAULTS));
  const has = own(p.ext?.[BUSBAR_KEY]?.panels, name);
  if (has) return has;
  if (!create) return clone(BB_DEFAULTS);
  const x = extData(BUSBAR_KEY, { panels: {} });
  x.panels = dict(x.panels && typeof x.panels === 'object' ? x.panels : null);
  return (x.panels[name] = extPart(clone(BB_DEFAULTS)));
}
const thermalBus = (name) => own(project()?.ext?.thermal?.panels, name) || null;

/** ext.busway (normalleştirilmiş görünüm; yazma için storeBusway(true)) */
export function storeBusway(create = false) {
  const p = project();
  if (!p) return normalizeBuswayStore(null);
  if (!p.ext?.[BUSWAY_KEY] && !create) return normalizeBuswayStore(null);
  const x = extData(BUSWAY_KEY, { v: 1, types: [], settings: {} });
  if (!Array.isArray(x.types)) x.types = [];
  if (!x.settings || typeof x.settings !== 'object') x.settings = {};
  return x;
}
/** Seçilebilir tipler: proje tip tablosu > katalog BUSWAY kayıtları > KURGUSAL örnekler */
export async function buswayTypes() {
  const out = [];
  const seen = new Set();
  for (const tv of normalizeBuswayStore(project()?.ext?.[BUSWAY_KEY]).types) { seen.add(tv.id); out.push({ ...tv, origin: t('proje') }); }
  try {
    const cat = await import('./catalog.js');
    for (const r of cat.S.store.all().filter((x) => x.kind === 'BUSWAY')) { const tv = buswayFromRecord(r); if (tv && !seen.has(tv.id)) { seen.add(tv.id); out.push({ ...tv, origin: t('katalog') }); } }
  } catch { /* katalog yok */ }
  for (const tv of SAMPLE_TYPES) if (!seen.has(tv.id)) out.push({ ...tv, origin: t('örnek') });
  return out;
}
let fbFire = null;
/** ext.fire (create = false: salt okunur görünüm) */
export function fireRuleState(create = false) {
  const p = project();
  if (!p) return (fbFire ||= defaultFireRule());
  if (!p.ext?.[FIRE_KEY] && !create) return normalizeFireRule(null);
  const x = extData(FIRE_KEY, defaultFireRule());
  const n = normalizeFireRule(x);
  for (const k of Object.keys(n)) if (!(k in x)) x[k] = n[k];
  for (const id of SAFETY_IDS) x.cats[id] ||= n.cats[id];
  return x;
}

// =====================================================================================
// BARAKUVVET
// =====================================================================================
let curPanel = null;
function busbarView() {
  const H = getHost(), { h, fmt } = H;
  const wrap = h('div', { 'data-bb': 'root' });
  const build = () => {
    const list = panelList();
    const pn = list.find((p) => p.name === curPanel) || list[project()?.cur ?? 0] || list[0] || null;
    curPanel = pn?.name || '*';
    const name = curPanel;
    const view = () => busbarState(name);
    const edit = () => busbarState(name, true);
    const st = view();
    const res = h('div', { class: 'result', 'data-bb': 'result' });
    // kayıt bu form dışında değiştiyse (öteki pencere, geri alma) alanlar eski değeri gösterir: form yeniden kurulur
    let shown = JSON.stringify(st);
    const change = (fn, rebuild) => { const old = JSON.stringify(view()) !== shown; fn(edit()); shown = JSON.stringify(view()); persist(); if (rebuild || old) build(); else render(); };
    const set = (k, v, sub = null) => change((s) => { if (sub) (s[sub] ||= {})[k] = v; else s[k] = v; });
    const numIn = (k, title = null, sub = null, w = '100%') => {
      const o = sub ? (st[sub] || {}) : st;
      return h('input', { type: 'number', step: 'any', value: o[k] === '' || o[k] == null ? '' : String(o[k]), 'data-k': k, title, style: `width:${w}`, onchange: (e) => set(k, e.target.value === '' ? '' : +e.target.value, sub) });
    };
    const sel = (k, opts, rebuild = false) => h('select', { 'data-k': k, onchange: (e) => { const v = e.target.value; change((s) => { s[k] = v !== '' && !isNaN(+v) && k === 'phases' ? +v : v; }, rebuild); } },
      ...opts.map(([v, l]) => h('option', { value: String(v), selected: String(st[k]) === String(v) }, l)));
    const chk = (k, label, sub = null, rebuild = false) => {
      const o = sub ? (st[sub] || {}) : st;
      return h('label', { class: 'chk' }, h('input', { type: 'checkbox', checked: !!o[k], 'data-k': k, onchange: (e) => { const v = e.target.checked; change((s) => { if (sub) (s[sub] ||= {})[k] = v; else s[k] = v; }, rebuild); } }), label);
    };
    const g = h('div', { class: 'prop-grid', style: 'grid-template-columns:minmax(150px,1fr) minmax(90px,1fr)' });
    const add = (l, el, title = null) => g.append(h('label', { title }, l), el);
    const sec = (tv) => g.append(h('div', { style: 'grid-column:1/-1;margin-top:6px;font-weight:700;font-size:12px' }, tv));
    const pSel = h('select', { 'data-bb': 'panel', onchange: (e) => { curPanel = e.target.value; build(); } },
      ...(list.length ? list.map((p) => h('option', { value: p.name, selected: p.name === name }, p.name)) : [h('option', { value: '*' }, t('(pano yok — elle)'))]));
    add(t('Pano'), pSel);
    for (const ad of Object.keys(project()?.ext?.[BUSBAR_KEY]?.panels || {})) {
      if (ad === '*' || list.some((p) => p.name === ad) || !busbarState(ad).report) continue;
      g.append(h('div', { style: 'grid-column:1/-1;color:var(--unchecked)' }, t('"{name}" panosu projede yok; bu ad için istenen bölüm yazılamadı', { name: ad }), ' ',
        h('button', { class: 'btn small', type: 'button', onclick: () => { delete project().ext[BUSBAR_KEY].panels[ad]; persist(); build(); } }, t('Sil'))));
    }
    sec(t('Kısa devre'));
    add(t('Arıza türü'), sel('phases', [[3, t('Üç fazlı (orta iletken)')], [2, t('İki fazlı')]], true)); // akım alanı arıza türüne göre değişir (ip3 / ip2)
    add(t('ip kaynağı'), sel('ipFrom', [['cabinet', t('Pano Ik3 / Ipk / Icw (salt okuma)')], ['manual', t('Elle')]], true));
    if ((st.ipFrom ?? 'cabinet') === 'cabinet') add(t('Esas'), sel('ipBasis', [['auto', t('Hesaplanan ip, yoksa Ipk')], ['fault', t('Hesaplanan ip = n·Ik3')], ['rated', t('Anma Ipk')]]));
    else add(+st.phases === 2 ? 'ip2 (kA)' : 'ip3 (kA)', numIn(+st.phases === 2 ? 'ip2' : 'ip'));
    add(t('κ (boş: pano / 1,8)'), numIn('kappa', t('Darbe katsayısı; ip/(√2·Ik)')));
    add('f (Hz)', numIn('f'));
    add('Tk (s)', numIn('Tk', t('Arıza süresi (dinamik yanıt)')));
    add(t('Üç fazlı tekrar kapama'), chk('reclose', t('var')));
    sec(t('Bara ve düzen'));
    add(t('Bara kaynağı'), sel('barFrom', [['thermal', t('PANOISI bara kaydı (salt okuma)')], ['manual', t('Elle')]], true));
    if ((st.barFrom ?? 'thermal') !== 'thermal' || !thermalBus(name)?.bus) {
      add(t('b (mm) — kuvvete dik'), numIn('b'));
      add(t('d (mm) — kuvvet yönünde'), numIn('d'));
      add(t('Alt iletken sayısı n'), numIn('n'));
      add(t('Alt iletken dizilişi'), sel('subAxis', [['x', t('Yüz yüze (fazlar doğrultusunda)')], ['y', t('Üst üste (kuvvete dik)')]]));
      add(t('Malzeme'), sel('mat', Object.entries(MATERIALS).map(([k, m]) => [k, m.label])));
    }
    add(t('Alt iletken açıklığı (mm)'), numIn('gap', t('Boş: kalınlık kadar')));
    add(t('Faz aralığı a (m)'), numIn('a'));
    add(t('Mesnet aralığı l (m)'), numIn('l'));
    add(t('Bağlantı parçası aralığı ls (m)'), numIn('ls', t('Boş: l')));
    add(t('Bağlantı (alt iletkenler)'), sel('stiff', [['none', t('Bağımsız (güvenli taraf)')], ['full', t('Rijit (bileşik kesit)')]]));
    add(t('Mesnet türü'), sel('support', Object.entries(SUPPORTS).map(([k, s]) => [k, s.label])));
    add(t('β / σs esası'), sel('basis', [['elastic', t('Elastik (yalnız eğilme gerilmesi için güvenli taraf)')], ['plastic', t('Plastik göçme')]]));
    sec(t('Malzeme ve elle katsayılar (boş: varsayılan)'));
    add(t('Rp0,2 (N/mm²)'), numIn('Rp02'));
    add(t('R′p0,2 üst (N/mm²)'), numIn('Rp02max'));
    add('E (Pa)', numIn('E'));
    add(t('Ek kütle (kg/m)'), numIn('mExtra'));
    add(t('β (Tablo 3, elle)'), numIn('beta'));
    add(t('γ (Tablo 3, elle)'), numIn('gamma'));
    add(t('α dış mesnet (elle)'), numIn('alpha'));
    add(t('Yöntem'), sel('method', [['simple', t('Basit (en büyük Vσ·Vr, VF·Vr)')], ['dynamic', t('Doğal frekans (SDOF yanıtı)')]]));
    add(t('Vσ (elle)'), numIn('Vsigma'));
    add(t('VF (elle)'), numIn('VF'));
    add(t('Mesnet dayanımı (N)'), numIn('Fsupport', t('İzolatör / mesnet üretici değeri')));
    sec(t('Isıl dayanım'));
    add(t('Isıl kontrol'), chk('on', t('yap'), 'thermal'));
    add(t('Ith (kA, boş: pano)'), numIn('Ith', null, 'thermal'));
    add(t('Tk ısıl (s)'), numIn('Tk', null, 'thermal'));
    add('θb / θe (°C)', h('div', { class: 'row', style: 'gap:4px' }, numIn('thetaB', t('Başlangıç sıcaklığı'), 'thermal', '48%'), numIn('thetaE', t('İzin verilen son sıcaklık (malzeme / mesnet)'), 'thermal', '48%')));
    const render = () => {
      const s = view();
      const pnx = list.find((p) => p.name === name) || null;
      const P = pnx ? panelsResult().get(name) : null;
      const { input, notes } = panelBusbarInput(pnx, P, s, thermalBus(name));
      const r = busbarForces(input);
      res.replaceChildren(...busbarResultNodes(r, notes));
    };
    render();
    wrap.replaceChildren(g, res,
      h('label', { class: 'chk' }, h('input', { type: 'checkbox', checked: !!st.report, onchange: (e) => { const v = e.target.checked; change((s) => { s.report = v; }); } }), t('Elektrik hesap raporuna ekle')),
      h('p', { class: 'note', style: 'font-size:11px' }, NOTE_BB));
  };
  build();
  return wrap;
}
const NOTE_BB = t('Kuvvet: {force}; gerilme: {stress}; mesnet: {support}; frekans: {freq}. ', { force: BB_REFS.force, stress: BB_REFS.stress, support: BB_REFS.support, freq: BB_REFS.freq })
  + t('Etkin aralık dikdörtgen kesitte akımın düzgün dağıldığı kabulüyle tam integralden; α, β, γ kiriş teorisinden; Vσ / VF tek serbestlik dereceli modelden (program hesabı). ')
  + t('Standart tablo / eğri değerleri lisanslı metinden elle girilebilir. Rp0,2 tipik değerdir — malzeme sertifikasından girin.');

function busbarResultNodes(r, notes = []) {
  const H = getHost(), { h, fmt } = H;
  const out = [];
  for (const n of notes) out.push(h('div', { class: 'muted', style: 'font-size:11px' }, n));
  if (!r.ok) { out.push(h('div', { style: BADC }, t('Hesap yapılamadı: {errors}', { errors: r.errors.join('; ') }))); return out; }
  out.push(h('table', { class: 'count-table', 'data-bb': 'steps' }, h('tr', {}, h('th', {}, t('Büyüklük')), h('th', {}, t('Bağıntı')), h('th', {}, t('Değer'))),
    ...r.steps.map((x) => h('tr', {}, h('td', {}, x.sym), h('td', { style: 'font-size:11px' }, x.formula), h('td', { class: 'n' }, `${fmt(x.v, x.dg)}${x.unit ? ' ' + x.unit : ''}`)))));
  out.push(h('div', { style: `font-weight:700;margin-top:4px;${r.pass ? OKC : r.pass === false ? BADC : 'color:var(--unchecked)'}`, 'data-bb': 'verdict' }, (r.pass == null ? `${uncheckedText(r.missing)} · ${summaryText(r)}` : r.pass ? t('UYGUN — {summary}', { summary: summaryText(r) }) : t('UYGUN DEĞİL — {summary}', { summary: summaryText(r) }))));
  for (const w of r.warnings) out.push(h('div', { style: `${WARN};font-size:11px` }, t('Uyarı: {warning}', { warning: w })));
  return out;
}

registerCalc({ key: 'busbar', label: t('Bara kuvvetleri (IEC 60865-1)'), render: () => busbarView() });
registerCommand(['BARAKUVVET', 'BARAKV', 'BUSBARFORCE'], 'busbarforce');
registerAction('busbarforce', () => {
  const H = getHost(), { h } = H;
  return H.openDlg((f, resolve, close) => {
    f.append(h('h2', {}, t('Bara kısa devre kuvvetleri — IEC 60865-1')),
      h('div', { style: 'max-height:66vh;overflow:auto;padding-right:6px' }, busbarView()),
      h('div', { class: 'actions' }, h('button', { class: 'btn primary', type: 'button', onclick: () => { resolve(true); close(); } }, t('Kapat'))));
  }).then((r) => { H.$?.('#tab-calc [data-bb="root"]')?.replaceWith(busbarView()); return r; }); // Hesap sekmesindeki form eski değerlerle kalmasın
});
registerMenuItem({ label: t('Bara kısa devre kuvvetleri (IEC 60865-1)…'), kbd: 'BARAKUVVET', run: () => getHost().editor.run('BARAKUVVET') });

// =====================================================================================
// BARAKANALI
// =====================================================================================
registerCommand(['BARAKANALI', 'BKANAL', 'BUSWAY'], 'busway');
registerAction('busway', () => buswayDialog());
registerMenuItem({ label: t('Bara kanalı (tip, atama, ΔU, Icw/Ipk)…'), kbd: 'BARAKANALI', run: () => getHost().editor.run('BARAKANALI') });

/** Pano beslemesine (circuit = null) ya da devre satırına tip atar / kaldırır (type = null). Proje verisidir. */
export function assignBusway(pn, circuitNo, type, extra = {}) {
  if (!pn) return false;
  const target = circuitNo == null ? (pn.feeder ||= {}) : (pn.circuits || []).find((c, i) => rowKey(c, i) === String(circuitNo));
  if (!target) return false;
  if (!type) { delete target.busway; return true; }
  const prev = target.busway && typeof target.busway === 'object' ? target.busway : {};
  const ref = buswayRefFromType(type, { dist: extra.dist ?? prev.dist ?? 'end', ...(prev.taps ? { taps: prev.taps } : {}), ...(prev.fireClass && !type.fireClass ? { fireClass: prev.fireClass } : {}) });
  if (!ref) return false;
  delete ref.origin;
  target.busway = ref;
  return true;
}

async function buswayDialog() {
  const H = getHost(), { h, fmt } = H;
  const types = await buswayTypes();
  return H.openDlg((f, resolve, close) => {
    const body = h('div', { 'data-bw': 'root' });
    const build = () => {
      const P = panelsResult();
      const rows = projectBusways(project(), P);
      const st = normalizeBuswayStore(project()?.ext?.[BUSWAY_KEY]).settings;
      const setS = (k, v) => { const x = storeBusway(true); x.settings[k] = v; persist(); build(); };
      const sIn = (k, title) => h('input', { type: 'number', step: 'any', value: st[k] ?? '', title, 'data-bws': k, style: 'width:70px', onchange: (e) => setS(k, e.target.value === '' ? '' : +e.target.value) });
      const settings = h('div', { class: 'row', style: 'gap:8px;flex-wrap:wrap;align-items:center' },
        ...[[t('ΔU sınırı %'), sIn('duMax', t('Boş: denetlenmez (proje kuralı)'))], [t('Ortam °C'), sIn('Ta')], ['kH', sIn('kH', t('Kurulum katsayısı'))], ['kM', sIn('kM', t('Montaj katsayısı'))],
          ['θ ΔU °C', sIn('theta')], ['tk s', sIn('tk', t('Arıza süresi (boş: tcw)'))]].map(([l, el]) => h('label', { class: 'pair', title: el.title || null }, l, el)));
      // atama
      const list = panelList();
      const pSel = h('select', { 'data-bw': 'panel' }, ...list.map((p) => h('option', { value: p.name }, p.name)));
      const cSel = h('select', { 'data-bw': 'target' });
      const fillC = () => { const pn = list.find((p) => p.name === pSel.value); cSel.replaceChildren(h('option', { value: '' }, t('Pano beslemesi')), ...(pn?.circuits || []).map((c, i) => h('option', { value: rowKey(c, i) }, t('Devre {no} {desc}', { no: rowKey(c, i), desc: c.desc || '' })))); };
      pSel.onchange = fillC; fillC();
      const tSel = h('select', { 'data-bw': 'type' }, h('option', { value: '' }, t('— kaldır (kablo) —')), ...types.map((tv) => h('option', { value: tv.id }, `${tv.name} · ${fmt(tv.In, 0)} A · ${tv.origin}`)));
      const dSel = h('select', { 'data-bw': 'dist' }, h('option', { value: 'end' }, t('Yük uçta (k = 1)')), h('option', { value: 'uniform' }, t('Eşit dağılmış (k = 0,5)')));
      const apply = () => {
        const pn = list.find((p) => p.name === pSel.value);
        const tv = types.find((x) => x.id === tSel.value) || null;
        if (assignBusway(pn, cSel.value === '' ? null : cSel.value, tv, { dist: dSel.value })) { H.saveProject?.(); calcInputChanged(); build(); H.toast?.(tv ? t('{name} atandı', { name: tv.name }) : t('Bara kanalı kaldırıldı')); }
      };
      const assign = h('div', { class: 'row', style: 'gap:6px;flex-wrap:wrap;margin-top:6px' }, pSel, cSel, tSel, dSel, h('button', { class: 'btn', type: 'button', 'data-bw': 'apply', onclick: apply }, t('Uygula')));
      // sonuç tablosu
      const okTxt = (v) => (v == null ? '—' : v ? t('uygun') : t('UYGUN DEĞİL'));
      const tbl = h('table', { class: 'count-table', 'data-bw': 'table' },
        h('tr', {}, ...[t('Yer'), t('Tip'), 'L m', 'Ib A', 'Iz A', 'ΔU %', t('Ik baş kA'), t('Ik uç kA'), 'Icw', 'Ipk'].map((x) => h('th', {}, x))),
        ...rows.map((u) => {
          const c = u.check;
          if (!c.ok) return h('tr', {}, h('td', {}, u.label), h('td', {}, u.bw.name), h('td', { colspan: 8, style: BADC }, c.errors.join('; ')));
          return h('tr', { title: c.warnings.join('\n') }, h('td', {}, u.label), h('td', {}, u.bw.name + (u.bw.sample ? ' *' : '')), h('td', { class: 'n' }, fmt(u.L, 1)),
            h('td', { class: 'n' }, fmt(c.rating.Ib, 1)), h('td', { class: 'n', style: c.checks.rating === false ? BADC : '' }, fmt(c.rating.Iz, 0)),
            h('td', { class: 'n', style: c.checks.drop === false ? BADC : '' }, fmt(c.drop?.pct, 2)), h('td', { class: 'n' }, fmt(c.sc.IkStart, 2)), h('td', { class: 'n' }, fmt(c.sc.IkEnd, 2)),
            h('td', { style: c.checks.icw === false ? BADC : '' }, okTxt(c.checks.icw)), h('td', { style: c.checks.ipk === false ? BADC : '' }, okTxt(c.checks.ipk)));
        }));
      // proje tip tablosu (JSON) — kullanıcı verisi
      const store = normalizeBuswayStore(project()?.ext?.[BUSWAY_KEY]);
      const ta = h('textarea', { rows: 6, style: 'width:100%;font-family:monospace;font-size:11px', 'data-bw': 'types', placeholder: '[{"id":"…","name":"…","mat":"Al","In":630,"R20":0.11,"X":0.06,"Rpe":0.12,"Icw":25,"tcw":1,"Ipk":52.5,"kT":[[35,1],[40,0.95]],"fireClass":""}]' }, store.types.length ? JSON.stringify(store.types, null, 1) : '');
      const msg = h('div', { class: 'muted', style: 'font-size:11px' });
      const saveTypes = () => {
        let arr;
        try { arr = ta.value.trim() ? JSON.parse(ta.value) : []; } catch (err) { msg.textContent = t('JSON okunamadı: {message}', { message: err.message }); return; }
        if (!Array.isArray(arr)) { msg.textContent = t('Dosya biçimi tanınmadı: bara kanalı tiplerinin listesi bekleniyor'); return; }
        const ok = arr.map(normalizeBuswayType).filter(Boolean);
        const x = storeBusway(true); x.types = ok; persist();
        msg.textContent = t('{okCount} tip kaydedildi{v} — pencereyi yeniden açınca listede görünür', { okCount: ok.length, v: ok.length < arr.length ? t(' ({v} geçersiz kayıt atıldı: id, In, R20 zorunlu)', { v: arr.length - ok.length }) : '' });
      };
      body.replaceChildren(
        h('div', { style: 'font-weight:700;font-size:12px' }, t('Denetim ayarları')), settings,
        h('div', { style: 'font-weight:700;font-size:12px;margin-top:8px' }, t('Atama')), assign,
        h('div', { style: 'font-weight:700;font-size:12px;margin-top:8px' }, t('Projedeki bara kanalları')), rows.length ? tbl : h('p', { class: 'muted' }, t('Projede bara kanalı yok — yukarıdan pano beslemesine ya da devreye atayın.')),
        h('div', { style: 'font-weight:700;font-size:12px;margin-top:8px' }, t('Proje tip tablosu (kullanıcı verisi; R20, X, Rpe mΩ/m · Icw, Ipk kA)')), ta,
        h('div', { class: 'row', style: 'gap:6px' }, h('button', { class: 'btn', type: 'button', 'data-bw': 'save-types', onclick: saveTypes }, t('Tipleri kaydet'))), msg,
        h('p', { class: 'note', style: 'font-size:11px' }, t('* KURGUSAL örnek tip (gerçek ürün verisi değildir). ΔU kabloyla aynı bağıntıdan ({drop}); Icw: {icw}; Ipk: {ipk}. Kanal başı kısa devre proje kaynak zincirinden (en büyük akım).', { drop: BW_REFS.drop, icw: BW_REFS.icw, ipk: BW_REFS.ipk })),
        h('label', { class: 'chk' }, h('input', { type: 'checkbox', checked: !!store.report, onchange: (e) => { storeBusway(true).report = e.target.checked; persist(); } }), t('Elektrik hesap raporuna ekle')));
    };
    build();
    f.className = 'wide';
    f.append(h('h2', {}, t('Bara kanalı — IEC 61439-6')), h('div', { style: 'max-height:68vh;overflow:auto;padding-right:6px' }, body),
      h('div', { class: 'actions' }, h('button', { class: 'btn primary', type: 'button', onclick: () => { resolve(true); close(); } }, t('Kapat'))));
  });
}

// =====================================================================================
// YANGINKURAL
// =====================================================================================
registerCommand(['YANGINKURAL', 'YANGINDAYANIM', 'FIRERULE'], 'firerule');
registerAction('firerule', () => fireDialog());
registerMenuItem({ label: t('Yangın dayanımı kuralı (güvenlik devreleri)…'), kbd: 'YANGINKURAL', run: () => getHost().editor.run('YANGINKURAL') });

function fireDialog() {
  const H = getHost(), { h } = H;
  return H.openDlg((f, resolve, close) => {
    const body = h('div', { 'data-fr': 'root' });
    let every = false; // tanınmayan devre de elle işaretlenebilsin
    const build = () => {
      const R = normalizeFireRule(project()?.ext?.[FIRE_KEY]);
      const edit = () => fireRuleState(true);
      // 0, eksi ya da sınır dışı değer "kural yok" sayılıp denetimi kapatmasın: eski değer kalır, bildirilir
      const sayiYaz = (el, eski, ust, yaz) => { const v = el.value === '' ? null : +el.value; if (v != null && !(v > 0 && v <= ust)) geriAl(el, eski, getHost().toast); else yaz(v); };
      const catRows = SAFETY_IDS.map((id) => {
        const c = R.cats[id];
        const upd = (k, v) => { const x = edit(); x.cats[id] = { ...(x.cats[id] || c), [k]: v }; x.verified = false; persist(); build(); }; // onay eski değer içindi
        return h('tr', {}, h('td', {}, SAFETY_CATS[id].label),
          h('td', {}, h('input', { type: 'checkbox', checked: c.required, 'data-fr': `${id}.required`, onchange: (e) => upd('required', e.target.checked) })),
          h('td', {}, h('input', { type: 'number', step: 'any', value: c.minMinutes ?? '', style: 'width:60px', 'data-fr': `${id}.min`, onchange: (e) => sayiYaz(e.target, c.minMinutes, 1440, (v) => upd('minMinutes', v)) })),
          h('td', {}, h('input', { type: 'checkbox', checked: c.system, 'data-fr': `${id}.system`, onchange: (e) => upd('system', e.target.checked) })));
      });
      const top = h('div', { class: 'prop-grid', style: 'grid-template-columns:220px 1fr' },
        h('label', {}, t('Açıklamadan otomatik algıla')), h('input', { type: 'checkbox', checked: R.autoDetect, 'data-fr': 'auto', onchange: (e) => { edit().autoDetect = e.target.checked; persist(); build(); } }),
        h('label', {}, t('Yangın bölgesi ΔU sınırı (%)')), h('input', { type: 'number', step: 'any', value: R.duMax ?? '', 'data-fr': 'duMax', onchange: (e) => sayiYaz(e.target, R.duMax, 100, (v) => { edit().duMax = v; edit().verified = false; persist(); build(); }) }),
        h('label', {}, t('Yangın sıcaklığı θf (°C, satırda yoksa)')), h('input', { type: 'number', step: 'any', value: R.thetaFire ?? '', 'data-fr': 'thetaFire', onchange: (e) => sayiYaz(e.target, R.thetaFire, 1500, (v) => { edit().thetaFire = v; edit().verified = false; persist(); build(); }) }),
        h('label', {}, t('Kaynak (yönetmelik maddesi)')), h('input', { type: 'text', value: R.ref, 'data-fr': 'ref', oninput: (e) => { edit().ref = e.target.value; persist(); } }),
        h('label', {}, t('Değerleri yönetmelik metniyle doğruladım')), h('input', { type: 'checkbox', checked: R.verified, 'data-fr': 'verified', onchange: (e) => { edit().verified = e.target.checked; persist(); } }));
      const cats = h('table', { class: 'count-table' }, h('tr', {}, h('th', {}, t('Güvenlik servisi')), h('th', {}, t('Denetle')), h('th', {}, t('En az süre (dk)')), h('th', {}, t('Sistem (E) zorunlu'))), ...catRows);
      // devre tablosu: algılanan / işaretli güvenlik devreleri
      const P = panelsResult();
      const items = [];
      for (const pn of panelList()) {
        const pc = panelSafety(pn, R, panelList());
        if (every || pc || pn.safety) items.push({ pn, row: pn.feeder || {}, label: t('{name} besleme', { name: pn.name }), cat: pc, isFeeder: true });
        for (const c of pn.circuits || []) { const cc = safetyCategory(c, R); if (every || cc || c.safety) items.push({ pn, row: c, label: `${pn.name}/${c.no} ${c.desc || ''}`, cat: cc }); }
      }
      const autoCats = (it) => (it.cat.all || [it.cat.id]).map((id) => SAFETY_CATS[id].label).join(' + '), autoN = (it) => it.cat?.all?.length || 1;
      // birden çok kategori listeye sığmaz: adları altında yazılır
      const catCell = (it) => [catSel(it), it.cat?.auto && autoN(it) > 1 ? h('div', { class: 'muted', style: 'font-size:11px;max-width:32em;white-space:normal', 'data-fr': 'kategoriler' }, autoCats(it)) : ''];
      const catSel = (it) => h('select', { style: 'max-width:26em', onchange: (e) => { const tgt = it.isFeeder ? it.pn : it.row; if (e.target.value === '') delete tgt.safety; else tgt.safety = e.target.value; H.saveProject?.(); calcInputChanged(); build(); } },
        h('option', { value: '', selected: !(it.isFeeder ? it.pn.safety : it.row.safety) }, it.cat?.auto ? t('(otomatik: {v})', { v: autoN(it) > 1 ? t('birden çok kategori') : autoCats(it) }) : t('(otomatik)')),
        h('option', { value: 'yok', selected: (it.isFeeder ? it.pn.safety : it.row.safety) === 'yok' }, t('Güvenlik servisi değil')),
        ...SAFETY_IDS.map((id) => h('option', { value: id, selected: (it.isFeeder ? it.pn.safety : it.row.safety) === id }, SAFETY_CATS[id].label)));
      const clsIn = (it) => {
        const mc = mediaClass(it.row);
        return h('input', { type: 'text', value: mc.text, placeholder: 'PH90 / E30 / FE180', style: 'width:110px', title: mc.media === 'busway' ? t('Bara kanalı sınıfı') : t('Kablo / sistem sınıfı'),
          onchange: (e) => { const v = e.target.value.trim(); const tv = mc.media === 'busway' ? it.row.busway : it.row; if (v) tv.fireClass = v; else delete tv.fireClass; H.saveProject?.(); calcInputChanged(); build(); } });
      };
      const found = fireFindings(project() || { list: [] }, P);
      const fmap = new Map();
      for (const x of found) { const k = `${x.refs.panel}|${x.refs.circuit ?? ''}`; (fmap.get(k) || fmap.set(k, []).get(k)).push(x); }
      const tbl = h('table', { class: 'count-table', 'data-fr': 'table' }, h('tr', {}, h('th', {}, t('Yer')), h('th', {}, t('Kategori')), h('th', {}, t('Ortam')), h('th', {}, t('Sınıf')), h('th', {}, t('Durum'))),
        ...items.map((it) => {
          const k = `${it.pn.name}|${it.isFeeder ? '' : String(it.row.no ?? '')}`;
          const fs = fmap.get(k) || [];
          const pc = parseFireClass(mediaClass(it.row).text), req = R.cats?.[it.cat?.id], rule = req && req.required !== false && (req.minMinutes || req.system); // süre / sistem kuralı yoksa yalnız sınıfın yazıldığı bilinir
          return h('tr', {}, h('td', {}, it.label), h('td', {}, ...catCell(it)), h('td', {}, mediaClass(it.row).media === 'busway' ? t('bara kanalı') : t('kablo')), h('td', {}, clsIn(it)),
            h('td', { style: fs.some((x) => x.severity !== 'unchecked') ? BADC : fs.length ? 'color:var(--unchecked)' : rule ? OKC : '', title: fs.map((x) => x.message).join('\n') }, fs.length ? h('span', {}, h('b', {}, fs.some((x) => x.severity !== 'unchecked') ? t('UYGUN DEĞİL') : t('kontrol edilemedi')), h('div', { class: 'muted', style: 'font-size:11px' }, fs.map((x) => x.code).join(', '))) : pc.recognized ? rule ? t('uygun') : t('sınıf tanımlı') : '—'));
        }));
      body.replaceChildren(top, h('div', { style: 'margin-top:6px' }, cats),
        h('p', { class: 'note', style: 'font-size:11px' }, t('Süre ve sistem gereksinimleri yürürlükteki yangın yönetmeliğinden proje sahibince girilir; program değer dağıtmaz. Kural boşsa yalnız güvenlik devrelerinde bir sınıfın tanımlı olması denetlenir (YANGIN.KABLO).')),
        h('div', { style: 'font-weight:700;font-size:12px;margin-top:8px' }, t('Güvenlik servisi devreleri')),
        h('div', { class: 'row', style: 'gap:6px;flex-wrap:wrap;margin:4px 0' }, h('select', { 'data-fr': 'filtre', onchange: (e) => { every = e.target.value === '1'; build(); } }, h('option', { value: '0', selected: !every }, t('Tanınan ve işaretlenen devreler')), h('option', { value: '1', selected: every }, t('Bütün devreler ve beslemeler'))),
          h('span', { class: 'muted', style: 'font-size:11px' }, t('Açıklamasından tanınmayan güvenlik devresi için bütün devreleri gösterip "Kategori" sütunundan seçin.'))),
        items.length ? tbl : h('p', { class: 'muted' }, t('Algılanan güvenlik devresi yok.')));
    };
    build();
    f.className = 'wide';
    f.append(h('h2', {}, t('Yangın dayanımı — güvenlik servisi devreleri')), h('div', { style: 'max-height:68vh;overflow:auto;padding-right:6px' }, body),
      h('div', { class: 'actions' }, h('button', { class: 'btn primary', type: 'button', onclick: () => { resolve(true); close(); } }, t('Kapat'))));
  });
}

// =====================================================================================
// Elektrik hesap raporu
// =====================================================================================
const OK = '0.05 0.5 0.2', BAD = '0.78 0.1 0.1', WARNP = '0.55 0.4 0.05';
/** Rapor bölümü (test edilebilir: ctx.list / ctx.res verilebilir) */
export function reportSection(D, ctx = {}) {
  const p = project();
  if (!p) return;
  const f = ctx.f || ((v, d = 2) => (v == null || v === '' || !isFinite(v) ? '—' : (+v).toLocaleString(numLocale(getOutLang()), { maximumFractionDigits: d })));
  const list = ctx.list || panelList();
  const P = ctx.res || panelsResult();
  const st = p.ext?.[BUSBAR_KEY]?.panels || {};
  for (const [name, s] of Object.entries(st)) {
    if (!s?.report) continue;
    const pn = list.find((x) => x.name === name);
    if (!pn && name === '*') continue;
    if (!pn) { // eski sürümde pano yeniden adlandırılınca ayar eski adda kalırdı
      const msg = tOut('"{name}" panosu projede yok; bu ad için istenen bölüm yazılamadı', { name });
      D.para(`${tOut('Bara kısa devre kuvvetleri — {name} (IEC 60865-1)', { name })}: ${msg}`, 8.5, { color: BAD }); sectionFailed(ctx, msg); continue;
    }
    const { input, notes } = panelBusbarInput(pn, P?.get?.(name) || null, s, own(p.ext?.thermal?.panels, name) || null);
    const r = busbarForces(input);
    D.heading(tOut('Bara kısa devre kuvvetleri — {name} (IEC 60865-1)', { name }), 2);
    for (const n of notes) D.para(toOut(n), 7.8, { color: '0.3 0.3 0.35', gap: 0.3 });
    if (!r.ok) { D.para(tOut('Hesap yapılamadı: {errors}', { errors: r.errors.join('; ') }), 9, { color: BAD }); reportUnchecked(ctx, tOut('Bara kuvvet hesabı ({name}): girdiler eksik', { name })); continue; }
    D.table([{ t: tOut('Büyüklük'), w: 16 }, { t: tOut('Bağıntı / kaynak'), w: 62 }, { t: tOut('Değer'), w: 22, align: 'right' }], r.steps.map((x) => [x.sym, x.formula, `${f(x.v, x.dg)}${x.unit ? ' ' + x.unit : ''}`]), { pt: 7.2, zebra: false });
    const summary = summaryText(r, tOut), unk = r.pass == null ? uncheckedText(r.missing.map((x) => toOut(x)), tOut) : '';
    D.para(unk ? `${unk} · ${summary}` : r.pass ? tOut('UYGUN — {summary}', { summary }) : tOut('UYGUN DEĞİL — {summary}', { summary }), 8.6, { bold: true, color: unk ? WARNP : r.pass ? OK : BAD, gap: 0.6 });
    if (unk) reportFinding(ctx, { code: 'BARA.VERI', severity: 'unchecked', message: tOut('Bara ({name}): {summary}', { name, summary: unk }), clause: '', fix: null });
    else if (!r.pass) ctx.issues?.push(tOut('Bara ({name}): {summary}', { name, summary }));
    for (const w of r.warnings) D.para(tOut('Uyarı: {warning}', { warning: toOut(w) }), 7.6, { color: WARNP, gap: 0.3 });
  }
  const bs = normalizeBuswayStore(p.ext?.[BUSWAY_KEY]);
  if (bs.report) {
    const rows = projectBusways(p, P);
    if (rows.length) {
      D.heading(tOut('Bara kanalları (IEC 61439-6)'), 2);
      D.table([{ t: tOut('Yer'), w: 22 }, { t: tOut('Tip'), w: 26 }, { t: 'L m', w: 7, align: 'right' }, { t: 'Ib / Iz A', w: 13, align: 'right' }, { t: 'ΔU %', w: 8, align: 'right' }, { t: tOut('Ik baş/uç kA'), w: 13, align: 'right' }, { t: tOut('Durum'), w: 11 }],
        rows.map((u) => { const c = u.check; return c.ok ? [u.label, u.bw.name, f(u.L, 1), `${f(c.rating.Ib, 0)} / ${f(c.rating.Iz, 0)}`, f(c.drop?.pct, 2), `${f(c.sc.IkStart, 1)} / ${f(c.sc.IkEnd, 1)}`, c.pass ? tOut('uygun') : c.pass === false ? tOut('UYGUN DEĞİL') : uncheckedText(c.missing, tOut)] : [u.label, u.bw.name, '', '', '', '', c.errors.join('; ')]; }), { pt: 7.2 });
      D.para(tOut('ΔU = √3·I·(R′cosφ + X′sinφ)·L·k (kabloyla aynı bağıntı; k = 0,5 eşit dağılmış yük). Icw: Ik²·tk ≤ Icw²·tcw; Ipk: ip ≤ Ipk. Tip verisi kullanıcı / katalog verisidir.'), 7.6, { color: '0.3 0.3 0.35' });
      for (const u of rows) if (u.check.ok && u.check.pass == null) reportFinding(ctx, { code: 'BUSWAY.UNCHECKED', severity: 'unchecked', message: tOut('Bara kanalı ({label}): kontrol edilemedi — eksik: {list}', { label: u.label, list: u.check.missing.map((x) => toOut(x)).join(', ') }), clause: '', fix: null });
      for (const u of rows) if (!u.check.ok) sectionFailed(ctx, `${tOut('Bara kanalları (IEC 61439-6)')} — ${u.label}: ${u.check.errors.map((e) => toOut(e)).join('; ')}`);
      for (const u of rows) if (u.check.ok && u.check.pass === false) ctx.issues?.push(tOut('Bara kanalı ({label}): uygun değil', { label: u.label }));
    }
  }
}
registerReportSection(reportSection);
