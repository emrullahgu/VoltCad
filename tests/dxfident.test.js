// DXF'te kimlik kalıcılığı: tutamaç (handle) + UID — kayıt / yeniden yükleme / düzenleme / kopya döngülerinde;
// normalleştirilmiş içerik özeti (contentHash). LibreDWG ile gerçek okuma yapılır.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { LibreDwg, Dwg_File_Type } from '@mlightcad/libredwg-web';
import { normalizeLibredwg } from '../src/normalize.js';
import { CadDocument } from '../src/document.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { translate } from '../src/geometry.js';
import { uidTableFromLibredwg } from '../src/uiddxf.js';
import { scanDxfPass } from '../src/dxfpass.js';
import {
  normHandle, handleValue, maxHandle, nextHandle, freshIdentity, ensureUniqueHandles, planHandles, contentHash, canonicalContent,
  sameContent, HANDLE_FLOOR, resetHandleSeed,
} from '../src/dxfident.js';
import '../src/ext/dxfcompat.js';
import '../src/ext/dxfpass.js';
import '../src/ext/vcad2.js';

const lib = await LibreDwg.create(fileURLToPath(new URL('../node_modules/@mlightcad/libredwg-web/wasm/', import.meta.url)));

/** DXF metni → CadDocument (parser.worker.js ile aynı veri) */
function reload(txt) {
  const buf = Buffer.from(txt, 'latin1');
  const ptr = lib.dwg_read_data(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length), Dwg_File_Type.DXF);
  assert.ok(ptr, 'LibreDWG okuyamadı');
  const db = normalizeLibredwg(lib.convert(ptr)); lib.dwg_free(ptr);
  const d = new CadDocument();
  d.load({ header: db.header, layers: db.tables.LAYER.entries, ltypes: db.tables.LTYPE.entries,
    blocks: db.tables.BLOCK_RECORD.entries.map((b) => ({ name: b.name, basePoint: b.basePoint, entities: b.entities || [], handle: b.handle })), entities: db.entities,
    layouts: (db.objects?.LAYOUT || []).map((l) => ({ name: l.layoutName, br: l.paperSpaceTableId, tab: l.tabOrder, min: l.minLimit, max: l.maxLimit })),
    uids: uidTableFromLibredwg(db.objects), pass: scanDxfPass(txt) }, 'geri.dxf');
  return d;
}
const ents = (d) => d.order.map((id) => d.items.get(id).e);
const idOf = (d, h) => d.order.find((id) => normHandle(d.items.get(id).e.handle) === h);
/** Çıktıdaki varlık tutamaçları benzersiz ve $HANDSEED'in altında */
function outHandles(txt) {
  const L = txt.split(/\r?\n/);
  const P = []; for (let i = 0; i + 1 < L.length; i += 2) P.push([parseInt(L[i], 10), L[i + 1]]);
  const seen = new Set();
  let seed = 0, prevVar = null;
  for (let i = 0; i < P.length; i++) {
    const [c, v] = P[i];
    if (c === 9) { prevVar = v; continue; }
    if (prevVar === '$HANDSEED' && c === 5) { seed = parseInt(v, 16); prevVar = null; continue; }
    if ((c === 5 || c === 105) && P[i - 1]?.[0] === 0) { assert.ok(!seen.has(v), `yinelenen tutamaç ${v}`); seen.add(v); }
  }
  for (const h of seen) assert.ok(parseInt(h, 16) < seed, `tutamaç ${h} ≥ $HANDSEED`);
  return seen;
}

const sample = () => [
  { type: 'LINE', layer: '0', startPoint: { x: 0, y: 0, z: 0 }, endPoint: { x: 10, y: 0, z: 0 } },
  { type: 'CIRCLE', layer: '0', center: { x: 5, y: 5, z: 0 }, radius: 2 },
  { type: 'LWPOLYLINE', layer: '0', flag: 1, vertices: [{ x: 0, y: 0, bulge: 0 }, { x: 4, y: 0, bulge: 0.5 }, { x: 4, y: 4, bulge: 0 }] },
  { type: 'TEXT', layer: '0', startPoint: { x: 1, y: 1, z: 0 }, textHeight: 2.5, text: 'PANO-1', rotation: 0 },
];

test('Tutamaç normalleştirme ve sayısal değer', () => {
  assert.equal(normHandle('00a1f'), 'A1F');
  assert.equal(normHandle(' 2B '), '2B');
  assert.equal(normHandle(0x1f), '1F');
  assert.equal(normHandle(31n), '1F');
  for (const bad of ['0', '', 'XYZ', null, undefined, -1, 1.5, '12345678901234567']) assert.equal(normHandle(bad), null, String(bad));
  assert.equal(handleValue('FF'), 255);
  assert.ok(Number.isNaN(handleValue('FFFFFFFFFFFFFFFF')), '2⁵² üstü güvenli değil');
});

test('Yeni nesne commit\'te kalıcı, benzersiz tutamaç alır; geri al / yinele aynı tutamacı kullanır', () => {
  const d = new CadDocument();
  const ids = d.addEntities('çiz', sample());
  const hs = ids.map((id) => d.items.get(id).e.handle);
  assert.ok(hs.every((h) => handleValue(h) >= HANDLE_FLOOR), 'şablon tutamaçlarının (< 100h) üstünde');
  assert.equal(new Set(hs).size, hs.length);
  d.undo(); d.redo();
  assert.deepEqual(ids.map((id) => d.items.get(id).e.handle), hs, 'yinele aynı tutamaç');
  const [n] = d.addEntities('bir daha', [sample()[0]]);
  assert.ok(handleValue(d.items.get(n).e.handle) > Math.max(...hs.map(handleValue)), 'sonraki tutamaç en büyüğün üstünde');
});

test('Kopya (transformIds copy): yeni tutamaç + yeni UID; özgün değişmez', () => {
  const d = new CadDocument();
  const [a] = d.addEntities('çiz', [sample()[1]]);
  const o = d.items.get(a).e;
  const [c] = d.transformIds('kopyala', [a], translate(20, 0), true);
  const k = d.items.get(c).e;
  assert.notEqual(k.handle, o.handle);
  assert.ok(k.uid && k.uid !== o.uid, 'kopya yeni UID');
  assert.equal(d.items.get(a).e.handle, o.handle, 'özgün tutamaç aynı');
  assert.equal(d.items.get(a).e.uid, o.uid, 'özgün UID aynı');
});

test('freshIdentity: öznitelikler de yeni tutamaç alır; opts.uid ile hemen yeni UID; geçiş özeti silinir', () => {
  const d = new CadDocument();
  d.addEntities('çiz', [sample()[0]]);
  const e = { type: 'INSERT', name: 'X', handle: 'A0', uid: 'eski', attribs: [{ type: 'ATTRIB', handle: 'A1', uid: 'eskiA' }], _pass: { xd: [[1001, 'APP']], sig: 'abc' } };
  freshIdentity(d, e);
  assert.ok(e.handle !== 'A0' && e.attribs[0].handle !== 'A1' && e.handle !== e.attribs[0].handle);
  assert.equal(e.uid, undefined); assert.equal(e.attribs[0].uid, undefined);
  assert.equal(e._pass.sig, undefined, 'kopya "değişmiş" sayılır (uzantı sözlüğü yinelenmez)');
  assert.deepEqual(e._pass.xd, [[1001, 'APP']], 'yabancı XDATA kopyada da kalır');
  const b = { type: 'LINE', handle: 'A0', uid: 'eski' };
  freshIdentity(d, b, { uid: true });
  assert.ok(b.uid && b.uid !== 'eski');
});

test('ensureUniqueHandles: canlı tutamaçla çakışan ekleme yeni tutamaç alır; aynı adımda silinenin tutamacı devralınır', () => {
  const d = new CadDocument();
  const [a] = d.addEntities('çiz', [{ ...sample()[0], handle: '3A0' }]);
  // çakışan ekleme
  const [b] = d.addEntities('yapıştır', [{ ...sample()[1], handle: '3A0' }]);
  assert.equal(d.items.get(a).e.handle, '3A0');
  assert.notEqual(normHandle(d.items.get(b).e.handle), '3A0');
  // aynı commit'te iki eş ekleme
  const ids = d.addEntities('iki', [{ ...sample()[1], handle: '5000' }, { ...sample()[1], handle: '5000' }]);
  assert.notEqual(d.items.get(ids[0]).e.handle, d.items.get(ids[1]).e.handle);
  // yer değiştirme (sil + ekle aynı adım): tutamaç devralınır (ör. PEDIT, birleştirme)
  const old = d.items.get(a).e;
  const nid = 999999;
  d.commit('değiştir', [{ id: a, before: structuredClone(old), after: null }, { id: nid, before: null, after: { ...structuredClone(old), type: 'LINE', endPoint: { x: 50, y: 0, z: 0 } } }]);
  assert.equal(d.items.get(nid).e.handle, '3A0');
  // dışarıdan gelen yüksek tutamaç tohumu ilerletir: sonraki yeni tutamaç onunla çakışmaz
  d.addEntities('yüksek', [{ ...sample()[0], handle: 'FFFF0' }]);
  const [z] = d.addEntities('yeni', [sample()[0]]);
  assert.ok(handleValue(d.items.get(z).e.handle) > 0xFFFF0);
  // doğrudan çağrı: değişiklik kaydı tutamacı değiştirmez
  assert.equal(ensureUniqueHandles(d, [{ id: z, before: null, after: { ...d.items.get(z).e } }]), 0);
});

test('Kayıt → yeniden yükleme → düzenleme → kayıt: tutamaçlar ve UID\'ler kararlı; yeni nesne çakışmaz', () => {
  const d = new CadDocument();
  const ids = d.addEntities('çiz', sample());
  const before = ids.map((id) => ({ h: normHandle(d.items.get(id).e.handle), uid: d.items.get(id).e.uid, t: d.items.get(id).e.type }));
  const t1 = writeDxf2004(d);
  const out1 = outHandles(t1);
  for (const b of before) assert.ok(out1.has(b.h), `${b.t} tutamacı ${b.h} yazıldı`);
  assert.equal(writeDxf2004(d).length, t1.length, 'ikinci kayıt aynı boyut (tutamaçlar kararlı)');
  // 1. kuşak
  const d1 = reload(t1);
  for (const b of before) {
    const id = idOf(d1, b.h);
    assert.ok(id, `${b.t} ${b.h} geri okundu`);
    assert.equal(d1.items.get(id).e.uid, b.uid, `${b.t} UID (VOLTCAD XDATA) korunur`);
  }
  // düzenle: taşı + özellik değiştir + sil + yeni çiz + kopyala
  const L = idOf(d1, before[0].h), C = idOf(d1, before[1].h), T = idOf(d1, before[3].h);
  d1.transformIds('taşı', [L], translate(3, 4));
  d1.modifyIds('renk', [C], (e) => { e.colorIndex = 3; });
  d1.deleteIds('sil', [T]);
  const [N] = d1.addEntities('yeni', [{ type: 'LINE', layer: '0', startPoint: { x: 0, y: 9, z: 0 }, endPoint: { x: 9, y: 9, z: 0 } }]);
  const [K] = d1.transformIds('kopyala', [C], translate(0, 30), true);
  const max0 = Math.max(...before.map((b) => handleValue(b.h)));
  const nh = normHandle(d1.items.get(N).e.handle), kh = normHandle(d1.items.get(K).e.handle);
  assert.ok(handleValue(nh) > max0 && handleValue(kh) > max0 && nh !== kh, 'yeni/kopya tutamaçlar en büyüğün üstünde');
  assert.equal(normHandle(d1.items.get(L).e.handle), before[0].h, 'taşıma tutamacı değiştirmez');
  const t2 = writeDxf2004(d1);
  outHandles(t2);
  // 2. kuşak
  const d2 = reload(t2);
  assert.ok(idOf(d2, before[0].h) && idOf(d2, before[1].h) && idOf(d2, before[2].h), 'düzenlenen / dokunulmayan tutamaçlar');
  assert.equal(idOf(d2, before[3].h), undefined, 'silinen nesne yok');
  assert.ok(idOf(d2, nh) && idOf(d2, kh), 'yeni ve kopya nesneler kendi tutamaçlarıyla');
  const e2 = d2.items.get(idOf(d2, before[0].h)).e;
  assert.equal(e2.startPoint.x, 3, 'taşınan çizgi');
  assert.equal(e2.uid, before[0].uid);
  assert.equal(d2.items.get(idOf(d2, before[1].h)).e.colorIndex, 3);
  assert.equal(d2.items.get(idOf(d2, kh)).e.uid, d1.items.get(K).e.uid, 'kopyanın UID\'si de kalıcı');
  assert.notEqual(d2.items.get(idOf(d2, kh)).e.uid, before[1].uid);
  // 3. kuşak: değişiklik yok → aynı tutamaç kümesi
  const s2 = new Set(ents(d2).map((e) => normHandle(e.handle)));
  const d3 = reload(writeDxf2004(d2));
  assert.deepEqual(new Set(ents(d3).map((e) => normHandle(e.handle))), s2);
});

test('planHandles: şablon tutamaçlarıyla ve birbirleriyle çakışan tutamaçlar yeni alır; tohum en büyüğün üstünde', () => {
  const d = new CadDocument();
  d.addEntities('çiz', [{ ...sample()[0], handle: '1A' }, { ...sample()[1], handle: '400' }]);
  const P = [[0, 'TABLE'], [5, '1A'], [0, 'DIMSTYLE'], [105, '2B']];
  const hp = planHandles(d, P, 0x32);
  // şablonla çakışan 1A yazımdan önce yeni tutamaca eşlenir (tohum bir ilerler)
  assert.equal(hp.seed, Math.max(0x32, maxHandle(d) + 1) + 1);
  const pre = hp.written('1A');
  assert.equal(parseInt(pre, 16), hp.seed - 1, 'ön planlı yeni tutamaç, yazımdan önce de çözülür');
  let s = hp.seed; const H = () => (s++).toString(16).toUpperCase();
  const e1 = { handle: '1A' }, e2 = { handle: '400' }, e3 = { handle: '400' }, e4 = {};
  const h1 = hp.handleFor(e1, H), h2 = hp.handleFor(e2, H), h3 = hp.handleFor(e3, H), h4 = hp.handleFor(e4, H);
  assert.notEqual(h1, '1A', 'şablon tutamacı (1A) korunmaz');
  assert.equal(h1, pre, 'ön planlanan tutamaç kullanılır');
  assert.equal(h2, '400', 'boştaki özgün tutamaç korunur');
  assert.notEqual(h3, '400', 'yinelenen tutamaç yeni alır');
  assert.ok([h3, h4].every((h) => parseInt(h, 16) >= hp.seed));
  assert.equal(hp.written('400'), '400');
  assert.equal(hp.isTemplate('2b'), true);
  assert.deepEqual(hp.stats, { kept: 1, fresh: 3 });
  assert.equal(hp.keep('400'), null, 'kullanılmış tutamaç korunamaz');
  assert.equal(hp.keep('9999'), '9999');
});

test('planHandles: model nesnesi blok tanımındaki aynı tutamaçlı varlığa karşı önceliklidir (blok önce yazılsa da)', () => {
  const d = new CadDocument();
  d.addEntities('çiz', [{ ...sample()[0], handle: '500' }]);
  d.blocks.set('XREF_x', { name: 'XREF_x', basePoint: { x: 0, y: 0, z: 0 }, entities: [{ ...sample()[1], handle: '500' }, { ...sample()[1], handle: '501' }] });
  const hp = planHandles(d, [], 0x32);
  let s = hp.seed; const H = () => (s++).toString(16).toUpperCase();
  assert.equal(hp.written('500'), '500', 'işaretçi model nesnesine');
  const hb = hp.handleFor({ handle: '500' }, H, true); // blok tanımı önce yazılır
  const hb2 = hp.handleFor({ handle: '501' }, H, true);
  const hm = hp.handleFor({ handle: '500' }, H, false);
  assert.notEqual(hb, '500', 'blok varlığı yeni tutamaç alır');
  assert.equal(hb2, '501', 'çakışmayan blok varlığı tutamacını korur');
  assert.equal(hm, '500', 'model nesnesi tutamacını korur');
  assert.equal(hp.written('500'), '500');
  assert.equal(hp.keep('500'), null, 'planlanmış tutamaç alt nesneye verilmez');
});

test('nextHandle: alt sınır ve yükleme sonrası tohumun sıfırlanması', () => {
  const d = new CadDocument();
  assert.ok(handleValue(nextHandle(d)) >= HANDLE_FLOOR);
  d.addEntities('çiz', [{ ...sample()[0], handle: 'ABCDE' }]);
  resetHandleSeed(d);
  assert.equal(nextHandle(d), 'ABCDF');
});

test('contentHash: kimlik alanları yok sayılır, sayılar yuvarlanır, anahtar sırası önemsiz; geometri farkı yakalanır', () => {
  const a = { type: 'LINE', layer: '0', handle: 'A0', uid: 'u1', startPoint: { x: 0, y: 0, z: 0 }, endPoint: { x: 10, y: 0, z: 0 }, xdata: [{ appName: 'X' }], _pass: { sig: '1' } };
  const b = { endPoint: { z: 0, y: 1e-14, x: 10.0000000000001 }, startPoint: { x: 0, y: 0, z: 0 }, layer: '0', type: 'LINE', handle: 'FF', uid: 'u2' };
  assert.equal(contentHash(a), contentHash(b));
  assert.ok(sameContent(a, b));
  assert.match(contentHash(a), /^[0-9a-f]{16}$/);
  assert.notEqual(contentHash(a), contentHash({ ...b, endPoint: { x: 10.001, y: 0, z: 0 } }));
  assert.notEqual(contentHash(a), contentHash({ ...b, layer: '1' }));
  assert.ok(!canonicalContent(a).includes('A0'));
  // kayıt → yeniden yükleme sonrası aynı içerik: özet eşit (karşılaştırma / CHECKOUT için)
  const d = new CadDocument();
  const [id] = d.addEntities('çiz', [{ type: 'CIRCLE', layer: '0', center: { x: 5, y: 5, z: 0 }, radius: 2 }]);
  const e = d.items.get(id).e;
  const r = reload(writeDxf2004(d));
  const e2 = ents(r).find((x) => normHandle(x.handle) === normHandle(e.handle));
  assert.equal(e2.radius, 2);
  assert.equal(contentHash({ type: e2.type, layer: e2.layer, center: e2.center, radius: e2.radius }), contentHash({ type: e.type, layer: e.layer, center: e.center, radius: e.radius }));
});

test('kopya: kaynak UID geçici _srcUid ile taşınır, commit sonunda ne belgede ne geri alma kaydında kalır', async () => {
  const { CadDocument } = await import('../src/document.js');
  const doc = new CadDocument();
  const [id] = doc.addEntities('x', [{ type: 'LINE', layer: '0', startPoint: { x: 0, y: 0 }, endPoint: { x: 1, y: 1 } }]);
  const src = doc.items.get(id).e.uid;
  const [cid] = doc.transformIds('kopya', [id], [1, 0, 0, 1, 5, 0], true);
  const c = doc.items.get(cid).e;
  assert.ok(c.uid && c.uid !== src);
  assert.equal('_srcUid' in c, false);
  for (const ch of doc.undoStack.at(-1).changes) assert.equal('_srcUid' in (ch.after || {}), false);
  doc.undo(); doc.redo();
  assert.equal('_srcUid' in doc.items.get(cid).e, false);
});
