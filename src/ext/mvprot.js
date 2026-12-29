// OG/AG koruma rölesi koordinasyonu: Hesap sekmesi türü, KORUMA komutu (düzenleyici diyaloğu), zaman–akım grafiği
// (SVG / PNG / çizime yerleştirme) ve elektrik hesap raporu bölümü. Hesap çekirdeği: src/mvprot.js (DOM'suz, test edilir).
import { boxMax } from '../ui/numinput.js';
import { typedPoint } from '../cmdline/coord.js';
import { registerCommand, registerAction, registerTool, registerMenuItem, registerCalc, registerReportSection, extData, getHost } from '../ext-api.js';
import {
  CURVES, CURVE_KEYS, RANGE_LO, GD_MIN, FAULT_LABEL, DEFAULT_STATE, newDevice, exampleState, coordinate, chartModel, chartSvg, chartEntities,
  drawChartPdf, trafoCalc, relayStages, idmtTime, baseTime, curveOf, fmtN as fmtNOut, isProt, LAYER, inOutLang, isLinked, gtGdHata, fuseStd,
} from '../mvprot.js';
import { ikSources, ikDrift, projectLink } from '../mvprotproj.js';
import { chartMark, tagDrawing, PLACED } from '../panelmark.js';
import { linePath } from '../editor.js';
import { protFindings, reportFinding } from '../rules/calcfind.js';
import { calcInputChanged } from './findings.js';
import { t, tc, tnOut, tn, tOut, N_, numLocale, getLang, getOutLang, parseNum, tcOut, numIn } from '../i18n.js';
import { pctOut } from '../i18nout.js';

const KEY = 'mvprot';
let fallback = null;

/** Proje kapsamlı durum (.vcad ve tarayıcıda saklanır); her çağrıda güncel proje kaydından okunur */
export function mpState() {
  const H = getHost();
  const def = DEFAULT_STATE();
  const st = H?.project?.() ? extData(KEY, def) : (fallback ||= def);
  for (const [k, v] of Object.entries(def)) if (!(k in st)) st[k] = v;
  st.calc ||= { curve: 'IEC-SI', tms: 0.1, mul: 'TMS', M: 10, gt: 1.1, gd: 20, k: '', a: '', c: '' };
  if (!Array.isArray(st.devices)) st.devices = [];
  if (!st.pairs || typeof st.pairs !== 'object') st.pairs = {};
  for (const d of st.devices) normDevice(d);
  return st;
}
/** Koordinasyon: Ik maks kaynakları güncel pano projesinden çözülür */
const coordOf = (st) => coordinate(st, getHost()?.project?.());
/** Eksik alanları (eski / elle düzenlenmiş proje verisi) şablondan tamamlar */
function normDevice(d) {
  const t = newDevice(d.kind === 'trafo' || d.kind === 'relay' || d.kind === 'lvcb' || d.kind === 'fuse' ? d.kind : 'fuse');
  for (const [k, v] of Object.entries(t)) if (!(k in d)) d[k] = structuredClone(v);
  if (d.kind === 'relay') for (const g of ['ph', 'e']) for (const [k, v] of Object.entries(t[g])) { d[g][k] ||= structuredClone(v); for (const [kk, vv] of Object.entries(v)) if (!(kk in d[g][k])) d[g][k][kk] = vv; }
  d.id ||= t.id;
}
let saveTimer = null;
const persist = () => { clearTimeout(saveTimer); saveTimer = setTimeout(() => { try { getHost()?.saveProject?.(); } catch { /* yok say */ } calcInputChanged(); }, 250); };

export const NOTE = N_('Ters zamanlı eğriler IEC 60255-151:2009 denklem (1): t = TMS·[k/((I/Is)^α − 1) + c]; GD/GS üzerinde denklem (2) ile sabit süre. Eğrinin etkin aralığı 2·Is … GD (GD ≥ 20·Is ve GT, 1,0…1,3·Is arasında — üretici beyanı); aralık dışı noktalar uyarıyla gösterilir. IEEE eğrileri IEEE C37.112-1996 Tablo 1 sabitleriyle; TD seçilirse TMS = TD/5 (C37.112: Tablo 1 sabitleri 5 numaralı kadranın eğrisidir, A ve B kadranla orantılı) — üretici TD ölçeklemesi farklı olabilir, gerekirse "Üretici sabitleri" kullanın. Sigorta ve üretici eğrileri kullanıcının girdiği noktalardan log-log enterpolasyonla; hazır sigorta eğrisi yoktur. AG kesiciler IEC 60898-1 / 60947-2 standart noktalarıyla (MCCB ısıl bölgesi üreticiye özgüdür). Koordinasyon ölçütü: alt cihaz konumundaki arıza akımında t_üst − t_alt ≥ CTI (üst cihaz en erken, alt cihaz en geç açma süresiyle). CTI kesici açma süresi, röle aşımı ve hataları kapsamalıdır (varsayılan 0,3 s proje kabulüdür). Dyn trafoda AG arızalarının OG hat akımı: 3 faz ×1, faz-faz ×2/√3, faz-toprak ×1/√3 (S&C 240-110 Tablo III); OG toprak kademesi AG toprak arızasını görmez. Diğer trafo bağlantılarında yalnız 3 faz arıza değerlendirilir. Trafo ısıl dayanım noktası IEC 60076-5:2006 4.1.2–4.1.3 (I = U/(√3·(Zt+Zs)), 2 s); mıknatıslanma ani akımı noktası proje kabulüdür (üretici verisiyle değiştirin). Röle/kesici toleransları ve doyma etkileri hesaba katılmaz.');

const KIND_LABEL = { relay: N_('Röle (OG/AG)'), trafo: N_('Trafo'), lvcb: N_('AG kesici (MCB/MCCB)'), fuse: N_('Sigorta / üretici eğrisi (nokta tablosu)') };
const isDark = () => globalThis.document?.documentElement?.dataset?.theme !== 'light';
const clean = (s) => String(s || '').replace(/[\\/:*?"<>|]+/g, '_').trim() || 'koruma';

// ---------------------------------------------------------------- form yardımcıları
function inputs(onChange) {
  const { h } = getHost();
  const num = (obj, k, a = {}) => h('input', { type: 'number', step: 'any', max: boxMax(k), value: obj[k] === '' || obj[k] == null ? '' : String(obj[k]), 'data-k': k,
    oninput: (e) => { obj[k] = e.target.value === '' ? '' : +e.target.value; onChange(false); }, ...a });
  const txt = (obj, k, a = {}) => h('input', { value: obj[k] ?? '', 'data-k': k, oninput: (e) => { obj[k] = e.target.value; onChange(false); }, ...a });
  const sel = (obj, k, opts, rebuild = true, a = {}) => h('select', { 'data-k': k, ...a, onchange: (e) => { const v = e.target.value; obj[k] = v !== '' && !isNaN(+v) && typeof opts[0][0] === 'number' ? +v : v; onChange(rebuild); } },
    ...opts.map(([v, l]) => h('option', { value: String(v), selected: String(obj[k]) === String(v) }, l)));
  const chk = (obj, k, label, rebuild = true) => h('label', { class: 'chk', style: 'margin-top:0' }, h('input', { type: 'checkbox', checked: !!obj[k], onchange: (e) => { obj[k] = e.target.checked; onChange(rebuild); } }), label);
  return { num, txt, sel, chk };
}
const grid = (cols = '150px 1fr') => getHost().h('div', { class: 'prop-grid', style: `grid-template-columns:${cols};margin-top:4px` });

/** Ters zamanlı / sabit zamanlı I> veya I0> kademesi formu */
function stageI1(g, s, unit, I, title) {
  const { h } = getHost();
  const add = (l, el, tip = null) => g.append(h('label', { title: tip }, l), el);
  g.append(h('div', { style: 'grid-column:1/-1;font-weight:700;font-size:12px;margin-top:4px' }, I.chk(s, 'on', title)));
  if (!s.on) return;
  add(t('Karakteristik'), I.sel(s, 'mode', [['idmt', t('Ters zamanlı (IDMT)')], ['dt', t('Sabit zaman (DT)')]]));
  add(t('Ayar Is [{unit}]', { unit }), I.num(s, 'Is', { min: '0' }));
  if (s.mode !== 'idmt') { add(t('Süre t [s]'), I.num(s, 't', { min: '0' })); return; }
  add(tc('açma', 'Eğri'), I.sel(s, 'curve', CURVE_KEYS.map((k) => [k, t(CURVES[k].label)])), CURVES[s.curve] ? t(CURVES[s.curve].src) : undefined);
  const cv = CURVES[s.curve] || CURVES['IEC-SI'];
  if (cv.user) {
    add('k [s]', I.num(s, 'k'), t('Üretici kılavuzundaki sabit (A)'));
    add('α', I.num(s, 'a'), t('Üretici kılavuzundaki üs (p)'));
    add('c [s]', I.num(s, 'c'), t('Üretici kılavuzundaki sabit (B); yoksa 0'));
  }
  if (cv.fam !== 'IEEE' && s.mul === 'TD') s.mul = 'TMS';
  if (cv.fam === 'IEEE') add(t('Çarpan türü'), I.sel(s, 'mul', [['TMS', 'TMS (IEC 60255-151)'], ['TD', 'TD (C37.112, TMS = TD/5)']]), t('C37.112-1996 Tablo 1 sabitleri 5 numaralı zaman kadranının eğrisidir'));
  add(s.mul === 'TD' ? 'TD' : 'TMS', I.num(s, 'tms', { min: '0' }));
  add(t('GT/Is (üretici; proje kabulü)'), I.num(s, 'gt', { min: '1', max: '1.3', step: '0.01' }), t('IEC 60255-151: GS ≤ GT ≤ 1,3·GS — çalışma eşiği, üretici beyanı'));
  add(t('GD/Is (üretici; en az 20)'), I.num(s, 'gd', { min: '2' }), t('IEC 60255-151: bağımlı zaman GD\'de biter, üzerinde süre sabittir (denklem 2); GD en az 20·GS'));
}
function stageDT(g, s, unit, I, title) {
  const { h } = getHost();
  g.append(h('div', { style: 'grid-column:1/-1;font-weight:700;font-size:12px;margin-top:4px' }, I.chk(s, 'on', title)));
  if (!s.on) return;
  g.append(h('label', {}, t('Ayar [{unit}]', { unit })), I.num(s, 'Is', { min: '0' }), h('label', {}, t('Süre t [s] (0: ani)')), I.num(s, 't', { min: '0' }));
}

/** Tek cihaz kartı */
function deviceCard(st, d, i, onChange) {
  const H = getHost(), { h, fmt } = H;
  const I = inputs(onChange);
  const n = st.devices.length;
  const move = (k) => { const j = i + k; if (j < 0 || j >= n) return; [st.devices[i], st.devices[j]] = [st.devices[j], st.devices[i]]; onChange(true); };
  const del = () => { st.devices.splice(i, 1); delete st.pairs[d.id]; onChange(true); };
  const head = h('div', { class: 'row', style: 'gap:4px' },
    h('b', { style: 'flex:0 0 auto;font-size:12px;min-width:18px' }, `${i + 1}.`),
    h('input', { value: d.name, 'data-k': 'name', style: 'flex:1', oninput: (e) => { d.name = e.target.value; onChange(false); } }),
    h('span', { class: 'muted', style: 'flex:0 0 auto;font-size:11px' }, (KIND_LABEL[d.kind] ? t(KIND_LABEL[d.kind]) : d.kind)),
    h('button', { class: 'btn small', type: 'button', style: 'flex:0 0 auto', title: t('Yukarı (kaynağa doğru)'), disabled: i === 0, onclick: () => move(-1) }, '↑'),
    h('button', { class: 'btn small', type: 'button', style: 'flex:0 0 auto', title: t('Aşağı (yüke doğru)'), disabled: i === n - 1, onclick: () => move(1) }, '↓'),
    h('button', { class: 'btn small', type: 'button', style: 'flex:0 0 auto', title: t('Sil'), onclick: del }, '✕'));
  const body = h('div', {});
  const g = grid();
  const add = (l, el, tip = null) => g.append(h('label', { title: tip }, l), el);
  if (d.kind === 'relay') {
    add(t('Gerilim U [kV]'), I.num(d, 'U', { min: '0' }), t('Rölenin ölçtüğü akımın bulunduğu gerilim seviyesi'));
    add(t('Ayar girişi'), I.sel(d, 'setMode', [['prim', t('Birincil akım [A]')], ['sec', t('Sekonder akım [A] + AT oranı')]]));
    if (d.setMode === 'sec') {
      add(t('Faz AT oranı [A/A]'), h('div', { class: 'row' }, I.num(d.ct, 'p', { min: '0', placeholder: t('birincil') }), h('span', { style: 'flex:0 0 auto' }, '/'), I.num(d.ct, 's', { min: '0', placeholder: t('sekonder') })));
      add(t('Toprak AT oranı (boş: faz AT)'), h('div', { class: 'row' }, I.num(d.ect, 'p', { min: '0', placeholder: t('ör. çekirdek dengeli AT') }), h('span', { style: 'flex:0 0 auto' }, '/'), I.num(d.ect, 's', { min: '0' })));
    }
    add(t('TMS adımı (röle)'), I.num(d, 'tmsStep', { min: '0', step: '0.001' }), t('Röle kılavuzundaki TMS/TD ayar adımı'));
    add(t('TMS en küçük / en büyük'), h('div', { class: 'row' }, I.num(d, 'tmsMin', { min: '0', placeholder: t('boş: sınırsız') }), I.num(d, 'tmsMax', { min: '0', placeholder: t('boş: sınırsız') })));
    const unit = d.setMode === 'sec' ? t('A sek.') : t('A bir.');
    stageI1(g, d.ph.I1, unit, I, t('I> (faz, 51)'));
    stageDT(g, d.ph.I2, unit, I, t('I>> (faz, 50/51 sabit zaman)'));
    stageDT(g, d.ph.I3, unit, I, t('I>>> (faz, ani/sabit zaman)'));
    stageI1(g, d.e.I1, unit, I, t('I0> (toprak, 51N)'));
    stageDT(g, d.e.I2, unit, I, t('I0>> (toprak, sabit zaman)'));
    const { stages, errors, range } = relayStages(d);
    const info = stages.map((s) => `${s.name} ${fmt(s.Ip, 1)} A`).join(' · ');
    body.append(g, h('div', { class: 'muted', style: 'font-size:11px;margin-top:3px' }, info ? t('Birincil ayarlar: {info}', { info }) : ''), ...[...errors, ...range.map((x) => x.text)].map((e) => h('div', { class: 'bad', style: 'font-size:11px;color:var(--danger)' }, e)));
  } else if (d.kind === 'trafo') {
    add(t('Anma gücü Sr [kVA]'), I.num(d, 'Sr', { min: '0' }));
    add(t('OG gerilimi U1 [kV]'), I.num(d, 'U1', { min: '0' }));
    add(t('AG gerilimi U2 [kV]'), I.num(d, 'U2', { min: '0' }));
    add(t('Kısa devre empedansı uk [%]'), I.num(d, 'uk', { min: '0' }));
    add(t('Şebeke S"k [MVA] (boş: sonsuz)'), I.num(d, 'SkQ', { min: '0' }), t('IEC 60076-5: Zs = Us²/S; I. kategori trafoda Zs ≤ 0,05·Zt ise ihmal edilir'));
    add(tc('sargı', 'Bağlantı'), I.sel(d, 'conn', [['Dyn', t('Dyn (üçgen / topraklı yıldız)')], ['diger', t('Diğer (yalnız 3 faz arıza)')]]));
    add(t('Ani akım k·Ir1 — proje kabulü'), I.num(d, 'inrushK', { min: '0' }), t('Mıknatıslanma ani akımı tepe değeri / OG anma akımı — üretici verisi yoksa proje kabulü'));
    add(t('Ani akım süresi [s] — proje kabulü'), I.num(d, 'inrushT', { min: '0' }));
    add(t('Isıl dayanım süresi [s]'), I.num(d, 'tk', { min: '0' }), t('IEC 60076-5:2006 4.1.3: aksi belirtilmedikçe 2 s'));
    const c = trafoCalc(d);
    body.append(g, c ? h('div', { class: 'muted', style: 'font-size:11px;margin-top:3px;line-height:1.5' },
      `Ir1 = ${fmt(c.Ir1, 2)} A, Ir2 = ${fmt(c.Ir2, 1)} A · Zt = uk·U1²/(100·Sr) = ${fmt(c.Zt, 3)} Ω${c.Zs ? `, Zs = ${fmt(c.Zs, 3)} Ω (Zs/Zt = ${fmt(c.ratioZs, 3)})` : ''} · `
      + `I = U1/(√3·(Zt+Zs)) = ${fmt(c.Ith1, 1)} A (AG: ${fmt(c.Ith2 / 1000, 2)} kA), ${fmt(c.tk, 2)} s${c.inrush ? t(' · ani akım {I} A / {t} s', { I: fmt(c.inrush.I, 1), t: fmt(c.inrush.t, 2) }) : ''}`)
      : h('div', { class: 'bad', style: 'font-size:11px;color:var(--danger)' }, t('Sr, U1, U2 ve uk girilmeli')));
  } else if (d.kind === 'lvcb') {
    add(t('Gerilim U [kV]'), I.num(d, 'U', { min: '0' }));
    add(t('Tür'), I.sel(d, 'type', [['MCB', 'MCB — IEC 60898-1'], ['MCCB', t('MCCB — IEC 60947-2 (ani açma)')]]));
    if (d.type === 'MCCB') {
      add('In [A]', I.num(d, 'In', { min: '0' }));
      add(t('Ani açma Ii [A] (±%20)'), I.num(d, 'Ii', { min: '0' }));
      add(t('Ani bölge en büyük açma süresi [s] (üretici)'), I.num(d, 'tb', { min: '0' }), t('Alt cihaz olarak değerlendirme için üretici kataloğundan; boşsa değerlendirilmez'));
    } else {
      add(tc('açma', 'Eğri'), I.sel(d, 'curve', [['B', 'B (3–5·In)'], ['C', 'C (5–10·In)'], ['D', 'D (10–20·In)']]));
      add('In [A]', I.num(d, 'In', { min: '0' }));
    }
    body.append(g);
  } else {
    add(t('Gerilim U [kV]'), I.num(d, 'U', { min: '0' }));
    add(t('AG gG sigorta In [A] (isteğe bağlı)'), I.num(d, 'In', { min: '0' }), t('Eğri girilmemişse 16–1250 A gG sigorta, IEC 60269 sınır değerleriyle en olumsuz yönde değerlendirilir (en çok 1 kV)'));
    const ta = (k, ph) => h('textarea', { rows: 5, 'data-k': k, placeholder: ph, style: 'width:100%;font-family:ui-monospace,monospace;font-size:12px', oninput: (e) => { d[k] = e.target.value; onChange(false); } }, d[k] || '');
    add(t('Toplam açma / en geç (I; t)'), ta('ptsMax', t('her satıra: akım [A]; süre [s]\nör. üretici kataloğundan')), t('Alt cihaz olarak kullanılır (sigortada toplam açma eğrisi)'));
    add(t('En erken / en küçük erime (isteğe bağlı)'), ta('ptsMin', t('boşsa toplam açma eğrisi kullanılır')), t('Üst cihaz olarak kullanılır (sigortada en küçük erime eğrisi)'));
    body.append(g, h('div', { class: 'muted', style: 'font-size:11px' }, t('Hazır sigorta eğrisi verilmez: noktaları üretici kataloğundan girin. Noktalar arası log-log doğrusal; aralık dışı akımlar değerlendirilmez.')));
  }
  return h('div', { class: 'mp-dev', 'data-id': d.id, style: 'border:1px solid var(--line);border-radius:8px;padding:6px 8px;margin-top:6px' }, head, body);
}

/** Kısa devre kaynakları: pano projesindeki IEC 60909 zinciri ve trafolar */
function scSources(st) {
  const label = { bus: (s, Ik) => t('Trafo AG barası — IEC 60909 ({Ik} kA)', { Ik }), pano: (s, Ik) => t('Pano {name} — IEC 60909 ({Ik} kA)', { name: s.name, Ik }), trafo: (s, Ik) => t('{name} AG uçları — IEC 60076-5 ({Ik} kA)', { name: s.name, Ik }) };
  return ikSources(st, getHost()?.project?.()).map((s) => ({ ...s, label: label[s.kind](s, fmtN(s.I / 1000, 2)) }));
}
/** Kaynak akımı yalnız aynı gerilim seviyesindeki alt cihaza önerilir */
const sameKV = (a, b) => Math.abs(+a - +b) <= 1e-6 * Math.max(Math.abs(+a), Math.abs(+b), 1e-9);

const connText = (p) => (p.conn === 'none' ? t('aynı gerilim') : p.conn === 'Dyn' ? t('Dyn trafo {U}/{U2} kV', { U: numIn(t, p.up.U), U2: numIn(t, p.down.U) }) : t('{U}/{U2} kV (bağlantı tanımsız: yalnız 3 faz)', { U: numIn(t, p.up.U), U2: numIn(t, p.down.U) }));
const pairName = (p) => `${p.up.name} → ${p.down.name}`;
/** Çift başlıklarını (ad, gerilim/bağlantı) form yeniden kurulmadan günceller */
function updatePairLabels(root, coord) {
  for (const p of coord.pairs) {
    const c = root.querySelector(`[data-conn="${p.down.id}"]`), n = root.querySelector(`[data-pairname="${p.down.id}"]`);
    if (c) c.textContent = ` (${connText(p)})`;
    if (n) n.textContent = pairName(p);
    const im = isLinked(p.pin) && root.querySelector(`[data-imax="${p.down.id}"]`);
    if (im) im.value = String(p.pin.Imax);
  }
}
/** Çift arıza akımı girdileri */
function pairsForm(st, coord, onChange) {
  const { h } = getHost();
  const wrap = h('div', {});
  if (!coord.pairs.length) { wrap.append(h('div', { class: 'muted', style: 'font-size:12px' }, t('Koordinasyon için en az iki koruma cihazı ekleyin (liste kaynaktan yüke sıralıdır).'))); return wrap; }
  const all = scSources(st), drift = ikDrift(st, getHost()?.project?.(), all);
  for (const p of coord.pairs) {
    const srcs = all.filter((x) => +p.down.U > 0 && sameKV(x.U, p.down.U));
    const pin = (st.pairs[p.down.id] ||= { Imax: '', Imin: '', IminType: '2F', Ie: '', src: 'elle' });
    const I = inputs(onChange);
    const g = grid('150px 1fr');
    const srcSel = h('select', { 'data-k': 'src', onchange: (e) => {
      pin.src = e.target.value;
      const s = srcs.find((x) => x.key === pin.src);
      if (s) pin.Imax = Math.round(s.I);
      onChange(true);
    } }, h('option', { value: 'elle', selected: !isLinked(pin) }, t('elle girilen')), ...(isLinked(pin) && !srcs.some((s) => s.key === pin.src) ? [h('option', { value: pin.src, selected: true }, t('(kaynak bulunamadı)'))] : []), ...srcs.map((s) => h('option', { value: s.key, selected: pin.src === s.key }, s.label)));
    g.append(h('label', {}, t('Ik maks kaynağı')), srcSel,
      h('label', { title: t('Alt cihaz konumunda en büyük 3 faz kısa devre akımı (alt cihazın gerilim seviyesinde)') }, t('Ik maks (3 faz) [A] @ {U} kV', { U: numIn(t, p.down.U) })), I.num({ Imax: p.pin.Imax ?? pin.Imax }, 'Imax', { min: '0', 'data-imax': p.down.id, oninput: (e) => { pin.Imax = e.target.value === '' ? '' : +e.target.value; pin.src = 'elle'; srcSel.value = 'elle'; onChange(false); } }),
      h('label', {}, t('Ik min [A] ve türü')), h('div', { class: 'row' }, I.num(pin, 'Imin', { min: '0', placeholder: t('isteğe bağlı') }), I.sel(pin, 'IminType', [['2F', t('faz-faz')], ['3F', t('3 faz')]], false)),
      h('label', { title: t('Alt cihaz konumunda faz-toprak arıza akımı (toprak kademeleri için)') }, t('Ik1 faz-toprak [A]')), I.num(pin, 'Ie', { min: '0', placeholder: t('isteğe bağlı') }));
    const old = drift.find((x) => x.id === p.down.id && x.now != null);
    if (old) g.append(h('label', {}, ''), h('button', { class: 'btn small', type: 'button', 'data-act': 'ikrefresh', onclick: () => { pin.Imax = Math.round(old.now); onChange(true); } }, t('Ik maks yenile ({Ik} kA)', { Ik: fmtN(old.now / 1000, 2) })));
    wrap.append(h('div', { style: 'border:1px solid var(--line);border-radius:8px;padding:6px 8px;margin-top:6px' },
      h('div', { style: 'font-size:12px;font-weight:700' }, h('span', { 'data-pairname': p.down.id }, pairName(p)), h('span', { class: 'muted', style: 'font-weight:400', 'data-conn': p.down.id }, ` (${connText(p)})`)), g));
  }
  return wrap;
}

// ---------------------------------------------------------------- sonuç görünümleri
/** Çevrilmiş cümlede \u0001 işaretinin yerine kalın değer koyar (cümleyi bölmeden satır içi biçim) */
const boldIn = (h, s, val) => { const i = s.indexOf('\u0001'); return i < 0 ? [s, ' ', h('b', {}, val)] : [s.slice(0, i), h('b', {}, val), s.slice(i + 1)]; };
const NO_FIT = N_('uygulanamaz: rölenin ayar aralığında CTI sağlanamaz');
const OKS = 'color:var(--ok);font-weight:700', BADS = 'color:var(--danger);font-weight:700';
/** UYGUN / UYGUN DEĞİL / değerlendirilemedi etiketi */
function badge(status, extra = '') {
  const { h } = getHost();
  return status === 'ok' ? h('span', { class: 'ok', style: OKS }, t('UYGUN')) : status === 'bad' ? h('span', { class: 'bad', style: BADS }, t('UYGUN DEĞİL')) : h('span', { class: 'muted' }, t('değerlendirilemedi') + (extra ? ' ' + extra : ''));
}
const fmtN = (v, d = 2) => fmtNOut(v, d, getLang());
/** Projeden alınan akım ve trafo verisi hâlâ geçerli mi */
const linkOf = (st) => { const H = getHost(); return projectLink(st, H?.project?.(), (H?.modelDoc || H?.doc)?.net); };
const tS = (tv, out = false) => (tv == null ? '—' : tv === Infinity ? (out ? tOut('açmaz') : t('açmaz')) : (out ? fmtNOut : fmtN)(tv, 3));
const tSec = (tv, out = false) => (tv == null || tv === Infinity ? tS(tv, out) : `${tS(tv, out)} s`);
function resultsView(st, coord, onApply) {
  const H = getHost(), { h, fmt } = H;
  const out = [];
  for (const e of coord.errors) out.push(h('div', { class: 'bad', style: 'font-size:12px;color:var(--danger)' }, e));
  for (const w of coord.warns) out.push(h('div', { style: 'color:var(--warn);font-size:12px' }, '⚠ ' + w));
  for (const x of protFindings({}, { link: linkOf(st) })) out.push(h('div', { 'data-mp': 'link', style: 'color:var(--warn);font-size:12px' }, '⚠ ' + x.message));
  if (coord.pairs.length) {
    const rows = [];
    for (const p of coord.pairs) {
      if (!p.cases.length) { rows.push(h('tr', {}, h('td', { style: 'white-space:normal;color:inherit;font-family:inherit;font-weight:600' }, `${p.up.name} → ${p.down.name}`), h('td', { colspan: 7, class: 'muted' }, t('Arıza akımı girilmedi')))); continue; }
      if (!p.cases.some((c) => c.key === 'max')) rows.push(h('tr', {}, h('td', { style: 'white-space:normal;color:inherit;font-family:inherit;font-weight:600' }, pairName(p)), h('td', { colspan: 7, class: 'muted' }, t('Ik maks (3 faz) girilmedi'))));
      p.cases.forEach((c, j) => rows.push(h('tr', { 'data-pair': p.down.id },
        h('td', { style: 'white-space:normal;color:inherit;font-family:inherit;font-weight:600' }, j ? '' : `${p.up.name} → ${p.down.name}`),
        h('td', {}, `${c.label} (${t(FAULT_LABEL[c.F])})`),
        h('td', { class: 'n' }, fmt(c.I, 0)),
        h('td', { class: 'n' }, c.Iup == null ? '—' : fmt(c.Iup, 1) + (c.IupE ? ` / 3I0 ${fmt(c.IupE, 1)}` : '')),
        h('td', { class: 'n', title: c.upStage || '' }, `${tS(c.tup)}${c.upStage ? ` (${c.upStage})` : ''}`),
        h('td', { class: 'n', title: c.downStage || '' }, `${tS(c.tdown)}${c.downStage ? ` (${c.downStage})` : ''}`),
        h('td', { class: 'n' }, c.dt == null ? '—' : isFinite(c.dt) ? fmtN(c.dt, 3) : '∞'),
        h('td', { title: [c.reason, ...c.warn].filter(Boolean).join('; ') }, badge(c.status),
          c.reason || c.warn.length ? h('div', { class: 'muted', style: 'font-size:10.5px;white-space:normal' }, [c.reason, ...c.warn].filter(Boolean).join('; ')) : null))));
    }
    out.push(h('div', { style: 'margin-top:8px;font-weight:700;font-size:12px' }, t('Koordinasyon (CTI = {v} s)', { v: fmtN(coord.cti, 3) })),
      h('div', { style: 'overflow:auto' }, h('table', { class: 'count-table mp-coord' }, h('thead', {}, h('tr', {}, ...[t('Çift (üst → alt)'), tc('koruma', 'Arıza'), t('I alt [A]'), t('I üst [A]'), t('t üst [s]'), t('t alt [s]'), 'Δt [s]', t('Sonuç')].map((t) => h('th', {}, t)))), h('tbody', {}, ...rows))));
    const sug = [];
    for (const p of coord.pairs) {
      if (!p.sugg) continue;
      if (p.sugg.miss) sug.push(h('div', { style: 'font-size:12px;color:var(--unchecked)', 'data-tms': 'yok' }, t('{up} / {down}: değer önerilmedi, çift her arıza durumunda kontrol edilemedi ({reason})', { up: p.up.name, down: p.down.name, reason: p.sugg.miss })));
      for (const it of p.sugg.items) {
        const name = it.param === 't' ? `${it.stage} t` : `${it.stage} ${it.param}`;
        const same = Math.abs(it.value - it.current) < 1e-9;
        sug.push(h('div', { class: 'row', style: 'font-size:12px;gap:6px;margin-top:3px' },
          h('span', { style: 'flex:1' }, ...boldIn(h, t('{up} / {down}: en küçük {name} = {value} (hesap {raw}, şu an {current}){note}{over}', { up: p.up.name, down: p.down.name, name, value: '\u0001', raw: fmtN(it.raw, 4), current: fmtN(it.current, 3), note: it.note ? ' — ' + it.note : '', over: it.over ? t(' — röle en büyük değerini aşıyor') : '' }), fmtN(it.value, 3))),
          it.over ? h('span', { class: 'bad', style: 'flex:0 0 auto;' + BADS, 'data-over': p.up.id + ':' + it.group }, t(NO_FIT)) : same ? h('span', { class: 'ok', style: 'flex:0 0 auto;' + OKS }, t('uygulanmış')) : h('button', { class: 'btn small', type: 'button', style: 'flex:0 0 auto', 'data-apply': p.up.id + ':' + it.group, onclick: () => onApply(p.up, it) }, t('Uygula'))));
      }
      for (const b of p.sugg.blocked) sug.push(h('div', { class: 'bad', style: 'font-size:11.5px;color:var(--danger)' }, t('{name} / {name2} — {case}: {stage} = {t} s < {need} s gerekli; TMS ile sağlanamaz ({stage} ayarını değiştirin)', { name: p.up.name, name2: p.down.name, case: b.case, stage: b.stage, t: fmtN(b.t, 3), need: fmtN(b.need, 3) })));
    }
    if (sug.length) out.push(h('div', { style: 'margin-top:8px;font-weight:700;font-size:12px' }, t('TMS öner (CTI\'yı sağlayan en küçük değer, adımına yukarı yuvarlanmış)')), ...sug,
      h('div', { class: 'muted', style: 'font-size:11px' }, t('Bir çarpanı değiştirince bu rölenin üstündeki çifti yeniden kontrol edin.')));
  }
  for (const tr of coord.trafos) {
    out.push(h('div', { style: 'margin-top:8px;font-weight:700;font-size:12px' }, `Trafo ${tr.tr.name}${tr.prot ? t(' — OG koruması: {name}', { name: tr.prot.name }) : ''}`));
    if (tr.error) { out.push(h('div', { class: 'bad', style: 'font-size:12px;color:var(--danger)' }, tr.error)); continue; }
    if (!tr.prot) { out.push(h('div', { class: 'muted', style: 'font-size:12px' }, t('Listede trafonun üstünde {U1} kV koruma cihazı yok — kontroller yapılmadı.', { U1: fmtN(tr.calc.U1, 3) }))); continue; }
    for (const c of tr.checks) out.push(h('div', { style: 'font-size:12px' }, (c.tdev === Infinity ? t('{label}: I = {I} A, t = {t} s → cihaz açmıyor{stage}  ', { label: c.label, I: fmt(c.I, 1), t: fmtN(c.t, 3), stage: c.stage ? ` (${c.stage})` : '' }) : t('{label}: I = {I} A, t = {t} s → cihaz {tdev} s{stage}  ', { label: c.label, I: fmt(c.I, 1), t: fmtN(c.t, 3), tdev: tS(c.tdev), stage: c.stage ? ` (${c.stage})` : '' })),
      badge(c.status, c.reason)));
  }
  return out;
}

const modelOf = (st) => chartModel(st, coordOf(st));
function chartBox(st, coord, { maxW = null } = {}) {
  const { h } = getHost();
  const box = h('div', { class: 'mp-chart', style: 'margin-top:8px;overflow:auto' });
  const svg = chartSvg(chartModel(st, coord), { dark: isDark() });
  box.innerHTML = svg;
  const el = box.firstElementChild;
  if (el) { el.removeAttribute('height'); el.setAttribute('width', '100%'); el.style.maxWidth = maxW || '100%'; el.style.height = 'auto'; }
  return box;
}

// ---------------------------------------------------------------- dışa aktarma
function exportSvg(st) {
  const H = getHost();
  const svg = chartSvg(modelOf(st), { dark: false });
  return H.saveBlob(`TCC_${clean(st.title)}.svg`, svg, 'image/svg+xml', [{ name: 'SVG', extensions: ['svg'] }]);
}
async function exportPng(st, scale = 2) {
  const H = getHost();
  const w = 1000, hgt = 680;
  const svg = chartSvg(modelOf(st), { dark: false, w, h: hgt });
  const img = new Image();
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
  try {
    await new Promise((res, rej) => { img.onload = res; img.onerror = () => rej(new Error(t('SVG görüntüye dönüştürülemedi'))); img.src = url; });
    const c = document.createElement('canvas');
    c.width = w * scale; c.height = hgt * scale;
    const ctx = c.getContext('2d');
    ctx.scale(scale, scale); ctx.drawImage(img, 0, 0, w, hgt);
    const blob = await new Promise((r) => c.toBlob(r, 'image/png'));
    return H.saveBlob(`TCC_${clean(st.title)}.png`, blob, 'image/png', [{ name: 'PNG', extensions: ['png'] }]);
  } catch (err) { H.toast(t('PNG oluşturulamadı: {message}', { message: err.message }), true); return null; } finally { URL.revokeObjectURL(url); }
}
const drawingOpen = () => { const em = globalThis.document?.getElementById?.('empty'); return !em || em.classList.contains('hidden'); };
function startPlace() {
  const H = getHost();
  if (H.app.inLayout) { H.app.message(t('Grafik model alanına yerleştirilir — Model sekmesine geçin'), true); return; }
  if (!drawingOpen()) { H.app.message(t('Önce bir çizim açın ya da "Boş çizim" oluşturun'), true); return; }
  const m = modelOf(mpState());
  if (m.error) { H.toast(m.error, true); return; }
  H.editor.run('mvprotplace');
}

// ---------------------------------------------------------------- düzenleyici (KORUMA)
function applySuggestion(dev, it) {
  const s = dev[it.group]?.[it.key];
  if (!s || it.over) return; // röleye verilemeyen değer yazılmaz
  if (it.param === 't') s.t = it.value; else s.tms = it.value;
}

/** Tam düzenleyici (sol: cihazlar ve arıza akımları, sağ: grafik ve sonuçlar) */
function editorView(st, { wide = true } = {}) {
  const H = getHost(), { h } = H;
  const left = h('div', { class: 'mp-left', style: wide ? 'max-height:68vh;overflow:auto;padding-right:6px' : '' });
  const right = h('div', { class: 'mp-right', style: wide ? 'max-height:68vh;overflow:auto' : '' });
  let coord = null;
  const refresh = () => {
    coord = coordOf(st);
    updatePairLabels(left, coord);
    right.replaceChildren(chartBox(st, coord), ...resultsView(st, coord, (dev, it) => { applySuggestion(dev, it); persist(); build(); }));
  };
  const onChange = (rebuild) => { persist(); if (rebuild) build(); else refresh(); };
  const build = () => {
    const I = inputs(onChange);
    const g = grid('170px 1fr');
    g.append(h('label', {}, t('Başlık')), I.txt(st, 'title', { placeholder: t('grafik başlığı (isteğe bağlı)') }),
      h('label', { title: t('Tüm eğriler bu gerilime indirgenir: I_taban = I · U / U_taban') }, t('Gerilim tabanı U_taban [kV]')), I.num(st, 'Ubase', { min: '0' }),
      h('label', { title: t('Kademelendirme aralığı: kesici açma süresi + röle aşımı + hatalar + güvenlik payı') }, t('CTI [s] — proje kabulü')), I.num(st, 'cti', { min: '0', step: '0.01' }),
      h('label', {}, t('Sabit zaman adımı [s]')), I.num(st, 'tStep', { min: '0', step: '0.001' }));
    const devs = h('div', {}, ...st.devices.map((d, i) => deviceCard(st, d, i, onChange)));
    const addBtn = (kind, label) => h('button', { class: 'btn small', type: 'button', 'data-add': kind, onclick: () => { st.devices.push(newDevice(kind, st.devices.filter((x) => x.kind === kind).length + 1)); if (kind === 'trafo') Object.assign(st.devices[st.devices.length - 1], { inrushK: 12, inrushT: 0.1 }); onChange(true); } }, label);
    coord = coordOf(st);
    left.replaceChildren(g,
      h('div', { style: 'margin-top:8px;font-weight:700;font-size:12px' }, t('Cihazlar (kaynaktan yüke sıralı)')),
      devs,
      h('div', { class: 'row', style: 'flex-wrap:wrap;margin-top:6px;gap:4px' }, addBtn('relay', t('+ Röle')), addBtn('trafo', t('+ Trafo')), addBtn('lvcb', t('+ AG kesici')), addBtn('fuse', t('+ Sigorta / üretici eğrisi'))),
      h('div', { style: 'margin-top:10px;font-weight:700;font-size:12px' }, t('Arıza akımları (alt cihaz konumunda)')),
      pairsForm(st, coord, onChange));
    refresh();
  };
  build();
  const view = h('div', { class: 'mp-editor', style: wide ? 'display:grid;grid-template-columns:minmax(360px,0.9fr) 1.1fr;gap:12px' : '' }, left, right);
  view.refresh = build;
  return view;
}

function openEditor() {
  const H = getHost(), { h } = H;
  const st = mpState();
  const dlg = H.$('#dlg');
  dlg.classList.add('wide');
  return H.openDlg((f, resolve, close) => {
    let view = editorView(st);
    const holder = h('div', {}, view);
    const reload = () => { view = editorView(st); holder.replaceChildren(view); };
    const rep = h('input', { type: 'checkbox', checked: !!st.report, 'data-k': 'report', onchange: (e) => { st.report = e.target.checked; persist(); } });
    // aynı diyalog öğesi kullanıldığından onay ikinci tıklamayla alınır
    let armed = false;
    const ex = (e) => {
      if (st.devices.length && !armed) { armed = true; e.target.textContent = t('Onayla: mevcut cihazlar silinir'); return; }
      armed = false; e.target.textContent = t('Örnek yükle');
      const x = exampleState();
      for (const k of Object.keys(x)) st[k] = x[k];
      persist(); reload();
      H.toast(t('Örnek yüklendi — ayarlar yalnız gösterim amaçlıdır'));
    };
    f.append(h('h2', {}, t('OG/AG koruma koordinasyonu — IEC 60255-151 / IEEE C37.112')),
      holder,
      h('p', { class: 'note', style: 'max-height:9vh;overflow:auto' }, t(NOTE)),
      h('div', { class: 'actions', style: 'flex-wrap:wrap' },
        h('button', { class: 'btn', type: 'button', 'data-act': 'example', title: t('Gösterim amaçlı örnek ayarlar'), onclick: ex }, t('Örnek yükle')),
        h('button', { class: 'btn', type: 'button', 'data-act': 'svg', onclick: () => exportSvg(st) }, t('SVG kaydet')),
        h('button', { class: 'btn', type: 'button', 'data-act': 'png', onclick: () => exportPng(st) }, t('PNG kaydet')),
        h('button', { class: 'btn', type: 'button', 'data-act': 'place', onclick: () => { persist(); resolve('place'); close(); } }, t('Çizime yerleştir')),
        h('label', { class: 'chk', style: 'margin:0 8px' }, rep, t('Elektrik hesap raporuna ekle')),
        h('span', { style: 'flex:1' }),
        h('button', { class: 'btn primary', type: 'button', 'data-act': 'close', onclick: () => { persist(); resolve(null); close(); } }, t('Kapat'))));
  }).then((r) => {
    dlg.classList.remove('wide');
    try { H.saveProject?.(); } catch { /* yok say */ }
    if (r === 'place') setTimeout(startPlace, 0);
    const old = H.$('#tab-calc [data-mp="calc"]');
    if (old) old.replaceWith(renderCalc());
    return r;
  });
}

registerCommand(['KORUMA', 'ROLEKOORD', 'RÖLEKOORD', 'MVPROT', 'RELAYCOORD'], 'mvprot');
registerAction('mvprot', () => { openEditor(); });
registerMenuItem({ label: t('OG/AG koruma koordinasyonu (IEC 60255-151)…'), kbd: 'KORUMA', run: () => getHost().editor.run('KORUMA') });

// ---------------------------------------------------------------- çizime yerleştirme aracı
registerTool('mvprotplace', (ed) => {
  const H = getHost();
  const tool = {
    W: ed.tol(520),
    prompt: '',
    size() { return [tool.W, tool.W * 2 / 3]; },
    setP() { ed.setPrompt(t('KORUMA — Zaman–akım grafiğinin sol alt köşesini seçin (genişlik {W}; yeni genişlik için sayı yazın)', { W: fmtN(tool.W, 2) })); },
    onValue(s) { const v = typedPoint(s) ? NaN : parseNum(s); if (v > 0) { tool.W = v; tool.setP(); return true; } return false; },
    onPoint(p) {
      const st = mpState();
      const m = modelOf(st);
      if (m.error) { ed.finishTool(m.error); return; }
      const [W, Hh] = tool.size();
      const ents = tagDrawing(chartEntities(m, { x: p[0], y: p[1], W, H: Hh }), p, W, chartMark(m, st));
      const doc = ed.doc;
      if (!doc.layers.has(LAYER)) doc.addLayer(LAYER, '#ffffff');
      doc.addEntities(t('Zaman–akım grafiği (KORUMA)'), ents);
      H.renderLayers?.();
      ed.finishTool(tn('Zaman–akım grafiği {LAYER} katmanına yerleştirildi ({n} nesne)', ents.length, { LAYER }));
    },
    finish() { ed.finishTool(t('İptal edildi')); },
    preview(ctx, r, c) { const [W, Hh] = tool.size(); linePath(ctx, r, [c, [c[0] + W, c[1]], [c[0] + W, c[1] + Hh], [c[0], c[1] + Hh], c]); },
  };
  tool.prompt = t('KORUMA — Zaman–akım grafiğinin sol alt köşesini seçin (genişlik {W}; yeni genişlik için sayı yazın)', { W: fmtN(tool.W, 2) });
  return tool;
});

// yerleştirilen grafiğin güncel işareti ve yeniden çizimi (src/panelmark.js); h = grafik genişliği, ilk yazısı W/90 boyunda
const placedState = (ctx) => { const st = structuredClone(ctx.project?.ext?.[KEY] || {}); st.devices = (Array.isArray(st.devices) ? st.devices : []).filter((d) => d && typeof d === 'object'); for (const d of st.devices) normDevice(d); return { ...DEFAULT_STATE(), ...st }; };
const placedModel = (ctx, st) => chartModel(st, coordinate(st, ctx.project));
PLACED.koruma = {
  k: 1 / 90,
  now: (ctx) => { const st = placedState(ctx); return st.devices.length ? chartMark(placedModel(ctx, st), st) : null; },
  draw: (ctx, _, at, W) => { const st = placedState(ctx), m = placedModel(ctx, st); if (!ctx.doc.layers.has(LAYER)) ctx.doc.addLayer(LAYER, '#ffffff'); return tagDrawing(chartEntities(m, { x: at[0], y: at[1], W, H: W * 2 / 3 }), at, W, chartMark(m, st)); },
};

// ---------------------------------------------------------------- Hesap sekmesi
function curveCalc(st) {
  const H = getHost(), { h, fmt } = H;
  const c = st.calc;
  const res = h('div', { class: 'result', 'data-mp': 'curve' });
  const form = h('div', {});
  const upd = (rebuild) => {
    persist();
    if (rebuild) buildForm();
    const cv = curveOf(c);
    const isIEEE = cv.fam === 'IEEE';
    if (!isIEEE) c.mul = 'TMS';
    const tmsIn = +c.tms, M = +c.M, gt = +c.gt > 0 ? +c.gt : 1, gd = +c.gd > 0 ? +c.gd : GD_MIN;
    const mult = c.mul === 'TD' ? tmsIn / 5 : tmsIn;
    try {
      if (!(cv.k > 0) || !(cv.a > 0) || !(cv.c >= 0)) throw new Error(t('Eğri sabitleri geçersiz (k > 0, α > 0, c ≥ 0)'));
      if (!(mult > 0)) throw new Error(t('{mul} > 0 olmalı', { mul: c.mul }));
      if (!(M > 0)) throw new Error(t('I/Is > 0 olmalı'));
      const sinirHata = gtGdHata(c);
      if (sinirHata.length) throw new Error(sinirHata.join('; '));
      if (M < gt || M <= 1) { res.replaceChildren(h('div', {}, t('I/Is = {M} < GT/Is = {gt}: röle çalışmaz (t = ∞)', { M: fmt(M, 3), gt: fmt(gt, 2) }))); return; }
      const Mc = M > gd ? gd : M;
      const base = baseTime(cv, Mc);
      const tm = idmtTime(cv, M, mult, { gt, gd });
      const lines = [
        h('div', {}, `${t(cv.label)}: k = ${fmtN(cv.k, 4)} s, α = ${fmtN(cv.a, 4)}, c = ${fmtN(cv.c, 4)} s`),
        h('div', { class: 'muted', style: 'font-size:11px' }, `Kaynak: ${t(cv.src)}`),
        c.mul === 'TD' ? h('div', {}, `TMS = TD / 5 = ${fmt(tmsIn, 3)} / 5 = ${fmtN(mult, 4)}`) : null,
        M > gd ? h('div', {}, t('I/Is = {M} > GD/Is = {gd} → denklem (2): G = GD alınır', { M: fmt(M, 3), gd: fmt(gd, 2) })) : null,
        h('div', {}, `t = TMS · [k / ((I/Is)^α − 1) + c] = ${fmtN(mult, 4)} · [${fmtN(cv.k, 4)} / (${fmtN(Mc, 4)}^${fmtN(cv.a, 4)} − 1) + ${fmtN(cv.c, 4)}]`),
        h('div', {}, `= ${fmtN(mult, 4)} · ${fmtN(base, 5)} = `, h('b', {}, `${fmtN(tm, 4)} s`)),
      ];
      const lo = RANGE_LO, hi = Math.min(cv.rhi || Infinity, gd);
      if (M < lo || M > hi) lines.push(h('div', { style: 'color:var(--warn)' }, t('⚠ I/Is = {M} etkin aralığın ({lo} … {hi}) dışında — eğri doğruluğu bu bölgede garanti edilmez', { M: fmt(M, 3), lo, hi: fmtN(hi, 2) })));
      res.replaceChildren(...lines.filter(Boolean));
    } catch (err) { res.replaceChildren(h('div', { class: 'bad', style: 'color:var(--danger)' }, err.message)); }
  };
  const buildForm = () => {
    const I = inputs(upd);
    const g = h('div', { class: 'prop-grid' });
    const add = (l, el, tip) => g.append(h('label', { title: tip || null }, l), el);
    add(tc('açma', 'Eğri'), I.sel(c, 'curve', CURVE_KEYS.map((k) => [k, t(CURVES[k].label)])));
    if (CURVES[c.curve]?.user) { add('k [s]', I.num(c, 'k')); add('α', I.num(c, 'a')); add('c [s]', I.num(c, 'c')); }
    if (CURVES[c.curve]?.fam === 'IEEE') add(t('Çarpan'), I.sel(c, 'mul', [['TMS', 'TMS'], ['TD', 'TD (C37.112)']]));
    add(c.mul === 'TD' && CURVES[c.curve]?.fam === 'IEEE' ? 'TD' : 'TMS', I.num(c, 'tms', { min: '0' }));
    add('I / Is', I.num(c, 'M', { min: '0' }));
    add('GT / Is', I.num(c, 'gt', { min: '1', max: '1.3', step: '0.01' }), t('Üretici beyanı (1,0…1,3)'));
    add('GD / Is', I.num(c, 'gd', { min: '2' }), t('Üretici beyanı (en az 20)'));
    form.replaceChildren(g);
  };
  buildForm(); upd(false);
  return h('div', {}, h('h4', { style: 'margin:8px 0 2px' }, t('Tek eğri: IEC 60255-151 denklem (1)')), form, res);
}

function renderCalc() {
  const H = getHost(), { h } = H;
  const st = mpState();
  const box = h('div', { 'data-mp': 'calc' });
  const coord = coordOf(st);
  const rep = h('input', { type: 'checkbox', checked: !!st.report, onchange: (e) => { st.report = e.target.checked; persist(); } });
  const summary = st.devices.length
    ? [h('div', { class: 'muted', style: 'font-size:12px;margin-top:6px' }, t('{entries} ({devices}), taban {base} kV, CTI {cti} s', { entries: tn('{n} kayıt', st.devices.length), devices: tn('{n} koruma cihazı', st.devices.filter(isProt).length), base: st.Ubase || '—', cti: fmtN(+st.cti, 3) })),
      chartBox(st, coord), ...resultsView(st, coord, (dev, it) => { applySuggestion(dev, it); persist(); box.replaceWith(renderCalc()); })]
    : [h('div', { class: 'muted', style: 'font-size:12px;margin-top:6px' }, t('Koordinasyon çalışması yok — KORUMA düzenleyicisinde röle, trafo, AG kesici veya üretici eğrisi ekleyin.'))];
  box.append(curveCalc(st),
    h('h4', { style: 'margin:12px 0 2px' }, t('Koordinasyon çalışması')),
    h('div', { class: 'row', style: 'flex-wrap:wrap;gap:4px' },
      h('button', { class: 'btn small', type: 'button', 'data-act': 'edit', onclick: () => H.editor.run('KORUMA') }, t('Düzenle (KORUMA)…')),
      h('button', { class: 'btn small', type: 'button', onclick: () => exportSvg(st), disabled: !st.devices.length }, 'SVG'),
      h('button', { class: 'btn small', type: 'button', onclick: () => exportPng(st), disabled: !st.devices.length }, 'PNG'),
      h('button', { class: 'btn small', type: 'button', onclick: startPlace, disabled: !st.devices.length }, t('Çizime yerleştir'))),
    h('label', { class: 'chk' }, rep, t('Elektrik hesap raporuna ekle')),
    ...summary,
    h('p', { class: 'note' }, t(NOTE)));
  return box;
}
registerCalc({ key: 'mvprot', label: t('OG/AG koruma koordinasyonu (IEC 60255-151)'), render: renderCalc });

// ---------------------------------------------------------------- elektrik hesap raporu
const OK = '0.05 0.5 0.2', BAD = '0.78 0.1 0.1', WARNC = '0.55 0.4 0.05';
function stageText(s, f) {
  if (!s.idmt) return `${s.name}: ${f(s.Ip, 1)} A, t = ${f(s.t, 3)} s`;
  return `${s.name}: ${f(s.Ip, 1)} A, ${tOut(s.cv.label)} (k ${f(s.cv.k, 4)}, α ${f(s.cv.a, 4)}, c ${f(s.cv.c, 4)}), ${s.mul} ${f(s.tms, 3)}${s.mul === 'TD' ? ` (TMS ${f(s.mult, 4)})` : ''}, GT ${f(s.gt, 2)}·Is, GD ${f(s.gd, 1)}·Is`;
}
registerReportSection((D, ctx = {}) => {
  const st = getHost()?.project?.()?.ext?.[KEY];
  if (!st?.report) return;
  const f = ctx.f || ((v, d = 2) => (v == null || v === '' || !isFinite(v) ? '—' : (+v).toLocaleString(numLocale(getOutLang()), { maximumFractionDigits: d })));
  // hesap iletileri (hata/uyarı, kademe, neden, trafo kontrol etiketi) belge çıktı dilinde
  const coord = inOutLang(() => coordOf(st));
  D.heading(tOut('OG/AG koruma koordinasyonu — IEC 60255-151 / IEEE C37.112'), 2);
  D.kv([
    [tOut('Gerilim tabanı'), `${f(+st.Ubase, 3)} kV (I_taban = I · U / U_taban)`],
    ['CTI', tOut('{cti} s (proje kabulü)', { cti: f(coord.cti, 3) })],
    [tOut('Bağıntı'), tOut('t = TMS · [k / ((I/Is)^α − 1) + c]  (IEC 60255-151 denklem 1; I > GD için denklem 2)')],
  ], 8.5, 34);
  const rows = [];
  for (const d of st.devices) {
    if (d.kind === 'relay') {
      const { stages } = relayStages(d);
      rows.push([d.name, tOut('Röle, {U} kV{ct}', { U: f(+d.U, 3), ct: d.setMode === 'sec' ? `, AT ${d.ct.p}/${d.ct.s}` : '' }), stages.map((s) => stageText(s, f)).join('; ') || '—']);
    } else if (d.kind === 'trafo') {
      const c = trafoCalc(d);
      rows.push([d.name, tOut('Trafo') + (d.conn === 'Dyn' ? ' Dyn' : ''), c ? `${f(c.Sr * 1000, 0)} kVA, ${f(c.U1, 3)}/${f(c.U2, 3)} kV, uk ${pctOut(f(c.uk, 2))}; Ir1 ${f(c.Ir1, 2)} A; I = U1/(√3·(Zt+Zs)) = ${f(c.Ith1, 1)} A (${f(c.tk, 2)} s, IEC 60076-5)${c.inrush ? tOut('; ani akım {k}·Ir1 = {I} A, {t} s (proje kabulü)', { k: f(c.inrush.k, 1), I: f(c.inrush.I, 1), t: f(c.inrush.t, 2) }) : ''}` : tOut('eksik veri')]);
    } else if (d.kind === 'lvcb') {
      rows.push([d.name, tOut('AG kesici, {U} kV', { U: f(+d.U, 3) }), d.type === 'MCCB' ? `MCCB In ${f(+d.In, 0)} A, Ii ${f(+d.Ii, 0)} A (±%20, IEC 60947-2)${+d.tb > 0 ? tOut(', ani bölge açma ≤ {tb} s (üretici)', { tb: f(+d.tb, 3) }) : ''}` : tOut('MCB {curve}{In} (IEC 60898-1 standart noktaları)', { curve: d.curve, In: d.In })]);
    } else if (fuseStd(d)) rows.push([d.name, `gG ${f(+d.In, 0)} A, ${f(+d.U, 3)} kV`, tOut('IEC 60269 gG sınır değerleri')]);
    else rows.push([d.name, tOut('Nokta tablosu, {U} kV', { U: f(+d.U, 3) }), tnOut('toplam açma: {n} nokta{earliest} (kullanıcı/üretici verisi)', String(d.ptsMax || '').split(/\n/).filter((x) => x.trim()).length, { earliest: d.ptsMin ? tnOut('; en erken: {n} nokta', String(d.ptsMin).split(/\n/).filter((x) => x.trim()).length) : '' })]);
  }
  D.table([{ t: tOut('Cihaz'), w: 18 }, { t: tOut('Tür'), w: 20 }, { t: tOut('Ayarlar / veriler'), w: 62 }], rows, { pt: 7.2 });
  for (const e of coord.errors) D.para(tOut('Hata: {text}', { text: e }), 8, { color: BAD, gap: 0.4 });
  for (const w of coord.warns) D.para(tOut('Uyarı: {text}', { text: w }), 8, { color: WARNC, gap: 0.4 });
  drawChartPdf(D, inOutLang(() => chartModel(st, coord)), { h: 100 });
  const crow = [];
  for (const p of coord.pairs) if (!p.cases.some((c) => c.key === 'max')) crow.push({ cells: [pairName(p), tOut('Ik maks'), '—', '—', '—', '—', '—', `${tOut('değerlendirilemedi')} — ${tOut('Ik maks (3 faz) girilmedi')}`], colors: [null, null, null, null, null, null, null, WARNC] });
  for (const p of coord.pairs) for (const c of p.cases) {
    const res = c.status === 'ok' ? tOut('UYGUN') : c.status === 'bad' ? tOut('UYGUN DEĞİL') : tOut('değerlendirilemedi');
    crow.push({ cells: [`${p.up.name} → ${p.down.name}`, `${c.label} (${tOut(FAULT_LABEL[c.F])})`, f(c.I, 0), c.Iup == null ? '—' : f(c.Iup, 1), `${tS(c.tup, true)}${c.upStage ? ` (${c.upStage})` : ''}`, `${tS(c.tdown, true)}${c.downStage ? ` (${c.downStage})` : ''}`, c.dt == null ? '—' : isFinite(c.dt) ? f(c.dt, 3) : '∞', res + (c.reason ? ` — ${c.reason}` : '')],
      colors: [null, null, null, null, null, null, null, c.status === 'ok' ? OK : c.status === 'bad' ? BAD : WARNC] });
  }
  if (crow.length) D.table([{ t: tOut('Çift (üst → alt)'), w: 20 }, { t: tcOut('koruma', 'Arıza'), w: 13 }, { t: tOut('I alt A'), w: 9, align: 'right' }, { t: tOut('I üst A'), w: 9, align: 'right' }, { t: tOut('t üst s'), w: 12, align: 'right' }, { t: tOut('t alt s'), w: 12, align: 'right' }, { t: tOut('Fark s'), w: 7, align: 'right' }, { t: tOut('Sonuç'), w: 18 }], crow, { pt: 7 });
  else D.para(tOut('Koordinasyon çifti için arıza akımı girilmemiş.'), 8.5);
  for (const p of coord.pairs) for (const it of p.sugg?.items || []) D.para(tOut('{name} / {name2}: CTI\'yı sağlayan en küçük {stage} {param} = {value} (şu an {current})', { name: p.up.name, name2: p.down.name, stage: it.stage, param: it.param, value: f(it.value, 3), current: f(it.current, 3) }) + (it.over ? `${tOut(' — röle en büyük değerini aşıyor')}; ${tOut(NO_FIT)}` : ''), 8, { gap: 0.4, ...(it.over ? { color: BAD } : {}) });
  for (const t of coord.trafos) for (const c of t.checks) {
    const res = c.status === 'ok' ? tOut('UYGUN') : c.status === 'bad' ? tOut('UYGUN DEĞİL') : tOut('değerlendirilemedi');
    D.para(`${t.tr.name} / ${t.prot.name} — ${c.label}: I = ${f(c.I, 1)} A, t = ${f(c.t, 3)} s → ${tSec(c.tdev, true)}: ${res}${c.status === 'na' && c.reason ? ` — ${c.reason}` : ''}`, 8, { color: c.status === 'ok' ? OK : c.status === 'bad' ? BAD : WARNC, gap: 0.4 });
  }
  for (const t of coord.trafos) if (t.calc && !t.prot) D.para(`${t.tr.name}: ${tOut('Listede trafonun üstünde {U1} kV koruma cihazı yok — kontroller yapılmadı.', { U1: f(t.calc.U1, 3) })}`, 8, { color: WARNC, gap: 0.4 });
  // uygunsuzluklar (çiftler, ardından trafo kontrolleri — eski sıra ve metin): bulgu şemasıyla (src/rules/calcfind.js)
  for (const x of protFindings(coord, { f, report: true, link: linkOf(st) })) reportFinding(ctx, x);
  D.para(tOut('Kabuller ve sınırlamalar: {text}', { text: tOut(NOTE) }), 7.6, { color: '0.3 0.3 0.35' });
});

export { openEditor, renderCalc };
