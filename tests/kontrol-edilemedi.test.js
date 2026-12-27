// Yapılmamış denetim "UYGUN / GEÇTİ" yazmaz: trafo penceresi Icn, yalnız yedekli pano, rapor ve CSV
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { kur, El, bekle } from './_bosdeger.js';
import { newPanel, exampleCircuits, computeProject, panelStatus, panelCsv } from '../src/panel.js';
import { electricalReport } from '../src/elreport.js';
import { initPanelUI, sourceDialog } from '../src/ui/panel-ui.js';

const SRC = { SkQ: '', Sr: 100, uk: 4, Pk: 1, Ur: 400, c: 1.1 };
const pano = (o = {}) => { const p = newPanel(); Object.assign(p, { name: 'P1', Ze: 0.2, Ik3: '', Icn: 6, circuits: exampleCircuits().slice(0, 1) }, o); p.feeder = { cable: 'NYY 5x16', L: 10, S: 16, mat: 'Cu', ...o.feeder }; return p; };
class Belge { constructor() { Belge.s = []; } build() { return new Uint8Array(); } space() {} newPage() {} heading(x) { Belge.s.push(x); } para(x) { Belge.s.push(x); } kv(r) { Belge.s.push(JSON.stringify(r)); } table(_c, r) { for (const x of r) Belge.s.push((x.cells || x).join(' | ')); } }
const rapor = async (list, src = null) => { await electricalReport(list, {}, src, { Doc: Belge }); return Belge.s.join('\n'); };

test('trafo penceresi: birimi şüpheli Icn ya da bilinmeyen Ik3 yeşil karşılaştırma göstermez', async () => {
  const bak = async (p) => {
    const project = { list: [p], cur: 0, source: { ...SRC }, ext: {} }, H = kur({ project }); El.prototype.showModal ||= () => {};
    initPanelUI({ project, current: p, save() {}, projectResult: () => null, descendants: () => new Set() });
    sourceDialog(); await bekle(); const td = H.form.querySelectorAll('tr').at(-1).querySelectorAll('td')[8]; return { cls: td.children[0].getAttribute('class') || '', s: td.textContent };
  };
  let r = await bak(pano({ Icn: 6000 })); assert.doesNotMatch(r.cls, /ok|bad/); assert.match(r.s, /kontrol edilemedi/);
  r = await bak(pano({ feeder: { S: '', cable: '' } })); assert.doesNotMatch(r.cls, /ok/); assert.doesNotMatch(r.s, /≥/);
  r = await bak(pano({ Icn: 10 })); assert.equal(r.cls, 'ok'); assert.match(r.s, /≥ Ik3/);
});

test('yalnız yedek devreli pano UYGUN değildir: CSV, durum ve rapor denetim yapılmadığını yazar', async () => {
  const p = pano({ Ik3: 3 }); p.circuits = [{ ...p.circuits[0], desc: 'Yedek', P: '', L: '' }];
  const res = computeProject([p]).get('P1'); assert.equal(panelStatus(p, res).status, 'spare');
  const csv = panelCsv(p, [p]); assert.doesNotMatch(csv, /Denetim: UYGUN/); assert.match(csv, /yalnız yedek devre/);
  const s = await rapor([p]); assert.doesNotMatch(s, /sağlanmaktadır/); assert.match(s, /yapılmayan panolar: P1/);
});

test('rapor: ana şalter hesaplanamıyorsa null yazılmaz', async () => {
  for (const mainKind of ['MCB', 'MCCB']) { const s = await rapor([pano({ U: '', mainIn: '', mainKind })]); assert.doesNotMatch(s, /null/); assert.match(s, mainKind === 'MCB' ? /MCB C\? A/ : /MCCB \? A, Ii = \? A/); }
});

test('pano CSV: karara esas olan hesaplanmış Ik3 kaynağıyla yazılır; elle girilen değer aynen kalır', () => {
  const p = pano(), ik = computeProject([p], SRC).get('P1').Ik3; assert.ok(ik > 0);
  assert.match(panelCsv(p, [p], SRC), new RegExp(`${String(ik).replace('.', '[.,]')} \\(IEC 60909\\) / 6`));
  assert.match(panelCsv(pano({ Ik3: 5 }), [pano({ Ik3: 5 })], SRC), /5 \/ 6/);
});
