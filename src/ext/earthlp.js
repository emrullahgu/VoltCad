// Topraklama yöntem profili (EN 50522 / TR) + IEC 62305-2 yıldırım risk analizi — arayüz (Dalga 3, earthlp).
//   TOPRAKYONTEM / EARTHMETHOD   proje topraklama yöntemi, UTp(tf) eğri noktaları, kaynak ve "doğruladım" bayrağı
//   YILDIRIMRISK / LPRISK        IEC 62305-2 risk analizi (R1), önerilen YKS sınıfı → YK (ext.lightning.cls) ve FV SPD (pv/spd.js)
//   Hesap sekmesi                "Yıldırım risk analizi (IEC 62305-2)"
//   Elektrik raporu              risk analizi bölümü (rapora ekle işaretliyse)
//   Kural paketi                 "earthlp" (TOPRAK.VERI, TOPRAK.UTP, LPR.RISK, LPR.CLASS, LPR.INPUT) — src/rules/earthlp.js
// Saf mantık: src/earthing/method.js, src/lightning/risk.js. Belge: docs/features/earthlp.md
import { registerCommand, registerAction, registerMenuItem, registerCalc, registerReportSection, extData, getHost } from '../ext-api.js';
import {
  METHODS, DEFAULT_METHOD, EXT_KEY as EARTH_KEY, PROFILE_IDS, effectiveProfile, utpAt, parsePoints, formatPoints, methodLabel,
} from '../earthing/method.js';
import {
  riskR1, protectionSelection, sampleInput, fmtE, CD_OPTS, CI_OPTS, CT_OPTS, CE_OPTS, PTA_OPTS, PB_OPTS, SPD_OPTS, KS3_OPTS, PTU_OPTS,
  CLD_OPTS, PLD_ROWS, RT_OPTS, RP_OPTS, RF_OPTS, HZ_OPTS, LF_OPTS, LO_OPTS, RT_DEFAULT, LT_DEFAULT,
} from '../lightning/risk.js';
import { registerEarthLpPack, EARTHLP_PACK } from '../rules/earthlp.js';
import { DEFAULTS as LPS_DEFAULTS } from './lightning.js';
import { calcInputChanged } from './findings.js';

registerEarthLpPack();
export { EARTHLP_PACK };

const LKEY = 'lightning';
let saveTimer = null;
const persist = () => { clearTimeout(saveTimer); saveTimer = setTimeout(() => { try { getHost()?.saveProject?.(); } catch { /* yok say */ } calcInputChanged(); }, 250); };
const clone = (o) => structuredClone(o);
const num = (v) => (v === '' || v == null ? NaN : +String(v).replace(',', '.'));

// =====================================================================================
// Proje durumu
// =====================================================================================
let fbEarth = null, fbRisk = null;
/**
 * ext.earthing (yöntem + profil geçersiz kılmaları). create = false: salt okunur — ayar yoksa null döner, proje DEĞİŞMEZ
 * (yöntem seçilmemiş / eski proje yalnız pencere açılıp kapanınca EN 50522 eğrisine geçmez). create = true: kullanıcı bir alanı
 * değiştirdiğinde oluşturulur (yeni ayarın yöntemi null: "seçilmedi"; seçim kullanıcıdan gelir).
 */
export function earthState(create = false) {
  const H = getHost();
  const p = H?.project?.();
  if (!p) return (fbEarth ||= { method: null, profiles: {} });
  const has = p.ext?.[EARTH_KEY] && typeof p.ext[EARTH_KEY] === 'object';
  if (!has && !create) return null;
  const x = extData(EARTH_KEY, { method: null, profiles: {} });
  if (!x.profiles || typeof x.profiles !== 'object') x.profiles = {};
  return x;
}
/** Projedeki yöntem (geçersiz/eksikse null — "seçilmedi") */
const methodOf = (x) => (METHODS.some((m) => m.id === x?.method) ? x.method : null);

const isObj = (x) => x != null && typeof x === 'object';
/** Bozuk / elle düzenlenmiş girdide null bölge ve hatları ayıklar (form ve hesap kırılmasın) */
function sanitizeRisk(rs) {
  const inp = rs.input;
  inp.zones = Array.isArray(inp.zones) ? inp.zones.filter(isObj) : [];
  inp.lines = Array.isArray(inp.lines) ? inp.lines.filter(isObj) : [];
  if (!isObj(inp.structure)) inp.structure = {};
  if (!isObj(inp.measures)) inp.measures = {};
  return rs;
}
/**
 * ext.lightning.risk ({input, report}). Projede yoksa KURGUSAL örnek girdiyle (input.sample = true) geçici bir durum döner — projeye
 * YAZILMAZ; kullanıcı ilk değişikliği yaptığında commitRisk ile projeye eklenir ve örnek işareti kalkar.
 */
export function riskState() {
  const H = getHost();
  const p = H?.project?.();
  if (!p) return (fbRisk ||= { input: sampleInput(), report: false });
  const lt = p.ext?.[LKEY];
  if (isObj(lt?.risk) && isObj(lt.risk.input)) return sanitizeRisk(lt.risk);
  return { input: sampleInput(), report: false };
}
/** Kullanıcı düzenlemesi: durumu projeye bağlar (gerekirse), örnek işaretini kaldırır ve kaydeder */
export function commitRisk(rs) {
  if (rs?.input) delete rs.input.sample;
  if (getHost()?.project?.()) {
    const lt = extData(LKEY, clone(LPS_DEFAULTS));
    if (lt.risk !== rs) lt.risk = rs;
  }
  persist();
  return rs;
}
/** Önerilen YKS sınıfını YK penceresine (ext.lightning.cls) aktarır */
export function applyRiskClass(cls) {
  if (!['I', 'II', 'III', 'IV'].includes(cls)) return false;
  const H = getHost();
  if (!H?.project?.()) return false;
  const lt = extData(LKEY, clone(LPS_DEFAULTS));
  lt.cls = cls;
  persist();
  return true;
}

// =====================================================================================
// TOPRAKYONTEM — yöntem ve UTp(tf) eğrisi
// =====================================================================================
const SAMPLE_T = [0.05, 0.1, 0.2, 0.3, 0.5, 1, 2, 5, 10];
registerCommand(['TOPRAKYONTEM', 'TOPRAKYÖNTEM', 'EARTHMETHOD'], 'earthmethod');
registerAction('earthmethod', () => methodDialog());
registerMenuItem({ label: 'Topraklama yöntemi ve UTp(tf) eğrisi…', kbd: 'TOPRAKYONTEM', run: () => getHost().editor.run('TOPRAKYONTEM') });

function methodDialog() {
  const H = getHost(), { h, fmt } = H;
  // salt okunur görünüm: pencereyi açıp kapatmak projeyi değiştirmez; ayar ilk kullanıcı değişikliğinde oluşturulur (earthState(true))
  const view = () => earthState() || { method: null, profiles: {} };
  const edit = () => earthState(true);
  return H.openDlg((f, resolve, close) => {
    const body = h('div');
    const build = () => {
      const es = view();
      const id = methodOf(es);
      const ov = es.profiles?.[id] || null;
      const prof = !id || id === 'manual' ? null : effectiveProfile(id, ov);
      const sel = h('select', { 'data-em': 'method', onchange: (e) => { edit().method = e.target.value || null; persist(); build(); } },
        h('option', { value: '', selected: !id }, '— seçilmedi (yalnız elle UTp) —'),
        ...METHODS.map((m) => h('option', { value: m.id, selected: m.id === id }, m.label)));
      const rows = [h('div', { class: 'prop-grid', style: 'grid-template-columns:200px 1fr' }, h('label', {}, 'Proje topraklama yöntemi'), sel)];
      if (!prof) {
        rows.push(h('p', { class: 'note' }, id ? 'Elle yöntem: TOPRAKAG / Hesap sekmesinde girilen UTp kullanılır; eğri okunmaz.'
          : `Yöntem seçilmedi: TOPRAKAG / Hesap sekmesinde girilen UTp kullanılır; eğri okunmaz (eski davranış). Eğri için yöntem seçin (önerilen: ${methodLabel(DEFAULT_METHOD)}).`));
        body.replaceChildren(...rows);
        return;
      }
      const cur = () => { const x = edit(); return (x.profiles[id] ||= {}); };
      const txt = h('textarea', { rows: 9, style: 'width:100%;font-family:monospace', 'data-em': 'points', placeholder: 'tf [s]  UTp [V] — her satıra bir nokta (ör. 0,5 220)' }, formatPoints(prof.noktalar));
      const msg = h('div', { class: 'muted', style: 'font-size:11px' });
      const field = (k, label, val) => h('input', { type: 'text', value: val || '', 'data-em': k, oninput: (e) => { cur()[k] = e.target.value; persist(); } });
      const ver = h('input', { type: 'checkbox', checked: prof.kullanici_dogruladi, 'data-em': 'verified', onchange: (e) => {
        const o = cur(); o.kullanici_dogruladi = e.target.checked; o.dogrulama_tarihi = e.target.checked ? new Date().toISOString().slice(0, 10) : null; persist(); build();
      } });
      const preview = h('div', { class: 'result', 'data-em': 'preview' });
      const showPreview = (p) => {
        preview.replaceChildren(h('table', { class: 'count-table' }, h('tr', {}, h('th', {}, 'tf [s]'), h('th', {}, 'UTp [V]')),
          ...SAMPLE_T.map((t) => { const r = utpAt(p, t); return h('tr', {}, h('td', { class: 'n' }, fmt(t, 2)), h('td', { class: 'n' }, r.ok ? fmt(r.UTp, 1) + (r.clamped ? ' *' : '') : '—')); })),
        h('div', { class: 'muted', style: 'font-size:11px' }, '* eğri dışında: uç değerde sabit'));
      };
      const applyPts = () => {
        const { points, errors } = parsePoints(txt.value);
        const o = cur();
        o.noktalar = points;
        o.kullanici_dogruladi = false; // noktalar değişince doğrulama yenilenmeli
        persist();
        msg.textContent = errors.length ? errors.join(' · ') : `${points.length} nokta kaydedildi; doğrulama bayrağı kaldırıldı`;
        build();
      };
      const reset = () => { const x = earthState(); if (x?.profiles?.[id]) { delete x.profiles[id]; persist(); } build(); };
      showPreview(prof);
      rows.push(
        h('div', { class: 'muted', style: 'font-size:12px;margin-top:6px' }, prof.aciklama || ''),
        h('div', { class: 'prop-grid', style: 'grid-template-columns:200px 1fr;margin-top:6px' },
          h('label', {}, 'Sürüm'), field('surum', 'Sürüm', prof.surum),
          h('label', {}, 'Kaynak madde / şekil'), field('kaynak_madde', 'Kaynak', prof.kaynak_madde),
          h('label', {}, 'Doğrulayan'), field('dogrulayan', 'Doğrulayan', prof.dogrulayan)),
        h('div', { style: 'margin-top:6px;font-weight:700;font-size:12px' }, `UTp(tf) noktaları ${prof.userPoints ? '(proje verisi)' : '(dağıtılan veri)'}`),
        txt,
        h('div', { class: 'row', style: 'gap:6px;margin-top:4px' },
          h('button', { class: 'btn small', type: 'button', 'data-em': 'apply', onclick: applyPts }, 'Noktaları kaydet'),
          h('button', { class: 'btn small', type: 'button', onclick: reset }, 'Dağıtılan veriye dön')),
        msg,
        h('label', { class: 'chk', style: 'margin-top:6px' }, ver, `Eğriyi ve kaynağı lisanslı standart / Resmî Gazete metniyle karşılaştırdım (kullanici_dogruladi)${prof.dogrulama_tarihi ? ` — ${prof.dogrulama_tarihi}` : ''}`),
        prof.kullanici_dogruladi ? h('div', { class: 'ok' }, 'Doğrulandı') : h('div', { class: 'bad' }, 'DOĞRULANMADI — bu eğriyle yapılan hesaplarda TOPRAK.VERI bulgusu üretilir'),
        ...prof.errors.map((e) => h('div', { style: 'color:#c98a00' }, '⚠ ' + e)),
        h('div', { style: 'margin-top:6px;font-weight:700;font-size:12px' }, 'Önizleme (log-log enterpolasyon)'), preview);
      body.replaceChildren(...rows);
    };
    build();
    f.append(h('h2', {}, 'Topraklama yöntemi — izin verilen dokunma gerilimi UTp(tf)'), body,
      h('p', { class: 'note' }, 'Yöntem seçimi projede tek yerdedir; TOPRAKAG (IEEE 80 ağı) ve ileride FV topraklama denetimleri bu profili kullanır. '
        + 'EN 50522 ile TR Topraklamalar Yönetmeliği eğrileri aynı değildir. Elle girilen UTp her zaman eğriden önce gelir. Standart ve yönetmelik metni kopyalanmamıştır.'),
      h('div', { class: 'actions' }, h('button', { class: 'btn', type: 'button', onclick: () => { resolve(true); close(); } }, 'Kapat')));
  });
}

// =====================================================================================
// YILDIRIMRISK — IEC 62305-2 risk analizi
// =====================================================================================
registerCommand(['YILDIRIMRISK', 'YILDIRIMRİSK', 'YKRISK', 'LPRISK'], 'lprisk');
registerAction('lprisk', () => riskDialog());
registerMenuItem({ label: 'Yıldırım risk analizi (IEC 62305-2)…', kbd: 'YILDIRIMRISK', run: () => getHost().editor.run('YILDIRIMRISK') });

const selOf = (obj, k, opts, onChange, attrs = {}) => {
  const { h, fmt } = getHost();
  return h('select', { ...attrs, onchange: (e) => { obj[k] = e.target.value; onChange(); } },
    ...opts.map((o) => h('option', { value: o.key, selected: String(obj[k]) === o.key }, `${o.label}${o.v != null ? ` (${o.v < 0.01 && o.v > 0 ? fmtE(o.v, 1) : fmt(o.v, 3)})` : ''}`)));
};
const numOf = (obj, k, onChange, attrs = {}) => getHost().h('input', { type: 'number', step: 'any', value: obj[k] === '' || obj[k] == null ? '' : String(obj[k]), ...attrs,
  oninput: (e) => { obj[k] = e.target.value === '' ? '' : +e.target.value; onChange(); } });
const txtOf = (obj, k, onChange) => getHost().h('input', { type: 'text', value: obj[k] || '', oninput: (e) => { obj[k] = e.target.value; onChange(); } });

/** Girdi formu (yapısal değişiklikte kendini yeniden kurar) */
function riskForm(rs, onChange, { cols = '220px 1fr' } = {}) {
  const { h } = getHost();
  const wrap = h('div');
  const inp = rs.input;
  const build = () => {
    const g = (...kids) => h('div', { class: 'prop-grid', style: `grid-template-columns:${cols};margin-top:4px` }, ...kids);
    const sec = (t) => h('div', { style: 'margin-top:10px;font-weight:700;font-size:12px' }, t);
    const L = (t, title) => h('label', { title }, t);
    inp.structure ||= {}; inp.measures ||= {}; inp.zones ||= []; inp.lines ||= [];
    const kids = [
      sec('Yapı ve konum'),
      g(L('Yer yıldırım yoğunluğu NG [1/km²/yıl]', 'Yerel yıldırım verisi (ölçüm ağı / harita); proje girdisi'), numOf(inp, 'NG', onChange, { 'data-lr': 'NG' }),
        L('Boy L [m]'), numOf(inp.structure, 'L', onChange, { 'data-lr': 'L' }),
        L('En W [m]'), numOf(inp.structure, 'W', onChange, { 'data-lr': 'W' }),
        L('Yükseklik H [m]'), numOf(inp.structure, 'H', onChange, { 'data-lr': 'H' }),
        L('Çıkıntı yüksekliği Hp [m]', 'Çatıdaki baca / anten gibi yüksek çıkıntı (isteğe bağlı): AD\' = π·(3Hp)²'), numOf(inp.structure, 'Hp', onChange, { placeholder: 'isteğe bağlı' }),
        L('Konum katsayısı CD'), selOf(inp.structure, 'cd', CD_OPTS, onChange),
        L('Kabul edilebilir risk RT [1/yıl]', 'L1 için tipik değer 10⁻⁵ (proje / mevzuat kabulü)'), numOf(inp, 'RT', onChange, { placeholder: String(RT_DEFAULT.L1) }),
        L('Patlama riski / hastane (RC, RM, RW, RZ R1\'e katılır)'), h('input', { type: 'checkbox', checked: !!inp.special, onchange: (e) => { inp.special = e.target.checked; onChange(); } })),
      sec('Mevcut koruma önlemleri'),
      g(L('YKS (PB)'), selOf(inp.measures, 'lps', PB_OPTS, onChange, { 'data-lr': 'lps' }),
        L('Hat girişi eş potansiyel SPD (PEB)'), selOf(inp.measures, 'peb', SPD_OPTS, onChange),
        L('Yapıdaki toplam kişi nt'), numOf(inp, 'nt', onChange)),
    ];
    inp.zones.forEach((z, i) => {
      kids.push(h('div', { class: 'row', style: 'margin-top:10px;gap:6px;align-items:center' }, h('b', {}, `Bölge ${i + 1}`),
        inp.zones.length > 1 ? h('button', { class: 'btn small', type: 'button', onclick: () => { inp.zones.splice(i, 1); build(); onChange(); } }, 'Sil') : null));
      kids.push(g(L('Ad'), txtOf(z, 'name', onChange),
        L('Kişi nz'), numOf(z, 'nz', onChange), L('Bulunma süresi tz [saat/yıl]'), numOf(z, 'tz', onChange),
        L('Zemin rt'), selOf(z, 'rt', RT_OPTS, onChange), L('Dokunma/adım önlemi PTA'), selOf(z, 'pta', PTA_OPTS, onChange),
        L('Hat girişi dokunma önlemi PTU'), selOf(z, 'ptu', PTU_OPTS, onChange),
        L('Yangın önlemi rp'), selOf(z, 'rp', RP_OPTS, onChange), L('Yangın / patlama riski rf'), selOf(z, 'rf', RF_OPTS, onChange),
        L('Özel tehlike hz'), selOf(z, 'hz', HZ_OPTS, onChange),
        L('LT (yaralanma kaybı)'), numOf(z, 'LT', onChange, { placeholder: String(LT_DEFAULT) }),
        L('LF (fiziksel hasar kaybı)'), selOf(z, 'LF', LF_OPTS, onChange), L('LO (iç sistem arızası kaybı)'), selOf(z, 'LO', LO_OPTS, onChange),
        L('Koordineli SPD (PSPD)'), selOf(z, 'spd', SPD_OPTS, onChange), L('İç kablolama KS3'), selOf(z, 'ks3', KS3_OPTS, onChange),
        L('İç sistem dayanımı UW [kV]'), numOf(z, 'UW', onChange),
        L('Yapı ekranı göz genişliği wm1 [m]', 'Boş: ekran yok (KS1 = 1)'), numOf(z, 'wm1', onChange, { placeholder: 'boş: yok' }),
        L('İç ekran göz genişliği wm2 [m]'), numOf(z, 'wm2', onChange, { placeholder: 'boş: yok' })));
    });
    kids.push(h('button', { class: 'btn small', type: 'button', style: 'margin-top:4px', 'data-lr': 'addzone', onclick: () => { inp.zones.push({ ...clone(sampleInput().zones[0]), name: `Z${inp.zones.length + 1}`, nz: 0 }); build(); onChange(); } }, '+ Bölge'));
    inp.lines.forEach((l, i) => {
      kids.push(h('div', { class: 'row', style: 'margin-top:10px;gap:6px;align-items:center' }, h('b', {}, `Hat ${i + 1}`),
        h('button', { class: 'btn small', type: 'button', onclick: () => { inp.lines.splice(i, 1); build(); onChange(); } }, 'Sil')));
      l.adj ||= null;
      const adjChk = h('input', { type: 'checkbox', checked: !!l.adj, onchange: (e) => { l.adj = e.target.checked ? { L: '', W: '', H: '', cd: 'isolated' } : null; build(); onChange(); } });
      kids.push(g(L('Ad'), txtOf(l, 'name', onChange),
        L('Tür'), selOf(l, 'type', [{ key: 'power', label: 'Enerji' }, { key: 'telecom', label: 'Haberleşme / veri' }], onChange),
        L('Uzunluk LL [m]', 'Bilinmiyorsa 1000 m alınır'), numOf(l, 'LL', onChange),
        L('Tesis CI'), selOf(l, 'ci', CI_OPTS, onChange), L('Çevre CE'), selOf(l, 'ce', CE_OPTS, onChange), L('Hat tipi CT'), selOf(l, 'ct', CT_OPTS, onChange),
        L('Ekran / topraklama (CLD, CLI)'), h('select', { onchange: (e) => { l.cld = e.target.value; onChange(); } }, ...CLD_OPTS.map((o) => h('option', { value: o.key, selected: l.cld === o.key }, `${o.label} (${o.cld}; ${o.cli})`))),
        L('Ekran direnci (PLD satırı)'), h('select', { onchange: (e) => { l.shield = e.target.value; onChange(); } }, ...PLD_ROWS.map((o) => h('option', { value: o.key, selected: l.shield === o.key }, o.label))),
        L('Bağlı donanım dayanımı UW [kV]'), numOf(l, 'UW', onChange),
        L('Bu hatta PEB (boş: yapı değeri)'), h('select', { onchange: (e) => { l.peb = e.target.value; onChange(); } }, h('option', { value: '', selected: !l.peb }, '— yapı değeri —'), ...SPD_OPTS.map((o) => h('option', { value: o.key, selected: l.peb === o.key }, `${o.label} (${o.v})`))),
        L('Karşı uçta bitişik yapı (ADJ)'), adjChk));
      if (l.adj) kids.push(g(L('Bitişik yapı LJ / WJ / HJ [m]'), h('div', { class: 'row', style: 'gap:4px' }, numOf(l.adj, 'L', onChange, { style: 'width:30%' }), numOf(l.adj, 'W', onChange, { style: 'width:30%' }), numOf(l.adj, 'H', onChange, { style: 'width:30%' })),
        L('Bitişik yapı konumu CDJ'), selOf(l.adj, 'cd', CD_OPTS, onChange)));
    });
    kids.push(h('button', { class: 'btn small', type: 'button', style: 'margin-top:4px', 'data-lr': 'addline', onclick: () => { inp.lines.push({ ...clone(sampleInput().lines[0]), name: `Hat ${inp.lines.length + 1}` }); build(); onChange(); } }, '+ Hat'));
    wrap.replaceChildren(...kids);
  };
  build();
  return wrap;
}

/** Sonuç düğümleri */
function riskResultNodes(rs, { full = true, onApply = null } = {}) {
  const { h, fmt } = getHost();
  let sel;
  try { sel = protectionSelection(rs.input); } catch (err) { sel = { ok: false, errors: [`Hesap yapılamadı: ${err?.message || err}`] }; }
  if (!sel.ok) return (sel.errors || []).map((e) => h('div', { class: 'bad' }, e));
  const r = sel.base;
  const out = [];
  out.push(h('div', {}, `AD = ${fmt(r.AD, 0)} m² · ND = ${fmtE(r.ND)} · AM = ${fmtE(r.AM)} m² · NM = ${fmtE(r.NM)} (1/yıl)`));
  if (full) for (const l of r.lines) out.push(h('div', { style: 'font-size:11px' }, `${l.name}: AL = ${fmt(l.AL, 0)} m², NL = ${fmtE(l.NL)}, NI = ${fmtE(l.NI)}${l.NDJ ? `, NDJ = ${fmtE(l.NDJ)}` : ''}; PLD = ${fmt(l.PLD, 3)}, PLI = ${fmt(l.PLI, 3)}, CLD = ${l.CLD}, CLI = ${l.CLI}`));
  const c = r.comp;
  const keys = r.special ? ['RA', 'RB', 'RC', 'RM', 'RU', 'RV', 'RW', 'RZ'] : ['RA', 'RB', 'RU', 'RV'];
  out.push(h('table', { class: 'count-table', style: 'margin-top:6px', 'data-lr': 'components' }, h('tr', {}, ...keys.map((k) => h('th', {}, k))),
    h('tr', {}, ...keys.map((k) => h('td', { class: 'n' }, fmtE(c[k]))))));
  out.push(h('div', { style: 'margin-top:6px' }, 'R1 = ', h('b', { 'data-lr': 'R1' }, fmtE(r.R1)), ` ${r.tolerable ? '≤' : '>'} RT = ${fmtE(r.RT)}  `, h('span', { class: r.tolerable ? 'ok' : 'bad' }, r.tolerable ? 'KABUL EDİLEBİLİR' : 'KABUL EDİLEMEZ')));
  out.push(h('div', { style: 'margin-top:4px', 'data-lr': 'selection' }, h('span', { class: sel.achieved ? 'ok' : 'bad' }, sel.text)));
  if (full && sel.trials.length) out.push(h('div', { style: 'font-size:11px;color:var(--muted)' }, 'Denemeler: ' + sel.trials.map((t) => `YKS ${t.cls}: R1 = ${fmtE(t.R1)}`).join(' · ')));
  if (onApply && !rs.input?.sample && sel.required && ['I', 'II', 'III', 'IV'].includes(sel.cls)) {
    const cur = getHost()?.project?.()?.ext?.[LKEY]?.cls;
    out.push(h('div', { class: 'row', style: 'margin-top:6px;gap:6px;align-items:center' },
      h('button', { class: 'btn small', type: 'button', 'data-lr': 'apply', onclick: () => onApply(sel.cls) }, `LPS sınıfını YK'ya uygula (${sel.cls})`),
      h('span', { class: 'muted', style: 'font-size:11px' }, `YK penceresindeki sınıf: ${cur || '—'}; FV SPD seçimi (GESDC) YKS durumunu bu analizden alır`)));
  }
  for (const w of r.warnings) out.push(h('div', { style: 'color:#c98a00' }, '⚠ ' + w));
  return out;
}

const NOTE = 'IEC 62305-2:2010 (Ed. 2) bağıntıları; yalnız insan hayatı kaybı riski R1 hesaplanır (R2–R4 ve ekonomik değerlendirme kapsam dışı). '
  + 'Katsayı seçenekleri standardın Ek A–C tablolarının sayısal değerleridir; tablo/madde numaraları lisanslı metinden doğrulanmalıdır. '
  + 'Tüm girdiler proje girdisidir; başlangıç verisi KURGUSAL bir örnektir. Önerilen sınıf, sınıf IV → I sırasıyla eşleşen eş potansiyel bağlama SPD\'si ile ilk R1 ≤ RT sağlayan sınıftır.';

const SAMPLE_NOTE = 'Gösterilen değerler KURGUSAL örnek veridir; proje sonucu sayılmaz (FV SPD seçimi, YK ve bulgular bu örneği kullanmaz). '
  + 'Bir alanı değiştirdiğinizde girdiler projeye kaydedilir.';

function applyAndToast(cls) {
  const H = getHost();
  if (applyRiskClass(cls)) H.toast?.(`YK LPS sınıfı ${cls} olarak ayarlandı (IEC 62305-2 risk analizi)`);
  else H.toast?.('LPS sınıfı uygulanamadı (proje yok)', true);
}

function riskDialog() {
  const H = getHost(), { h } = H;
  const rs = riskState();
  const dlg = H.$?.('#dlg');
  dlg?.classList.add('wide');
  return H.openDlg((f, resolve, close) => {
    const res = h('div', { class: 'result', 'data-lr': 'result', style: 'max-height:30vh;overflow:auto' });
    // ilk çizim kaydetmez (örnek veri projeye yazılmaz); kullanıcı değişikliği commitRisk ile projeye bağlanır
    const render = () => res.replaceChildren(...riskResultNodes(rs, { onApply: (c) => { applyAndToast(c); render(); } }));
    const upd = () => { commitRisk(rs); render(); };
    const rep = h('input', { type: 'checkbox', checked: !!rs.report, onchange: (e) => { rs.report = e.target.checked; commitRisk(rs); } });
    f.append(h('h2', {}, 'Yıldırım risk analizi — IEC 62305-2 (R1)'),
      h('div', { style: 'max-height:42vh;overflow:auto;padding-right:6px' }, riskForm(rs, upd)),
      res,
      h('label', { class: 'chk' }, rep, 'Elektrik hesap raporuna ekle (3A. Ek hesaplar)'),
      rs.input.sample ? h('p', { class: 'note', 'data-lr': 'sample', style: 'color:#c98a00' }, SAMPLE_NOTE) : null,
      h('p', { class: 'note' }, NOTE),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => { rs.input = sampleInput(); if (getHost()?.project?.()?.ext?.[LKEY]?.risk === rs) persist(); resolve(null); close(); setTimeout(() => riskDialog(), 0); } }, 'Örnek veriye dön'),
        h('button', { class: 'btn', type: 'button', onclick: () => { resolve(true); close(); } }, 'Kapat')));
    render();
  }).then((v) => { dlg?.classList.remove('wide'); return v; });
}

// =====================================================================================
// Hesap sekmesi
// =====================================================================================
registerCalc({
  key: 'lprisk',
  label: 'Yıldırım risk analizi (IEC 62305-2)',
  render() {
    const H = getHost(), { h } = H;
    const rs = riskState();
    const res = h('div', { class: 'result', 'data-lr': 'calc-result' });
    const render = () => res.replaceChildren(...riskResultNodes(rs, { full: false, onApply: (c) => { applyAndToast(c); render(); } }));
    const upd = () => { commitRisk(rs); render(); };
    const wrap = h('div', {}, riskForm(rs, upd, { cols: 'minmax(0,1.4fr) minmax(84px,1fr)' }), res,
      rs.input.sample ? h('p', { class: 'note', style: 'color:#c98a00' }, SAMPLE_NOTE) : null,
      h('label', { class: 'chk' }, h('input', { type: 'checkbox', checked: !!rs.report, onchange: (e) => { rs.report = e.target.checked; commitRisk(rs); } }), 'Elektrik hesap raporuna ekle'),
      h('div', { class: 'row', style: 'gap:6px;margin-top:6px' },
        h('button', { class: 'btn small', type: 'button', onclick: () => H.editor.run('YILDIRIMRISK') }, 'Geniş pencere (YILDIRIMRISK)'),
        h('button', { class: 'btn small', type: 'button', onclick: () => H.editor.run('YK') }, 'Yıldırım komutları (YK)'),
        h('button', { class: 'btn small', type: 'button', onclick: () => H.editor.run('TOPRAKYONTEM') }, 'Topraklama yöntemi')),
      h('p', { class: 'note' }, NOTE));
    render();
    return wrap;
  },
});

// =====================================================================================
// Elektrik hesap raporu
// =====================================================================================
const OKC = '0.05 0.5 0.2', BADC = '0.78 0.1 0.1', WARNC = '0.55 0.4 0.05';
registerReportSection((D, ctx = {}) => {
  const rs = getHost()?.project?.()?.ext?.[LKEY]?.risk;
  if (!rs?.report || !rs.input) return;
  const f = ctx.f || ((v, d = 2) => (v == null || !isFinite(v) ? '—' : (+v).toLocaleString('tr-TR', { maximumFractionDigits: d })));
  const E = (v) => fmtE(v, 2, true);
  D.heading('Yıldırım risk analizi — IEC 62305-2:2010 (insan hayatı kaybı R1)', 2);
  let sel;
  try { sel = protectionSelection(rs.input, { plain: true }); } catch (err) { sel = { ok: false, errors: [String(err?.message || err)] }; }
  if (rs.input.sample) D.para('Uyarı: girdiler KURGUSAL örnek veridir — proje sonucu değildir.', 8.5, { color: WARNC, gap: 0.6 });
  if (!sel.ok) {
    D.para('Hesap yapılamadı: ' + (sel.errors || []).join('; '), 9, { color: BADC });
    ctx.issues?.push('Yıldırım risk analizi: girdiler eksik/hatalı');
    return;
  }
  const r = sel.base, s = rs.input.structure || {};
  const lab = (opts, k) => opts.find((o) => o.key === k)?.label || String(k ?? '—');
  D.kv([
    ['Yer yıldırım yoğunluğu NG', `${f(r.NG, 2)} 1/km²/yıl (proje girdisi)`],
    ['Yapı', `L × W × H = ${f(num(s.L), 2)} × ${f(num(s.W), 2)} × ${f(num(s.H), 2)} m; CD = ${f(r.CD, 2)} (${lab(CD_OPTS, s.cd)})`],
    ['Toplama alanları', `AD = ${f(r.AD, 0)} m², AM = ${E(r.AM)} m²`],
    ['Tehlikeli olay sayıları', `ND = ${E(r.ND)}, NM = ${E(r.NM)} 1/yıl`],
    ['Mevcut önlemler', `${lab(PB_OPTS, rs.input.measures?.lps)} (PB = ${f(r.PB, 3)}), PEB = ${f(r.PEB, 3)}`],
    ['Kabul edilebilir risk', `RT = ${E(r.RT)} 1/yıl`],
  ], 8.5, 40);
  const rows = r.lines.map((l) => [l.name, `${f(l.LL, 0)} m`, E(l.NL), E(l.NI), f(l.PLD, 3), f(l.PLI, 3), `${l.CLD} / ${l.CLI}`]);
  if (rows.length) D.table([{ t: 'Hat', w: 26 }, { t: 'LL', w: 10, align: 'right' }, { t: 'NL', w: 14, align: 'right' }, { t: 'NI', w: 14, align: 'right' }, { t: 'PLD', w: 10, align: 'right' }, { t: 'PLI', w: 10, align: 'right' }, { t: 'CLD/CLI', w: 16, align: 'center' }], rows, { pt: 7.4 });
  const keys = ['RA', 'RB', 'RC', 'RM', 'RU', 'RV', 'RW', 'RZ'];
  D.table([{ t: 'Bileşen', w: 20 }, { t: 'Değer [1/yıl]', w: 30, align: 'right' }, { t: 'R1\'e katılır', w: 50 }],
    keys.map((k) => [k, E(r.comp[k]), ['RA', 'RB', 'RU', 'RV'].includes(k) || r.special ? 'evet' : 'hayır (patlama riski / hastane değil)']), { pt: 7.4 });
  D.para(`R1 = ${E(r.R1)} ${r.tolerable ? '≤' : '>'} RT = ${E(r.RT)} — ${r.tolerable ? 'KABUL EDİLEBİLİR' : 'KABUL EDİLEMEZ (önlem gerekir)'}`, 9, { bold: true, color: r.tolerable ? OKC : BADC, gap: 0.6 });
  D.para(`Önlem: ${sel.text}${sel.trials.length ? ' — denemeler: ' + sel.trials.map((t) => `YKS ${t.cls}: R1 = ${E(t.R1)}`).join('; ') : ''}`, 8.5, { color: sel.achieved ? OKC : BADC, gap: 0.6 });
  const lt = getHost()?.project?.()?.ext?.[LKEY];
  if (sel.required && sel.cls && lt?.cls) D.para(`YK penceresindeki LPS sınıfı: ${lt.cls} (risk analizi önerisi: ${sel.cls})`, 8.5, { gap: 0.6 });
  if (!r.tolerable) ctx.issues?.push(`Yıldırım risk analizi: R1 = ${E(r.R1)} > RT = ${E(r.RT)} (mevcut önlemlerle)`);
  for (const w of r.warnings) D.para('Uyarı: ' + w, 8, { color: WARNC, gap: 0.4 });
  D.para(NOTE, 7.6, { color: '0.3 0.3 0.35' });
});

export const _test = { riskForm, riskResultNodes, methodLabel, PROFILE_IDS };
