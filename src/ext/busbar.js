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
import { registerCommand, registerAction, registerMenuItem, registerCalc, registerReportSection, extData, getHost } from '../ext-api.js';
import { busbarForces, panelBusbarInput, summaryText, SUPPORTS, MATERIALS, DEFAULTS as BB_DEFAULTS, REFS as BB_REFS } from '../busbar-calc.js';
import { SAMPLE_TYPES, normalizeBuswayStore, normalizeBuswayType, buswayRefFromType, buswayFromRecord, projectBusways, BUSWAY_KEY, REFS as BW_REFS } from '../net/busway.js';
import { FIRE_KEY, SAFETY_CATS, SAFETY_IDS, normalizeFireRule, defaultFireRule, fireFindings, safetyCategory, mediaClass, parseFireClass, registerFirePack, FIRE_PACK } from '../rules/fire.js';
import { BUSBAR_KEY, registerBusbarPack, BUSBAR_PACK } from '../rules/busbar.js';
import { computeProject, computePanel } from '../panel.js';
import { calcInputChanged } from './findings.js';

registerFirePack();
registerBusbarPack();
export { FIRE_PACK, BUSBAR_PACK };

let saveTimer = null;
const persist = () => { clearTimeout(saveTimer); saveTimer = setTimeout(() => { try { getHost()?.saveProject?.(); } catch { /* yok say */ } calcInputChanged(); }, 250); };
const clone = (o) => JSON.parse(JSON.stringify(o));
const WARN = 'color:#c98a00', BADC = 'color:#c0392b', OKC = 'color:#1e8449';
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
  if (!p) return ((fbBusbar ||= {})[name] ||= clone(BB_DEFAULTS));
  const has = p.ext?.[BUSBAR_KEY]?.panels?.[name];
  if (has) return has;
  if (!create) return clone(BB_DEFAULTS);
  const x = extData(BUSBAR_KEY, { panels: {} });
  if (!x.panels || typeof x.panels !== 'object') x.panels = {};
  return (x.panels[name] = clone(BB_DEFAULTS));
}
const thermalBus = (name) => project()?.ext?.thermal?.panels?.[name] || null;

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
  for (const tv of normalizeBuswayStore(project()?.ext?.[BUSWAY_KEY]).types) { seen.add(tv.id); out.push({ ...tv, origin: 'proje' }); }
  try {
    const cat = await import('./catalog.js');
    for (const r of cat.S.store.all().filter((x) => x.kind === 'BUSWAY')) { const tv = buswayFromRecord(r); if (tv && !seen.has(tv.id)) { seen.add(tv.id); out.push({ ...tv, origin: 'katalog' }); } }
  } catch { /* katalog yok */ }
  for (const tv of SAMPLE_TYPES) if (!seen.has(tv.id)) out.push({ ...tv, origin: 'örnek' });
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
    const set = (k, v, sub = null) => { const s = edit(); if (sub) (s[sub] ||= {})[k] = v; else s[k] = v; persist(); render(); };
    const numIn = (k, title = null, sub = null, w = '100%') => {
      const o = sub ? (st[sub] || {}) : st;
      return h('input', { type: 'number', step: 'any', value: o[k] === '' || o[k] == null ? '' : String(o[k]), 'data-k': k, title, style: `width:${w}`, onchange: (e) => set(k, e.target.value === '' ? '' : +e.target.value, sub) });
    };
    const sel = (k, opts, rebuild = false) => h('select', { 'data-k': k, onchange: (e) => { const v = e.target.value; edit()[k] = v !== '' && !isNaN(+v) && k === 'phases' ? +v : v; persist(); if (rebuild) build(); else render(); } },
      ...opts.map(([v, l]) => h('option', { value: String(v), selected: String(st[k]) === String(v) }, l)));
    const chk = (k, label, sub = null, rebuild = false) => {
      const o = sub ? (st[sub] || {}) : st;
      return h('label', { class: 'chk' }, h('input', { type: 'checkbox', checked: !!o[k], 'data-k': k, onchange: (e) => { const s = edit(); if (sub) (s[sub] ||= {})[k] = e.target.checked; else s[k] = e.target.checked; persist(); if (rebuild) build(); else render(); } }), label);
    };
    const g = h('div', { class: 'prop-grid', style: 'grid-template-columns:minmax(150px,1fr) minmax(90px,1fr)' });
    const add = (l, el, title = null) => g.append(h('label', { title }, l), el);
    const sec = (tv) => g.append(h('div', { style: 'grid-column:1/-1;margin-top:6px;font-weight:700;font-size:12px' }, tv));
    const pSel = h('select', { 'data-bb': 'panel', onchange: (e) => { curPanel = e.target.value; build(); } },
      ...(list.length ? list.map((p) => h('option', { value: p.name, selected: p.name === name }, p.name)) : [h('option', { value: '*' }, '(pano yok — elle)')]));
    add('Pano', pSel);
    sec('Kısa devre');
    add('Arıza türü', sel('phases', [[3, 'Üç fazlı (orta iletken)'], [2, 'İki fazlı']]));
    add('ip kaynağı', sel('ipFrom', [['cabinet', 'Pano Ik3 / Ipk / Icw (salt okuma)'], ['manual', 'Elle']], true));
    if ((st.ipFrom ?? 'cabinet') === 'cabinet') add('Esas', sel('ipBasis', [['auto', 'Hesaplanan ip, yoksa Ipk'], ['fault', 'Hesaplanan ip = n·Ik3'], ['rated', 'Anma Ipk']]));
    else add(+st.phases === 2 ? 'ip2 (kA)' : 'ip3 (kA)', numIn(+st.phases === 2 ? 'ip2' : 'ip'));
    add('κ (boş: pano / 1,8)', numIn('kappa', 'Darbe katsayısı; ip/(√2·Ik)'));
    add('f (Hz)', numIn('f'));
    add('Tk (s)', numIn('Tk', 'Arıza süresi (dinamik yanıt)'));
    add('Üç fazlı tekrar kapama', chk('reclose', 'var'));
    sec('Bara ve düzen');
    add('Bara kaynağı', sel('barFrom', [['thermal', 'PANOISI bara kaydı (salt okuma)'], ['manual', 'Elle']], true));
    if ((st.barFrom ?? 'thermal') !== 'thermal' || !thermalBus(name)?.bus) {
      add('b (mm) — kuvvete dik', numIn('b'));
      add('d (mm) — kuvvet yönünde', numIn('d'));
      add('Alt iletken sayısı n', numIn('n'));
      add('Alt iletken dizilişi', sel('subAxis', [['x', 'Yüz yüze (fazlar doğrultusunda)'], ['y', 'Üst üste (kuvvete dik)']]));
      add('Malzeme', sel('mat', Object.entries(MATERIALS).map(([k, m]) => [k, m.label])));
    }
    add('Alt iletken açıklığı (mm)', numIn('gap', 'Boş: kalınlık kadar'));
    add('Faz aralığı a (m)', numIn('a'));
    add('Mesnet aralığı l (m)', numIn('l'));
    add('Bağlantı parçası aralığı ls (m)', numIn('ls', 'Boş: l'));
    add('Bağlantı (alt iletkenler)', sel('stiff', [['none', 'Bağımsız (güvenli taraf)'], ['full', 'Rijit (bileşik kesit)']]));
    add('Mesnet türü', sel('support', Object.entries(SUPPORTS).map(([k, s]) => [k, s.label])));
    add('β / σs esası', sel('basis', [['elastic', 'Elastik (güvenli taraf)'], ['plastic', 'Plastik göçme']]));
    sec('Malzeme ve elle katsayılar (boş: varsayılan)');
    add('Rp0,2 (N/mm²)', numIn('Rp02'));
    add('R′p0,2 üst (N/mm²)', numIn('Rp02max'));
    add('E (Pa)', numIn('E'));
    add('Ek kütle (kg/m)', numIn('mExtra'));
    add('β (Tablo 3, elle)', numIn('beta'));
    add('γ (Tablo 3, elle)', numIn('gamma'));
    add('α dış mesnet (elle)', numIn('alpha'));
    add('Yöntem', sel('method', [['simple', 'Basit (en büyük Vσ·Vr, VF·Vr)'], ['dynamic', 'Doğal frekans (SDOF yanıtı)']]));
    add('Vσ (elle)', numIn('Vsigma'));
    add('VF (elle)', numIn('VF'));
    add('Mesnet dayanımı (N)', numIn('Fsupport', 'İzolatör / mesnet üretici değeri'));
    sec('Isıl dayanım');
    add('Isıl kontrol', chk('on', 'yap', 'thermal'));
    add('Ith (kA, boş: pano)', numIn('Ith', null, 'thermal'));
    add('Tk ısıl (s)', numIn('Tk', null, 'thermal'));
    add('θb / θe (°C)', h('div', { class: 'row', style: 'gap:4px' }, numIn('thetaB', 'Başlangıç sıcaklığı', 'thermal', '48%'), numIn('thetaE', 'İzin verilen son sıcaklık (malzeme / mesnet)', 'thermal', '48%')));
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
      h('label', { class: 'chk' }, h('input', { type: 'checkbox', checked: !!st.report, onchange: (e) => { edit().report = e.target.checked; persist(); } }), 'Elektrik hesap raporuna ekle'),
      h('p', { class: 'note', style: 'font-size:11px' }, NOTE_BB));
  };
  build();
  return wrap;
}
const NOTE_BB = `Kuvvet: ${BB_REFS.force}; gerilme: ${BB_REFS.stress}; mesnet: ${BB_REFS.support}; frekans: ${BB_REFS.freq}. `
  + 'Etkin aralık dikdörtgen kesitte akımın düzgün dağıldığı kabulüyle tam integralden; α, β, γ kiriş teorisinden; Vσ / VF tek serbestlik dereceli modelden (program hesabı). '
  + 'Standart tablo / eğri değerleri lisanslı metinden elle girilebilir. Rp0,2 tipik değerdir — malzeme sertifikasından girin.';

function busbarResultNodes(r, notes = []) {
  const H = getHost(), { h, fmt } = H;
  const out = [];
  for (const n of notes) out.push(h('div', { class: 'muted', style: 'font-size:11px' }, n));
  if (!r.ok) { out.push(h('div', { style: BADC }, 'Hesap yapılamadı: ' + r.errors.join('; '))); return out; }
  out.push(h('table', { class: 'count-table', 'data-bb': 'steps' }, h('tr', {}, h('th', {}, 'Büyüklük'), h('th', {}, 'Bağıntı'), h('th', {}, 'Değer')),
    ...r.steps.map((x) => h('tr', {}, h('td', {}, x.sym), h('td', { style: 'font-size:11px' }, x.formula), h('td', { class: 'n' }, `${fmt(x.v, x.dg)}${x.unit ? ' ' + x.unit : ''}`)))));
  out.push(h('div', { style: `font-weight:700;margin-top:4px;${r.pass ? OKC : BADC}`, 'data-bb': 'verdict' }, (r.pass ? 'UYGUN — ' : 'UYGUN DEĞİL — ') + summaryText(r)));
  for (const w of r.warnings) out.push(h('div', { style: `${WARN};font-size:11px` }, 'Uyarı: ' + w));
  return out;
}

registerCalc({ key: 'busbar', label: 'Bara kuvvetleri (IEC 60865-1)', render: () => busbarView() });
registerCommand(['BARAKUVVET', 'BARAKV', 'BUSBARFORCE'], 'busbarforce');
registerAction('busbarforce', () => {
  const H = getHost(), { h } = H;
  return H.openDlg((f, resolve, close) => {
    f.append(h('h2', {}, 'Bara kısa devre kuvvetleri — IEC 60865-1'),
      h('div', { style: 'max-height:66vh;overflow:auto;padding-right:6px' }, busbarView()),
      h('div', { class: 'actions' }, h('button', { class: 'btn primary', type: 'button', onclick: () => { resolve(true); close(); } }, 'Kapat')));
  });
});
registerMenuItem({ label: 'Bara kısa devre kuvvetleri (IEC 60865-1)…', kbd: 'BARAKUVVET', run: () => getHost().editor.run('BARAKUVVET') });

// =====================================================================================
// BARAKANALI
// =====================================================================================
registerCommand(['BARAKANALI', 'BKANAL', 'BUSWAY'], 'busway');
registerAction('busway', () => buswayDialog());
registerMenuItem({ label: 'Bara kanalı (tip, atama, ΔU, Icw/Ipk)…', kbd: 'BARAKANALI', run: () => getHost().editor.run('BARAKANALI') });

/** Pano beslemesine (circuit = null) ya da devre satırına tip atar / kaldırır (type = null). Proje verisidir. */
export function assignBusway(pn, circuitNo, type, extra = {}) {
  if (!pn) return false;
  const target = circuitNo == null ? (pn.feeder ||= {}) : (pn.circuits || []).find((c) => String(c.no) === String(circuitNo));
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
        h('span', {}, 'ΔU sınırı %'), sIn('duMax', 'Boş: denetlenmez (proje kuralı)'), h('span', {}, 'Ortam °C'), sIn('Ta'), h('span', {}, 'kH'), sIn('kH', 'Kurulum katsayısı'), h('span', {}, 'kM'), sIn('kM', 'Montaj katsayısı'), h('span', {}, 'θ ΔU °C'), sIn('theta'), h('span', {}, 'tk s'), sIn('tk', 'Arıza süresi (boş: tcw)'));
      // atama
      const list = panelList();
      const pSel = h('select', { 'data-bw': 'panel' }, ...list.map((p) => h('option', { value: p.name }, p.name)));
      const cSel = h('select', { 'data-bw': 'target' });
      const fillC = () => { const pn = list.find((p) => p.name === pSel.value); cSel.replaceChildren(h('option', { value: '' }, 'Pano beslemesi'), ...(pn?.circuits || []).map((c) => h('option', { value: String(c.no) }, `Devre ${c.no} ${c.desc || ''}`))); };
      pSel.onchange = fillC; fillC();
      const tSel = h('select', { 'data-bw': 'type' }, h('option', { value: '' }, '— kaldır (kablo) —'), ...types.map((tv) => h('option', { value: tv.id }, `${tv.name} · ${fmt(tv.In, 0)} A · ${tv.origin}`)));
      const dSel = h('select', { 'data-bw': 'dist' }, h('option', { value: 'end' }, 'Yük uçta (k = 1)'), h('option', { value: 'uniform' }, 'Eşit dağılmış (k = 0,5)'));
      const apply = () => {
        const pn = list.find((p) => p.name === pSel.value);
        const tv = types.find((x) => x.id === tSel.value) || null;
        if (assignBusway(pn, cSel.value === '' ? null : cSel.value, tv, { dist: dSel.value })) { H.saveProject?.(); calcInputChanged(); build(); H.toast?.(tv ? `${tv.name} atandı` : 'Bara kanalı kaldırıldı'); }
      };
      const assign = h('div', { class: 'row', style: 'gap:6px;flex-wrap:wrap;margin-top:6px' }, pSel, cSel, tSel, dSel, h('button', { class: 'btn', type: 'button', 'data-bw': 'apply', onclick: apply }, 'Uygula'));
      // sonuç tablosu
      const okTxt = (v) => (v == null ? '—' : v ? 'uygun' : 'UYGUN DEĞİL');
      const tbl = h('table', { class: 'count-table', 'data-bw': 'table' },
        h('tr', {}, ...['Yer', 'Tip', 'L m', 'Ib A', 'Iz A', 'ΔU %', 'Ik baş kA', 'Ik uç kA', 'Icw', 'Ipk'].map((x) => h('th', {}, x))),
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
        try { arr = ta.value.trim() ? JSON.parse(ta.value) : []; } catch (err) { msg.textContent = 'JSON okunamadı: ' + err.message; return; }
        if (!Array.isArray(arr)) { msg.textContent = 'Dizi bekleniyor'; return; }
        const ok = arr.map(normalizeBuswayType).filter(Boolean);
        const x = storeBusway(true); x.types = ok; persist();
        msg.textContent = `${ok.length} tip kaydedildi${ok.length < arr.length ? ` (${arr.length - ok.length} geçersiz kayıt atıldı: id, In, R20 zorunlu)` : ''} — pencereyi yeniden açınca listede görünür`;
      };
      body.replaceChildren(
        h('div', { style: 'font-weight:700;font-size:12px' }, 'Denetim ayarları'), settings,
        h('div', { style: 'font-weight:700;font-size:12px;margin-top:8px' }, 'Atama'), assign,
        h('div', { style: 'font-weight:700;font-size:12px;margin-top:8px' }, 'Projedeki bara kanalları'), rows.length ? tbl : h('p', { class: 'muted' }, 'Projede bara kanalı yok — yukarıdan pano beslemesine ya da devreye atayın.'),
        h('div', { style: 'font-weight:700;font-size:12px;margin-top:8px' }, 'Proje tip tablosu (kullanıcı verisi; R20, X, Rpe mΩ/m · Icw, Ipk kA)'), ta,
        h('div', { class: 'row', style: 'gap:6px' }, h('button', { class: 'btn', type: 'button', 'data-bw': 'save-types', onclick: saveTypes }, 'Tipleri kaydet')), msg,
        h('p', { class: 'note', style: 'font-size:11px' }, `* KURGUSAL örnek tip (gerçek ürün verisi değildir). ΔU kabloyla aynı bağıntıdan (${BW_REFS.drop}); Icw: ${BW_REFS.icw}; Ipk: ${BW_REFS.ipk}. Kanal başı kısa devre proje kaynak zincirinden (en büyük akım).`),
        h('label', { class: 'chk' }, h('input', { type: 'checkbox', checked: !!store.report, onchange: (e) => { storeBusway(true).report = e.target.checked; persist(); } }), 'Elektrik hesap raporuna ekle'));
    };
    build();
    f.append(h('h2', {}, 'Bara kanalı — IEC 61439-6'), h('div', { style: 'max-height:68vh;overflow:auto;padding-right:6px' }, body),
      h('div', { class: 'actions' }, h('button', { class: 'btn primary', type: 'button', onclick: () => { resolve(true); close(); } }, 'Kapat')));
  });
}

// =====================================================================================
// YANGINKURAL
// =====================================================================================
registerCommand(['YANGINKURAL', 'YANGINDAYANIM', 'FIRERULE'], 'firerule');
registerAction('firerule', () => fireDialog());
registerMenuItem({ label: 'Yangın dayanımı kuralı (güvenlik devreleri)…', kbd: 'YANGINKURAL', run: () => getHost().editor.run('YANGINKURAL') });

function fireDialog() {
  const H = getHost(), { h } = H;
  return H.openDlg((f, resolve, close) => {
    const body = h('div', { 'data-fr': 'root' });
    const build = () => {
      const R = normalizeFireRule(project()?.ext?.[FIRE_KEY]);
      const edit = () => fireRuleState(true);
      const catRows = SAFETY_IDS.map((id) => {
        const c = R.cats[id];
        const upd = (k, v) => { const x = edit(); x.cats[id] = { ...(x.cats[id] || c), [k]: v }; persist(); build(); };
        return h('tr', {}, h('td', {}, SAFETY_CATS[id].label),
          h('td', {}, h('input', { type: 'checkbox', checked: c.required, 'data-fr': `${id}.required`, onchange: (e) => upd('required', e.target.checked) })),
          h('td', {}, h('input', { type: 'number', step: 'any', value: c.minMinutes ?? '', style: 'width:60px', 'data-fr': `${id}.min`, onchange: (e) => upd('minMinutes', e.target.value === '' ? null : +e.target.value) })),
          h('td', {}, h('input', { type: 'checkbox', checked: c.system, 'data-fr': `${id}.system`, onchange: (e) => upd('system', e.target.checked) })));
      });
      const top = h('div', { class: 'prop-grid', style: 'grid-template-columns:220px 1fr' },
        h('label', {}, 'Açıklamadan otomatik algıla'), h('input', { type: 'checkbox', checked: R.autoDetect, 'data-fr': 'auto', onchange: (e) => { edit().autoDetect = e.target.checked; persist(); build(); } }),
        h('label', {}, 'Yangın bölgesi ΔU sınırı (%)'), h('input', { type: 'number', step: 'any', value: R.duMax ?? '', 'data-fr': 'duMax', onchange: (e) => { edit().duMax = e.target.value === '' ? null : +e.target.value; persist(); build(); } }),
        h('label', {}, 'Yangın sıcaklığı θf (°C, satırda yoksa)'), h('input', { type: 'number', step: 'any', value: R.thetaFire ?? '', 'data-fr': 'thetaFire', onchange: (e) => { edit().thetaFire = e.target.value === '' ? null : +e.target.value; persist(); build(); } }),
        h('label', {}, 'Kaynak (yönetmelik maddesi)'), h('input', { type: 'text', value: R.ref, 'data-fr': 'ref', oninput: (e) => { edit().ref = e.target.value; persist(); } }),
        h('label', {}, 'Değerleri yönetmelik metniyle doğruladım'), h('input', { type: 'checkbox', checked: R.verified, 'data-fr': 'verified', onchange: (e) => { edit().verified = e.target.checked; persist(); } }));
      const cats = h('table', { class: 'count-table' }, h('tr', {}, h('th', {}, 'Güvenlik servisi'), h('th', {}, 'Denetle'), h('th', {}, 'En az süre (dk)'), h('th', {}, 'Sistem (E) zorunlu')), ...catRows);
      // devre tablosu: algılanan / işaretli güvenlik devreleri
      const P = panelsResult();
      const items = [];
      for (const pn of panelList()) {
        const pc = safetyCategory({ safety: pn.safety, desc: pn.desc }, R, `${pn.name} ${pn.desc ?? ''}`);
        if (pc || pn.safety) items.push({ pn, row: pn.feeder || {}, label: `${pn.name} besleme`, cat: pc, isFeeder: true });
        for (const c of pn.circuits || []) { const cc = safetyCategory(c, R); if (cc || c.safety) items.push({ pn, row: c, label: `${pn.name}/${c.no} ${c.desc || ''}`, cat: cc }); }
      }
      const catSel = (it) => h('select', { onchange: (e) => { const tgt = it.isFeeder ? it.pn : it.row; if (e.target.value === '') delete tgt.safety; else tgt.safety = e.target.value; H.saveProject?.(); calcInputChanged(); build(); } },
        h('option', { value: '', selected: !(it.isFeeder ? it.pn.safety : it.row.safety) }, it.cat?.auto ? `(otomatik: ${SAFETY_CATS[it.cat.id].label})` : '(otomatik)'),
        h('option', { value: 'yok', selected: (it.isFeeder ? it.pn.safety : it.row.safety) === 'yok' }, 'Güvenlik servisi değil'),
        ...SAFETY_IDS.map((id) => h('option', { value: id, selected: (it.isFeeder ? it.pn.safety : it.row.safety) === id }, SAFETY_CATS[id].label)));
      const clsIn = (it) => {
        const mc = mediaClass(it.row);
        return h('input', { type: 'text', value: mc.text, placeholder: 'PH90 / E30 / FE180', style: 'width:110px', title: mc.media === 'busway' ? 'Bara kanalı sınıfı' : 'Kablo / sistem sınıfı',
          onchange: (e) => { const v = e.target.value.trim(); const tv = mc.media === 'busway' ? it.row.busway : it.row; if (v) tv.fireClass = v; else delete tv.fireClass; H.saveProject?.(); calcInputChanged(); build(); } });
      };
      const found = fireFindings(project() || { list: [] }, P);
      const fmap = new Map();
      for (const x of found) { const k = `${x.refs.panel}|${x.refs.circuit ?? ''}`; (fmap.get(k) || fmap.set(k, []).get(k)).push(x); }
      const tbl = h('table', { class: 'count-table', 'data-fr': 'table' }, h('tr', {}, h('th', {}, 'Yer'), h('th', {}, 'Kategori'), h('th', {}, 'Ortam'), h('th', {}, 'Sınıf'), h('th', {}, 'Durum')),
        ...items.map((it) => {
          const k = `${it.pn.name}|${it.isFeeder ? '' : String(it.row.no ?? '')}`;
          const fs = fmap.get(k) || [];
          const pc = parseFireClass(mediaClass(it.row).text);
          return h('tr', {}, h('td', {}, it.label), h('td', {}, catSel(it)), h('td', {}, mediaClass(it.row).media === 'busway' ? 'bara kanalı' : 'kablo'), h('td', {}, clsIn(it)),
            h('td', { style: fs.length ? BADC : OKC, title: fs.map((x) => x.message).join('\n') }, fs.length ? fs.map((x) => x.code).join(', ') : pc.recognized ? 'uygun' : '—'));
        }));
      body.replaceChildren(top, h('div', { style: 'margin-top:6px' }, cats),
        h('p', { class: 'note', style: 'font-size:11px' }, 'Süre ve sistem gereksinimleri yürürlükteki yangın yönetmeliğinden proje sahibince girilir; program değer dağıtmaz. Kural boşsa yalnız güvenlik devrelerinde bir sınıfın tanımlı olması denetlenir (YANGIN.KABLO).'),
        h('div', { style: 'font-weight:700;font-size:12px;margin-top:8px' }, 'Güvenlik servisi devreleri'), items.length ? tbl : h('p', { class: 'muted' }, 'Algılanan güvenlik devresi yok.'));
    };
    build();
    f.append(h('h2', {}, 'Yangın dayanımı — güvenlik servisi devreleri'), h('div', { style: 'max-height:68vh;overflow:auto;padding-right:6px' }, body),
      h('div', { class: 'actions' }, h('button', { class: 'btn primary', type: 'button', onclick: () => { resolve(true); close(); } }, 'Kapat')));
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
  const f = ctx.f || ((v, d = 2) => (v == null || !isFinite(v) ? '—' : (+v).toLocaleString('tr-TR', { maximumFractionDigits: d })));
  const list = ctx.list || panelList();
  const P = ctx.res || panelsResult();
  const st = p.ext?.[BUSBAR_KEY]?.panels || {};
  for (const [name, s] of Object.entries(st)) {
    if (!s?.report) continue;
    const pn = list.find((x) => x.name === name);
    if (!pn) continue;
    const { input, notes } = panelBusbarInput(pn, P?.get?.(name) || null, s, p.ext?.thermal?.panels?.[name] || null);
    const r = busbarForces(input);
    D.heading(`Bara kısa devre kuvvetleri — ${name} (IEC 60865-1)`, 2);
    for (const n of notes) D.para(n, 7.8, { color: '0.3 0.3 0.35', gap: 0.3 });
    if (!r.ok) { D.para('Hesap yapılamadı: ' + r.errors.join('; '), 9, { color: BAD }); ctx.issues?.push(`Bara kuvvet hesabı (${name}): girdiler eksik`); continue; }
    D.table([{ t: 'Büyüklük', w: 16 }, { t: 'Bağıntı / kaynak', w: 62 }, { t: 'Değer', w: 22, align: 'right' }], r.steps.map((x) => [x.sym, x.formula, `${f(x.v, x.dg)}${x.unit ? ' ' + x.unit : ''}`]), { pt: 7.2, zebra: false });
    D.para((r.pass ? 'UYGUN — ' : 'UYGUN DEĞİL — ') + summaryText(r), 8.6, { bold: true, color: r.pass ? OK : BAD, gap: 0.6 });
    if (!r.pass) ctx.issues?.push(`Bara (${name}): ${summaryText(r)}`);
    for (const w of r.warnings) D.para('Uyarı: ' + w, 7.6, { color: WARNP, gap: 0.3 });
  }
  const bs = normalizeBuswayStore(p.ext?.[BUSWAY_KEY]);
  if (bs.report) {
    const rows = projectBusways(p, P);
    if (rows.length) {
      D.heading('Bara kanalları (IEC 61439-6)', 2);
      D.table([{ t: 'Yer', w: 22 }, { t: 'Tip', w: 26 }, { t: 'L m', w: 7, align: 'right' }, { t: 'Ib / Iz A', w: 13, align: 'right' }, { t: 'ΔU %', w: 8, align: 'right' }, { t: 'Ik baş/uç kA', w: 13, align: 'right' }, { t: 'Durum', w: 11 }],
        rows.map((u) => { const c = u.check; return c.ok ? [u.label, u.bw.name, f(u.L, 1), `${f(c.rating.Ib, 0)} / ${f(c.rating.Iz, 0)}`, f(c.drop?.pct, 2), `${f(c.sc.IkStart, 1)} / ${f(c.sc.IkEnd, 1)}`, c.pass ? 'uygun' : 'UYGUN DEĞİL'] : [u.label, u.bw.name, '', '', '', '', c.errors.join('; ')]; }), { pt: 7.2 });
      D.para(`ΔU = √3·I·(R′cosφ + X′sinφ)·L·k (kabloyla aynı bağıntı; k = 0,5 eşit dağılmış yük). Icw: Ik²·tk ≤ Icw²·tcw; Ipk: ip ≤ Ipk. Tip verisi kullanıcı / katalog verisidir.`, 7.6, { color: '0.3 0.3 0.35' });
      for (const u of rows) if (u.check.ok && !u.check.pass) ctx.issues?.push(`Bara kanalı (${u.label}): denetim başarısız`);
    }
  }
}
registerReportSection(reportSection);
