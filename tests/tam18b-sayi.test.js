// Adet alanları: kesirli devre / kablo / çubuk sayısı yuvarlanıp onaylanmaz. Beklenen değerler elle hesaptır.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { izCorrected, groupFactor, groupBeyondTable } from '../src/ampacity.js';
import { newPanel, computePanel, panelStatus } from '../src/panel.js';
import { compInputError } from '../src/compensation.js';
import { gridLayout } from '../src/earthgrid.js';
import { sizeCable } from '../src/pv/dccable.js';
import { analyzePvElec } from '../src/pv/elecdesign.js';
import { estimateIO } from '../src/plcsize.js';
import { mapRows } from '../src/catalog-import.js';
import { getHost, setHost } from '../src/ext-api.js';
import { showCalcKind, renderCalc, calcNoteState } from '../src/ui/calc-panel.js';
import { MOD, INV, SITE } from './pvstrings-fixtures.js';

const pano = (group) => ({ ...newPanel(), name: 'A', ks: 1, U: 400, U1: 230, method: 'C', ambient: 30, groupMode: 'bunch', group, main: 40, Ze: 0.25, Ik3: 0.9, Icn: 6, feeder: { cable: 'NYY 4x95', L: 10, S: 95, mat: 'Cu' },
  circuits: [{ no: '1', desc: 'Isıtıcı', kind: 'diger', phase: '3F', P: 10, cos: 1, L: 10, S: 4, mat: 'Cu', cable: 'NYY 5x4', In: 32, curve: 'B' }] });

test('gruplama 1,4: Iz′ üst sınırdır; yetiyorsa kontrol edilemedi, yetmiyorsa uygun değil', () => {
  // 4 mm² Cu PVC, C yöntemi, 3 yüklü iletken: Iz = 32 A. 2 devre: 32·0,8 = 25,6 A < 32 A
  const row = (g) => computePanel(pano(g)).rows[0];
  assert.equal(row(1).okIz, true); assert.equal(row(2).okIz, false); assert.equal(+row(2).IzC.toFixed(1), 25.6);
  for (const g of [1.4, '1,4', 1.9]) { assert.equal(row(g).okIz, null, String(g)); const p = pano(g); assert.notEqual(panelStatus(p, computePanel(p)).status, 'ok'); }
  assert.deepEqual(izCorrected(4, { group: 1.4 }).izMiss, ['group']);
  assert.deepEqual(izCorrected(4, { group: 1.4, method: 'D1' }).izMiss, ['group']);
  const p = pano(1.4); p.circuits[0].In = 40; assert.equal(computePanel(p).rows[0].okIz, false); // 40 > 32: kesin uygunsuz
  // doğrudan çağıran: güvenli yana (üst devre sayısı)
  assert.equal(groupFactor(1.4), 0.8); assert.equal(groupFactor(2), 0.8); assert.equal(groupFactor(1), 1); assert.equal(groupBeyondTable(20.2), true);
});

test('paralel kablo 2, gruplama 1,4: kesirli devre sayısı kalır', () => {
  const p = pano(1.4); p.circuits[0].n = 2;
  assert.equal(computePanel(p).rows[0].okIz, null);
});

const node = (tag, attrs, ...kids) => { const flat = (k) => k.flat().filter((x) => x != null && x !== ''); return { tag, attrs: attrs || {}, value: attrs?.value ?? '', kids: flat(kids), replaceChildren(...k) { this.kids = flat(k); }, append(...k) { this.kids.push(...flat(k)); } }; };
const walk = (n, fn) => { if (n && typeof n === 'object') { fn(n); for (const k of n.kids) walk(k, fn); } };
const text = (n) => (typeof n === 'object' ? n.kids.map(text).join('') : String(n));
function hesap(tur, alan) {
  const box = node('div'), once = getHost();
  setHost({ h: node, $: () => box, fmt: (v, d = 2) => String(+(+v).toFixed(d)), toast() {}, app: { selBox: () => null }, editor: {}, modelDoc: null });
  try {
    showCalcKind(tur); renderCalc();
    const all = []; walk(box, (n) => all.push(n));
    for (const [ad, v] of Object.entries(alan)) {
      const g = all.find((n) => n.tag === 'label' && text(n) === ad), par = all.find((n) => n.kids.includes(g)); assert.ok(g, ad);
      let el = par.kids[par.kids.indexOf(g) + 1]; if (el.tag !== 'input') el = el.kids.find((n) => n.tag === 'input');
      el.attrs.oninput({ target: { value: String(v) } });
    }
    let res = '', kapali = false; const cls = [];
    walk(box, (n) => { if (n.attrs.class === 'result') { res = text(n); walk(n, (k) => { if (k.attrs.class === 'ok') cls.push('ok'); if (k.attrs.class === 'bad') cls.push('bad'); }); } if (n.tag === 'button' && n.disabled) kapali = true; });
    return { res, cls, kapali };
  } finally { setHost(once); }
}

test('Hesap sekmesi: kesirli paralel kablo, gruplanan devre, çubuk ve kademe sayısı onaylanmaz', () => {
  // 3F 10 kW, cos φ 0,9, L = 100 m, 4 mm²: iki kablo sayılsaydı %e yarıya inerdi
  const bir = hesap('vd', { 'Uzunluk L [m]': 100, 'Sınır [%]': 2, 'Paralel kablo': 1 }); assert.deepEqual(bir.cls, ['bad']);
  const k = hesap('vd', { 'Paralel kablo': 1.5 });
  assert.match(k.res, /KONTROL EDİLEMEDİ/); assert.match(k.res, /Paralel kablo/); assert.deepEqual(k.cls, []); assert.equal(k.kapali, true); assert.equal(calcNoteState().last, null);
  assert.deepEqual(hesap('vd', { 'Paralel kablo': 2 }).cls, ['ok']);
  // 16 mm² PVC C: 76 A; In = 63 A. 1 devre uygun, 2 devre 60,8 A uygun değil
  assert.deepEqual(hesap('iz', { 'Gruplanan devre': 1 }).cls, ['ok']);
  assert.deepEqual(hesap('iz', { 'Gruplanan devre': 2 }).cls, ['bad']);
  const z = hesap('iz', { 'Gruplanan devre': 1.4 }); assert.deepEqual(z.cls, []); assert.match(z.res, /Gruplanan devre/);
  assert.match(hesap('earth', { 'Paralel çubuk sayısı n': 1.5 }).res, /Çubuk: KONTROL EDİLEMEDİ — eksik ya da geçersiz: n/);
  assert.match(compInputError({ P: 10, c1: 0.8, c2: 0.95, n: 2.5 }), /tam sayı/); assert.equal(compInputError({ P: 10, c1: 0.8, c2: 0.95, n: 2 }), null);
});

test('topraklama ağı, FV kabloları ve alt dizi: kesirli adet adıyla bildirilir', () => {
  assert.match(gridLayout({ Lx: 10, Ly: 10, mode: 'N', nX: 2.6, nY: 3 }).error, /tam sayı/); assert.equal(gridLayout({ Lx: 10, Ly: 10, mode: 'N', nX: 3, nY: 3 }).nX, 3);
  const o = { Ireq: 10, Iop: 10, L: 10, U: 600, vdLimit: 3, install: 'adjacent', Tamb: 40 };
  assert.equal(sizeCable({ ...o, group: 1 }).okIz, true);
  assert.equal(sizeCable({ ...o, group: 1.4 }).okIz, null); assert.equal(sizeCable({ ...o, group: 1.4 }).ok === true, false);
  const D = (cfg) => analyzePvElec({ id: 'fv-1', name: 'Çatı', module: MOD, inverter: { ...INV, inputsPerMppt: 1 }, site: SITE, config: { mppts: [{ ns: 18, np: 4 }], nInv: 1 } }, { combiner: 'yes', ...cfg }, { sit: { lps: false } });
  const bul = (r, code) => r.checks.filter((c) => c.code === code && c.ok == null).length;
  assert.equal(bul(D({ nSub: 2.4 }), 'PVE.BOX.NEED') > bul(D({ nSub: 2 }), 'PVE.BOX.NEED'), true);
  assert.equal(bul(D({ ac: { group: 1.4 } }), 'PVE.AC.CABLE') > bul(D({ ac: { group: 1 } }), 'PVE.AC.CABLE'), true);
});

test('PLC girişi: 2,5 motor için kart sayısı aşağı yuvarlanmaz', () => {
  assert.equal(estimateIO([{ counts: { DI: 4 }, qty: 2.5 }], { spare: 0 }).need.DI, 12); // 3·4
});

test('katalog tablosu: kesirli kutup sayısı yuvarlanmaz, satır numarasıyla bildirilir', () => {
  const r = mapRows([['Id', 'Tür', 'Üretici', 'In (A)', 'Kutup'], ['X1', 'MCB', 'Örnek', '16', '2,5'], ['X2', 'MCB', 'Örnek', '16', '3']]);
  assert.ok(r.warnings.some((w) => /tam sayı/.test(w.msg)), JSON.stringify(r.warnings));
  assert.ok(!r.warnings.some((w) => w.row === 3 && /tam sayı/.test(w.msg)));
});
