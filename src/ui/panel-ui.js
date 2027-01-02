// Pano cetveli, kaynak/trafo (IEC 60909), zaman–akım (TCC) ve metraj diyalogları.
// main.js'ten ayrıldı: uygulama durumu initPanelUI() ile verilen bağlam (C) üzerinden, ortak araçlar ext-api host'u üzerinden.
import { boxMax } from './numinput.js';
import { getHost } from '../ext-api.js';
import { unitToMeter } from '../calc.js';
import { GROUP_MODES } from '../ampacity.js';
import { MAIN_CURVE, sysText, rowPctText, mainSelDevice, newPanel, exampleCircuits, panelStatus, lowI, cosAvg, rowStatus, rowStatusText, isBadIssue, computeProject, balancePhases, panelCsv, sizeCircuits, cableName, METHODS, KINDS, SUPPLY, VD_DEFAULTS, X_DEFAULT, RCD_TYPES, rowIssues, rcdLabel, kindOf } from '../panel.js';
import { levelText, tccSvg, rowSelDevice, selDeviceText, rowDeviceText, isMccbMain } from '../selectivity.js';
import { projectBoq, boqCsv } from '../boq.js';
import { syncPanel, syncAsking, markHand, collectCircuits, lightestPhase, getAttr } from '../electrical.js';
import { suggestStartNo, scheduleDrift, commitCables, drawingCircuits, driftFor, driftHead, driftLines, driftNote, fixLumPower, LUM_BUTTON } from '../autocircuit.js';
import { cableLabels, labelDrift, labelUpdates, labelText, labelTitle, labelFix, labelReport } from '../routelabel.js';
import { cableShown, applyCableText, cableUnread, setSection, withSection } from '../cabletext.js';
import { rowDataProblem } from '../rules/panel-rows.js';
import { given } from '../verdict.js';
import { lacks, mainCurveShown, readNotes } from '../readmark.js';
import { kindFromText } from '../loadwords.js';
import { fieldLabel } from '../panelfields.js';
import { renamePanel, removePanel, circuitTracker, removeCircuit, fieldEdits, replaceProject } from '../panelkeys.js';
import { MED_GROUPS } from '../medical.js';
import { icnStatus, icnWhy, icnBadText, loopMissText, loopRules, mainCircuitText, mainModeText, mainModeNote, mainCbText, iiAssumedText, zeMismatchText, icnDevText, ik3ModeText, ik3UsedText, ownDevText, recordNote, ownLoopText, zeLackText, srcAssumeText, withstandNote, loadFlowNote, mainAmp } from '../rules/panel-level.js';
import { t, tc, tOut, tn, fmtNum, numLocale, lowerFirst } from '../i18n.js';
import { rowKey } from '../loadwords.js';
import { CMIN } from '../ampacity.js';
import { isolateLtr, valueGroup } from './bidi.js';
import { keepFocus } from './keepfocus.js';
import { LOAD_TYPES, LOAD_TYPE_LABEL, loadTypeOf } from '../net/protection.js';
import { transformerIssue } from '../sc60909.js';
import { todayIso, pctUi } from '../i18nout.js';
import { parseI2t, fillEnergyClass } from '../net/letinput.js';

/**
 * Bağlam (main.js): {project (get), current (get/set), save(), setProject(p), projectResult(pn), descendants(name),
 *   pickRoute(i), newDrawing(), confirm(...), saveBlob(...)}
 */
let C = null;
export function initPanelUI(ctx) { C = ctx; }

/** Denetlenemeyen sonuç rengi (ne uygun ne uygun değil) */
const UNK = 'color:var(--unchecked)';
/** Kesme kapasitesi hücresi: denetlenemeyen (eksik ya da birimi şüpheli) değer yeşil / kırmızı değildir */
function icnCell(p, r) {
  const q = icnStatus(p, r);
  return q.ok == null ? h('span', { style: UNK, 'data-verdict': 'unchecked' }, icnWhy(q.why, t, r)) : h('span', { class: q.ok ? 'ok' : 'bad' }, `Icn ${fmt(q.icn ?? p.Icn, 1)} kA${icnDevText(p, r, t)} ${q.ok ? '≥' : '<'} ${q.low ? 'U0/Ze' : 'Ik3'}`);
}
/** Kompakt şalterli satırın Zs hücresi ipucu */
const mccbLoopTitle = (row) => t('Zs = {Zs} Ω, kompakt şalter Ii = {Ii} A{kabul}, Ia = 1,2·Ii = {Ia} A, I"k1min = {Ikmin} A, en büyük boy {Lmax} m', { Zs: fmt(row.loop.Zs, 3), Ii: fmt(row.IiUsed, 0), kabul: row.IiAssumed ? ' ' + t('(girilmedi: 10·In kabul)') : '', Ia: fmt(row.loop.Ia, 0), Ikmin: fmt(row.loop.Ikmin, 0), Lmax: fmt(row.loop.Lmax, 0) }) + (row.loop.viaRcd ? ` — ${t('{rcd} KAK ile sağlanır (yalnız TN-S)', { rcd: rcdLabel(row) })}` : '');
const H = () => getHost();
const h = (...a) => H().h(...a);
const $ = (q) => H().$(q);
const fmt = (...a) => H().fmt(...a);
const toast = (...a) => H().toast(...a);
const openDlg = (...a) => H().openDlg(...a);
const proxy = (get) => new Proxy({}, { get: (_t, k) => { const o = get(); const v = o[k]; return typeof v === 'function' ? v.bind(o) : v; }, set: (_t, k, v) => { get()[k] = v; return true; } }); // yazma da asıl nesneye gider
const editor = proxy(() => H().editor);
const app = proxy(() => H().app);
const doc = proxy(() => H().modelDoc);

/** Pano çizimini yerleştirme aracını kipiyle başlatır; araç kipi başlarken alır, burada kip bırakılmaz (araç başlamasa da) */
function place(mode) {
  app.panelPlaceMode = mode;
  try { editor.run('panelplace'); } finally { app.panelPlaceMode = null; }
}

export function sourceDialog() {
  const src = C.project.source = C.project.source || { SkQ: '', Sr: '', uk: '', Pk: '', Ur: 400, c: 1.1 };
  const dlg = $('#dlg'); dlg.classList.add('wide');
  openDlg((f, resolve, close) => {
    const out = h('div');
    const inp = (k, ph = '') => h('input', { type: 'number', step: 'any', max: boxMax(k), value: src[k] ?? '', placeholder: ph, oninput: (e) => { src[k] = e.target.value === '' ? '' : +e.target.value; upd(); } });
    const cSel = h('select', { onchange: (e) => { src.c = +e.target.value; upd(); } }, h('option', { value: '1.1', selected: +src.c !== 1.05 }, t('1,10 (gerilim toleransı +%10)')), h('option', { value: '1.05', selected: +src.c === 1.05 }, t('1,05 (gerilim toleransı +%6)')));
    function upd() {
      C.save();
      try { draw(); isolateLtr(out); } catch (err) { console.error(err); out.replaceChildren(h('p', { class: 'bad' }, t('Pano hesabı yapılamadı: {msg}', { msg: err.message }))); }
    }
    function draw() {
      let m;
      try { m = computeProject(C.project.list, src); } catch (err) { out.replaceChildren(h('p', { class: 'bad' }, err.message)); return; }
      const S0 = m.scSource;
      if (transformerIssue(src)) { out.replaceChildren(h('p', { class: 'bad' }, t('trafo Pk ile uk bağdaşmıyor (RT ≥ ZT) — birimleri kontrol edin (Pk kW, uk %)'))); return; }
      if (!S0) { out.replaceChildren(h('p', { class: 'muted' }, t('Trafo gücü ve uk girildiğinde zincir hesaplanır. S"kQ boş bırakılırsa OG şebeke sonsuz güçlü kabul edilir.'))); return; }
      const T = S0.T, mo = (v) => fmt(v * 1000, 3);
      const rows = C.project.list.map((p) => { const r = m.get(p.name); const sc = r.sc; return h('tr', {}, h('td', {}, p.name), h('td', {}, p.parent || t('trafo')), h('td', { class: 'n' }, mo(sc.R)), h('td', { class: 'n' }, mo(sc.X)), h('td', { class: 'n' }, fmt(sc.Ik3 / 1000, 2)), h('td', { class: 'n' }, fmt(sc.kappa, 3)), h('td', { class: 'n' }, fmt(sc.ip / 1000, 2)), h('td', { class: 'n' }, ik3UsedText(r, fmt, t) || (+p.Ik3 > 0 ? t('elle {Ik3}', { Ik3: fmt(p.Ik3, 2) }) : t('zincir'))), h('td', {}, icnCell(p, r)), h('td', { class: 'n', title: (r.zeFrom || '') + ik3ModeText({ ik3Mode: r.zeMode }, t) }, r.Ze != null ? fmt(r.Ze, 4) : '—'), h('td', { class: 'n' }, r.Ik1min ? fmt(r.Ik1min / 1000, 2) : '—')); });
      out.replaceChildren(
        h('div', { class: 'result' },
          h('div', {}, t('Şebeke: {zq}', { zq: S0.ZQ.Z ? `ZQ = cQ·Un²/S"kQ = ${mo(S0.ZQ.Z)} mΩ (RQ = ${mo(S0.ZQ.R)}, XQ = ${mo(S0.ZQ.X)} mΩ)` : t('sonsuz güçlü kabul (ZQ = 0)') })),
          h('div', {}, t('Trafo: Ir = {Ir} A, ZT = {ZT} mΩ, RT = {RT} mΩ, XT = {XT} mΩ, xT = {xT}, KT = 0,95·c/(1+0,6·xT) = {KT}', { Ir: fmt(T.Ir, 0), ZT: mo(T.ZT), RT: mo(T.RT), XT: mo(T.XT), xT: fmt(T.xT, 4), KT: fmt(T.KT, 4) })),
          h('div', {}, t('Trafo AG barası: I"k3 = {Ik3} kA, R/X = {rx}, κ = {kappa}, ip = {ip} kA', { Ik3: fmt(S0.bus.Ik3 / 1000, 2), rx: fmt(S0.bus.rx, 3), kappa: fmt(S0.bus.kappa, 3), ip: fmt(S0.bus.ip / 1000, 2) })),
          S0.loop ? h('div', {}, t('Faz-PE döngüsü (Dyn, Z(0)T = Z(1)T): Zloop = (2·Z(1) + Z(0))/3 = {zloop} mΩ → barada I"k1min = 0,90·U0/Zloop = {Ik1minBus} kA; Ze girilmemiş kök panolarda bu döngü + besleme kablosu kullanılır', { zloop: mo(Math.hypot(S0.loop.R, S0.loop.X)), Ik1minBus: fmt(S0.Ik1minBus / 1000, 2) })) : ''),
        h('table', { class: 'count-table' }, h('thead', {}, h('tr', {}, ...[t('Pano'), t('Beslendiği'), 'Rk mΩ', 'Xk mΩ', 'I"k3 kA', 'κ', 'ip kA', tc('hesap değeri', 'Kullanılan'), t('Kesme kapasitesi'), 'Ze Ω', 'I"k1min kA'].map((x) => h('th', {}, x)))), h('tbody', {}, ...rows)));
    }
    f.append(h('h2', {}, t('Kaynak ve trafo — IEC 60909 kısa devre zinciri')),
      h('div', { class: 'prop-grid' },
        h('label', {}, t('OG şebeke kısa devre gücü S"kQ [MVA] (dağıtım şirketinden; boş = sonsuz)')), inp('SkQ'),
        h('label', {}, t('Trafo anma gücü SrT [kVA]')), inp('Sr'), h('label', {}, t('Kısa devre gerilimi ukr [%]')), inp('uk'),
        h('label', {}, t('Yük kayıpları PkrT [kW] (etiket / katalog)')), inp('Pk'), h('label', {}, t('AG anma gerilimi [V]')), inp('Ur'), h('label', {}, t('Gerilim faktörü cmax (IEC 60909-0 Tablo 1)')), cSel),
      out,
      h('p', { class: 'note' }, t('IEC 60909-0 empedans yöntemi, uzak-jeneratör kısa devresi, en büyük akım: ZQ = cQ·Un²/S"kQ (cQ = 1,10: OG şebekesi; XQ = 0,995·ZQ, RQ = 0,1·XQ), trafo KT düzeltmesi, kablolar 20 °C direnç ve panodaki x′ ile; I"k3 = c·Un/(√3·|Zk|), κ = 1,02 + 0,98·e^(−3R/X), ip = κ·√2·I"k3. Motor katkısı dikkate alınmaz. Panoda Ik3 elle girilmişse o değer kullanılır. En küçük faz-PE arıza akımı: Dyn trafoda Z(0)T ≈ Z(1)T kabulü (IEC 60909-0: 0,8…1; 1 güvenli taraf), OG sıfır bileşeni trafoya geçmez, KT uygulanmaz, cmin = 0,90, kablolar işletme sıcaklığında (PVC ~70 °C: 1,2·R20, XLPE/EPR 90 °C: 1,28·R20) ve döngü reaktansı 2·x′·L.')),
      h('div', { class: 'actions' }, h('span', { style: 'flex:1' }), h('button', { class: 'btn primary', type: 'button', onclick: () => { resolve(null); close(); } }, t('Kapat'))));
    upd();
  }).then(() => { dlg.classList.remove('wide'); setTimeout(panelDialog, 0); });
}

/** Açma eğrisi seçenekleri: katalogdan ya da veri tablosundan gelen K / Z (veya tanınmayan) değer de listede kalır, sessizce B görünmez */
const curveOpts = (cur) => ['B', 'C', 'D', ...(cur && !['B', 'C', 'D'].includes(cur) ? [cur] : [])];

export function tccDialog(pn, r, row) {
  const up = mainSelDevice(pn, r.main), dn = rowSelDevice(row);
  const dark = document.documentElement.dataset.theme !== 'light';
  const svg = tccSvg([{ dev: up, label: tOut('Ana şalter {dev}', { dev: selDeviceText(up, true) }), color: '#58a6ff' }, { dev: dn, label: `${rowKey(row)} ${dn.parametric ? selDeviceText(dn, true) : rowDeviceText(row)}`, color: '#f78166' }], { Ik: r.Ik ?? row.sel?.Ik ?? null, dark });
  const dlg = $('#dlg'); dlg.classList.add('wide');
  openDlg((f, resolve, close) => {
    const box = h('div', { style: 'overflow:auto' }); box.innerHTML = svg;
    f.append(h('h2', {}, t('Zaman–akım: {name} ana şalter ↔ devre {no} ({desc})', { name: pn.name, no: rowKey(row), desc: row.desc || '' })), box,
      h('p', {}, (row.sel.first ? levelText(row.sel) : row.sel.overload ? t('{level}. Aşırı yük bölgesinde bantlar ayrık (1,45·In alt ≤ 1,13·In üst).', { level: levelText(row.sel) }) : t('{level}. Aşırı yük bölgesinde bantlar örtüşüyor.', { level: levelText(row.sel) }))),
      h('p', { class: 'note' }, t('Bantlar IEC 60898-1 / 60947-2 standart noktalarından oluşturulmuştur: düz çizgi en geç açma, kesikli çizgi en erken açma sınırı; noktalar arası log-log doğrusal birleştirilmiştir. Gerçek eğriler üreticiye özgüdür; kısmi seçicilikte Is üzerindeki akımlar için üretici seçicilik tablosu esas alınmalıdır.')),
      h('div', { class: 'actions' }, h('button', { class: 'btn', type: 'button', onclick: () => C.saveBlob(`TCC_${pn.name}_${rowKey(row).replace('?', '')}.svg`, svg, 'image/svg+xml', [{ name: 'SVG', extensions: ['svg'] }]) }, t('SVG kaydet')), h('span', { style: 'flex:1' }), h('button', { class: 'btn primary', type: 'button', onclick: () => { resolve(null); close(); } }, t('Kapat'))));
  }).then(() => { dlg.classList.remove('wide'); setTimeout(panelDialog, 0); });
}

/** Çizimden alınan panoda (CIZIMDENPANO) hangi değerin nereden okunduğu ve çizimde bulunamayıp boş duranlar; öteki panoda yok */
function readBox(pn) {
  const { notes, lack } = readNotes(pn);
  if (!notes.length && !lack.length) return null;
  const where = (x) => `${x.no == null ? t('Pano') : x.no === '→' ? t('Besleme') : t('Devre {no}', { no: x.no })} · ${fieldLabel(x.k)}`, one = notes[0];
  const shown = (v) => (typeof v === 'number' ? fmtNum(v) : v === true ? t('var') : v === false ? t('yok') : String(v)), how = (x) => (x.edited ? t('elle düzeltildi') : x.confirmed ? t('olası, onaylandı') : t('kesin'));
  return h('details', { class: 'read-notes' }, h('summary', { style: 'cursor:pointer' }, `${t('Çizimden okunan değerler')} (${notes.length})${lack.length ? ` · ${tn('{n} değer çizimde bulunamadı ve hâlâ boş', lack.length)}` : ''}`),
    one ? h('p', { class: 'note' }, t('Dosya: {file} · {date}. Sonradan değiştirdiğiniz değer bu listeden düşer.', { file: one.file || '—', date: one.date || '—' })) : null,
    h('div', { style: 'max-height:14em;overflow:auto' }, ...lack.map((x) => h('div', { style: 'color:var(--warn)' }, `${where(x)}: ${t('çizimde bulunamadı')}`)),
      ...notes.map((x) => h('div', {}, `${where(x)}: ${shown(x.v)} — "${x.text}" (${how(x)}${x.space ? ` · ${x.space}` : ''}${x.at ? ` · ${x.at.map((v) => fmtNum(v)).join('; ')}` : ''})`))));
}

/** Metraj belgesi: XLSX / PDF / Word */
async function saveBoq(b, kind) {
  try {
    const R = await import('../boqreport.js'), m = C.project.meta || {}, base = (app.fileName || 'metraj').replace(/\.[^.]+$/, '');
    const o = { project: m.project || '', location: m.location || '', author: m.author || '', date: m.date || todayIso(), drawing: app.fileName || '' };
    const mime = kind === 'pdf' ? 'application/pdf' : `application/vnd.openxmlformats-officedocument.${kind === 'xlsx' ? 'spreadsheetml.sheet' : 'wordprocessingml.document'}`;
    const data = kind === 'xlsx' ? R.boqXlsx(b) : await R.boqDocument(b, { ...o, Doc: kind === 'docx' ? (await import('../docx.js')).DocxDoc : undefined });
    await C.saveBlob(`${base}_metraj.${kind}`, new Blob([data], { type: mime }), mime, [{ name: { xlsx: t('Excel çalışma kitabı'), docx: t('Word belgesi') }[kind] || 'PDF', extensions: [kind] }]);
  } catch (err) { H().toast(t('Rapor oluşturulamadı: {msg}', { msg: err.message }), true); }
}

export function boqDialog() {
  let b;
  try { b = projectBoq(C.project.list, doc, C.project.source); } catch (err) { toast(t('Pano hesabı yapılamadı: {msg}', { msg: err.message }), true); return; }
  const dlg = $('#dlg');
  dlg.classList.add('wide');
  openDlg((f, resolve, close) => {
    const body = h('tbody');
    let grp = null;
    for (const r of b.rows) {
      if (r.grp !== grp) { grp = r.grp; body.append(h('tr', {}, h('th', { colspan: '4', style: 'text-align:left' }, grp))); }
      body.append(h('tr', {}, h('td', {}, r.item), h('td', { class: 'n' }, r.qty.toLocaleString(numLocale(), { maximumFractionDigits: 3 })), h('td', {}, r.unit), h('td', { class: 'muted' }, r.note || '')));
    }
    f.append(h('h2', {}, t('Metraj / keşif özeti')),
      h('p', { class: 'muted' }, tn('{n} pano ({names}) ve çizimdeki bloklar', C.project.list.length, { names: C.project.list.map((p) => p.name).join(', ') })),
      h('div', { style: 'overflow:auto;max-height:55vh' }, h('table', { class: 'count-table' }, h('thead', {}, h('tr', {}, ...[t('Kalem'), t('Miktar'), t('Birim'), t('Not')].map((x) => h('th', {}, x)))), body)),
      ...b.notes.map((n) => h('p', { class: 'note' }, n)),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => C.saveBlob('metraj.csv', boqCsv(b), 'text/csv', [{ name: 'CSV', extensions: ['csv'] }]) }, 'CSV (Excel)'),
        ...[['Excel', 'xlsx'], ['PDF', 'pdf'], ['Word', 'docx']].map(([l, k]) => h('button', { class: 'btn', type: 'button', onclick: () => saveBoq(b, k) }, l)),
        h('button', { class: 'btn', type: 'button', title: t('Poz, birim fiyat, fire payı — canlı maliyet sekmesi (MALIYET)'), onclick: () => { resolve(null); close(); editor.run('boqcost'); } }, t('Maliyet…')),
        h('span', { style: 'flex:1' }),
        h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('Kapat')),
        h('button', { class: 'btn primary', type: 'button', onclick: () => { resolve(true); close(); if (!doc.items.size && !app.fileName) C.newDrawing(); place('boq'); } }, t('Çizime tablo olarak yerleştir'))));
  }).then(() => dlg.classList.remove('wide'));
}

/** Pano projesini boşaltır; çizim açıksa tek geri alma adımıdır */
const resetProject = () => replaceProject({ project: () => C.project, setProject: (p) => C.setProject(p), doc: H().modelDoc, next: { list: [newPanel()], cur: 0 }, label: t('Projeyi sıfırla') });

export function panelDialog({ focusPick = false } = {}) {
  const pn = C.current;
  // eski projeler: yeni alanların varsayılanları (devre türüne göre %e sınırları, ana KAK tipi)
  for (const [k, v] of Object.entries(VD_DEFAULTS)) if (pn[k] === undefined) pn[k] = v;
  if (!pn.mainRcdType) pn.mainRcdType = 'A';
  const dlg = $('#dlg');
  dlg.classList.add('wide');
  // kapanan her alan düzenlemesi bir geri alma adımıdır; düğmeler kendi adımını yazar
  const edits = fieldEdits({ project: () => C.project, doc: H().modelDoc || null, list: () => C.project.list.filter((p) => p === pn || p.parent === pn.name) /* tali pano çıkışının şalteri bu panodadır */, save: () => C.save() }), flush = () => edits.commit((name) => t('Pano düzenlendi: {name}', { name }));
  openDlg((f, resolve, close) => {
    f.addEventListener('change', flush);
    f.addEventListener('click', (e) => { if (e.target.closest?.('button')) edits.mark(); });
    const sumBox = h('div', { class: 'result', style: 'margin-top:8px' });
    const body = h('tbody');
    // çizim tarafı pencere açıkken değişmez: bir kez (ve pano adları değişince) okunur, her tuşta yalnız cetvelle karşılaştırılır
    let snap = null, snapKey = '';
    const drift = () => {
      if (!H().modelDoc) return []; // çizim yok: cetvel bağımsızdır
      const list = C.project.list, key = JSON.stringify(list.map((p) => p.name));
      if (!snap || snapKey !== key) { snap = drawingCircuits(doc, list); snapKey = key; }
      return driftFor(scheduleDrift(doc, list, { unitM: unitToMeter(doc.units), snap }), list, pn);
    };
    // armatürü değişmiş devreler: sembol gücü (GUC) ve bu panonun P değeri tek geri alma adımında
    const lumFix = (dr) => {
      const ids = dr.filter((d) => d.lum && d.pano === pn.name).flatMap((d) => d.lum.ids);
      return ids.length ? h('button', { class: 'btn small', type: 'button', 'data-lum': ids.length, title: t('Sembollerin gücünü atanmış armatürün gücüne getirir, devrenin P değerini yeniler; elle yazılmış P değişmez'), onclick: () => { const m = fixLumPower(H().modelDoc, ids); snap = null; rows(); toast(m); } }, t(LUM_BUTTON)) : '';
    };
    let labs = null, labsKey = '';
    const labelDiff = () => {
      if (!H().modelDoc) return [];
      const list = C.project.list, key = JSON.stringify(list.map((p) => p.name));
      if (!labs || labsKey !== key) { labs = cableLabels(doc, list); labsKey = key; }
      return labelDrift(doc, list, labs).filter((d) => d.pano === pn.name);
    };
    const num = (obj, k, w = 60, step = 'any', def = null) => h('input', { type: 'number', step, max: boxMax(k), placeholder: def == null ? null : fmtNum(def), title: def == null ? null : t('Boş bırakılırsa {v} kullanılır', { v: fmtNum(def) }), value: String(obj[k] ?? ''), style: `width:${w}px`, oninput: (e) => { obj[k] = e.target.value === '' ? '' : +e.target.value; if (k === 'P' && obj._gucEksik != null) obj._gucEksik = -1; if (pn.circuits.includes(obj)) markHand(obj, k); refresh(); } }); // -1: P elle yazıldı (electrical.js markPowerGap)
    const txt = (obj, k, w = 120) => h('input', { value: obj[k] ?? '', style: `width:${w}px`, oninput: (e) => { obj[k] = e.target.value; refresh(); } });
    /** Çizimden okunamayan alan (CIZIMDENPANO): seçim kutusu varsayılanı değil '?' gösterir */
    const unread = (s, obj, k) => { if (lacks(obj, k)) s.prepend(h('option', { value: '', selected: true, disabled: true, title: t('Çizimde bulunamadı: siz girene kadar kontrol edilemez') }, '?')); return s; };
    const selc = (obj, k, opts, w = 58, def = opts[0]) => { const s = h('select', { style: `width:${w}px`, onchange: (e) => { obj[k] = e.target.value; refresh(); } }); for (const o of opts) s.append(h('option', { value: o, selected: String(obj[k] || def) === o }, o)); unread(s, obj, k); return s; }; // def: alan boşken hesabın kullandığı değer
    const cableFromS = (c) => { c.cable = cableName(c); };
    /** Kablo (ya da yüklü damar sayısı) değişince silinen Iz′ söylenir (cabletext.js forgetCable) */
    const izKeep = (obj, fn) => { const iz = +obj.Iz; fn(); if (iz > 0 && !(+obj.Iz > 0)) toast(t('Elle girilen Iz′ = {iz} A önceki kabloya aitti, silindi. Al iletkende ve tabloda olmayan kabloda yeni değeri girin.', { iz: fmtNum(iz) }), true); };
    /** Döşeme şekli değişti: elle girilen düzeltilmiş Iz′ eski döşemenindir; ürün değişmediği için silinmez, söylenir */
    const izStays = (list) => { const l = list.filter((c) => +c.Iz > 0); if (l.length) toast(t('Elle girilen Iz′ döşeme şekliyle değişmez: {list}. Yeni döşemenin değerini girin ya da alanı boşaltın.', { list: l.map((c) => `${rowKey(c, pn.circuits.indexOf(c))} (${fmtNum(+c.Iz)} A)`).join(', ') }), true); };
    /** Kablo adı: yazarken yalnız metin; bitince kesit / PE / paralel sayısı / malzeme addan alınır */
    const cableIn = (obj, w, after) => { let old = obj.cable; return h('input', { value: obj.cable ?? '', style: `width:${w}px`, title: t('Kesit, koruma iletkeni, paralel sayısı ve malzeme bu addan hesaba alınır (ör. NYY 3x95+50, 2x(5x120), NAYY 4x150)'), onfocus: () => { old = obj.cable; }, oninput: (e) => { obj.cable = e.target.value; }, onchange: () => { izKeep(obj, () => applyCableText(obj, old)); if (obj.cable !== old && cableUnread(obj)) toast(t('Kablo adı anlaşılmadı: {ad}. Kesit, koruma iletkeni ve paralel sayısı bu addan alınmadı; hesap S = {s} mm² ile sürüyor.', { ad: obj.cable, s: +obj.S > 0 ? fmtNum(+obj.S) : '—' }), true); old = obj.cable; refresh(); after(); } }); };
    /** Enerji sınıfı (k: ecl | mainEcl); bilinmiyorsa boş kalır, program seçmez */
    const eclSel = (obj, k, w = 42) => { const s = h('select', { style: `width:${w}px`, 'data-k': k, title: t('Otomatik sigortanın üzerindeki küçük karenin içindeki sayı (EN 60898-1: 1, 2 ya da 3). Yazmıyorsa boş bırakın'), onchange: (e) => { if (e.target.value) obj[k] = +e.target.value; else delete obj[k]; refresh(); } }); for (const v of ['', '1', '2', '3']) s.append(h('option', { value: v, selected: String(obj[k] || '') === v }, v || '—')); return s; };
    /** Üreticinin I²t değeri (k: i2t | mainI2t); In otomatikken yazılmaz: değer tek bir şalterindir */
    const i2tIn = (obj, k, inKey) => h('input', { value: obj[k] ? String(obj[k]) : '', placeholder: 'A²s', style: 'width:66px', 'data-k': k, title: t('Üreticinin verdiği geçirilen I²t değeri, panodaki en büyük Ik için (A²s). "35 kA²s" biçiminde de yazılabilir'), onchange: (e) => {
      const q = parseI2t(e.target.value), msg = q.err === 'unit' ? t('I²t birimi belli değil: "35 kA²s" ya da "35000 A²s" biçiminde yazın') : q.err ? t('I²t değeri anlaşılmadı: "35 kA²s" ya da "35000 A²s" biçiminde yazın') : q.v && !(+obj[inKey] > 0) ? t('I²t tek bir şalterin değeridir: önce "In A" alanında anma akımını seçin') : '';
      if (msg) toast(msg, true); else if (q.v) obj[k] = q.v; else delete obj[k];
      e.target.value = obj[k] ? String(obj[k]) : ''; refresh();
    } });
    /** Şalter (In, eğri, tip) değişince elle girilen I²t eskisinindir: silinir ve söylenir */
    const i2tDrop = (obj, k, el) => { if (!(+obj[k] > 0)) return; toast(t('Elle girilen I²t = {v} A²s önceki şaltere aitti, silindi. Yeni şalterin değerini girin.', { v: fmtNum(+obj[k]) }), true); delete obj[k]; el.value = ''; refresh(); };
    const i2tBound = (obj, k, el, ...src) => { for (const s of src) s.addEventListener('change', () => i2tDrop(obj, k, el)); };
    const cells = [], track = circuitTracker(() => C.project, pn, () => H().modelDoc, () => C.save()); // devre no değişince / devre silinince numaraya bağlı ayarlar
    const keep = keepFocus(f, 'input,select'), rows = () => keep(() => { buildRows(); refresh(); }); // satırlar ve sonuçlar yenilenir, klavye odağı aynı alanda kalır
    function buildRows() {
      body.replaceChildren();
      cells.length = 0;
      pn.circuits.forEach((c, i) => {
        const sIn = h('select', { style: 'width:70px', onchange: (e) => { izKeep(c, () => { setSection(c, +e.target.value); cableFromS(c); applyCableText(c); }); rows(); } });
        const extra = (sl, v) => { if (+v > 0 && ![...sl.options].some((o) => +o.value === +v)) sl.append(h('option', { value: String(v), selected: true }, fmtNum(+v))); }; // listede olmayan değer gizlenmez
        for (const s of [1.5, 2.5, 4, 6, 10, 16, 25, 35, 50, 70, 95, 120, 150, 185, 240]) sIn.append(h('option', { value: String(s), selected: +c.S === s }, fmtNum(s)));
        extra(sIn, c.S);
        const inSel = h('select', { style: 'width:84px', onchange: (e) => { c.In = +e.target.value; refresh(); } }, h('option', { value: '0', selected: !c.In }, t('oto')));
        for (const r of [6, 10, 13, 16, 20, 25, 32, 40, 50, 63, 80, 100, 125]) inSel.append(h('option', { value: String(r), selected: +c.In === r }, String(r)));
        extra(inSel, c.In); unread(inSel, c, 'In');
        const Icell = h('td', { class: 'n' }), eCell = h('td', { class: 'n' }), cumCell = h('td', { class: 'n' }), zCell = h('td', { class: 'n' }), lCell = h('td', { class: 'n' }), sCell = h('td', { class: 'n' });
        const mSel = h('select', { style: 'width:52px', title: t('Döşeme şekli (boş: pano varsayılanı)'), onchange: (e) => { c.method = e.target.value; izStays([c]); refresh(); } }, h('option', { value: '', selected: !c.method }, '—'));
        const kSel = h('select', { style: 'width:86px', title: t('Devre türü: %e sınırını belirler; motorda P mil gücüdür (Pel = P/η). Boş: açıklamadan tahmin'), onchange: (e) => { c.kind = e.target.value; rows(); } }, h('option', { value: '', selected: !c.kind }, lacks(c, 'kind') && !kindFromText(c.desc) ? '?' : t('oto')));
        for (const [k, v] of Object.entries(KINDS)) kSel.append(h('option', { value: k, selected: c.kind === k }, v));
        const isMotor = kindOf(c) === 'motor';
        const etaIn = h('input', { type: 'number', step: '0.01', min: '0.3', max: '1', value: c.eta ? String(c.eta) : '', placeholder: !isMotor ? '—' : lacks(c, 'eta') ? '?' : fmtNum(0.85), disabled: !isMotor, title: t('Motor verimi η (etiket / IE sınıfı). Boş: 0,85 kabul'), style: 'width:56px', oninput: (e) => { c.eta = e.target.value === '' ? '' : +e.target.value; refresh(); } });
        const kstIn = h('input', { type: 'number', step: '0.5', min: '1', value: c.kst ? String(c.kst) : '', placeholder: !isMotor ? '—' : lacks(c, 'kst') ? '?' : '7', disabled: !isMotor, title: t('Kalkış akımı oranı Ist/In (doğrudan yol verme). Boş: 7 kabul; yumuşak yolvericide ~3, sürücüde ~1,5'), style: 'width:38px', oninput: (e) => { c.kst = e.target.value === '' ? '' : +e.target.value; refresh(); } });
        const idnSel = h('select', { style: 'width:52px', disabled: !c.rcd, title: t('KAK anma kaçak akımı IΔn (mA)'), onchange: (e) => { c.rcdIdn = +e.target.value; refresh(); } });
        for (const v of [10, 30, 100, 300, 500]) idnSel.append(h('option', { value: String(v), selected: (+c.rcdIdn || 30) === v }, String(v)));
        unread(idnSel, c, 'rcdIdn');
        const typSel = h('select', { style: 'width:44px', disabled: !c.rcd, title: t('KAK tipi (IEC 61008/61009/62423): AC sinüs; A + darbeli DC (elektronik yük, priz); F + karışık frekans (tek faz sürücü); B + düz DC (3F sürücü, EV, PV)'), onchange: (e) => { c.rcdType = e.target.value; refresh(); } });
        for (const v of RCD_TYPES) typSel.append(h('option', { value: v, selected: (c.rcdType || 'A') === v }, v));
        unread(typSel, c, 'rcdType');
        const rcdBox = h('input', { type: 'checkbox', checked: !!c.rcd, onchange: (e) => { c.rcd = e.target.checked; if (c.rcd) { c.rcdIdn = +c.rcdIdn || 30; c.rcdType = c.rcdType || 'A'; } rows(); } });
        if (lacks(c, 'rcd')) { rcdBox.indeterminate = true; rcdBox.title = t('Çizimde bulunamadı: siz girene kadar kontrol edilemez'); }
        const ltSel = h('select', { style: 'width:96px', 'data-k': 'loadType', title: t('KAK tipi denetiminde kullanılan yük türü. oto: açıklamadan tahmin edilir. Üretici belgesi başka tip KAK’a izin veriyorsa gerçek türü seçin; frekans çevirici seçimi kalkış akımı hesabını da değiştirir'), onchange: (e) => { if (e.target.value) c.loadType = e.target.value; else delete c.loadType; refresh(); } }, h('option', { value: '', selected: !LOAD_TYPES[c.loadType] }, t('oto')));
        for (const [k, v] of Object.entries(LOAD_TYPES)) ltSel.append(h('option', { value: k, selected: c.loadType === k }, v));
        const dc6 = h('label', { class: 'chk', style: 'margin:0', title: t('Araç şarjında: cihazda 6 mA DC algılama var (RDC-DD); A tipi KAK yeterli sayılır. Cihaz belgesiyle doğrulayın') }, h('input', { type: 'checkbox', 'data-k': 'rcd6dc', checked: !!c.rcd6dc, onchange: (e) => { if (e.target.checked) c.rcd6dc = true; else delete c.rcd6dc; refresh(); } }), t('6 mA DC'));
        for (const m of Object.keys(METHODS)) mSel.append(h('option', { value: m, selected: c.method === m, title: METHODS[m] }, m));
        const iiIn = num(c, 'Ii', 50, '1'); iiIn.style.display = 'none'; iiIn.placeholder = 'Ii A'; iiIn.title = t('Kompakt şalterin (IEC 60947-2, 125 A üstü) ani açma ayarı Ii (A), ±%20 tolerans; boş: 10·In kabul edilir');
        const curveSel = selc(c, 'curve', curveOpts(c.curve), 46), cls = eclSel(c, 'ecl'), letIn = i2tIn(c, 'i2t', 'In'), icnIn = num(c, 'Icn', 44, '0.5');
        icnIn.placeholder = 'Icn'; icnIn.title = t('Şalterin kendi kesme kapasitesi Icn (kA); boş: panonun Icn değeri');
        i2tBound(c, 'i2t', letIn, inSel, curveSel);
        cells.push({ c, ltSel, dc6, iiIn, cls, icnIn, Icell, eCell, cumCell, inSel, zCell, lCell, sCell });
        body.append(h('tr', {},
          h('td', {}, (() => { const el = txt(c, 'no', 36); el.addEventListener('change', () => { track(); C.save(); }); return el; })()), h('td', {}, txt(c, 'desc', 150)), h('td', {}, kSel), h('td', {}, (() => { const s = selc(c, 'phase', ['L1', 'L2', 'L3', '3F']); const was = c.phase === '3F'; s.addEventListener('change', () => { izKeep(c, () => { cableFromS(c); if (was !== (c.phase === '3F')) delete c.Iz; }); rows(); }); return s; })()),
          h('td', {}, num(c, 'P', 62)), h('td', { style: 'white-space:nowrap' }, etaIn, kstIn), h('td', {}, num(c, 'cos', 52, '0.01')), h('td', {}, num(c, 'L', 56)),
<<<<<<< HEAD
          h('td', {}, sIn), h('td', {}, cableIn(c, 110, rowsAgain)), h('td', { style: 'white-space:nowrap' }, curveSel, iiIn), h('td', {}, inSel), h('td', { style: 'white-space:nowrap' }, cls, letIn, icnIn),
          h('td', { style: 'white-space:nowrap' }, h('input', { type: 'checkbox', checked: !!c.rcd, onchange: (e) => { c.rcd = e.target.checked; if (c.rcd) { c.rcdIdn = +c.rcdIdn || 30; c.rcdType = c.rcdType || 'A'; } rows(); } }), idnSel, typSel),
=======
          h('td', {}, sIn), h('td', {}, cableIn(c, 110, rowsAgain)), h('td', { style: 'white-space:nowrap' }, selc(c, 'curve', curveOpts(c.curve), 46), iiIn), h('td', {}, inSel),
          h('td', { style: 'white-space:nowrap' }, rcdBox, idnSel, typSel),
>>>>>>> 689be25f5fe4939f9147eb11e9273cee0f7d07b8
          h('td', {}, ltSel, dc6),
          h('td', {}, mSel), h('td', {}, h('input', { type: 'number', step: 'any', value: c.Iz ? String(c.Iz) : '', placeholder: t('tablo'), title: t("Düzeltilmiş Iz' (A) — üretici tablosu, Al iletken veya 60 °C kauçuk (H05RN/H07RN) kablo için zorunlu. Boş: IEC tablosu"), style: 'width:54px', oninput: (e) => { c.Iz = e.target.value === '' ? '' : +e.target.value; refresh(); } })), Icell, eCell, cumCell, zCell, lCell, sCell,
          h('td', { style: 'white-space:nowrap' }, h('button', { class: 'btn small', type: 'button', title: t('Çizimden kablo güzergâhını seç: uzunluk L alanına yazılır, güzergâha etiket eklenir'), onclick: () => { resolve(null); close(); C.pickRoute(i); } }, '⌖'),
            h('button', { class: 'btn small danger', type: 'button', title: t('Sil'), onclick: () => { const D = H().modelDoc || null, no = c.no; removeCircuit({ project: () => C.project, doc: D, pn, c, track, save: () => C.save() }); rows(); if (D) toast(t('Devre {no} silindi. Geri almak için pencereyi kapatıp Ctrl+Z tuşlarına basın.', { no })); } }, '×'))));
      });
    }
    function rowsAgain() { rows(); }
    function refresh() {
      try { draw(); isolateLtr(sumBox); } catch (err) { // eski sonuç geçerliymiş gibi ekranda kalmaz
        console.error(err);
        for (const c of cells) for (const k of ['Icell', 'eCell', 'cumCell', 'zCell', 'lCell', 'sCell']) c[k].replaceChildren('—');
        sumBox.replaceChildren(h('div', { class: 'bad' }, t('Pano hesabı yapılamadı: {msg}', { msg: err.message })));
      }
      ruleNote.textContent = `Zs = Ze + √(R² + X²), R = c·L/(k·S) + c·L/(k·S_PE), X = 2·x′·L; ${t('c: PVC ~70 °C {a}, XLPE/EPR 90 °C {b}', { a: fmtNum(1.2), b: fmtNum(1.28) })}. ${loopRules([lastSys], t, fmt(CMIN, 2))}`; isolateLtr(ruleNote);
      C.save();
    }
    let lastSys = '';
    /** TT'de kesme koşulu RA·IΔn ≤ 50 V: Ze değil RA istenir; Ze yalnız KAK'sız devre için gerekir */
    function ttNote(r) {
      const no = (k) => r.rows.filter((x) => x.loopMiss === k).map((x) => rowKey(x)), ze = no('Ze');
      const ra = !(+pn.Ra > 0) && (no('RA').length || !r.rows.length);
      return ra || ze.length ? h('div', { class: 'bad' }, ra ? h('div', {}, loopMissText('RA', t)) : '', ze.length ? h('div', {}, t('TT: KAK olmayan devrelerde ({list}) otomatik kesme kontrol edilemedi — devreye KAK ekleyin ya da ölçülen Ze değerini girin', { list: ze.join(', ') })) : '') : '';
    }
    /** Kesitleri büyütür; cetvel ve plandaki linye etiketleri BOYUTLANDIR gibi tek geri alma adımında değişir */
    function sizeAll() {
      const list = C.project.list, take = () => structuredClone(list.map((p) => ({ circuits: p.circuits, feeder: p.feeder || {} })));
      const into = (o, to) => { for (const k of Object.keys(o)) if (!(k in to)) delete o[k]; Object.assign(o, structuredClone(to)); };
      const put = (L, to) => L.forEach((p, i) => { p.circuits.forEach((c, k) => into(c, to[i].circuits[k])); into(p.feeder ||= {}, to[i].feeder); });
      const before = take(), ch = sizeCircuits(pn);
      if (!ch.length || !H().modelDoc) return { ch, note: '' };
      const after = take();
      put(list, before); // motor projeyi yerinde değiştirir: değişiklik geri alma adımının içinde yeniden uygulanır
      const { labels } = commitCables({ project: () => C.project, saveProject: () => C.save() }, doc, t('Kablo boyutlandırması'), (L) => put(L, after));
      labs = null;
      return { ch, note: labelReport(doc, labels) };
    }
    /** Kesit değişmediyse: "yeterli" yalnız her devrede Iz′ ve %e denetlenip sağlanıyorsa yazılır */
    function sizeNote() {
      const r = C.projectResult(pn), L = r.rows.filter((x) => !x.virtual && !x.spare);
      if (!L.length) return t('Panoda devre yok: denetim yapılmadı');
      const no = L.filter((x) => !(x.okIz === true && x.pct != null && (x.pctMax ?? x.pct) <= x.lim + 1e-9)).map((x) => rowKey(x));
      // kesiti Iz′ ve kendi %e'sine yeten devre Σ%e, otomatik kesme gibi başka bir koşulu sağlamayabilir
      const other = L.filter((x) => !no.includes(rowKey(x)) && rowStatus(pn, x) !== 'ok').map((x) => rowKey(x));
      const said = [no.length ? t('Kesit değiştirilmedi — kesiti yetersiz kalan ya da kontrol edilemeyen devreler: {list}', { list: no.join(', ') }) : '',
        other.length ? t('Kesit değiştirilmedi — başka bir koşulu (Σ%e, otomatik kesme …) sağlanmayan ya da kontrol edilemeyen devreler: {list}', { list: other.join(', ') }) : ''].filter(Boolean).join('. ');
      return said || (panelStatus(pn, r).status !== 'ok' ? t('Kesit değiştirilmedi — devre kesitleri yeterli, panonun sağlanmayan ya da kontrol edilemeyen koşulları özet bölümünde yazıyor') : drift().length ? t('Kesit değiştirilmedi — cetvel çizimle uyumlu değil, önce "{button}" düğmesine basın', { button: t('Çizimden güncelle') }) : t('Tüm kesitler yeterli'));
    }
    /** Boş bırakılan alanlarda hesabın kullandığı varsayılanlar */
    function defaultsNote() {
      const L = [['x', 'x′', X_DEFAULT, ' Ω/km'], ['limitLight', `%e ${t('Aydınlatma')}`, VD_DEFAULTS.limitLight], ['limitSocket', `%e ${t('Priz')}`, VD_DEFAULTS.limitSocket], ['limitMotor', `%e ${t('Motor')}`, VD_DEFAULTS.limitMotor], ['limit', `%e ${t('Diğer güç / ısıtma')}`, VD_DEFAULTS.limit]].filter(([k]) => !given(pn[k]));
      return L.length ? h('div', { style: 'color:var(--warn)' }, t('Boş alanlarda varsayılan değer kullanıldı: {list}', { list: L.map(([, n, v, u = '']) => `${n} = ${fmtNum(v)}${u}`).join('; ') })) : '';
    }
    const ruleNote = h('p', { class: 'note' });
    function draw() {
      const r = C.projectResult(pn); lastSys = r.sys || '';
      r.rows.forEach((row, i) => {
        const c = cells[i]; if (!c) return;
        c.Icell.textContent = row.I == null || (rowDataProblem({ pn, row }) && !(row.I > 0 && !row.InUsed)) ? '—' : fmt(row.I, 1);
        c.Icell.title = row.eta ? `Pel = P/η = ${fmt(row.P, 2)}/${fmt(row.eta, 2)}${row.etaAssumed ? ' ' + t('(kabul)') : ''} = ${fmt(row.Pel, 2)} kW${row.motor?.ok != null ? t('; Ist ≈ {Ist} A, ani açmama {noTrip} A {cmp} 1,2·Ist', { Ist: fmt(row.motor.Ist, 0), noTrip: fmt(row.motor.noTrip, 0), cmp: row.motor.ok ? '≥' : '<' }) : ''}` : '';
        c.Icell.style.color = row.motor?.ok === false ? 'var(--danger)' : '';
        c.eCell.replaceChildren(row.pct == null ? h('span', { style: UNK, title: t('Kontrol edilemedi') }, '—') : h('span', { class: !(row.lim > 0) ? '' : (row.pctMax ?? row.pct) <= row.lim + 1e-9 ? 'ok' : 'bad', title: t('Sınır %{lim} ({kind})', { lim: fmt(row.lim, 1), kind: row.virtual ? t('besleme') : KINDS[row.kind] }) + (row.pctMax ? `; ${row.pctPh}: %${fmt(row.pctMax, 2)}` : '') }, fmt(row.pctMax ?? row.pct, 2) + (row.pctMax ? ` ${row.pctPh}` : '')));
        const lt = loadTypeOf(row); // oto: hesabın kullandığı tür görünür
        c.ltSel.options[0].textContent = lt === 'general' || LOAD_TYPES[c.c.loadType] ? t('oto') : t('oto ({In})', { In: LOAD_TYPES[lt] });
        c.dc6.style.display = lt === 'ev' ? '' : 'none';
        c.iiIn.style.display = row.mccb ? '' : 'none';
        c.cls.style.display = (row.ownDev ? row.ownDev.parametric.model !== 'MCB-60898' : row.mccb) ? 'none' : ''; // enerji sınıfı yalnız otomatik sigortada vardır
        c.icnIn.disabled = row.icnRec > 0 && !row.icnTyped && !row.recIssue; // kaydın değeri kullanılır
        c.inSel.options[0].textContent = row.sug ? t('oto ({In})', { In: row.sug }) : t('oto');
        c.inSel.style.borderColor = row.warnIn ? 'var(--danger)' : '';
        c.cumCell.replaceChildren(row.cum == null ? '—' : h('span', { class: row.limT != null ? ((row.cumMax ?? row.cum) <= row.limT + 1e-9 ? 'ok' : 'bad') : '', title: t('Kaynaktan bu devrenin sonuna toplam gerilim düşümü: pano girişi %{cumFeed} + devre %{pct}{limit}', { cumFeed: fmt(r.cumFeed, 2), pct: fmt(row.pct, 2), limit: row.limT != null ? t(' (sınır %{limT})', { limT: fmt(row.limT, 1) }) : t(' (Σ sınırı yok: besleme şeklini seçin)') }) + (row.cumPhase ? `; ${row.cumPhase}: %${fmt(row.cumMax, 2)}` : '') }, fmt(row.cumMax ?? row.cum, 2) + (row.cumPhase ? ` ${row.cumPhase}` : '')));
        c.zCell.replaceChildren(row.IzC == null ? h('span', { class: row.needIz ? 'bad' : '', title: row.needIzWhy ? t('{needIzWhy}: Iz alanını elle girin', { needIzWhy: row.needIzWhy }) : t('Iz alanını elle girin') }, row.needIz ? t('elle girin') : '—') : h('span', { class: row.okIz ? 'ok' : row.okIz === false ? 'bad' : '', style: row.okIz == null ? UNK : '', title: `${row.busway ? `In ${fmt(row.Iz, 1)} A × kT·kH·kM ${fmt(row.kt, 3)} (${cableShown(row, t)})` : `Iz ${fmt(row.Iz, 1)} A × kθ ${fmt(row.kt, 2)} × kg ${fmt(row.kg, 2)} (${row.ins}, ${row.method})`}${row.okIz || (row.busway && row.okIz != null) ? '' : row.okIz == null ? ' — ' + t('Kontrol edilemedi') : t(' — In ≤ Iz\' için en az {Sin} mm²', { Sin: row.Sin ?? '?' })}` }, fmt(row.IzC, 1) + (row.okIz == null ? ' ?' : '')));
        c.sCell.replaceChildren(row.sel ? h('button', { class: 'btn small', type: 'button', style: `color:${row.sel.level === 'tam' ? 'var(--ok,#3fb950)' : row.sel.level === 'yok' ? 'var(--danger,#f85149)' : 'var(--warn)'}`, title: t('Ana şalter {dev}{main} A ile: {level}{overlap} — tıklayın: zaman–akım grafiği', { dev: isMccbMain(pn, r.main) ? 'MCCB ' : (pn.mainCurve || MAIN_CURVE), main: r.main, level: levelText(row.sel), overlap: row.sel.overload || row.sel.first ? '' : t('; aşırı yük bantları örtüşüyor') }), onclick: () => { resolve(null); close(); setTimeout(() => tccDialog(pn, r, row), 0); } }, row.sel.level === 'tam' ? (row.sel.confirm ? '✓*' : '✓') : row.sel.level === 'yok' ? '✗' : row.sel.reason === 'Ik' ? '?' : '~') : '—');
        c.lCell.replaceChildren(row.loop?.tt ? h('span', { class: row.loop.ok ? 'ok' : 'bad', title: `TT: RA·IΔn = ${fmt(row.loop.Ra, 1)} Ω × ${fmt(row.loop.IdN / 1000, 3)} A = ${fmt(row.loop.V, 1)} V ${row.loop.ok ? '≤' : '>'} 50 V` }, 'TT K') : row.loop ? h('span', { class: row.loop.ok ? 'ok' : row.loop.viaRcd ? '' : 'bad', style: row.loop.viaRcd ? 'color:var(--warn)' : '', title: row.ownDev ? ownLoopText(row, fmt, t) + (row.loop.viaRcd ? ` — ${t('{rcd} KAK ile sağlanır (yalnız TN-S)', { rcd: rcdLabel(row) })}` : '') : row.mccb ? mccbLoopTitle(row) : t('Zs = {Zs} Ω, Ia = {Ia} A, I"k1min = {Ikmin} A, en büyük boy (MCB) {Lmax} m{rcd}', { Zs: fmt(row.loop.Zs, 3), Ia: fmt(row.loop.Ia, 0), Ikmin: fmt(row.loop.Ikmin, 0), Lmax: fmt(row.loop.Lmax, 0), rcd: row.loop.viaRcd ? t(' — MCB yetmez; {rcd} KAK ile sağlanır (yalnız TN-S)', { rcd: rcdLabel(row) }) : '' }) + (row.loop.c > 1.2 ? `, c = ${fmt(row.loop.c, 2)}` : '') }, fmt(row.loop.Zs, 2) + (row.loop.viaRcd ? ' K' : '')) : h('span', { style: UNK, title: row.loopMiss ? t('Otomatik kesme kontrol edilemedi: {list}', { list: loopMissText(row.loopMiss, t, row.altMiss) }) : '' }, row.loopMiss ? '?' : '—'));
      });
      const names = C.project.list.map((p) => p.name), dup = [...new Set(names.filter((n, i) => names.indexOf(n) !== i))];
      sumBox.replaceChildren(
        dup.length ? h('div', { class: 'bad' }, t('Aynı adlı birden çok pano: {list}. Her panoya farklı bir ad verin.', { list: dup.join(', ') })) : '',
        h('div', {}, t('Kurulu güç {Pk} kW × {demand} = talep {Pt} kW   cos φ(ort) {cos}   Talep akımı {It} A   En yüklü faz {Imax} A   → Ana şalter ≥ 3x{main} A', { Pk: fmt(r.Pk, 2), demand: r.demand ? t('talep katsayısı {k} ({profileName} — TALEP)', { k: fmt(r.demand.k, 3), profileName: r.demand.profileName }) : `ks ${fmt(r.ks, 2)}`, Pt: fmt(r.Pt, 2), cos: cosAvg(r, fmt), It: lowI(r, fmt(r.It, 1)), Imax: lowI(r, fmt(r.Imax, 1)), main: mainAmp(r, fmt) ?? '?' })),
        h('div', {}, t('Faz yükleri: L1 {L1} · L2 {L2} · L3 {L3} kW   Dengesizlik ', { L1: fmt(r.phases.L1, 2), L2: fmt(r.phases.L2, 2), L3: fmt(r.phases.L3, 2) }), h('span', { class: r.unbalance <= 20 ? 'ok' : 'bad' }, pctUi(fmt(r.unbalance, 1)))),
<<<<<<< HEAD
        h('div', {}, ...valueGroup(h, t('Besleme {cable} L={L} m: %e = ', { cable: cableShown(pn.feeder, t) || '', L: fmt(pn.feeder.L, 1) }), h('span', { class: r.cumUnk ? '' : r.feed.pctMax <= (r.feedLim ?? (given(pn.limit) ? +pn.limit : VD_DEFAULTS.limit)) + 1e-9 ? 'ok' : 'bad', style: r.cumUnk ? UNK : '' }, (r.cumUnk ? '?' : fmt(r.feed.pct, 2)) + (!r.cumUnk && r.feed.pctMax > r.feed.pct + 0.005 ? t(' (en yüklü fazda {v})', { v: fmt(r.feed.pctMax, 2) }) : ''))), ...valueGroup(h, t('   (sınır %{limit})   Iz\' = ', { limit: fmt(given(pn.limit) ? pn.limit : VD_DEFAULTS.limit, 1) }),
          r.feedAmp?.IzC == null ? t('— (elle doğrulayın)') : h('span', { class: r.feedAmp.okIz ? 'ok' : r.feedAmp.okIz === false ? 'bad' : '', style: r.feedAmp.okIz == null ? UNK : '' }, `${fmt(r.feedAmp.IzC, 1)} A ${r.feedAmp.okIz ? '≥' : r.feedAmp.okIz === false ? '<' : '?'} ${r.mainIr ? `Ir = ${fmt(r.mainIr, 1)}` : r.main ?? '?'} A`))),
        (() => { const v = r.rows.filter((x) => x.virtual); return v.length ? h('div', {}, t('Tali pano çıkışları: '), ...v.flatMap((x) => [rowStatus(pn, x)].map((st) => h('span', { class: st === 'bad' ? 'bad' : st === 'ok' ? 'ok' : '', title: rowStatusText(st), style: `margin-right:10px;${st === 'unchecked' ? UNK : ''}` }, `${x.no.slice(1)} ${fmt(x.P, 2)} kW, I=${x.I == null ? '—' : fmt(Math.max(x.I, x.Imax || 0), 1)} A, ${rowDeviceText(x, 'B', fmtNum)} A, ${cableShown(x, t) || ''}, %e ${x.pct == null ? '—' : rowPctText(x, (v) => fmt(v, 2))}${x.IzC != null ? `, Iz′ ${fmt(x.IzC, 1)} A` : ''}`)))) : ''; })(),
        r.mainSel ? h('div', {}, t('Seçicilik {mainSelUp} → ana şalter {dev}{main} A: ', { mainSelUp: r.mainSelUp, dev: isMccbMain(pn, r.main) ? 'MCCB ' : pn.mainCurve || MAIN_CURVE, main: r.main }), h('span', { class: r.mainSel.level === 'tam' ? 'ok' : r.mainSel.level === 'yok' ? 'bad' : '' }, levelText(r.mainSel))) : '',
=======
        h('div', {}, ...valueGroup(h, t('Besleme {cable} L={L} m: %e = ', { cable: pn.feeder.cable, L: fmt(pn.feeder.L, 1) }), h('span', { class: r.cumUnk ? '' : r.feed.pct <= (given(pn.limit) ? +pn.limit : VD_DEFAULTS.limit) ? 'ok' : 'bad', style: r.cumUnk ? UNK : '' }, (r.cumUnk ? '?' : fmt(r.feed.pct, 2)) + (!r.cumUnk && r.feed.pctMax > r.feed.pct + 0.005 ? t(' (en yüklü fazda {v})', { v: fmt(r.feed.pctMax, 2) }) : ''))), ...valueGroup(h, t('   (sınır %{limit})   Iz\' = ', { limit: fmt(given(pn.limit) ? pn.limit : VD_DEFAULTS.limit, 1) }),
          r.feedAmp?.IzC == null ? t('— (elle doğrulayın)') : h('span', { class: r.feedAmp.okIz ? 'ok' : r.feedAmp.okIz === false ? 'bad' : '', style: r.feedAmp.okIz == null ? UNK : '' }, `${fmt(r.feedAmp.IzC, 1)} A ${r.feedAmp.okIz ? '≥' : r.feedAmp.okIz === false ? '<' : '?'} ${mainAmp(r, fmt) ?? '?'} A`))),
        (() => { const v = r.rows.filter((x) => x.virtual); return v.length ? h('div', {}, t('Tali pano çıkışları: '), ...v.flatMap((x) => [rowStatus(pn, x)].map((st) => h('span', { class: st === 'bad' ? 'bad' : st === 'ok' ? 'ok' : '', title: rowStatusText(st), style: `margin-right:10px;${st === 'unchecked' ? UNK : ''}` }, `${x.no.slice(1)} ${fmt(x.P, 2)} kW, I=${x.I == null ? '—' : fmt(Math.max(x.I, x.Imax || 0), 1)} A, ${rowDeviceText(x, 'B', fmtNum)} A, ${x.cable}, %e ${x.pct == null ? '—' : fmt(x.pct, 2)}${x.IzC != null ? `, Iz′ ${fmt(x.IzC, 1)} A` : ''}`)))) : ''; })(),
        r.mainSel ? h('div', {}, t('Seçicilik {mainSelUp} → ana şalter {dev}{main} A: ', { mainSelUp: r.mainSelUp, dev: isMccbMain(pn, r.main) ? 'MCCB ' : mainCurveShown(pn), main: r.main }), h('span', { class: r.mainSel.level === 'tam' ? 'ok' : r.mainSel.level === 'yok' ? 'bad' : '' }, levelText(r.mainSel))) : '',
>>>>>>> 689be25f5fe4939f9147eb11e9273cee0f7d07b8
        r.warnMain ? h('div', { class: 'bad' }, r.warnMainBy === 'mode' ? mainModeText(r, fmt, t) : r.warnMainBy === 'circuit' ? mainCircuitText(r, fmt, t) : r.mainIr ? t('Ana şalter {main} A < talep akımı {I} A (en yüklü faz)', { main: mainAmp(r, fmt), I: fmt(Math.max(r.It || 0, r.Imax || 0), 1) }) : t('Ana şalter {main} A, talep akımından küçük. Ana şalterin "In A" değerini büyütün ya da boş bırakın (otomatik).', { main: r.main })) : '',
        mainModeNote(r, fmt, t) ? h('div', { 'data-mode': 'akim' }, mainModeNote(r, fmt, t)) : '',
        r.warnMainCb ? h('div', { style: 'color:var(--warn)' }, mainCbText(r, fmt, t)) : '',
        (() => { if (ik3In) ik3In.placeholder = r.ik3Auto ? fmt(r.Ik3, 2) : ''; return ''; })(),
        (() => { if (zeIn) zeIn.placeholder = r.zeDerived ? fmt(r.Ze, 3) : ''; return r.Ze != null ? h('div', {}, h('span', { dir: 'ltr' }, `Ze ${r.zeDerived ? (r.zeMode ? `(IEC 60909)${ik3ModeText({ ik3Mode: r.zeMode }, t)}` : r.zeFrom === 'IEC 60909' ? t('(IEC 60909 faz-PE döngüsünden, Dyn trafo Z(0)T = Z(1)T)') : t('(üst panodan türetildi)')) : t('(elle)')} = ${fmt(r.Ze, 3)} Ω`), '   ', h('span', { dir: 'ltr' }, `I"k1min = cmin·U0/${r.zeNet != null ? `${fmt(r.zeNet, 3)} Ω` : 'Ze'} = ${fmt(r.Ik1min / 1000, 3)} kA`)) : r.sys === 'TT' ? ttNote(r) : r.zeLack ? h('div', { class: 'bad', 'data-ze': 'besleme' }, t('Ze hesaplanamadı: otomatik kesme kontrolü yapılmıyor — {pano} panosunun besleme kablosunda eksik ya da geçersiz: {list}', { pano: r.zeLack.pano, list: zeLackText(r.zeLack, t) })) : h('div', { class: 'bad' }, t('Ze yok: otomatik kesme kontrolü yapılmıyor — Ze girin veya "Kaynak / trafo (IEC 60909)" verilerini tanımlayın')); })(),
        srcAssumeText(r, t) ? h('div', { style: 'color:var(--warn)', 'data-ze': 'kabul' }, srcAssumeText(r, t)) : '',
        r.zeNet != null ? h('div', { class: 'bad', 'data-ze': 'fark' }, zeMismatchText(pn, r, (v) => fmt(v, 4), t)) : '',
        defaultsNote(),
        h('div', {}, ...valueGroup(h, t('Kaynaktan pano girişine Σ%e = {cumFeed}{parent}   En kötü devre sonu Σ%e = ', { cumFeed: r.cumUnk ? '?' : fmt(r.cumFeed ?? r.feed.pct, 2), parent: pn.parent ? t(' (üst pano: {parent})', { parent: pn.parent }) : t(' (doğrudan kaynaktan beslenir)') }), (() => { const real = r.rows.filter((x) => !x.virtual); const m = Math.max(...real.map((x) => x.cumMax ?? x.cum ?? 0), 0); const bad = real.some((x) => x.limT != null && x.cumMax > x.limT + 1e-9), unk = !real.length || real.some((x) => !x.spare && (x.limT == null || x.cumMax == null)); return h('span', { class: bad ? 'bad' : unk ? '' : 'ok', style: unk && !bad ? UNK : '' }, real.some((x) => x.cum != null) ? fmt(m, 2) : '—'); })()), +pn.limitTotal > 0 ? t('  (Σ sınırı %{limitTotal})', { limitTotal: fmt(pn.limitTotal, 1) }) : SUPPLY[r.supply] ? t('  (Σ sınırı: {supply} — aydınlatma/priz %{light}, motor/diğer %{motor})', { supply: lowerFirst(SUPPLY[r.supply].label), light: fmt(SUPPLY[r.supply].aydinlatma, 1), motor: fmt(SUPPLY[r.supply].motor, 1) }) : t('  (Σ sınırı yok)')),
        r.rows.length && icnStatus(pn, r).ok == null ? (panelStatus(pn, r).level.some((q) => q.text === icnWhy(icnStatus(pn, r).why, t, r)) ? '' : h('div', { style: UNK }, icnWhy(icnStatus(pn, r).why, t, r))) : // aşağıdaki "Kontrol edilemeyen" listesindeyse bir kez yazılır
        r.rows.length && icnStatus(pn, r).low ? h('div', { class: 'bad' }, icnBadText(pn, r, fmt, t)) : r.Ik3 > 0 ? h('div', {}, t('Kesme kapasitesi: Ik3 {Ik3} kA{auto} ', { Ik3: fmt(r.Ik3, 2), auto: ik3ModeText(r, t) || r.IkNet ? ik3ModeText(r, t) || t(' (Ik3 ağ kısa devre hesabından, KISADEVRE)') : r.ik3Auto ? ' ' + t('(IEC 60909 zincirinden)') : '' }), h('span', { class: icnStatus(pn, r).ok ? 'ok' : 'bad' }, (icnStatus(pn, r).ok ? t('≤ Icn {Icn} kA UYGUN', { Icn: fmt(icnStatus(pn, r).icn, 1) }) : t('> Icn {Icn} kA — daha yüksek kesme kapasiteli cihaz veya kaskad (üretici tablosu) gerekir', { Icn: fmt(icnStatus(pn, r).icn ?? 0, 1) })) + icnDevText(pn, r, t)), r.IkMotor > 0 ? h('span', { class: icnStatus(pn, r).ok && icnStatus(pn, r).icn < r.Ik3 + r.IkMotor ? 'bad' : '' }, t(' — motor katkısı hariç (en çok +{v} kA; KISADEVRE)', { v: fmt(r.IkMotor, 2) })) : '') : '',
        (() => {
          const ps = panelStatus(pn, r), dr = drift(), ld = labelDiff();
          const all = r.rows.map((x) => ({ x, is: rowIssues(pn, x) }));
          const bad = all.filter((o) => o.is.some(isBadIssue)), unk = all.filter((o) => o.is.some((i) => i.unk)), warn = all.filter((o) => o.is.some((i) => i.warn && !i.unk));
          const lst = (arr, pick) => arr.map((o) => h('div', { style: 'padding-left:10px' }, `${o.x.virtual ? t('{no} beslemesi', { no: o.x.no.slice(1) }) : rowKey(o.x)}: ${o.is.filter(pick).map((i) => i.text).join('; ')}`));
          return h('div', {},
            dr.length ? h('div', { style: UNK, 'data-drift': dr.length }, driftHead(t, dr), ...driftLines(dr, t).map((s) => h('div', { style: 'padding-left:10px' }, s)), lumFix(dr)) : '',
            ld.length ? h('div', { style: 'color:var(--warn)', 'data-label-drift': ld.length }, `${labelTitle()}. ${labelFix()}:`, ...ld.map((d) => h('div', { style: 'padding-left:10px' }, labelText(d)))) : '',
            bad.length ? h('div', { class: 'bad' }, t('Uygun olmayan devreler:'), ...lst(bad, isBadIssue)) : '',
            unk.length || ps.level.length ? h('div', { style: UNK }, t('Kontrol edilemeyen ya da sağlanmayan koşullar:'), ...lst(unk, (i) => i.unk), ...ps.level.map((q) => h('div', { class: q.bad ? 'bad' : '', style: 'padding-left:10px' }, q.text))) : '',
            ps.status === 'empty' ? h('div', { style: UNK }, t('Panoda devre yok: denetim yapılmadı')) : ps.status === 'spare' ? h('div', { style: UNK }, t('Panoda yalnız yedek devre var: devre denetimi yapılmadı')) : ps.status !== 'ok' || dr.length ? '' : h('div', { class: 'ok' }, t('Tüm devreler: In ≥ Ib, In ≤ Iz′, devre türüne göre %e ve Σ%e sınırı, KAK ek koruma') + t(', otomatik kesme') + ` [${sysText(r, t)}]` + (r.rows.some((x) => x.motor) ? t(', motor kalkışı') : '') + (r.rows.some((x) => x.wst && x.wst.status !== 'ok') ? '' : t(', kablonun kısa devre dayanımı')) + t(' sağlanıyor')),
            ownDevText(r, fmt, t) ? h('div', { 'data-dev': 'kayit' }, ownDevText(r, fmt, t)) : '',
            recordNote(r, t) ? h('div', { style: 'color:var(--warn)', 'data-kayit': 'yok' }, recordNote(r, t)) : '',
            withstandNote(r, t) ? h('div', { style: UNK, 'data-wst': 'unk' }, withstandNote(r, t)) : '',
            loadFlowNote(r, t) ? h('div', { style: UNK, 'data-lf': 'unk' }, loadFlowNote(r, t)) : '',
            iiAssumedText(pn, r, fmt, t) ? h('div', { style: 'color:var(--warn)', 'data-ii': 'kabul' }, iiAssumedText(pn, r, fmt, t)) : '',
            warn.length ? h('div', { style: 'color:var(--warn)' }, t('Uyarılar:'), ...lst(warn, (i) => i.warn && !i.unk)) : '');
        })());
    }
    const pickText = (p) => (p.parent ? `${p.name} ← ${p.parent}` : p.name);
    const pick = h('select', { style: 'width:150px', title: t('Projedeki panolar'), onchange: (e) => { C.current = C.project.list[+e.target.value]; C.save(); resolve(null); close(); setTimeout(() => panelDialog({ focusPick: true }), 0); } },
      ...C.project.list.map((p, i) => h('option', { value: String(i), selected: p === pn }, pickText(p))));
    const pickShow = () => C.project.list.forEach((p, i) => { if (pick.options[i]) pick.options[i].textContent = pickText(p); }); // ad ya da üst pano değişince
    const parentSel = h('select', { style: 'width:100px', title: t('Bu panoyu besleyen üst pano (boş: doğrudan kaynak / trafo / sayaç)'), onchange: (e) => { pn.parent = e.target.value; supplySel.disabled = !!pn.parent; pickShow(); refresh(); } }, h('option', { value: '' }, t('— kaynak —')));
    const blocked = C.descendants(pn.name);
    for (const p of C.project.list) if (!blocked.has(p.name)) parentSel.append(h('option', { value: p.name, selected: pn.parent === p.name }, p.name));
    const nameIn = h('input', { value: pn.name, style: 'width:90px', onchange: (e) => {
      const nv = e.target.value.trim();
      if (!nv || C.project.list.some((p) => p !== pn && p.name === nv)) { toast(t('Pano adı boş bırakılamaz ve başka bir panonun adıyla aynı olamaz. Eski ad korundu.'), true); e.target.value = pn.name; return; }
      const q = renamePanel({ project: () => C.project, doc: H().modelDoc, pn, to: nv, save: () => C.save() }); edits.mark(); // adın kendi adımı var; tali panoların 'parent' değişikliği ikinci adım sayılmaz
      e.target.value = pn.name; pickShow(); refresh();
      const sema = q.schem ? t('SEMAURET ile şemayı yeniden üretin (kilitli sayfada elle düzeltin)') : '';
      if (q.nested) toast(t('Çizimde {n} sembol eski pano adıyla kaldı; DEVRE komutuyla yeniden atayın', { n: q.nested }), true);
      else if (q.changed) toast(t('Pano adı çizimde {n} nesnede güncellendi (sembol, güzergâh, etiket). Daha önce yerleştirilen tek hat, cetvel, kolon şeması ve ön görünüş eski adı taşır; SEMAGUNCELLE ile yerinde yenileyin.', { n: q.changed }) + (sema ? ` ${sema}.` : ''));
      else if (sema) toast(sema);
    } });
    let zeIn, ik3In;
    const supplySel = h('select', { style: 'width:150px', disabled: !!pn.parent, onchange: (e) => { pn.supply = e.target.value; refresh(); } }, h('option', { value: '', selected: !pn.supply }, t('— seçilmedi —')));
    for (const [k, v] of Object.entries(SUPPLY)) supplySel.append(h('option', { value: k, selected: pn.supply === k }, v.label));
    const projBar = h('div', { class: 'row', style: 'flex-wrap:wrap;gap:8px;margin-bottom:6px' },
      h('label', {}, t('Proje panoları'), pick),
      h('button', { class: 'btn small', type: 'button', title: t('Bu panodan beslenen yeni tali pano'), onclick: () => {
        let k = C.project.list.length + 1; while (C.project.list.some((p) => p.name === `TP-${k}`)) k++;
        const np = newPanel(); np.name = `TP-${k}`; np.parent = pn.name; np.feeder = { cable: 'NYY 5x10', L: '', S: 10, mat: 'Cu' };
        C.project.list.push(np); C.current = np; C.save(); resolve(null); close(); setTimeout(panelDialog, 0);
      } }, t('+ Tali pano')),
      h('button', { class: 'btn small danger', type: 'button', onclick: async () => {
        if (C.project.list.length < 2) { toast(t('Projede en az bir pano kalmalı'), true); return; }
        resolve(null); close();
        if (!(await C.confirm(t('Panoyu sil'), t('{name} silinsin mi? Tali panoları bunun üst panosuna bağlanır.', { name: pn.name }), t('Sil')))) { panelDialog(); return; }
        const left = [...doc.items.values()].filter((it) => it.e.type === 'INSERT' && getAttr(it.e, 'PANO') === pn.name).length;
        removePanel({ project: () => C.project, doc: H().modelDoc, pn, save: () => C.save(), current: (p) => { C.current = p; } });
        if (left) toast(t('Çizimde "{name}" panosuna bağlı {n} sembol kaldı: silin ya da DEVRE ile başka panoya atayın (TESISATDENETIM listeler)', { name: pn.name, n: left }), true);
        panelDialog();
      } }, t('Panoyu sil')),
      h('button', { class: 'btn small', type: 'button', title: t('Şebeke ve trafo verileri — IEC 60909 kısa devre zinciri'), onclick: () => { resolve(null); close(); setTimeout(sourceDialog, 0); } }, t('Kaynak / trafo (IEC 60909)')),
      h('label', {}, t('Üst pano'), parentSel),
      h('label', { title: t('IEC 60364-7-710 kuralları programda denetlenmez: tıbbi mekândaki devrelere "uygun" yazılmaz. Otomatik: pano adı ve devre açıklamasından') }, t('Tıbbi mekân'),
        (() => { const sl = h('select', { style: 'width:110px', onchange: (e) => { if (e.target.value) pn.med = e.target.value; else delete pn.med; refresh(); } }); for (const [v, l] of [['', t('oto')], ['no', t('tıbbi değil')], ...MED_GROUPS.map((g) => [g, t('grup {n}', { n: g })])]) sl.append(h('option', { value: v, selected: String(pn.med ?? '') === v }, l)); return sl; })()),
      h('label', { title: t('Tesisin beslenme şekli (kök panoda belirlenir, tali panolar devralır): kaynaktan toplam Σ%e sınırını belirler — sayaçtan: aydınlatma/priz %1,5, motor/diğer %3; kendi trafosunun AG çıkışından: aydınlatma/priz %6,5, motor/diğer %8 (Elektrik İç Tesisleri Yönetmeliği; proje şartnamesiyle doğrulayın)') }, t('Besleme'),
        supplySel),
      h('label', { title: t('Kaynaktan son devreye toplam gerilim düşümü sınırı — girilirse tüm devre türleri için besleme şeklinden gelen sınırların yerine kullanılır. Boş: besleme şekline göre') }, t('Σ%e sınırı (elle)'), num(pn, 'limitTotal', 50, '0.1')));
    // kablo adı ↔ S, S_PE, n, malzeme: alanlar yerinde tazelenir (pencere yeniden açılmaz)
    const feedN = num(pn.feeder, 'n', 40, '1'), feedPe = num(pn.feeder, 'Spe', 64), feedIz = num(pn.feeder, 'Iz', 54);
    let n0 = +pn.feeder.n || 1; // elle girilen Iz′ paralel kabloların toplamıdır
    feedN.addEventListener('change', () => { if (n0 === (+pn.feeder.n || 1)) return; izKeep(pn.feeder, () => { delete pn.feeder.Iz; }); feedShow(); });
    const feedShow = () => { n0 = +pn.feeder.n || 1; feedS.value = String(pn.feeder.S ?? ''); feedN.value = String(pn.feeder.n ?? ''); feedPe.value = String(pn.feeder.Spe ?? ''); feedCable.value = pn.feeder.cable ?? ''; feedIz.value = String(pn.feeder.Iz ?? ''); refresh(); };
    const feedS = h('input', { type: 'number', step: 'any', value: String(pn.feeder.S ?? ''), style: 'width:60px', onchange: (e) => {
      const S = +e.target.value; if (!(S > 0)) pn.feeder.S = e.target.value === '' ? '' : S;
      if (S > 0) izKeep(pn.feeder, () => { setSection(pn.feeder, S); pn.feeder.cable = withSection(pn.feeder.cable, { S, Spe: +pn.feeder.Spe || null, three: true }) || pn.feeder.cable; applyCableText(pn.feeder); });
      feedShow();
    } });
    const feedCable = cableIn(pn.feeder, 110, feedShow);
    const mEcl = eclSel(pn, 'mainEcl', 54), mLet = i2tIn(pn, 'mainI2t', 'mainIn'), mKind = selc(pn, 'mainKind', ['MCB', 'MCCB'], 74), mCurve = selc(pn, 'mainCurve', curveOpts(pn.mainCurve), 44, MAIN_CURVE), mIn = num(pn, 'mainIn', 54, '1');
    const fEcl = eclSel(pn.feeder, 'ecl', 54), fLet = i2tIn(pn.feeder, 'i2t', 'In'), fKind = selc(pn.feeder, 'devKind', ['MCB', 'MCCB'], 74), fCurve = selc(pn.feeder, 'curve', curveOpts(pn.feeder.curve), 44, MAIN_CURVE), fIn = num(pn.feeder, 'In', 54, '1');
    i2tBound(pn, 'mainI2t', mLet, mKind, mCurve, mIn); i2tBound(pn.feeder, 'i2t', fLet, fKind, fCurve, fIn);
    // panodaki otomatların sınıfı çoğu kez aynıdır: boş alanlar tek adımda doldurulur
    const boardCls = h('select', { style: 'width:54px', 'data-k': 'boardEcl' }, ...['', '1', '2', '3'].map((v) => h('option', { value: v }, v || '—')));
    // düğmeyle yazılır: ok tuşu listede her basışta seçim değiştirir, sınıf 3'e giderken pano sınıf 1 olurdu
    const boardGo = h('button', { class: 'btn small', type: 'button', 'data-act': 'boardEcl', onclick: () => {
      const v = +boardCls.value; boardCls.value = '';
      if (!v) { boardCls.focus?.(); return; }
      const n = fillEnergyClass(pn, C.projectResult(pn), C.project.list, v);
      mEcl.value = String(pn.mainEcl || ''); rows();
      toast((n ? t('Enerji sınıfı {v} yazılan otomatik sigorta sayısı: {n}', { v, n }) : t('Enerji sınıfı boş olan B / C eğrili otomatik sigorta yok')) + (n && !(+pn.Icn > 0) ? `. ${t('Sınıfın sınır değeri Icn ile bulunur: "Icn kA" alanını da girin')}` : ''));
    } }, t('Uygula'));
    const clsBar = h('div', { class: 'row', style: 'flex-wrap:wrap;gap:8px;margin:6px 0' }, h('label', {}, t('Bu panodaki B / C otomatların enerji sınıfı'), boardCls), boardGo, h('span', { class: 'muted', style: 'font-size:11.5px' }, t('Şalterin üzerindeki küçük karenin içindeki sayı (1, 2 ya da 3). Yalnız boş alanlara yazılır; kablonun kısa devre dayanımı bununla denetlenir.')));
    const head = h('div', { class: 'row', style: 'flex-wrap:wrap;gap:8px' },
      h('label', {}, t('Pano adı'), nameIn), h('label', {}, t('Eşzamanlılık ks'), num(pn, 'ks', 60, '0.05')), h('label', {}, 'U (3F) V', num(pn, 'U', 60)), h('label', {}, 'U (1F) V', num(pn, 'U1', 60)),
      h('label', {}, "x' Ω/km", num(pn, 'x', 60, '0.01', X_DEFAULT)),
      h('label', { title: t('Devre (pano içi) gerilim düşümü sınırları, devre türüne göre (%). Varsayılan: Elektrik İç Tesisleri Yönetmeliği sayaçtan sonraki değerleri — proje şartnamesine göre değiştirilebilir. "Diğer" besleme kabloları için de kullanılır.') }, t('%e aydınl./priz/motor/diğer'),
        h('span', { class: 'row', style: 'gap:2px' }, ...['limitLight', 'limitSocket', 'limitMotor', 'limit'].map((k) => num(pn, k, 50, '0.1', VD_DEFAULTS[k])))),
      h('label', { title: t('Çizimden alınan linye boylarına eklenir; L değerleri "Çizimden güncelle" düğmesine basınca yenilenir. Elle yazılmış L sorulmadan değişmez.') }, t('Güzergâh payı %'), num(pn, 'routeExtra', 50)),
      h('label', { title: t('Çizimden alınan linye boylarına her devre için eklenecek düşey iniş/çıkış payı (m). Proje kabulüdür.') }, t('Düşey pay m'), num(pn, 'vertical', 50)),
      h('label', { title: Object.entries(METHODS).map(([k, v]) => v).join('\n') }, t('Döşeme'), (() => { const s = selc(pn, 'method', Object.keys(METHODS), 52, 'C'); s.addEventListener('change', () => izStays(pn.circuits.filter((c) => !c.method))); return s; })()), h('label', { title: t('Hava sıcaklığı (A–F yöntemleri, B.52.14)') }, t('Ortam °C'), num(pn, 'ambient', 50)),
      h('label', { title: t('Aynı güzergâhta yan yana / demet halindeki devre sayısı (IEC 60364-5-52 Tablo B.52.17)') }, t('Gruplama'), num(pn, 'group', 44, '1')),
      h('label', { title: Object.values(GROUP_MODES).join('\n') }, t('Düzen'), (() => { const sl = h('select', { style: 'width:150px', onchange: (e) => { pn.groupMode = e.target.value; refresh(); } }); for (const [k, v] of Object.entries(GROUP_MODES)) sl.append(h('option', { value: k, selected: (pn.groupMode || 'bunch') === k }, v)); return sl; })()),
      h('label', { title: t('D1/D2 (gömülü) için toprak sıcaklığı (B.52.15, referans 20 °C)') }, t('Toprak °C'), num(pn, 'groundTemp', 50)),
      h('label', { title: t('D1/D2: toprak ısıl direnci düzeltmesi (IEC 60364-5-52 B.52.16). Boş: 1 (2,5 K·m/W)') }, 'kρ', num(pn, 'ksoil', 44, '0.01')),
      h('label', { title: t('D1/D2: gömülü kablolar için gruplama katsayısı (B.52.18 / B.52.19, kablo aralığına göre). Boş: 1') }, t('kg göm.'), num(pn, 'kgBuried', 44, '0.01')),
      h('label', { title: t('Pano baralarındaki en büyük üç faz kısa devre akımı (Hesap → Trafo kısa devre akımı veya dağıtım şirketi verisi)') }, 'Ik3 kA', ik3In = num(pn, 'Ik3', 66, '0.1')),
      h('label', { title: t('Devre kesicilerin anma kısa devre kesme kapasitesi (IEC 60898-1 Icn / IEC 60947-2 Icu)') }, 'Icn kA', num(pn, 'Icn', 56, '0.5')),
<<<<<<< HEAD
      h('label', { title: t('Panoya kadar faz-PE döngü empedansı (ölçüm veya hesap). Boş: tali panoda üst panodan türetilir (Ze üst + kablo döngü empedansı); kök panoda kaynak/trafo tanımlıysa IEC 60909 faz-PE döngüsünden (Dyn, Z(0)T = Z(1)T) türetilir') }, 'Ze Ω', zeIn = num(pn, 'Ze', 66, '0.01')),
      h('label', { title: t('Pano girişindeki ana / yangın KAK (4P). Boş: yok') }, t('Ana KAK mA / tip'), h('span', { class: 'row', style: 'gap:2px' }, (() => { const sl = h('select', { style: 'width:62px', onchange: (e) => { pn.mainRcd = e.target.value === '' ? '' : +e.target.value; refresh(); } }, h('option', { value: '', selected: !(+pn.mainRcd > 0) }, t('yok'))); for (const v of [30, 100, 300, 500]) sl.append(h('option', { value: String(v), selected: +pn.mainRcd === v }, String(v))); return sl; })(), selc(pn, 'mainRcdType', RCD_TYPES, 44, 'A'))),
      h('label', { title: t('Ana şalter tipi: 125 A üstü her zaman kompakt şalterdir (IEC 60947-2); altında MCB (IEC 60898-1) veya MCCB seçilir') }, t('Ana şalter'), mKind), h('label', {}, tc('açma', 'Eğri'), mCurve),
      h('label', { title: t('Boş/0: talep akımından otomatik') }, 'In A', mIn), h('label', { title: t('MCCB ani açma ayarı (A), ±%20 tolerans kabul edilir') }, 'Ii A', (() => { const s = num(pn, 'mainIi', 60, '1'); s.addEventListener('input', () => { delete pn.mainIix; refresh(); }); return s; })()),
      h('label', { title: t('Ana şalterin enerji sınıfı ve I²t değeri, üst panodaki sigortayla seçicilikte kullanılır') }, t('Enerji sınıfı'), mEcl), h('label', {}, 'I²t', mLet),
      h('label', { title: t('Bu panoyu besleyen, üst panodaki çıkış koruması (seçicilik için). Boş: ana şalter anma akımı') }, t('Besleme koruması'), fCurve), h('label', {}, 'In A', fIn),
      h('label', { title: t('Besleme koruması tipi: 125 A üstü her zaman kompakt şalterdir (IEC 60947-2)') }, t('Tip'), fKind), h('label', { title: t('Kompakt şalterin (IEC 60947-2, 125 A üstü) ani açma ayarı Ii (A), ±%20 tolerans; boş: 10·In kabul edilir') }, 'Ii A', num(pn.feeder, 'Ii', 60, '1')),
      h('label', {}, t('Enerji sınıfı'), fEcl), h('label', {}, 'I²t', fLet), h('label', { title: t('Şalterin kendi kesme kapasitesi Icn (kA); boş: üst panonun Icn değeri') }, 'Icn kA', num(pn.feeder, 'Icn', 50, '0.5')),
=======
      h('label', { title: t('Panoya kadar faz-PE döngü empedansı (ölçüm veya hesap). Boş: tali panoda üst panodan türetilir (Ze üst + kablo döngü empedansı); kök panoda kaynak/trafo tanımlıysa IEC 60909 faz-PE döngüsünden (Dyn, Z(0)T = Z(1)T) türetilir') }, 'Ze Ω', zeIn = num(pn, 'Ze', 60, '0.01')),
      h('label', { title: t('Pano girişindeki ana / yangın KAK (4P). Boş: yok') }, t('Ana KAK mA / tip'), h('span', { class: 'row', style: 'gap:2px' }, (() => { const sl = h('select', { style: 'width:62px', onchange: (e) => { pn.mainRcd = e.target.value === '' ? '' : +e.target.value; refresh(); } }, h('option', { value: lacks(pn, 'mainRcd') ? '0' : '', selected: !(+pn.mainRcd > 0) }, t('yok'))); for (const v of [30, 100, 300, 500]) sl.append(h('option', { value: String(v), selected: +pn.mainRcd === v }, String(v))); return unread(sl, pn, 'mainRcd'); })(), selc(pn, 'mainRcdType', RCD_TYPES, 44, 'A'))),
      h('label', { title: t('Ana şalter tipi: 125 A üstü her zaman kompakt şalterdir (IEC 60947-2); altında MCB (IEC 60898-1) veya MCCB seçilir') }, t('Ana şalter'), selc(pn, 'mainKind', ['MCB', 'MCCB'], 64)), h('label', {}, tc('açma', 'Eğri'), selc(pn, 'mainCurve', curveOpts(pn.mainCurve), 44, MAIN_CURVE)),
      h('label', { title: t('Boş/0: talep akımından otomatik') }, 'In A', num(pn, 'mainIn', 54, '1')), h('label', { title: t('MCCB ani açma ayarı (A), ±%20 tolerans kabul edilir') }, 'Ii A', (() => { const s = num(pn, 'mainIi', 60, '1'); s.addEventListener('input', () => { delete pn.mainIix; refresh(); }); return s; })()),
      h('label', { title: t('Bu panoyu besleyen, üst panodaki çıkış koruması (seçicilik için). Boş: ana şalter anma akımı') }, t('Besleme koruması'), selc(pn.feeder, 'curve', curveOpts(pn.feeder.curve), 44, MAIN_CURVE)), h('label', {}, 'In A', num(pn.feeder, 'In', 54, '1')),
      h('label', { title: t('Besleme koruması tipi: 125 A üstü her zaman kompakt şalterdir (IEC 60947-2)') }, t('Tip'), selc(pn.feeder, 'devKind', ['MCB', 'MCCB'], 64)), h('label', { title: t('Kompakt şalterin (IEC 60947-2, 125 A üstü) ani açma ayarı Ii (A), ±%20 tolerans; boş: 10·In kabul edilir') }, 'Ii A', num(pn.feeder, 'Ii', 60, '1')),
>>>>>>> 689be25f5fe4939f9147eb11e9273cee0f7d07b8
      h('label', {}, t('Besleme kablosu'), feedCable), h('label', {}, 'L (m)', num(pn.feeder, 'L', 60)), h('label', {}, 'S (mm²)', feedS), h('label', { title: t('Paralel kablo sayısı') }, 'n', feedN), h('label', { title: t("Düzeltilmiş Iz' (A) — üretici tablosu, Al iletken veya 60 °C kauçuk (H05RN/H07RN) kablo için zorunlu. Boş: IEC tablosu") }, t('Iz elle'), feedIz), h('label', { title: t('Besleme kablosunun PE (koruma) iletkeni kesiti; boş: faz kesitine eşit') }, 'S_PE', feedPe));
    const table = h('table', { class: 'count-table panel-table' },
      h('thead', {}, h('tr', {}, ...['No', t('Açıklama'), t('Tür'), t('Faz'), 'P kW', 'η / kst', 'cos φ', 'L m', 'S mm²', t('Kablo'), tc('açma', 'Eğri'), 'In A', t('Enerji sınıfı / I²t A²s / Icn kA'), t('KAK mA / tip'), LOAD_TYPE_LABEL, t('Döş.'), t('Iz elle'), 'I A', '%e', 'Σ%e', "Iz' A", 'Zs Ω', t('Seç.'), ''].map((x) => h('th', {}, x)))), body);
    const actions = h('div', { class: 'actions', style: 'flex-wrap:wrap' },
      h('button', { class: 'btn', type: 'button', onclick: () => { const n = suggestStartNo(doc, pn, pn.name); pn.circuits.push({ no: n, desc: tOut('Priz'), kind: 'priz', phase: lightestPhase(pn), P: 1, cos: 0.9, L: 20, cable: 'NYM 3x2,5', S: 2.5, curve: 'B', In: 0, rcd: true, rcdIdn: 30, rcdType: 'A' }); rows(); } }, t('+ Devre')),
      h('button', { class: 'btn', type: 'button', title: t('Panoya dört örnek devre ekler (aydınlatma, priz, klima, motor); değerleri projenize göre değiştirin'), onclick: () => { const used = new Set(pn.circuits.map((c) => String(c.no))); let n = 0; for (const c of exampleCircuits()) { do n++; while (used.has(String(n))); pn.circuits.push({ ...c, no: String(n) }); } rows(); } }, t('Örnek devreler')),
      h('button', { class: 'btn', type: 'button', title: t("Kesiti yetersiz devreleri In ≤ Iz' ve %e sınırını sağlayan en küçük standart kesite büyütür"), onclick: () => { const { ch, note } = sizeAll(); rows(); toast(ch.length ? ch.map((x) => `${x.no}: ${x.from}→${x.to} mm²`).join(', ') + (note ? `. ${note}` : '') : sizeNote()); } }, t('Kesitleri boyutlandır')),
      h('button', { class: 'btn', type: 'button', title: t('Tek fazlı devreleri büyükten küçüğe en az yüklü faza dağıtır'), onclick: () => {
        const base = { L1: 0, L2: 0, L3: 0 }, old = pn.circuits.map((c) => c.phase);
        for (const x of C.projectResult(pn).rows) if (x.virtual) for (const k of ['L1', 'L2', 'L3']) base[k] += (+x.Pel || 0) * (x.ph ? x.ph[k] || 0 : 1 / 3);
        balancePhases(pn, base);
        const moved = pn.circuits.some((c, i) => c.phase !== old[i]);
        rows(); toast(moved ? t('Fazlar dengelendi') : t('Fazlar daha iyi dengelenemiyor: hiçbir devrenin fazı değiştirilmedi'));
      } }, t('Fazları dengele')),
      h('button', { class: 'btn', type: 'button', onclick: () => C.saveBlob(`${pn.name}_cetvel.csv`, panelCsv(pn, C.project.list, C.project.source, { drift: driftNote(drift()) }), 'text/csv', [{ name: 'CSV', extensions: ['csv'] }]) }, 'CSV (Excel)'),
      h('button', { class: 'btn', type: 'button', onclick: async () => { resolve(null); close(); if (await C.confirm(t('Projeyi sıfırla'), t('Projedeki bütün panolar, devreler, kaynak / trafo verileri ve hesap ayarları silinip boş bir pano açılsın mı? Çizimdeki nesneler silinmez.'), t('Evet'))) resetProject(); panelDialog(); } }, t('Sıfırla')),
      h('span', { style: 'flex:1' }),
      h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('Kapat')),
      h('button', { class: 'btn', type: 'button', title: t('DEVRE komutuyla atanmış sembollerden güçleri (ΣGUC) ve linye güzergâhlarından boyları cetvele aktarır; elle yazılmış P ya da L değişecekse önce sorar'), onclick: () => {
        const sync = (p, hand) => syncPanel(p, doc, unitToMeter(doc.units), { extraPct: +pn.routeExtra || 0, vertical: +pn.vertical || 0, autoPhase: true, panels: C.project.list.map((q) => q.name), hand });
        return syncAsking([sync(structuredClone(pn))], C.confirm, (hand) => {
          const r = sync(pn, hand);
          const un = collectCircuits(doc).unassigned.length, lu = H().modelDoc ? labelUpdates(doc, [pn]) : { changes: [], skipped: [] };
          if (lu.changes.length) doc.commit(t('Linye etiketleri güncellendi'), lu.changes);
          labs = null;
          rows();
          toast(`${r.added.length ? t('Eklenen devre: {list}. ', { list: r.added.join(', ') }) : ''}${r.changes.length ? r.changes.join('; ') : lu.changes.length ? '' : t('Değişiklik yok')}${lu.changes.length || lu.skipped.length ? ` ${labelReport(doc, lu)}` : ''}${un ? t(' — {un} yük sembolü henüz bir devreye atanmamış (DEVRE komutu)', { un }) : ''}`);
        });
      } }, t('Çizimden güncelle')),
      h('button', { class: 'btn', type: 'button', title: t('Tüm panolar için hesap raporu (PDF)'), onclick: () => { resolve(null); close(); setTimeout(app.reportDialog, 0); } }, t('Hesap raporu')),
      h('button', { class: 'btn', type: 'button', title: t('Kablo boyları, şalt malzemesi ve sembol adetleri'), onclick: () => { resolve(null); close(); setTimeout(boqDialog, 0); } }, t('Metraj')),
      h('button', { class: 'btn', type: 'button', title: t('Projedeki tüm panoların besleme ağacı'), onclick: () => { resolve(true); close(); if (!doc.items.size && !app.fileName) C.newDrawing(); place('riser'); } }, t('Kolon şeması')),
      h('button', { class: 'btn primary', type: 'button', onclick: () => { resolve(true); close(); if (!doc.items.size && !app.fileName) C.newDrawing(); place('sld'); } }, t('Tek hat + cetveli çizime yerleştir')));
    const note = C.ownerNote?.();
    if (note) f.append(h('p', { style: 'margin:0;color:var(--warn)', 'data-owner': '1' }, note));
<<<<<<< HEAD
    f.append(h('h2', {}, t('Pano hesap cetveli ve tek hat şeması')), projBar, head, clsBar, h('div', { style: 'overflow:auto;max-height:52vh' }, table), sumBox,
=======
    f.append(h('h2', {}, t('Pano hesap cetveli ve tek hat şeması')), projBar, head, h('div', { style: 'overflow:auto;max-height:52vh' }, table), sumBox, ...[readBox(pn)].filter(Boolean),
>>>>>>> 689be25f5fe4939f9147eb11e9273cee0f7d07b8
      h('p', { class: 'note' }, t('I = Pel/(√3·U·cosφ) (3F) veya Pel/(U·cosφ) (1F); motorda P mil gücüdür, Pel = P/η (η boşsa 0,85). Koruma "oto": I değerinden büyük ilk standart anma akımı (In ≥ Ib). Motor kalkışı: MCB ani açmama sınırı (B 3·In, C 5·In, D 10·In) ≥ 1,2·kst·Ib; aşırı yük koruması termik röle / motor koruma şalteri ile yapılmalıdır. Iz′: IEC 60364-5-52 Tablo B.52.2–B.52.5 (A1, B1, B2, C, D1, D2) ve B.52.10 / B.52.12 (E, F), PVC (NYM, NYY, H05VV/H07V) / XLPE (N2X…), bakır, 1F 2 / 3F 3 yüklü iletken; × kθ (B.52.14 hava, B.52.15 toprak) × kg (B.52.17; gömülüde elle) × kρ (gömülü, elle). Al iletken ve 60 °C kauçuk (H05RN/H07RN) kablolarda "Iz elle" zorunludur. %e sınırı devre türüne göre; Σ%e sınırı besleme şekline göre (veya elle).')), ruleNote, h('p', { class: 'note' }, t('Priz devrelerinde ≤ 30 mA KAK aranır (411.3.3). Kesme kapasitesi: Ik3 ≤ Icn. Seçicilik: IEC 60898-1 / 60947-2 standart açma noktalarıyla (✓ tam, ~ kısmi — aşırı yük bantları örtüşürse en fazla kısmi —, ✗ yok; tıklayınca zaman–akım grafiği). Çok panolu projede tali pano talebi (kendi ks’si uygulanmış) üst panoya 3F çıkış olarak eklenir ve üst panonun ks’si bu toplamın üzerine yeniden uygulanır — eşzamanlılık yalnız bir kez uygulanacaksa üst pano ks=1 girilmelidir. Veriler .vcad dosyasında saklanır.')),
      actions);
    rows();
    if (focusPick) setTimeout(() => pick.focus(), 0); // pano listesinden seçilince odak listede kalır
  }).then(() => { flush(); dlg.classList.remove('wide'); }); // alan kapanmadan pencere kapandıysa
}
