// PANO otomatik kesme, Lmax ve kesme kapasitesi satırın kendi kaydıyla (katalog / TCC); K–Z üst sınırları; kullanılmayan katalog kaydının iletisi.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newPanel, computeProject, panelCsv, rowIssues, rowStatus, panelStatus } from '../src/panel.js';
import * as SEL from '../src/selectivity.js';
import { dimensionProject } from '../src/net/dimension.js';
import { newTccDevice } from '../src/tcc/devices.js';
import { icnStatus } from '../src/rules/panel-level.js';

const row = (o) => ({ no: '1', desc: 'D', kind: 'diger', phase: '3F', P: 5, cos: 0.9, L: 20, cable: 'NYY 4x16', S: 16, curve: 'B', In: 16, ...o });
const pano = (o, ...circuits) => Object.assign(newPanel(), { name: 'ADP', Icn: 25, mainIn: 63, mainKind: 'MCB', circuits, feeder: { cable: 'NYY 4x120', L: 10, S: 120, mat: 'Cu' } }, o);
const recs = {
  tm: { id: 'tm', kind: 'MCCB', electrical: { In: [100, 160, 250], Icu_kA: 36 }, trip: { kind: 'TM', params: { Ir: 1, Ii_x: 12 } } },
  tmBos: { id: 'tmBos', kind: 'MCCB', electrical: { In: [160, 250], Icu_kA: 36 }, trip: { kind: 'TM', params: { Ir: 1 } } },
  etu: { id: 'etu', kind: 'MCCB', electrical: { In: [160], Icu_kA: 36 }, trip: { kind: 'ETU', params: { Ir: 1, tr: 10, Isd: 10, tsd: 0.1, Ii: 12 } } },
  b16: { id: 'b16', kind: 'MCB', electrical: { In: [16], Icn_kA: 6 }, trip: { kind: 'MCB', params: { curve: 'B' } } },
};
const lookup = (id) => recs[id] || null;
const bound = (fn) => { const off = SEL.setDeviceCatalog(lookup); try { return fn(); } finally { off(); } };
const near = (a, b, e = 0.5) => assert.ok(Math.abs(a - b) <= e, `${a} ≠ ${b}`);
const both = (list) => { const res = computeProject(list), D = dimensionProject({ list, cur: 0, ext: {} }, { catalog: lookup }); return { res, D }; };

test('satırın kendi TCC kaydı: PANO otomatik kesmeyi ve Lmax\'ı kaydın Ia\'sıyla bulur (BOYUTLANDIR ile aynı)', () => {
  // Elle: cetvelde B16 → Ia = 5 · 16 = 80 A. Kayıt D16 → Ia = 20 · 16 = 320 A.
  // Zs = Ze + √((2·1,2·20/(56·16))² + (2·0,08·20/1000)²) = 1 + √(0,05357² + 0,0032²) = 1,0537 Ω; Zs·80 = 84 V ≤ 230 V, Zs·320 = 337 V > 230 V
  const p = pano({ Ze: 1 }, row({}));
  assert.equal(computeProject([p]).get('ADP').rows[0].loop.ok, true);
  p.circuits[0].tcc = newTccDevice('MCB-60898', { In: 16, curve: 'D' });
  const { res, D } = both([p]), r = res.get('ADP').rows[0];
  near(r.loop.Ia, 320); near(r.loop.Zs, 1.0537, 0.001); assert.equal(r.loop.ok, false); assert.equal(rowStatus(p, r), 'bad');
  near(D.rows[0].Ia, 320); assert.equal(D.rows[0].criteria.c3.status, 'bad');
  assert.equal(r.loop.Lmax, 0); // 230/320 = 0,72 Ω < Ze
  // Ze = 0,5: Lmax = (230/320 − 0,5) / (0,05367/20) = 81,5 m (cetvel eğrisiyle 885 m yazılırdı)
  p.Ze = 0.5; near(computeProject([p]).get('ADP').rows[0].loop.Lmax, 81.5, 0.3);
  assert.match(panelCsv(p, [p], null), /D16/);
});

test('kompakt şalter kaydının Ii\'si PANO\'da 10·In kabulünün yerine geçer; ısıl bölge biçimi kabul olduğundan iki pencerede de 1,2·Ii', () => bound(() => {
  // Elle: In 160, kayıt Ii = 12·In = 1920 A → Ia = 1,2 · 1920 = 2304 A (kabul 10·In: 1920 A). Ze = 0,1, 16 mm² 5 m: Zs = 0,1 + 0,0134 = 0,1134 Ω;
  // Zs·1920 = 218 V ≤ 230 V (yanlış uygun), Zs·2304 = 261 V > 230 V
  const p = pano({ Ze: 0.1, mainIn: 250, mainKind: 'MCCB', mainIi: 2500 }, row({ In: 160, L: 5, P: 50, curve: 'C' }));
  const a = computeProject([p]).get('ADP').rows[0]; near(a.loop.Ia, 1920); assert.equal(a.loop.ok, true);
  p.circuits[0].catalogId = 'tm';
  const { res, D } = both([p]), r = res.get('ADP').rows[0];
  near(r.loop.Ia, 2304); assert.equal(r.loop.ok, false); near(D.rows[0].Ia, 2304);
  assert.equal(r.IiAssumed, false); near(r.IiUsed, 1920); assert.doesNotMatch(panelCsv(p, [p], null), /10·In kabul edildi/);
  // elektronik birim: S en geç 1,1 · 10 · 160 = 1760 A, 0,11 s ≤ 5 s; L bölgesinde 5 s: 10·(6·160/(I/1,1))² = 5 → I = 1,1 · 960 · √2 = 1493 A
  p.circuits[0].catalogId = 'etu';
  const e = both([p]), q = e.res.get('ADP').rows[0]; near(q.loop.Ia, 1493.4, 3); near(e.D.rows[0].Ia, q.loop.Ia, 1); assert.equal(q.IiAssumed, false);
}));

test('tali pano çıkışının kaydı üst panoda otomatik kesmeye de girer; satıra kimlik yazılmaz', () => bound(() => {
  // Elle: çıkış alanları C100 → 10 · 100 = 1000 A; kayıt TM 100 A, Ii 12·In → 1,2 · 1200 = 1440 A
  const ana = pano({ Ze: 0.05, mainIn: 160, mainKind: 'MCCB' }), tali = pano({ name: 'TP', parent: 'ADP' }, row({}));
  Object.assign(tali.feeder, { In: 100, curve: 'C', catalogId: 'tm' });
  const { res, D } = both([ana, tali]), v = res.get('ADP').rows.find((r) => r.virtual);
  near(v.loop.Ia, 1440); assert.equal(v.catalogId, undefined); assert.equal(v.devRec, undefined);
  near(D.rows.find((r) => r.virtual).Ia, 1440);
}));

test('eğrisi olmayan cihaz kaydı (nokta girilmemiş sigorta): iki pencere de "kontrol edilemedi" der', () => {
  const p = pano({ Ze: 0.2 }, row({ tcc: newTccDevice('FUSE', { In: 16 }) }));
  const { res, D } = both([p]), r = res.get('ADP').rows[0];
  assert.equal(r.loop, null); assert.equal(r.loopMiss, 'DEV'); assert.equal(rowStatus(p, r), 'unchecked');
  assert.equal(D.rows[0].criteria.c3.status, 'unchecked');
  assert.match(panelCsv(p, [p], null), /açma eğrisi/);
  // 30 mA KAK (TN-S) kesmeyi sağlıyorsa sonuç cihazın eğrisine bağlı değildir
  Object.assign(p.circuits[0], { rcd: true, rcdIdn: 30 });
  const k = both([p]); assert.equal(k.res.get('ADP').rows[0].loop.viaRcd, true); assert.equal(k.D.rows[0].criteria.c3.status, 'ok');
});

test('motor kalkışı: ani açmama sınırı da kendi kaydından', () => {
  // Elle: D50 → 10 · 50 = 500 A; kayıt B50 → 3 · 50 = 150 A. Ib = 5500/(√3·400·0,85·0,85) ≈ 10,99 A; 1,2 · 7 · 10,99 = 92 A; In 20: D → 200 A uygun, B → 60 A uygun değil
  const p = pano({ Ze: 0.2 }, row({ kind: 'motor', P: 5.5, eta: 0.85, cos: 0.85, kst: 7, curve: 'D', In: 20 }));
  const m = () => computeProject([p]).get('ADP').rows[0].motor;
  assert.equal(m().noTrip, 200); assert.equal(m().ok, true);
  p.circuits[0].tcc = newTccDevice('MCB-60898', { In: 20, curve: 'B' });
  near(m().noTrip, 60); assert.equal(m().ok, false);
});

test('kesme kapasitesi: kaydı daha düşük olan cihaz pano Icn değerinin arkasına gizlenmez', () => bound(() => {
  // Elle: Ik3 8 kA, pano Icn 10 kA ≥ 8; devrenin kaydı 6 kA < 8 → uygun değil
  const p = pano({ Ze: 0.2, Ik3: 8, Icn: 10 }, row({}));
  const st = () => { const r = computeProject([p]).get('ADP'); return { r, q: icnStatus(p, r) }; };
  assert.equal(st().q.ok, true);
  p.circuits[0].catalogId = 'b16';
  const { r, q } = st(); assert.equal(q.ok, false); assert.equal(q.icn, 6);
  assert.match(panelStatus(p, r).level.map((x) => x.text).join(), /6 kA.*1/);
  p.Ik3 = 5; assert.equal(st().q.ok, true);
  // kayıtta büyük değer pano alanını yükseltmez; pano alanı boşsa kontrol edilemedi
  p.Ik3 = 8; p.circuits[0].catalogId = 'tm'; p.Icn = 6; assert.equal(st().q.ok, false); p.Icn = ''; assert.equal(st().q.ok, null);
}));

/** PANO penceresi (sahte DOM): form ve bütün hücre ipuçları */
async function pencere(p) {
  const { installDom, h, El } = await import('./_dom.js'), { setHost } = await import('../src/ext-api.js'), { CadDocument } = await import('../src/document.js'), { initPanelUI, panelDialog } = await import('../src/ui/panel-ui.js');
  installDom();
  Object.defineProperty(El.prototype, 'options', { configurable: true, get() { return this.querySelectorAll('option'); } });
  const f = new El('form'), dlg = new El('div'); document.body.append(dlg); dlg.append(f);
  setHost({ h, $: () => dlg, fmt: (v, d = 2) => (v == null ? '—' : (+v).toFixed(d)), toast() {}, openDlg: (fn) => new Promise((res) => fn(f, res, () => {})), modelDoc: new CadDocument(), editor: {}, app: {} });
  const project = { list: [p], cur: 0, source: null };
  initPanelUI({ project, current: p, save() {}, setProject() {}, projectResult: (q) => computeProject(project.list).get(q.name), descendants: () => new Set([p.name]), confirm: async () => true, saveBlob() {}, renderLayers() {}, pickRoute() {}, newDrawing() {} });
  panelDialog();
  return { text: f.textContent, titles: f.querySelectorAll('span').map((s) => s.title || s.getAttribute?.('title') || '').join('\n') };
}
/** Hesap raporunun metni (poppler yoksa null) */
async function rapor(list) {
  const { electricalReport } = await import('../src/elreport.js'), { hasPdftotext, tmpFile } = await import('./_env.js');
  const bytes = await electricalReport(list, { project: 'P' });
  if (!hasPdftotext()) return null;
  const fs = await import('node:fs'), { execFileSync } = await import('node:child_process'), file = tmpFile('vc_kesme.pdf');
  fs.writeFileSync(file, bytes); return execFileSync('pdftotext', ['-layout', file, '-']).toString().replace(/\s+/g, ' ');
}

test('PANO penceresi ve hesap raporu kullanılan kaydı ve Ia değerini yazar', async () => {
  const off = SEL.setDeviceCatalog(lookup);
  try {
    const p = pano({ Ze: 1, Ik3: 8, Icn: 10 }, row({ catalogId: 'b16', tcc: newTccDevice('MCB-60898', { In: 16, curve: 'D' }) }));
    const w = await pencere(p);
    assert.match(w.text, /Otomatik kesmede cihaz kaydı.*D16 \(IEC 60898-1\) \(Ia = 320 A\)/); assert.match(w.titles, /D16 \(IEC 60898-1\) \(cihaz kaydı\) Ia = 320 A/);
    assert.match(w.text, /> Icn 6\.0 kA.*\(katalog kaydı: devre 1\)/);
    const r = await rapor([p]); if (r) { assert.match(r, /D16 \(IEC 60898-1\) \(cihaz kaydı\) Ia = 320 A/); assert.match(r, /Icn 6 kA \(katalog kaydı: devre 1\)/); assert.doesNotMatch(r, /5 · 16 = 320/); }
  } finally { off(); }
});

test('K ve Z: otomatik kesmede üretici belgelerindeki en yüksek üst sınır (14,4 ve 3,6·In), seçicilikte en düşük alt sınır (8 ve 2·In)', () => {
  // Elle: K 12·In ± %20 → 9,6…14,4·In; Z 3·In ± %20 → 2,4…3,6·In; öbür belgelerde K 8–14, Z 2–3·In. Üst: 14,4 / 3,6; alt: 8 / 2.
  // K16: Ia = 14,4 · 16 = 230,4 A; Zs = Ze + 0,05367. Ze = 0,96: Zs·224 = 227 V (14·In ile uygun), Zs·230,4 = 233,5 V > 230 V
  const p = pano({ Ze: 0.96 }, row({ curve: 'K' }));
  const { res, D } = both([p]), r = res.get('ADP').rows[0];
  near(r.loop.Ia, 230.4, 0.01); assert.equal(r.loop.ok, false); near(D.rows[0].Ia, 230.4, 0.01);
  assert.match(rowIssues(p, r).map((i) => i.text).join('\n'), /14,4·In alındı \(üretici belgelerindeki en yüksek değer\)/);
  assert.match(D.rows[0].criteria.c3.lines.join('\n'), /14,4·In/);
  // Z10: Ia = 3,6 · 10 = 36 A
  near(computeProject([pano({ Ze: 1 }, row({ curve: 'Z', In: 10, P: 2 }))]).get('ADP').rows[0].loop.Ia, 36, 0.01);
  assert.deepEqual([SEL.MAG.K, SEL.MAG.Z], [[8, 14.4], [2, 3.6]]);
  // üst cihaz: K40 en erken 8 · 40 = 320 A (değişmedi)
  near(SEL.band({ kind: 'MCB', curve: 'K', In: 40 }).magLo, 320, 0.01);
});

test('kullanılmayan katalog kaydı: tür / eğri değişmiş ya da bu katalogda yok; cihaz başına bir kez söylenir', async () => {
  const off = SEL.setDeviceCatalog(lookup);
  try {
    const say = (s, re) => (String(s).match(re) || []).length;
    const ana = pano({ Ze: 0.2, mainCatalogId: 'yok-ana' }, row({ catalogId: 'b16', curve: 'C' }), row({ no: '2', catalogId: 'yok-2' }), row({ no: '3', catalogId: 'b16' }));
    const tali = pano({ name: 'TP', parent: 'ADP' }, row({})); Object.assign(tali.feeder, { In: 100, devKind: 'MCB', curve: 'C', catalogId: 'tm' });
    const { res, D } = both([ana, tali]), r = res.get('ADP');
    assert.deepEqual(r.rows.map((x) => x.recIssue?.state ?? null), ['changed', 'missing', null, 'changed']);
    assert.equal(r.mainRecIssue.state, 'missing');
    const csv = panelCsv(ana, [ana, tali], null);
    for (const [id, n] of [['yok-ana', 1], ['yok-2', 1], ['b16', 1], ['tm', 1]]) assert.equal(say(csv, new RegExp(`\\(${id}\\)`, 'g')), n, id);
    assert.match(csv, /bu katalogda yok.*2 \(yok-2\).*Ana şalter \(yok-ana\)/); assert.match(csv, /türü ya da eğrisi kayıtla uyuşmuyor.*1 \(b16\).*→TP \(tm\)/);
    // BOYUTLANDIR: devre ve çıkış kendi satır notunda, ana şalter proje iletisinde; birer kez
    const notes = D.rows.filter((x) => x.pano === 'ADP').map((x) => x.notes.filter((s) => /Katalog kaydı/.test(s)));
    assert.deepEqual(notes.map((x) => x.length), [1, 1, 0, 1]); assert.match(notes[0][0], /uyuşmuyor.*b16/); assert.match(notes[1][0], /bu katalogda yok.*yok-2/);
    assert.deepEqual(D.issues.filter((i) => i.code === 'record').map((i) => i.text.includes('yok-ana')), [true]);
    // PANO penceresi ve rapor
    const w = await pencere(ana); assert.equal(say(w.text, /yok-2/g), 1); assert.equal(say(w.text, /yok-ana/g), 1);
    const rp = await rapor([ana]); if (rp) assert.match(rp, /yok-2/);
    // bilgi iletisidir: denetimleri yapılmış panoyu "uygun değil" yapmaz
    assert.ok(!panelStatus(ana, r).level.some((x) => x.code === 'PNL.RECORD'));
  } finally { off(); }
  // katalog bağlı değilse (ör. sunucu tarafı hesap) kaydın yokluğu söylenemez
  const p = pano({ Ze: 0.2 }, row({ catalogId: 'yok-2' })); assert.equal(computeProject([p]).get('ADP').rows[0].recIssue, undefined);
});

test('kaydı bulunamayan ana şalterde eski sürümün yazdığı 10·In girilmiş ayar sayılmaz', () => bound(() => {
  // Elle: 250 A kompakt şalter; girilmemiş Ii'de üst cihazın en erken açması 5·In (C alt sınırı) = 1250 A < Ik 1800 A → kısmi; 10·In sayılırsa 0,8 · 2500 = 2000 A → "tam"
  const p = pano({ mainIn: 250, mainKind: 'MCCB', mainCatalogId: 'yok-ana', mainIix: 10, mainIi: 2500, Ik3: 1.8 }, row({}));
  assert.equal(SEL.mainIiOf(p, 250), null);
  const r = computeProject([p]).get('ADP'); assert.notEqual(r.rows[0].sel.level, 'tam');
  assert.match(panelCsv(p, [p], null), /10·In kabul edildi.*Ana şalter \(Ii = 2500 A\)/);
  // kullanıcının yazdığı ayar (mainIix silinir) ve 10'dan farklı kat girilmiş ayardır
  assert.equal(SEL.mainIiOf({ ...p, mainIix: undefined }, 250), 2500); assert.equal(SEL.mainIiOf({ ...p, mainIix: 7, mainIi: 1750 }, 250), 1750);
}));
