// Pano cetveli, kaynak/trafo (IEC 60909), zaman–akım (TCC) ve metraj diyalogları.
// main.js'ten ayrıldı: uygulama durumu initPanelUI() ile verilen bağlam (C) üzerinden, ortak araçlar ext-api host'u üzerinden.
import { getHost } from '../ext-api.js';
import { unitToMeter } from '../calc.js';
import { GROUP_MODES } from '../ampacity.js';
import { mainDevice, newPanel, computeProject, balancePhases, panelCsv, sizeCircuits, cableName, METHODS, KINDS, SUPPLY, VD_DEFAULTS, RCD_TYPES, rowIssues, rcdLabel } from '../panel.js';
import { levelText, tccSvg } from '../selectivity.js';
import { projectBoq, boqCsv } from '../boq.js';
import { syncPanel, collectCircuits } from '../electrical.js';

/**
 * Bağlam (main.js): {project (get), current (get/set), save(), setProject(p), projectResult(pn), descendants(name),
 *   pickRoute(i), newDrawing(), confirm(...), saveBlob(...)}
 */
let C = null;
export function initPanelUI(ctx) { C = ctx; }

const H = () => getHost();
const h = (...a) => H().h(...a);
const $ = (q) => H().$(q);
const fmt = (...a) => H().fmt(...a);
const toast = (...a) => H().toast(...a);
const openDlg = (...a) => H().openDlg(...a);
const proxy = (get) => new Proxy({}, { get: (_t, k) => { const o = get(); const v = o[k]; return typeof v === 'function' ? v.bind(o) : v; } });
const editor = proxy(() => H().editor);
const app = proxy(() => H().app);
const doc = proxy(() => H().modelDoc);

export function sourceDialog() {
  const src = C.project.source = C.project.source || { SkQ: '', Sr: '', uk: '', Pk: '', Ur: 400, c: 1.1 };
  const dlg = $('#dlg'); dlg.classList.add('wide');
  openDlg((f, resolve, close) => {
    const out = h('div');
    const inp = (k, ph = '') => h('input', { type: 'number', step: 'any', value: src[k] ?? '', placeholder: ph, oninput: (e) => { src[k] = e.target.value === '' ? '' : +e.target.value; upd(); } });
    const cSel = h('select', { onchange: (e) => { src.c = +e.target.value; upd(); } }, h('option', { value: '1.1', selected: +src.c !== 1.05 }, '1,10 (gerilim toleransı +%10)'), h('option', { value: '1.05', selected: +src.c === 1.05 }, '1,05 (gerilim toleransı +%6)'));
    function upd() {
      C.save();
      let m;
      try { m = computeProject(C.project.list, src); } catch (err) { out.replaceChildren(h('p', { class: 'bad' }, err.message)); return; }
      const S0 = m.scSource;
      if (!S0) { out.replaceChildren(h('p', { class: 'muted' }, 'Trafo gücü ve uk girildiğinde zincir hesaplanır. S"kQ boş bırakılırsa OG şebeke sonsuz güçlü kabul edilir.')); return; }
      const T = S0.T, mo = (v) => fmt(v * 1000, 3);
      const rows = C.project.list.map((p) => { const r = m.get(p.name); const sc = r.sc; return h('tr', {}, h('td', {}, p.name), h('td', {}, p.parent || 'trafo'), h('td', { class: 'n' }, mo(sc.R)), h('td', { class: 'n' }, mo(sc.X)), h('td', { class: 'n' }, fmt(sc.Ik3 / 1000, 2)), h('td', { class: 'n' }, fmt(sc.kappa, 3)), h('td', { class: 'n' }, fmt(sc.ip / 1000, 2)), h('td', { class: 'n' }, +p.Ik3 > 0 ? `elle ${fmt(p.Ik3, 2)}` : 'zincir'), h('td', {}, h('span', { class: +p.Icn >= r.Ik3 ? 'ok' : 'bad' }, `Icn ${fmt(p.Icn, 1)} kA ${+p.Icn >= r.Ik3 ? '≥' : '<'} Ik3`)), h('td', { class: 'n', title: r.zeFrom || '' }, r.Ze != null ? fmt(r.Ze, 4) : '—'), h('td', { class: 'n' }, r.Ik1min ? fmt(r.Ik1min / 1000, 2) : '—')); });
      out.replaceChildren(
        h('div', { class: 'result' },
          h('div', {}, `Şebeke: ${S0.ZQ.Z ? `ZQ = c·Un²/S"kQ = ${mo(S0.ZQ.Z)} mΩ (RQ = ${mo(S0.ZQ.R)}, XQ = ${mo(S0.ZQ.X)} mΩ)` : 'sonsuz güçlü kabul (ZQ = 0)'}`),
          h('div', {}, `Trafo: Ir = ${fmt(T.Ir, 0)} A, ZT = ${mo(T.ZT)} mΩ, RT = ${mo(T.RT)} mΩ, XT = ${mo(T.XT)} mΩ, xT = ${fmt(T.xT, 4)}, KT = 0,95·c/(1+0,6·xT) = ${fmt(T.KT, 4)}`),
          h('div', {}, `Trafo AG barası: I"k3 = ${fmt(S0.bus.Ik3 / 1000, 2)} kA, R/X = ${fmt(S0.bus.rx, 3)}, κ = ${fmt(S0.bus.kappa, 3)}, ip = ${fmt(S0.bus.ip / 1000, 2)} kA`),
          S0.loop ? h('div', {}, `Faz-PE döngüsü (Dyn, Z(0)T = Z(1)T): Zloop = (2·Z(1) + Z(0))/3 = ${mo(Math.hypot(S0.loop.R, S0.loop.X))} mΩ → barada I"k1min = 0,95·U0/Zloop = ${fmt(S0.Ik1minBus / 1000, 2)} kA; Ze girilmemiş kök panolarda bu döngü + besleme kablosu kullanılır`) : ''),
        h('table', { class: 'count-table' }, h('thead', {}, h('tr', {}, ...['Pano', 'Beslendiği', 'Rk mΩ', 'Xk mΩ', 'I"k3 kA', 'κ', 'ip kA', 'Kullanılan', 'Kesme kapasitesi', 'Ze Ω', 'I"k1min kA'].map((t) => h('th', {}, t)))), h('tbody', {}, ...rows)));
    }
    f.append(h('h2', {}, 'Kaynak ve trafo — IEC 60909 kısa devre zinciri'),
      h('div', { class: 'prop-grid' },
        h('label', {}, 'OG şebeke kısa devre gücü S"kQ [MVA] (dağıtım şirketinden; boş = sonsuz)'), inp('SkQ'),
        h('label', {}, 'Trafo anma gücü SrT [kVA]'), inp('Sr'), h('label', {}, 'Kısa devre gerilimi ukr [%]'), inp('uk'),
        h('label', {}, 'Yük kayıpları PkrT [kW] (etiket / katalog)'), inp('Pk'), h('label', {}, 'AG anma gerilimi [V]'), inp('Ur'), h('label', {}, 'Gerilim faktörü cmax (IEC 60909-0 Tablo 1)'), cSel),
      out,
      h('p', { class: 'note' }, 'IEC 60909-0 empedans yöntemi, uzak-jeneratör kısa devresi, en büyük akım: ZQ = c·Un²/S"kQ (XQ = 0,995·ZQ, RQ = 0,1·XQ), trafo KT düzeltmesi, kablolar 20 °C direnç ve panodaki x′ ile; I"k3 = c·Un/(√3·|Zk|), κ = 1,02 + 0,98·e^(−3R/X), ip = κ·√2·I"k3. Motor katkısı dikkate alınmaz. Panoda Ik3 elle girilmişse o değer kullanılır. En küçük faz-PE arıza akımı: Dyn trafoda Z(0)T ≈ Z(1)T kabulü (IEC 60909-0: 0,8…1; 1 güvenli taraf), OG sıfır bileşeni trafoya geçmez, KT uygulanmaz, cmin = 0,95, kablolar ~70 °C (1,2·R20) ve döngü reaktansı 2·x′·L.'),
      h('div', { class: 'actions' }, h('span', { style: 'flex:1' }), h('button', { class: 'btn primary', type: 'button', onclick: () => { resolve(null); close(); } }, 'Kapat')));
    upd();
  }).then(() => { dlg.classList.remove('wide'); setTimeout(panelDialog, 0); });
}

export function tccDialog(pn, r, row) {
  const up = mainDevice(pn, r.main), dn = { kind: 'MCB', curve: row.curve || 'B', In: row.InUsed };
  const dark = document.documentElement.dataset.theme !== 'light';
  const svg = tccSvg([{ dev: up, label: `Ana şalter ${up.kind === 'MCCB' ? 'MCCB ' + up.In + ' A' : up.curve + up.In}`, color: '#58a6ff' }, { dev: dn, label: `${row.no} ${dn.curve}${dn.In}`, color: '#f78166' }], { Ik: r.Ik, dark });
  const dlg = $('#dlg'); dlg.classList.add('wide');
  openDlg((f, resolve, close) => {
    const box = h('div', { style: 'overflow:auto' }); box.innerHTML = svg;
    f.append(h('h2', {}, `Zaman–akım: ${pn.name} ana şalter ↔ devre ${row.no} (${row.desc || ''})`), box,
      h('p', {}, levelText(row.sel) + (row.sel.overload ? '. Aşırı yük bölgesinde bantlar ayrık (1,45·In alt ≤ 1,13·In üst).' : '. Aşırı yük bölgesinde bantlar örtüşüyor.')),
      h('p', { class: 'note' }, 'Bantlar IEC 60898-1 / 60947-2 standart noktalarından oluşturulmuştur: düz çizgi en geç açma, kesikli çizgi en erken açma sınırı; noktalar arası log-log doğrusal birleştirilmiştir. Gerçek eğriler üreticiye özgüdür; kısmi seçicilikte Is üzerindeki akımlar için üretici seçicilik tablosu esas alınmalıdır.'),
      h('div', { class: 'actions' }, h('button', { class: 'btn', type: 'button', onclick: () => C.saveBlob(`TCC_${pn.name}_${row.no}.svg`, svg, 'image/svg+xml', [{ name: 'SVG', extensions: ['svg'] }]) }, 'SVG kaydet'), h('span', { style: 'flex:1' }), h('button', { class: 'btn primary', type: 'button', onclick: () => { resolve(null); close(); } }, 'Kapat')));
  }).then(() => { dlg.classList.remove('wide'); setTimeout(panelDialog, 0); });
}

export function boqDialog() {
  const b = projectBoq(C.project.list, doc, C.project.source);
  const dlg = $('#dlg');
  dlg.classList.add('wide');
  openDlg((f, resolve, close) => {
    const body = h('tbody');
    let grp = null;
    for (const r of b.rows) {
      if (r.grp !== grp) { grp = r.grp; body.append(h('tr', {}, h('th', { colspan: '4', style: 'text-align:left' }, grp))); }
      body.append(h('tr', {}, h('td', {}, r.item), h('td', { class: 'n' }, r.qty.toLocaleString('tr-TR', { maximumFractionDigits: 1 })), h('td', {}, r.unit), h('td', { class: 'muted' }, r.note || '')));
    }
    f.append(h('h2', {}, 'Metraj / keşif özeti'),
      h('p', { class: 'muted' }, `${C.project.list.length} pano (${C.project.list.map((p) => p.name).join(', ')}) ve çizimdeki bloklar`),
      h('div', { style: 'overflow:auto;max-height:55vh' }, h('table', { class: 'count-table' }, h('thead', {}, h('tr', {}, ...['Kalem', 'Miktar', 'Birim', 'Not'].map((t) => h('th', {}, t)))), body)),
      ...b.notes.map((n) => h('p', { class: 'note' }, n)),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => C.saveBlob('metraj.csv', boqCsv(b), 'text/csv', [{ name: 'CSV', extensions: ['csv'] }]) }, 'CSV (Excel)'),
        h('button', { class: 'btn', type: 'button', title: 'Poz, birim fiyat, fire payı — canlı maliyet sekmesi (MALIYET)', onclick: () => { resolve(null); close(); editor.run('boqcost'); } }, 'Maliyet…'),
        h('span', { style: 'flex:1' }),
        h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, 'Kapat'),
        h('button', { class: 'btn primary', type: 'button', onclick: () => { resolve(true); close(); if (!doc.items.size && !app.fileName) C.newDrawing(); app.panelPlaceMode = 'boq'; editor.run('panelplace'); } }, 'Çizime tablo olarak yerleştir')));
  }).then(() => dlg.classList.remove('wide'));
}

export function panelDialog() {
  const pn = C.current;
  // eski projeler: yeni alanların varsayılanları (devre türüne göre %e sınırları, ana KAK tipi)
  for (const [k, v] of Object.entries(VD_DEFAULTS)) if (pn[k] === undefined) pn[k] = v;
  if (!pn.mainRcdType) pn.mainRcdType = 'A';
  const dlg = $('#dlg');
  dlg.classList.add('wide');
  openDlg((f, resolve, close) => {
    const sumBox = h('div', { class: 'result', style: 'margin-top:8px' });
    const body = h('tbody');
    const num = (obj, k, w = 60, step = 'any') => h('input', { type: 'number', step, value: String(obj[k] ?? ''), style: `width:${w}px`, oninput: (e) => { obj[k] = e.target.value === '' ? '' : +e.target.value; refresh(); } });
    const txt = (obj, k, w = 120) => h('input', { value: obj[k] ?? '', style: `width:${w}px`, oninput: (e) => { obj[k] = e.target.value; refresh(); } });
    const selc = (obj, k, opts, w = 58) => { const s = h('select', { style: `width:${w}px`, onchange: (e) => { obj[k] = e.target.value; refresh(); } }); for (const o of opts) s.append(h('option', { value: o, selected: String(obj[k]) === o }, o)); return s; };
    const cableFromS = (c) => { c.cable = cableName(c); };
    const cells = [];
    function rows() {
      body.replaceChildren();
      cells.length = 0;
      pn.circuits.forEach((c, i) => {
        const sIn = h('select', { style: 'width:70px', onchange: (e) => { c.S = +e.target.value; cableFromS(c); rows(); refresh(); } });
        for (const s of [1.5, 2.5, 4, 6, 10, 16, 25, 35, 50, 70, 95, 120, 150, 185, 240]) sIn.append(h('option', { value: String(s), selected: +c.S === s }, String(s).replace('.', ',')));
        const inSel = h('select', { style: 'width:66px', onchange: (e) => { c.In = +e.target.value; refresh(); } }, h('option', { value: '0', selected: !c.In }, 'oto'));
        for (const r of [6, 10, 13, 16, 20, 25, 32, 40, 50, 63, 80, 100, 125]) inSel.append(h('option', { value: String(r), selected: +c.In === r }, String(r)));
        const Icell = h('td', { class: 'n' }), eCell = h('td', { class: 'n' }), cumCell = h('td', { class: 'n' }), zCell = h('td', { class: 'n' }), lCell = h('td', { class: 'n' }), sCell = h('td', { class: 'n' });
        const mSel = h('select', { style: 'width:52px', title: 'Döşeme şekli (boş: pano varsayılanı)', onchange: (e) => { c.method = e.target.value; refresh(); } }, h('option', { value: '', selected: !c.method }, '—'));
        const kSel = h('select', { style: 'width:86px', title: 'Devre türü: %e sınırını belirler; motorda P mil gücüdür (Pel = P/η). Boş: açıklamadan tahmin', onchange: (e) => { c.kind = e.target.value; rows(); refresh(); } }, h('option', { value: '', selected: !c.kind }, 'oto'));
        for (const [k, v] of Object.entries(KINDS)) kSel.append(h('option', { value: k, selected: c.kind === k }, v));
        const isMotor = (c.kind || '') === 'motor' || (!c.kind && /motor|pompa|fan|kompres|asans|vantilat|aspirat/i.test(c.desc || ''));
        const etaIn = h('input', { type: 'number', step: '0.01', min: '0.3', max: '1', value: c.eta ? String(c.eta) : '', placeholder: isMotor ? '0,85' : '—', disabled: !isMotor, title: 'Motor verimi η (etiket / IE sınıfı). Boş: 0,85 kabul', style: 'width:44px', oninput: (e) => { c.eta = e.target.value === '' ? '' : +e.target.value; refresh(); } });
        const kstIn = h('input', { type: 'number', step: '0.5', min: '1', value: c.kst ? String(c.kst) : '', placeholder: isMotor ? '7' : '—', disabled: !isMotor, title: 'Kalkış akımı oranı Ist/In (doğrudan yol verme). Boş: 7 kabul; yumuşak yolvericide ~3, sürücüde ~1,5', style: 'width:38px', oninput: (e) => { c.kst = e.target.value === '' ? '' : +e.target.value; refresh(); } });
        const idnSel = h('select', { style: 'width:52px', disabled: !c.rcd, title: 'KAK anma kaçak akımı IΔn (mA)', onchange: (e) => { c.rcdIdn = +e.target.value; refresh(); } });
        for (const v of [10, 30, 100, 300, 500]) idnSel.append(h('option', { value: String(v), selected: (+c.rcdIdn || 30) === v }, String(v)));
        const typSel = h('select', { style: 'width:44px', disabled: !c.rcd, title: 'KAK tipi (IEC 61008/61009/62423): AC sinüs; A + darbeli DC (elektronik yük, priz); F + karışık frekans (tek faz sürücü); B + düz DC (3F sürücü, EV, PV)', onchange: (e) => { c.rcdType = e.target.value; refresh(); } });
        for (const v of RCD_TYPES) typSel.append(h('option', { value: v, selected: (c.rcdType || 'A') === v }, v));
        for (const m of Object.keys(METHODS)) mSel.append(h('option', { value: m, selected: c.method === m, title: METHODS[m] }, m));
        cells.push({ c, Icell, eCell, cumCell, inSel, zCell, lCell, sCell });
        body.append(h('tr', {},
          h('td', {}, txt(c, 'no', 36)), h('td', {}, txt(c, 'desc', 150)), h('td', {}, kSel), h('td', {}, selc(c, 'phase', ['L1', 'L2', 'L3', '3F'])),
          h('td', {}, num(c, 'P', 62)), h('td', { style: 'white-space:nowrap' }, etaIn, kstIn), h('td', {}, num(c, 'cos', 52, '0.01')), h('td', {}, num(c, 'L', 56)),
          h('td', {}, sIn), h('td', {}, txt(c, 'cable', 110)), h('td', {}, selc(c, 'curve', ['B', 'C', 'D'], 46)), h('td', {}, inSel),
          h('td', { style: 'white-space:nowrap' }, h('input', { type: 'checkbox', checked: !!c.rcd, onchange: (e) => { c.rcd = e.target.checked; if (c.rcd) { c.rcdIdn = +c.rcdIdn || 30; c.rcdType = c.rcdType || 'A'; } rows(); refresh(); } }), idnSel, typSel),
          h('td', {}, mSel), h('td', {}, h('input', { type: 'number', step: 'any', value: c.Iz ? String(c.Iz) : '', placeholder: 'tablo', title: "Düzeltilmiş Iz' (A) — üretici tablosu, Al iletken veya 60 °C kauçuk (H05RN/H07RN) kablo için zorunlu. Boş: IEC tablosu", style: 'width:54px', oninput: (e) => { c.Iz = e.target.value === '' ? '' : +e.target.value; refresh(); } })), Icell, eCell, cumCell, zCell, lCell, sCell,
          h('td', {}, h('button', { class: 'btn small', type: 'button', title: 'Çizimden kablo güzergâhını seç: uzunluk L alanına yazılır, güzergâha etiket eklenir', onclick: () => { resolve(null); close(); C.pickRoute(i); } }, '⌖'),
            h('button', { class: 'btn small danger', type: 'button', title: 'Sil', onclick: () => { pn.circuits.splice(i, 1); rows(); refresh(); } }, '×'))));
      });
    }
    function refresh() {
      const r = C.projectResult(pn);
      r.rows.forEach((row, i) => {
        const c = cells[i]; if (!c) return;
        c.Icell.textContent = fmt(row.I, 1);
        c.Icell.title = row.eta ? `Pel = P/η = ${fmt(row.P, 2)}/${fmt(row.eta, 2)}${row.etaAssumed ? ' (kabul)' : ''} = ${fmt(row.Pel, 2)} kW${row.motor ? `; Ist ≈ ${fmt(row.motor.Ist, 0)} A, ani açmama ${fmt(row.motor.noTrip, 0)} A ${row.motor.ok ? '≥' : '<'} 1,2·Ist` : ''}` : '';
        c.Icell.style.color = row.motor && !row.motor.ok ? 'var(--danger)' : '';
        c.eCell.replaceChildren(h('span', { class: row.pct <= row.lim + 1e-9 ? 'ok' : 'bad', title: `Sınır %${fmt(row.lim, 1)} (${row.virtual ? 'besleme' : KINDS[row.kind]})` }, fmt(row.pct, 2)));
        c.inSel.options[0].textContent = row.sug ? `oto (${row.sug})` : 'oto';
        c.inSel.style.borderColor = row.warnIn ? 'var(--danger)' : '';
        c.cumCell.replaceChildren(row.cum == null ? '—' : h('span', { class: row.limT != null ? (row.cum <= row.limT + 1e-9 ? 'ok' : 'bad') : '', title: `Kaynaktan bu devrenin sonuna toplam gerilim düşümü: pano girişi %${fmt(r.cumFeed, 2)} + devre %${fmt(row.pct, 2)}${row.limT != null ? ` (sınır %${fmt(row.limT, 1)})` : ' (Σ sınırı yok: besleme şeklini seçin)'}` }, fmt(row.cum, 2)));
        c.zCell.replaceChildren(row.IzC == null ? h('span', { class: row.needIz ? 'bad' : '', title: row.needIzWhy ? `${row.needIzWhy}: Iz alanını elle girin` : 'Iz alanını elle girin' }, row.needIz ? 'elle!' : '—') : h('span', { class: row.okIz ? 'ok' : 'bad', title: `Iz ${fmt(row.Iz, 1)} A × kθ ${fmt(row.kt, 2)} × kg ${fmt(row.kg, 2)} (${row.ins}, ${row.method})${row.okIz ? '' : ` — In ≤ Iz' için en az ${row.Sin ?? '?'} mm²`}` }, fmt(row.IzC, 1)));
        c.sCell.replaceChildren(row.sel ? h('button', { class: 'btn small', type: 'button', style: `color:${row.sel.level === 'tam' ? 'var(--ok,#3fb950)' : row.sel.level === 'yok' ? 'var(--danger,#f85149)' : '#d29922'}`, title: `Ana şalter ${pn.mainKind === 'MCCB' ? 'MCCB' : (pn.mainCurve || 'C')}${r.main} A ile: ${levelText(row.sel)}${row.sel.overload ? '' : '; aşırı yük bantları örtüşüyor'} — tıklayın: zaman–akım grafiği`, onclick: () => { resolve(null); close(); setTimeout(() => tccDialog(pn, r, row), 0); } }, row.sel.level === 'tam' ? '✓' : row.sel.level === 'yok' ? '✗' : '~') : '—');
        c.lCell.replaceChildren(row.loop ? h('span', { class: row.loop.ok ? 'ok' : row.loop.viaRcd ? '' : 'bad', style: row.loop.viaRcd ? 'color:#d29922' : '', title: `Zs = ${fmt(row.loop.Zs, 3)} Ω, Ia = ${fmt(row.loop.Ia, 0)} A, I"k1min = ${fmt(row.loop.Ikmin, 0)} A, en büyük boy (MCB) ${fmt(row.loop.Lmax, 0)} m${row.loop.viaRcd ? ` — MCB yetmez; ${rcdLabel(row)} KAK ile sağlanır (yalnız TN-S)` : ''}` }, fmt(row.loop.Zs, 2) + (row.loop.viaRcd ? ' K' : '')) : '—');
      });
      sumBox.replaceChildren(
        h('div', {}, `Kurulu güç ${fmt(r.Pk, 2)} kW × ${r.demand ? `talep katsayısı ${fmt(r.demand.k, 3)} (${r.demand.profileName} — TALEP)` : `ks ${fmt(pn.ks, 2)}`} = talep ${fmt(r.Pt, 2)} kW   cos φ(ort) ${fmt(r.cos, 3)}   Talep akımı ${fmt(r.It, 1)} A   En yüklü faz ${fmt(r.Imax, 1)} A   → Ana şalter ≥ 3x${r.main ?? '?'} A`),
        h('div', {}, `Faz yükleri: L1 ${fmt(r.phases.L1, 2)} · L2 ${fmt(r.phases.L2, 2)} · L3 ${fmt(r.phases.L3, 2)} kW   Dengesizlik `, h('span', { class: r.unbalance <= 20 ? 'ok' : 'bad' }, `%${fmt(r.unbalance, 1)}`)),
        h('div', {}, `Besleme ${pn.feeder.cable} L=${fmt(pn.feeder.L, 1)} m: %e = `, h('span', { class: r.feed.pct <= pn.limit ? 'ok' : 'bad' }, fmt(r.feed.pct, 2)), `   (sınır %${fmt(pn.limit, 1)})   Iz' = `,
          r.feedAmp?.IzC == null ? '— (elle doğrulayın)' : h('span', { class: r.feedAmp.okIz ? 'ok' : 'bad' }, `${fmt(r.feedAmp.IzC, 1)} A ${r.feedAmp.okIz ? '≥' : '<'} ${r.main} A`)),
        (() => { const v = r.rows.filter((x) => x.virtual); return v.length ? h('div', {}, 'Tali pano çıkışları: ', ...v.map((x) => h('span', { class: x.okIz === false || x.pct > x.lim + 1e-9 ? 'bad' : 'ok', style: 'margin-right:10px' }, `${x.no.slice(1)} ${fmt(x.P, 2)} kW, I=${fmt(x.I, 1)} A, ${x.curve}${x.InUsed} A, ${x.cable}, %e ${fmt(x.pct, 2)}${x.IzC != null ? `, Iz′ ${fmt(x.IzC, 0)} A` : ''}`))) : ''; })(),
        r.mainSel ? h('div', {}, `Seçicilik ${r.mainSelUp} → ana şalter ${pn.mainKind === 'MCCB' ? 'MCCB' : pn.mainCurve || 'C'}${r.main} A: `, h('span', { class: r.mainSel.level === 'tam' ? 'ok' : r.mainSel.level === 'yok' ? 'bad' : '' }, levelText(r.mainSel))) : '',
        r.warnMain ? h('div', { class: 'bad' }, `Ana şalter ${r.main} A < talep akımı`) : '',
        (() => { if (ik3In) ik3In.placeholder = r.ik3Auto ? fmt(r.Ik3, 2) : ''; return ''; })(),
        (() => { if (zeIn) zeIn.placeholder = r.zeDerived ? fmt(r.Ze, 3) : ''; return r.Ze != null ? h('div', {}, `Ze ${r.zeDerived ? (r.zeFrom === 'IEC 60909' ? '(IEC 60909 faz-PE döngüsünden, Dyn trafo Z(0)T = Z(1)T)' : '(üst panodan türetildi)') : '(elle)'} = ${fmt(r.Ze, 3)} Ω   I"k1min = cmin·U0/Ze = ${fmt(r.Ik1min / 1000, 3)} kA`) : h('div', { class: 'bad' }, 'Ze yok: otomatik kesme kontrolü yapılmıyor — Ze girin veya "Kaynak / trafo (IEC 60909)" verilerini tanımlayın'); })(),
        h('div', {}, `Kaynaktan pano girişine Σ%e = ${fmt(r.cumFeed ?? r.feed.pct, 2)}${pn.parent ? ` (üst pano: ${pn.parent})` : ' (doğrudan kaynaktan beslenir)'}   En kötü devre sonu Σ%e = `, (() => { const real = r.rows.filter((x) => !x.virtual); const m = Math.max(...real.map((x) => x.cum ?? x.pct), 0); const bad = real.some((x) => x.limT != null && (x.cum ?? x.pct) > x.limT + 1e-9); return h('span', { class: real.some((x) => x.limT != null) ? (bad ? 'bad' : 'ok') : '' }, fmt(m, 2)); })(), +pn.limitTotal > 0 ? `  (Σ sınırı %${fmt(pn.limitTotal, 1)})` : SUPPLY[r.supply] ? `  (Σ sınırı: ${SUPPLY[r.supply].label.toLocaleLowerCase('tr')} — aydınlatma/priz %${fmt(SUPPLY[r.supply].aydinlatma, 1)}, motor/diğer %${fmt(SUPPLY[r.supply].motor, 1)})` : '  (Σ sınırı yok)'),
        r.Ik3 > 0 ? h('div', {}, `Kesme kapasitesi: Ik3 ${fmt(r.Ik3, 2)} kA${r.ik3Auto ? ' (IEC 60909 zincirinden)' : ''} `, h('span', { class: +pn.Icn >= r.Ik3 ? 'ok' : 'bad' }, +pn.Icn >= r.Ik3 ? `≤ Icn ${fmt(pn.Icn, 1)} kA UYGUN` : `> Icn ${fmt(pn.Icn || 0, 1)} kA — daha yüksek kesme kapasiteli cihaz veya kaskad (üretici tablosu) gerekir`)) : '',
        (() => {
          const all = r.rows.map((x) => ({ x, is: rowIssues(pn, x) }));
          const bad = all.filter((o) => o.is.some((i) => !i.warn)), warn = all.filter((o) => o.is.some((i) => i.warn));
          const lst = (arr, w) => arr.map((o) => h('div', { style: 'padding-left:10px' }, `${o.x.virtual ? o.x.no.slice(1) + ' beslemesi' : o.x.no}: ${o.is.filter((i) => !!i.warn === w).map((i) => i.text).join('; ')}`));
          return h('div', {},
            bad.length ? h('div', { class: 'bad' }, 'Uygun olmayan devreler:', ...lst(bad, false)) : h('div', { class: 'ok' }, 'Tüm devreler: In ≥ Ib, In ≤ Iz′, devre türüne göre %e ve Σ%e sınırı, KAK ek koruma' + (r.Ze != null ? ', otomatik kesme' : '') + (r.rows.some((x) => x.motor) ? ', motor kalkışı' : '') + ' sağlanıyor' + (r.Ze != null ? '' : ' (otomatik kesme için Ze gerekli)')),
            warn.length ? h('div', { style: 'color:#d29922' }, 'Uyarılar:', ...lst(warn, true)) : '');
        })());
      C.save();
    }
    const pick = h('select', { style: 'width:150px', title: 'Projedeki panolar', onchange: (e) => { C.current = C.project.list[+e.target.value]; C.save(); resolve(null); close(); setTimeout(panelDialog, 0); } },
      ...C.project.list.map((p, i) => h('option', { value: String(i), selected: p === pn }, p.parent ? `${p.name} ← ${p.parent}` : p.name)));
    const parentSel = h('select', { style: 'width:100px', title: 'Bu panoyu besleyen üst pano (boş: doğrudan kaynak / trafo / sayaç)', onchange: (e) => { pn.parent = e.target.value; refresh(); } }, h('option', { value: '' }, '— kaynak —'));
    const blocked = C.descendants(pn.name);
    for (const p of C.project.list) if (!blocked.has(p.name)) parentSel.append(h('option', { value: p.name, selected: pn.parent === p.name }, p.name));
    const nameIn = h('input', { value: pn.name, style: 'width:90px', onchange: (e) => {
      const nv = e.target.value.trim();
      if (!nv || C.project.list.some((p) => p !== pn && p.name === nv)) { toast('Pano adı boş veya kullanımda', true); e.target.value = pn.name; return; }
      for (const p of C.project.list) if (p.parent === pn.name) p.parent = nv;
      pn.name = nv; refresh();
    } });
    let zeIn, ik3In;
    const projBar = h('div', { class: 'row', style: 'flex-wrap:wrap;gap:8px;margin-bottom:6px' },
      h('label', {}, 'Proje panoları', pick),
      h('button', { class: 'btn small', type: 'button', title: 'Bu panodan beslenen yeni tali pano', onclick: () => {
        let k = C.project.list.length + 1; while (C.project.list.some((p) => p.name === `TP-${k}`)) k++;
        const np = newPanel(); np.name = `TP-${k}`; np.parent = pn.name; np.circuits = np.circuits.slice(0, 2); np.feeder = { cable: 'NYY 5x10', L: 25, S: 10, mat: 'Cu' };
        C.project.list.push(np); C.current = np; C.save(); resolve(null); close(); setTimeout(panelDialog, 0);
      } }, '+ Tali pano'),
      h('button', { class: 'btn small danger', type: 'button', onclick: async () => {
        if (C.project.list.length < 2) { toast('Projede en az bir pano kalmalı', true); return; }
        resolve(null); close();
        if (!(await C.confirm('Panoyu sil', `${pn.name} silinsin mi? Tali panoları bunun üst panosuna bağlanır.`, 'Sil'))) { panelDialog(); return; }
        for (const p of C.project.list) if (p.parent === pn.name) p.parent = pn.parent || '';
        C.project.list.splice(C.project.list.indexOf(pn), 1); C.current = C.project.list[0]; C.save(); panelDialog();
      } }, 'Panoyu sil'),
      h('button', { class: 'btn small', type: 'button', title: 'Şebeke ve trafo verileri — IEC 60909 kısa devre zinciri', onclick: () => { resolve(null); close(); setTimeout(sourceDialog, 0); } }, 'Kaynak / trafo (IEC 60909)'),
      h('label', {}, 'Üst pano', parentSel),
      h('label', { title: 'Tesisin beslenme şekli (kök panoda belirlenir, tali panolar devralır): kaynaktan toplam Σ%e sınırını belirler — sayaçtan: aydınlatma/priz %1,5, motor/diğer %3; kendi trafosunun AG çıkışından: aydınlatma/priz %6,5, motor/diğer %8 (Elektrik İç Tesisleri Yönetmeliği; proje şartnamesiyle doğrulayın)' }, 'Besleme',
        (() => { const sl = h('select', { style: 'width:150px', disabled: !!pn.parent, onchange: (e) => { pn.supply = e.target.value; refresh(); } }, h('option', { value: '', selected: !pn.supply }, '— Σ kontrolü yok —')); for (const [k, v] of Object.entries(SUPPLY)) sl.append(h('option', { value: k, selected: pn.supply === k }, v.label)); return sl; })()),
      h('label', { title: 'Kaynaktan son devreye toplam gerilim düşümü sınırı — girilirse tüm devre türleri için besleme şeklinden gelen sınırların yerine kullanılır. Boş: besleme şekline göre' }, 'Σ%e sınırı (elle)', num(pn, 'limitTotal', 50, '0.1')));
    const head = h('div', { class: 'row', style: 'flex-wrap:wrap;gap:8px' },
      h('label', {}, 'Pano adı', nameIn), h('label', {}, 'Eşzamanlılık ks', num(pn, 'ks', 60, '0.05')), h('label', {}, 'U (3F) V', num(pn, 'U', 60)), h('label', {}, 'U (1F) V', num(pn, 'U1', 60)),
      h('label', {}, "x' Ω/km", num(pn, 'x', 60, '0.01')),
      h('label', { title: 'Devre (pano içi) gerilim düşümü sınırları, devre türüne göre (%). Varsayılan: Elektrik İç Tesisleri Yönetmeliği sayaçtan sonraki değerleri — proje şartnamesine göre değiştirilebilir. "Diğer" besleme kabloları için de kullanılır.' }, '%e aydınl./priz/motor/diğer',
        h('span', { class: 'row', style: 'gap:2px' }, num(pn, 'limitLight', 50, '0.1'), num(pn, 'limitSocket', 50, '0.1'), num(pn, 'limitMotor', 50, '0.1'), num(pn, 'limit', 50, '0.1'))),
      h('label', {}, 'Güzergâh payı %', num(pn, 'routeExtra', 50)),
      h('label', { title: 'Çizimden alınan linye boylarına her devre için eklenecek düşey iniş/çıkış payı (m). Proje kabulüdür.' }, 'Düşey pay m', num(pn, 'vertical', 50)),
      h('label', { title: Object.entries(METHODS).map(([k, v]) => v).join('\n') }, 'Döşeme', selc(pn, 'method', Object.keys(METHODS), 52)), h('label', { title: 'Hava sıcaklığı (A–F yöntemleri, B.52.14)' }, 'Ortam °C', num(pn, 'ambient', 50)),
      h('label', { title: 'Aynı güzergâhta yan yana / demet halindeki devre sayısı (IEC 60364-5-52 Tablo B.52.17)' }, 'Gruplama', num(pn, 'group', 44, '1')),
      h('label', { title: Object.values(GROUP_MODES).join('\n') }, 'Düzen', (() => { const sl = h('select', { style: 'width:150px', onchange: (e) => { pn.groupMode = e.target.value; refresh(); } }); for (const [k, v] of Object.entries(GROUP_MODES)) sl.append(h('option', { value: k, selected: (pn.groupMode || 'bunch') === k }, v)); return sl; })()),
      h('label', { title: 'D1/D2 (gömülü) için toprak sıcaklığı (B.52.15, referans 20 °C)' }, 'Toprak °C', num(pn, 'groundTemp', 50)),
      h('label', { title: 'D1/D2: toprak ısıl direnci düzeltmesi (IEC 60364-5-52 B.52.16). Boş: 1 (2,5 K·m/W)' }, 'kρ', num(pn, 'ksoil', 44, '0.01')),
      h('label', { title: 'D1/D2: gömülü kablolar için gruplama katsayısı (B.52.18 / B.52.19, kablo aralığına göre). Boş: 1' }, 'kg göm.', num(pn, 'kgBuried', 44, '0.01')),
      h('label', { title: 'Pano baralarındaki en büyük üç faz kısa devre akımı (Hesap → Trafo kısa devre akımı veya dağıtım şirketi verisi)' }, 'Ik3 kA', ik3In = num(pn, 'Ik3', 50, '0.1')),
      h('label', { title: 'Devre kesicilerin anma kısa devre kesme kapasitesi (IEC 60898-1 Icn / IEC 60947-2 Icu)' }, 'Icn kA', num(pn, 'Icn', 44, '0.5')),
      h('label', { title: 'Panoya kadar faz-PE döngü empedansı (ölçüm veya hesap). Boş: tali panoda üst panodan türetilir (Ze üst + 1,2·L/(k·S) + 1,2·L/(k·S_PE)); kök panoda kaynak/trafo tanımlıysa IEC 60909 faz-PE döngüsünden (Dyn, Z(0)T = Z(1)T) türetilir' }, 'Ze Ω', zeIn = num(pn, 'Ze', 60, '0.01')),
      h('label', { title: 'Pano girişindeki ana / yangın KAK (4P). Boş: yok' }, 'Ana KAK mA / tip', h('span', { class: 'row', style: 'gap:2px' }, (() => { const sl = h('select', { style: 'width:62px', onchange: (e) => { pn.mainRcd = e.target.value === '' ? '' : +e.target.value; refresh(); } }, h('option', { value: '', selected: !(+pn.mainRcd > 0) }, 'yok')); for (const v of [30, 100, 300, 500]) sl.append(h('option', { value: String(v), selected: +pn.mainRcd === v }, String(v))); return sl; })(), selc(pn, 'mainRcdType', RCD_TYPES, 44))),
      h('label', { title: 'Ana şalter tipi: MCB (IEC 60898-1) veya MCCB (IEC 60947-2, ani açma ayarı Ii)' }, 'Ana şalter', selc(pn, 'mainKind', ['MCB', 'MCCB'], 64)), h('label', {}, 'Eğri', selc(pn, 'mainCurve', ['B', 'C', 'D'], 44)),
      h('label', { title: 'Boş/0: talep akımından otomatik' }, 'In A', num(pn, 'mainIn', 54, '1')), h('label', { title: 'MCCB ani açma ayarı (A), ±%20 tolerans kabul edilir' }, 'Ii A', num(pn, 'mainIi', 60, '1')),
      h('label', { title: 'Bu panoyu besleyen, üst panodaki çıkış koruması (seçicilik için). Boş: ana şalter anma akımı' }, 'Besleme koruması', selc(pn.feeder, 'curve', ['B', 'C', 'D'], 44)), h('label', {}, 'In A', num(pn.feeder, 'In', 54, '1')),
      h('label', {}, 'Besleme kablosu', txt(pn.feeder, 'cable', 110)), h('label', {}, 'L (m)', num(pn.feeder, 'L', 60)), h('label', {}, 'S (mm²)', num(pn.feeder, 'S', 60)), h('label', { title: 'Besleme kablosunun PE (koruma) iletkeni kesiti; boş: faz kesitine eşit' }, 'S_PE', num(pn.feeder, 'Spe', 50)));
    const table = h('table', { class: 'count-table panel-table' },
      h('thead', {}, h('tr', {}, ...['No', 'Açıklama', 'Tür', 'Faz', 'P kW', 'η / kst', 'cos φ', 'L m', 'S mm²', 'Kablo', 'Eğri', 'In A', 'KAK mA / tip', 'Döş.', 'Iz elle', 'I A', '%e', 'Σ%e', "Iz' A", 'Zs Ω', 'Seç.', ''].map((t) => h('th', {}, t)))), body);
    const actions = h('div', { class: 'actions', style: 'flex-wrap:wrap' },
      h('button', { class: 'btn', type: 'button', onclick: () => { const n = pn.circuits.length + 1; pn.circuits.push({ no: String(n), desc: 'Priz', kind: 'priz', phase: 'L1', P: 1, cos: 0.9, L: 20, cable: 'NYM 3x2,5', S: 2.5, curve: 'B', In: 0, rcd: true, rcdIdn: 30, rcdType: 'A' }); rows(); refresh(); } }, '+ Devre'),
      h('button', { class: 'btn', type: 'button', title: "Kesiti yetersiz devreleri In ≤ Iz' ve %e sınırını sağlayan en küçük standart kesite büyütür", onclick: () => { const ch = sizeCircuits(pn); rows(); refresh(); toast(ch.length ? ch.map((x) => `${x.no}: ${x.from}→${x.to} mm²`).join(', ') : 'Tüm kesitler yeterli'); } }, 'Kesitleri boyutlandır'),
      h('button', { class: 'btn', type: 'button', title: 'Tek fazlı devreleri büyükten küçüğe en az yüklü faza dağıtır', onclick: () => { balancePhases(pn); rows(); refresh(); toast('Fazlar dengelendi'); } }, 'Fazları dengele'),
      h('button', { class: 'btn', type: 'button', onclick: () => C.saveBlob(`${pn.name}_cetvel.csv`, panelCsv(pn, C.project.list, C.project.source), 'text/csv', [{ name: 'CSV', extensions: ['csv'] }]) }, 'CSV (Excel)'),
      h('button', { class: 'btn', type: 'button', onclick: async () => { if (await C.confirm('Projeyi sıfırla', 'Tüm panolar silinip örnek pano yüklensin mi?', 'Evet')) { C.setProject({ list: [newPanel()], cur: 0 }); panelDialog(); } } }, 'Sıfırla'),
      h('span', { style: 'flex:1' }),
      h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, 'Kapat'),
      h('button', { class: 'btn', type: 'button', title: 'DEVRE komutuyla atanmış sembollerden güçleri (ΣGUC) ve linye güzergâhlarından boyları cetvele aktarır', onclick: () => {
        const r = syncPanel(pn, doc, unitToMeter(doc.units), { extraPct: +pn.routeExtra || 0, vertical: +pn.vertical || 0 });
        const un = collectCircuits(doc).unassigned.length;
        rows(); refresh();
        toast(`${r.added.length ? `Eklenen devre: ${r.added.join(', ')}. ` : ''}${r.changes.length ? r.changes.join('; ') : 'Değişiklik yok'}${un ? ` — ${un} yük sembolü henüz bir devreye atanmamış (DEVRE komutu)` : ''}`);
      } }, 'Çizimden güncelle'),
      h('button', { class: 'btn', type: 'button', title: 'Tüm panolar için hesap raporu (PDF)', onclick: () => { resolve(null); close(); setTimeout(app.reportDialog, 0); } }, 'Hesap raporu'),
      h('button', { class: 'btn', type: 'button', title: 'Kablo boyları, şalt malzemesi ve sembol adetleri', onclick: () => { resolve(null); close(); setTimeout(boqDialog, 0); } }, 'Metraj'),
      h('button', { class: 'btn', type: 'button', title: 'Projedeki tüm panoların besleme ağacı', onclick: () => { resolve(true); close(); if (!doc.items.size && !app.fileName) C.newDrawing(); app.panelPlaceMode = 'riser'; editor.run('panelplace'); } }, 'Kolon şeması'),
      h('button', { class: 'btn primary', type: 'button', onclick: () => { resolve(true); close(); if (!doc.items.size && !app.fileName) C.newDrawing(); app.panelPlaceMode = 'sld'; editor.run('panelplace'); } }, 'Tek hat + cetveli çizime yerleştir'));
    f.append(h('h2', {}, 'Pano hesap cetveli ve tek hat şeması'), projBar, head, h('div', { style: 'overflow:auto;max-height:52vh' }, table), sumBox,
      h('p', { class: 'note' }, 'I = Pel/(√3·U·cosφ) (3F) veya Pel/(U·cosφ) (1F); motorda P mil gücüdür, Pel = P/η (η boşsa 0,85). Koruma "oto": I değerinden büyük ilk standart anma akımı (In ≥ Ib). Motor kalkışı: MCB ani açmama sınırı (B 3·In, C 5·In, D 10·In) ≥ 1,2·kst·Ib; aşırı yük koruması termik röle / motor koruma şalteri ile yapılmalıdır. Iz′: IEC 60364-5-52 Tablo B.52.2–B.52.5 (A1, B1, B2, C, D1, D2) ve B.52.10 / B.52.12 (E, F), PVC (NYM, NYY, H05VV/H07V) / XLPE (N2X…), bakır, 1F 2 / 3F 3 yüklü iletken; × kθ (B.52.14 hava, B.52.15 toprak) × kg (B.52.17; gömülüde elle) × kρ (gömülü, elle). Al iletken ve 60 °C kauçuk (H05RN/H07RN) kablolarda "Iz elle" zorunludur. %e sınırı devre türüne göre; Σ%e sınırı besleme şekline göre (veya elle). Otomatik kesme (TN, IEC 60364-4-41): Zs = Ze + 1,2·L/(k·S) + 1,2·L/(k·S_PE), Ia = 5/10/20·In (B/C/D); sağlanmayan devrede KAK varsa Zs·IΔn ≤ U0 (yalnız TN-S, 411.4.5; "K" işareti). Kök panoda Ze boşsa ve kaynak/trafo tanımlıysa IEC 60909 faz-PE döngüsünden, tali panoda üst panodan türetilir. Priz devrelerinde ≤ 30 mA KAK aranır (411.3.3). Kesme kapasitesi: Ik3 ≤ Icn. Seçicilik: IEC 60898-1 / 60947-2 standart açma noktalarıyla (✓ tam, ~ kısmi — aşırı yük bantları örtüşürse en fazla kısmi —, ✗ yok; tıklayınca zaman–akım grafiği). Çok panolu projede tali pano talebi (kendi ks’si uygulanmış) üst panoya 3F çıkış olarak eklenir ve üst panonun ks’si bu toplamın üzerine yeniden uygulanır — eşzamanlılık yalnız bir kez uygulanacaksa üst pano ks=1 girilmelidir. Veriler bu tarayıcıda ve .vcad dosyasında saklanır.'),
      actions);
    rows(); refresh();
  }).then(() => dlg.classList.remove('wide'));
}
