// d7 hata düzeltmeleri: gizleyicide harf biçimleri, ABD ölçme birimleri, boş GUC iletisi.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRedactor, createStreamRestorer, scan } from '../src/agent/redact.js';
import { UNIT_METERS, UNIT_MM, UNIT_NAMES } from '../src/units.js';
import { CadDocument } from '../src/document.js';
import { export3D, unitMeters } from '../src/export3d.js';
import { mmToUnits } from '../src/hygiene.js';
import { unitFactorMm } from '../src/params.js';
import { UNIT_TO_M } from '../src/agent/tools/cad-boq.js';
import { UNITS, unitFromInsunits } from '../src/render/scene.js';
import { unitName } from '../src/precheck.js';
import { summarizeDrawing } from '../src/agent/context.js';
import drawing from '../src/rules/drawing.js';
import { unzipSync, strFromU8 } from 'three/examples/jsm/libs/fflate.module.js';

/** Metin gizlenir (hidden parçaları kalmaz) ve geri açılınca aynen döner */
function masks(custom, text, hidden, rules) {
  const r = createRedactor({ custom, rules }), out = r.redactText(text);
  for (const h of [].concat(hidden)) assert.ok(!out.includes(h), `${h} açık kaldı: ${out}`);
  assert.equal(r.restoreText(out), text, 'geri açılan metin aynı');
  return out;
}

test('kendi listem: her büyük / küçük harf biçimi, birleşen nokta, kesme eki, satır sonu ve MTEXT kodu', () => {
  const forms = ['Işık Elektrik', 'IŞIK ELEKTRİK', 'ışık elektrik', 'IŞIK ELEKTRIK', 'Işık Elektrik'.toUpperCase().toLowerCase(), 'IŞIK ELEKTRİK'.toLowerCase()];
  for (const list of forms) for (const f of forms) for (const x of [f, f.normalize('NFD')]) assert.equal(masks([list], `a ${x} b`, x), 'a [GIZLI_1] b', `${list} / ${x}`);
  assert.equal(masks(['Yılmaz'], "YILMAZ'IN ve Yılmaz’ın", ['YILMAZ', 'Yılmaz']), "[GIZLI_1]'IN ve [GIZLI_2]’ın");
  assert.equal(masks(['Işık Elektrik'], 'IŞIK\nELEKTRİK', 'IŞIK'), '[GIZLI_1]');
  assert.equal(masks(['Işık Elektrik'], 'x\\PIŞIK\\P{\\fArial|b1;ELEKTRİK}', 'IŞIK'), 'x\\P[GIZLI_1]}');
  masks(['Straße'], 'STRASSE', 'STRASSE');
  masks(['Élan Çağrı'], 'ÉLAN ÇAĞRI'.normalize('NFD'), 'LAN');
});

test('kendi listem: ilgisiz sözcük gizlenmez', () => {
  const r = createRedactor({ custom: ['İzmir', 'Işık', 'Kayas'] });
  for (const x of ['izmirli', 'IŞIKLAR', 'aydınışık', 'Kayaş'.normalize('NFD'), 'kışık']) assert.equal(r.redactText(x), x);
});

test('öteki gizleyiciler: büyük harfli unvan, yol, küçük harfli IBAN, ayrık (NFD) harf, \\P sonrası', () => {
  masks([], 'SN. AHMET YILMAZ', 'AHMET'); masks([], 'ELK. MÜH. AYŞE DEMİR', 'AYŞE'); masks([], 'MİMAR ALİ VELİ', 'ALİ');
  masks([], 'c:\\users\\ahmet\\a.dwg C:\\KULLANICILAR\\veli\\b.dwg', ['ahmet', 'veli']);
  masks([], 'tr33 0006 1005 1978 6457 8413 26 hesabı', '0006');
  masks([], 'ÇİZEN: Şule Çınar'.normalize('NFD'), 'ınar');
  masks([], 'Not\\PÇİZEN: Ahmet Yılmaz\\PSn. Ali Veli\\P0532 123 45 67', ['Ahmet', 'Veli', '0532']);
  assert.deepEqual(scan('tr330006100519786457841326').map((x) => x.kind), ['iban']);
  const r = createRedactor();
  for (const x of ['MİMAR VE MÜHENDİSLER ODASI', 'BAY BAYAN WC', '10 SN. SONRA', '5 MS. KAK', 'KONTROL: UYGUN']) assert.equal(r.redactText(x), x);
});

test('bir kez gizlenen ad sonraki turda büyük harfle de gizlenir; tek sözcük gündelik söz olabilir', () => {
  const r = createRedactor();
  r.redactText('ÇİZEN: Işıl Yılmaz'); r.redactText('ONAYLAYAN: Kaya');
  const out = r.redactText('IŞIL YILMAZ, Işıl Yılmaz, kaya zemin');
  assert.equal(out, '[AD_3], [AD_1], kaya zemin');
  assert.equal(r.restoreText(out), 'IŞIL YILMAZ, Işıl Yılmaz, kaya zemin');
});

test('geri açma: Türkçe harfle yazılmış yer tutucu, iç içe gizlenmiş parça, akış', () => {
  const r = createRedactor({ custom: ['Örnek Ltd'] });
  r.redactText('ÖRNEK LTD');
  assert.equal(r.restoreText('[GİZLİ_1], [gizli_1], [GİZLİ_9]'), 'ÖRNEK LTD, ÖRNEK LTD, [GİZLİ_9]');
  const s = createStreamRestorer(r);
  assert.equal(s.push('a [GİZ') + s.push('Lİ_1] b') + s.flush(), 'a ÖRNEK LTD b');
  masks(['Örnek Ltd'], 'ADRES: Işık Mah. Örnek Ltd 3', 'Örnek');
});

test('INSUNITS 1–24: bütün birim çevirileri aynı tablodan', () => {
  const ft = 1200 / 3937;
  for (const [u, m] of [[21, ft], [22, ft / 12], [23, ft * 3], [24, ft * 5280]]) assert.ok(Math.abs(unitMeters(u) / m - 1) < 1e-12, String(u));
  for (const k of Object.keys(UNIT_METERS).map(Number)) {
    assert.equal(unitMeters(k), UNIT_METERS[k]);
    assert.equal(UNIT_TO_M[k], UNIT_METERS[k]);
    assert.equal(unitFactorMm(k), UNIT_MM[k]);
    assert.equal(mmToUnits(UNIT_MM[k], k), 1, `hygiene ${k}`);
    assert.equal(UNITS[unitFromInsunits(k)], UNIT_METERS[k], `sahne ${k}`);
    assert.notEqual(unitName(k), String(k));
  }
  const doc = new CadDocument(); doc.units = 22;
  assert.equal(summarizeDrawing(doc).unitName, UNIT_NAMES[22]);
});

test('3B dışa aktarma: ABD ölçme birimindeki çizim dört biçimde de doğru boyda, uyarısız', () => {
  for (const u of [22, 23, 24]) {
    const doc = new CadDocument(); doc.units = u;
    doc.addEntities('t', [{ type: '3DFACE', layer: '0', corner1: { x: 0, y: 0, z: 0 }, corner2: { x: 1, y: 0, z: 0 }, corner3: { x: 1, y: 1, z: 0 }, corner4: { x: 0, y: 1, z: 0 } }]);
    const mm = UNIT_METERS[u] * 1000;
    const size = {
      stla: (s) => Math.max(...[...s.matchAll(/vertex (\S+)/g)].map((m) => +m[1])),
      obj: (s) => Math.max(...[...s.matchAll(/^v (\S+)/gm)].map((m) => +m[1])),
    };
    for (const f of ['stl', 'stla', 'obj', '3mf', 'glb', 'gltf']) {
      const r = export3D(doc, f, {});
      if (r.error && !r.files) { assert.fail(f + ': ' + r.error); }
      assert.ok(!r.warnings.some((w) => /INSUNITS/.test(w)), f);
      if (size[f]) { const got = size[f](Buffer.from(r.files[0].data).toString()); assert.ok(Math.abs(got / mm - 1) < 1e-5, `${f} ${u}: ${got}`); }
      if (f === '3mf') { const x = Object.entries(unzipSync(new Uint8Array(r.files[0].data))).find(([n]) => n.endsWith('.model'))[1], got = Math.max(...[...strFromU8(x).matchAll(/<vertex x="([^"]+)"/g)].map((m) => +m[1])); assert.ok(Math.abs(got / mm - 1) < 1e-5, `3mf ${u}: ${got}`); }
      if (f === 'gltf') { const j = JSON.parse(Buffer.from(r.files[0].data).toString()), p = j.accessors.find((a) => a.type === 'VEC3'); assert.ok(Math.abs((p.max[0] - p.min[0]) / (mm / 1000) - 1) < 1e-5, `gltf ${u}`); }
      if (f === 'stl') { const b = Buffer.from(r.files[0].data); assert.ok([1, 4, 7].some((i) => Math.abs(b.readFloatLE(84 + 12 + (i - 1) * 4) / mm - 1) < 1e-5), `stl ${u}`); }
    }
  }
});

test('DRW.GUC iletisi: boş güç 0 W sayılmaz, devre "kontrol edilemedi" olur', () => {
  const m = drawing.rules.find((r) => r.code === 'DRW.GUC').message;
  assert.ok(!/0 W/.test(m) && /kontrol edilemedi/.test(m), m);
});
