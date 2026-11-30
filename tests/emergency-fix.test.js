// EN 1838 acil aydınlatma — inceleme düzeltmeleri: tek geri alma adımı / işaretleyici sahipliği, yüksek risk düzgünlük tanımı,
// ortak yüz yönü kabulü, ekipman noktası ölçüsünün 2013 tablosuyla tutarlılığı. Veriler kurgusaldır.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registry, setHost } from '../src/ext-api.js';
import * as EM from '../src/ext/emergency.js';
import { CadDocument } from '../src/document.js';
import { ensureSymbolBlock } from '../src/symbols.js';
import { DEFAULT_RULES, rulesTable, validateRules, highRisk, emphasisCheck, sampleEmergencyType, toFindings, summaryLine } from '../src/light/emergency.js';
import { prepareScene } from '../src/light/illum.js';

const near = (a, b, tol = 1e-9) => assert.ok(Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)), `beklenen ${b}, bulunan ${a}`);

function setup() {
  const doc = new CadDocument();
  ensureSymbolBlock(doc, 'VC_ACIL_AYD');
  const project = { ext: {} };
  const ed = { doc, sel: new Set(), ucs: { a: 0 }, run(n) { const a = registry.commands[String(n).toUpperCase()] || n; return registry.actions[a]?.(this, H.app); } };
  const H = {
    app: { inLayout: false, message() {} }, editor: ed, get doc() { return doc; }, get modelDoc() { return doc; },
    h: () => ({ append() {}, replaceChildren() {} }), toast() {}, openDlg: () => Promise.resolve(null),
    project: () => project, saveProject() {}, unitMm: () => 1, saveBlob() {},
  };
  ed.app = H.app;
  setHost(H);
  return { doc, ed };
}
const ins = (name, x, y, extra = {}) => ({ type: 'INSERT', layer: 'E-ACIL', colorIndex: 256, name, insertionPoint: { x, y, z: 0 }, xScale: 600, yScale: 600, zScale: 600, rotation: 0, ...extra });
const pl = (pts) => ({ type: 'LWPOLYLINE', layer: '0', flag: 0, vertices: pts.map(([x, y]) => ({ x, y })) });
const markers = (doc) => [...doc.items.values()].filter((it) => it.e.layer === EM.LAYER && it.e[EM.MARKER_FLAG]);

test('KACISYOLU: etiket + işaretleyiciler tek geri alma adımı; salt denetim adım eklemez; kullanıcı nesnesi korunur', () => {
  const { doc, ed } = setup();
  const [, r] = doc.addEntities('ç', [ins('VC_ACIL_AYD', 5000, 0), pl([[0, 0], [40000, 0]])]);
  const [own] = doc.addEntities('kullanıcı', [{ type: 'LINE', layer: EM.LAYER, startPoint: { x: 0, y: 1000, z: 0 }, endPoint: { x: 1000, y: 1000, z: 0 } }]);
  const n0 = doc.undoStack.length;
  const { res } = EM.cmdRoute(ed, [r], { width: 1 });
  assert.ok(res.findings.some((f) => f.code.startsWith('EM.KACIS')), 'karanlık yol: işaretleyici üretilir');
  assert.equal(doc.undoStack.length, n0 + 1, 'tek geri alma adımı');
  assert.match(doc.undoStack.at(-1).label, /Kaçış yolu \(1\)/);
  assert.ok(markers(doc).length > 0);
  // salt denetim: sonuç değişmediyse geri alma yığını büyümez, kullanıcının çizdiği nesne silinmez
  EM.runAndReport(ed);
  EM.runAndReport(ed);
  assert.equal(doc.undoStack.length, n0 + 1);
  assert.ok(doc.items.has(own), 'E-ACIL-HESAP katmanındaki kullanıcı nesnesi korunur');
  // bir U: etiket ve işaretleyiciler birlikte geri alınır
  doc.undo();
  assert.equal(doc.items.get(r).e._acil, undefined);
  assert.equal(markers(doc).length, 0);
  assert.ok(doc.items.has(own));
  doc.redo();
  assert.deepEqual(doc.items.get(r).e._acil, { k: 'route', w: 1 });
  assert.ok(markers(doc).length > 0);
  // sonuç değişince (yol kaldırılır) işaretleyiciler tek adımda temizlenir, kullanıcı nesnesi kalır
  const n1 = doc.undoStack.length;
  EM.tagEntities(doc, [r], null, 'Acil etiketi kaldırıldı');
  EM.runAndReport(ed);
  assert.equal(doc.undoStack.length, n1 + 2);
  assert.equal(markers(doc).length, 0);
  assert.ok(doc.items.has(own));
  // işaretleyici bayrağı DXF XDATA alanı olarak gidiş-dönüş yapar
  const f = registry.xdataFields.find((x) => x.key === EM.MARKER_FLAG);
  const back = {}; f.set(back, f.get({ [EM.MARKER_FLAG]: 1 }));
  assert.equal(back[EM.MARKER_FLAG], 1);
  assert.equal(f.get({}), undefined);
});

test('yüksek risk düzgünlüğü: varsayılan Emin/Emax (güvenli yönde), tabloyla Emin/Ē seçilebilir', () => {
  assert.equal(DEFAULT_RULES.yuksek_risk.uo_tanim, 'max');
  assert.ok(DEFAULT_RULES.yuksek_risk.uo_not && DEFAULT_RULES.yuksek_risk.kullanici_dogruladi === false);
  const T = sampleEmergencyType(2000);
  const sc = prepareScene([{ x: 0, y: 0, z: 2.5, type: T }], [T], { MF: 1 });
  const area = { ring: [0, 0, 6, 0, 6, 6, 0, 6], Etask: 100 };
  const a = highRisk(sc, area, { spacing: 0.5 });
  near(a.checks[1].value, a.Emin / a.Emax);
  assert.equal(a.uoDef, 'max');
  near(a.U0, a.Emin / a.Eavg, 1e-12);
  assert.ok(a.Emin / a.Emax < a.U0, 'max:min okuması daha sıkı');
  const b = highRisk(sc, area, { spacing: 0.5, rules: rulesTable({ yuksek_risk: { uo_tanim: 'ort' } }) });
  near(b.checks[1].value, b.Emin / b.Eavg);
  // eşik iki tanımın arasında: max okumasında başarısız, ort okumasında başarılı
  const mid = (a.Emin / a.Emax + a.U0) / 2;
  const m1 = highRisk(sc, area, { spacing: 0.5, rules: rulesTable({ yuksek_risk: { uo_min: mid } }) });
  const m2 = highRisk(sc, area, { spacing: 0.5, rules: rulesTable({ yuksek_risk: { uo_min: mid, uo_tanim: 'ort' } }) });
  assert.equal(m1.checks[1].ok, false);
  assert.equal(m2.checks[1].ok, true);
  assert.ok(toFindings([m1]).some((f) => f.code === 'EM.YR.UO' && /Emin\/Emax/.test(f.message)));
  assert.match(summaryLine(m1), /Emin\/Emax/);
  assert.ok(validateRules(rulesTable({ yuksek_risk: { uo_tanim: 'x' } })).some((e) => /uo_tanim/.test(e)));
  assert.deepEqual(validateRules(rulesTable({ yuksek_risk: { uo_tanim: 'ort' } })), []);
});

test('yüz yönü: az verilmeyen vurgu noktası işaretle aynı kabulü kullanır (dönüş 0 → −Y)', () => {
  const { doc, ed } = setup();
  const [, fire] = doc.addEntities('ç', [ins('VC_ACIL_AYD', 1000, 0), ins('YANGIN_DOLABI', 1000, 1500)]);
  const r = EM.cmdEmphasis(ed, [fire], { kind: 'yangin', az: '' }).res.results.find((x) => x.kind === 'emphasis');
  near(r.point.az, -90, 1e-12);
  near((EM.faceDir(doc.items.get(fire).e) * 180) / Math.PI, -90, 1e-12);
  near((EM.faceDir({ rotation: Math.PI / 2 }) * 180) / Math.PI, 0, 1e-12);
  // açık az değeri dönüşe üstün gelir
  const r2 = EM.cmdEmphasis(ed, [fire], { kind: 'yangin', az: '45' }).res.results.find((x) => x.kind === 'emphasis');
  near(r2.point.az, 45, 1e-12);
});

test('ekipman noktası: varsayılan ölçü 2013 tablosuyla tutarlı Eh (zemin); Ev açıkça seçilir', () => {
  assert.equal(DEFAULT_RULES.vurgu.ekipman_olcu, 'Eh');
  assert.match(DEFAULT_RULES.surum, /2013/);
  const T = sampleEmergencyType(1000);
  const sc = prepareScene([{ x: 0, y: 0, z: 2.5, type: T }], [T], { MF: 1 });
  const p = { x: 1, y: 0, kind: 'yangin', az: 180 };
  const [d] = emphasisCheck(sc, [p]);
  assert.equal(d.measure, 'Eh');
  assert.match(d.checks[1].label, /Eh \(zemin\)/);
  near(d.E, (1000 * 2.5 * 2.5) / (Math.PI * (2.5 * 2.5 + 1) ** 2), 1e-3);
  assert.equal(emphasisCheck(sc, [p], { measure: 'Ev' })[0].measure, 'Ev');
  assert.equal(emphasisCheck(sc, [p], { rules: rulesTable({ vurgu: { ekipman_olcu: 'Ev' } }) })[0].measure, 'Ev');
});
