// Harita, parsel ve vaziyet planı: bağımsız denetimde (geodenetim9) bulunan hatalar
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { zipSync, strToU8 } from 'three/examples/jsm/libs/fflate.module.js';
import { registry, setHost } from '../src/ext-api.js';
import { CadDocument } from '../src/document.js';
import { readCoordinates, readParcelFiles, previewParcels, placeParcels, placementNotes, geoStore } from '../src/ext/geomap.js';
import { recogniseParcel } from '../src/geo/parcel.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { openDxf } from './fixtures/u2-10a.mjs';

function node(tag, attrs, ...kids) {
  return { tag, attrs, value: attrs.value || '', kids: kids.flat().filter(v => v != null),
    append(...k) { this.kids.push(...k.flat().filter(v => v != null)); },
    replaceChildren(...k) { this.kids = []; this.append(...k); } };
}
const all = (n, tag) => !n?.kids ? [] : [...(n.tag === tag ? [n] : []), ...n.kids.flatMap(k => all(k, tag))];
const text = n => n?.kids ? n.kids.map(text).join('') : String(n);
const tm = 'TUREF/TM33';
function setup(doc = new CadDocument(), unit = 4) {
  doc.units = unit;
  const project = { ext: {} }, ed = { doc, sel: new Set() };
  const H = { doc, editor: ed, project: () => project, h: node, toast() {},
    openDlg(build) { this.form = node('form', {}); build(this.form, () => {}, () => {}); } };
  setHost(H);
  return { doc, ed, H };
}
const rect = (x, y) => [[x, y], [x + 30, y], [x + 30, y + 20], [x, y + 20]].map(p => p.join(' ')).join('\n');
const read = (x = 570010, y = 4420010) => previewParcels(readCoordinates(rect(x, y)), { source: tm });
const file = (name, bytes) => ({ name, size: bytes.length, arrayBuffer: async () => bytes.slice().buffer });
function change(doc, edit) {
  doc.commit('değiştir', [...doc.items].filter(([, i]) => i.e.geoParcel && i.e.vertices).map(([id, i]) => {
    const after = structuredClone(i.e);
    edit(after.vertices);
    return { id, before: i.e, after };
  }));
}

test('Çizimdeki parsel taşınmışsa ikinci okuma bunu söyler, yerindeyse söylemez', () => {
  for (const unit of [4, 5, 6]) {
    const { doc } = setup(undefined, unit);
    assert.ok(placeParcels(doc, read(), [570000, 4420000]).ok);
    assert.deepEqual(placementNotes(doc, read(570040)), []);
    change(doc, v => { for (const p of v) p.x += 100000; });
    assert.match(placementNotes(doc, read(570040)).join(), /1 parsel.*taşınmış/);
    doc.undo();
    assert.deepEqual(placementNotes(doc, read(570040)), []);
  }
});

test('Yerleşim kaydı olmayan parselin yanına okuma sessiz kalmaz', () => {
  const first = setup();
  assert.ok(placeParcels(first.doc, read(), [570000, 4420000]).ok);
  const env = setup(openDxf(writeDxf2004(first.doc)));
  assert.equal(geoStore().parcels.length, 0);
  registry.actions.geomap(env.ed);
  const f = env.H.form;
  all(f, 'textarea')[0].value = rect(570140, 4420010);
  all(f, 'button').find(b => text(b) === 'Koordinatları oku').attrs.onclick();
  const source = all(f, 'select')[0];
  source.value = tm;
  source.onchange();
  assert.match(text(f), /yerleşim kaydı olmayan 1 parsel/);
  // Sıfırı bilen kullanıcı yazıp sürdürebilir
  assert.ok(all(f, 'input').slice(-2).every(i => !i.disabled));
});

test('Kayıtlı parselin çizim içindeki kopyası kayıtsız sayılmaz', () => {
  const { doc } = setup();
  assert.ok(placeParcels(doc, read(), [570000, 4420000]).ok);
  const e = [...doc.items.values()].find(i => i.e.geoParcel && i.e.vertices).e;
  doc.commit('kopya', [{ id: 'kopya1', before: null, after: { ...structuredClone(e), uid: undefined } }]);
  assert.deepEqual(placementNotes(doc, read(570040)), []);
});

test('TKGM parsel sorgusunun alan adları (ilAd, ilceAd, mahalleAd) tanınır', () => {
  const r = recogniseParcel({ ilAd: 'Ankara', ilId: 1, ilceAd: 'Çankaya', ilceId: 2, mahalleAd: 'Kızılay', mahalleId: 3, adaNo: '123', parselNo: '4' });
  assert.deepEqual(['il', 'ilce', 'mahalle', 'ada', 'parsel'].map(k => r[k]?.value), ['Ankara', 'Çankaya', 'Kızılay', '123', '4']);
  assert.deepEqual(r.conflicts, []);
});

test('Dönüşüm yapılamayınca iletide Infinity geçmez', () => {
  const noShift = previewParcels(readCoordinates(rect(500000, 4400000)), { source: 'ED50/TM33', target: tm });
  assert.equal(noShift.ok, false);
  assert.deepEqual(noShift.errors, ['dönüşüm parametresi yok']);
  const far = previewParcels(readCoordinates(rect(33500000, 4400000)), { source: tm });
  assert.equal(far.ok, false);
  assert.match(far.errors.join(), /33500000/);
  assert.doesNotMatch(far.errors.join(), /Infinity/);
});

test('Yarım KMZ iletisi Türkçedir', async () => {
  const zip = zipSync({ 'doc.kml': strToU8('<kml/>'.repeat(50)) });
  const r = await readParcelFiles([file('p.kmz', zip.slice(0, zip.length - 30))]);
  assert.equal(r.complete, false);
  assert.match(r.problems[0].message, /^Arşiv açılamadı: .*bozuk ya da eksik/);
  assert.doesNotMatch(r.problems[0].message, /invalid|unexpected/);
});

test('Nokta numaralı ya da yükseklikli satırda ne yazılacağı söylenir', () => {
  const r = readCoordinates('1 500000 4400000 900\n2 500020 4400000 900');
  assert.equal(r.complete, false);
  assert.match(r.problems[0].message, /1\. satırda 4 değer.*nokta numarası/);
  assert.match(readCoordinates('500000').problems[0].message, /eksik ya da geçersiz/);
});
