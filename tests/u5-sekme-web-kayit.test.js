// Ü5.9 tarayıcı: yerinde .vcad kaydı da dosya diskte değiştiyse sorar (src/ext/pwafiles.js gerçek modül, sahte tarayıcı)
import { test } from 'node:test';
import assert from 'node:assert/strict';

test('tarayıcı: .vcad "Kaydet" başkasının değiştirdiği dosyayı sormadan ezmez', async () => {
  let t = 1, body = '', wrote = 0;
  const handle = { kind: 'file', name: 'A.vcad', getFile: async () => ({ name: 'A.vcad', lastModified: t, size: body.length }), async queryPermission() { return 'granted'; }, async isSameEntry(o) { return o === this; },
    async createWritable() { return { async write(b) { body = await new Response(b).text(); }, async close() { t++; wrote++; } }; } };
  const win = { isSecureContext: true, showOpenFilePicker() {}, showSaveFilePicker: async () => handle, matchMedia: () => ({ matches: false }) }; win.top = win.self = win;
  const old = { window: globalThis.window, document: globalThis.document };
  globalThis.window = win; globalThis.document = { querySelector: () => null, getElementById: () => null, addEventListener() {} };
  try {
    const { registry, setHost } = await import('../src/ext-api.js');
    await import('../src/ext/pwafiles.js');
    let dialogs = 0;
    const modelDoc = {};
    setHost({ modelDoc, toast() {}, h: () => ({}), openDlg: async () => { dialogs++; return null; } });
    const save = (data) => registry.filePlatform.save({ name: 'A.vcad', data, type: 'application/json', key: 'vcad', reuse: true });
    assert.equal((await save('bir')).how, 'fsa'); assert.equal((await save('iki')).how, 'fsa'); assert.equal(dialogs, 0); assert.equal(wrote, 2);
    body = 'BAŞKASI'; t += 10;
    assert.equal(await save('üç'), null); assert.equal(dialogs, 1); assert.equal(body, 'BAŞKASI');
    modelDoc._damaged = { kind: 'vcad' };
    assert.equal(await registry.filePlatform.save({ name: 'A_kurtarilan.vcad', data: 'kopya', key: 'vcad', reuse: false }), null);
    assert.equal(wrote, 2); assert.equal(body, 'BAŞKASI');
  } finally { for (const k of ['window', 'document']) if (old[k] === undefined) delete globalThis[k]; else globalThis[k] = old[k]; }
});

test('tarayıcı: aynı adlı iki dosya ayrı kimlik alır; kayıt yazılan dosyanın kimliğini verir, sekmeyle taşınır', async () => {
  const { registry, setHost } = await import('../src/ext-api.js'), F = registry.filePlatform, kv = new Map();
  setHost({ modelDoc: {}, toast() {}, h: () => ({}), openDlg: async () => null, tabCore: { idb: () => ({ get: async (k) => kv.get(k), put: async (k, v) => { kv.set(k, v); } }) } });
  const dosya = (n) => ({ n, name: 'floor.dxf', isSameEntry: async (o) => o?.n === n }), ac = async (h) => { const data = new Uint8Array([1]); F.opened({ name: 'floor.dxf', data, handle: h, file: null }); F.identify('floor.dxf', data); const r = await F.openingId(); F.notOpened(); return r; };
  const bati = await ac(dosya('B')), dogu = await ac(dosya('D'));
  assert.notEqual(bati.id, dogu.id); assert.deepEqual(dogu.others, [bati.id]); assert.equal((await ac(dosya('B'))).id, bati.id);
  assert.equal(await F.openingId(), null);
  F.identify('floor.dxf', new Uint8Array([2])); const adres = await F.openingId(); assert.notEqual(adres.id, bati.id); F.notOpened();
  const st = registry.docStates.find((x) => x.key === 'pwafiles'), eski = st.save();
  st.restore({}, { ...eski, fileId: dogu.id }); assert.equal(F.fileId(), dogu.id); assert.equal(F.fileId(eski), eski.fileId || null);
});

test('tarayıcı: açılış sürerken başka yükleme ya da ikinci açılış olsa da çizim kendi dosyasının tutamağını ve kimliğini alır', async () => {
  const { registry, setHost } = await import('../src/ext-api.js'), F = registry.filePlatform, kv = new Map(), L = [];
  const doc = { name: '', on: (f) => { L.push(f); return () => {}; } }, yukle = (name) => { doc.name = name; for (const f of L) f('load'); };
  setHost({ modelDoc: doc, toast() {}, h: () => ({}), openDlg: async () => null, tabCore: { idb: () => ({ get: async (k) => kv.get(k), put: async (k, v) => { kv.set(k, v); } }) } });
  const dosya = (n) => ({ n, name: 'floor.dxf', isSameEntry: async (o) => o?.n === n }), bati = dosya('B'), dogu = dosya('D'), b = new Uint8Array([1]).buffer, d = new Uint8Array([2]).buffer;
  F.opened({ name: 'floor.dxf', data: b, handle: bati, file: null }); F.identify('floor.dxf', b);
  F.opened({ name: 'floor.dxf', data: d, handle: dogu, file: null }); // batıdaki okunurken doğudaki de açıldı
  const kb = (await F.openingId()).id;
  yukle('Yeni çizim.dxf'); assert.equal(F.openHandle(), null); // çizimsiz girilen panolar kendi sekmesine alındı
  yukle('floor.dxf'); assert.equal(F.openHandle(), bati); assert.equal(F.fileId(), kb); F.notOpened();
  F.identify('floor.dxf', d); const kd = (await F.openingId()).id; assert.notEqual(kd, kb);
  yukle('floor.dxf'); assert.equal(F.openHandle(), dogu); assert.equal(F.fileId(), kd); F.notOpened();
  yukle('floor.dxf'); assert.equal(F.openHandle(), null); assert.equal(F.fileId(), null);
});

test('tarayıcı: açılan dosyanın adı "Yeni çizim.dxf" olsa da tutamağı, önce kurulan yeni çizime değil kendi sekmesine bağlanır', async () => {
  const { registry, setHost } = await import('../src/ext-api.js'), F = registry.filePlatform, L = [], ad = 'Yeni çizim.dxf', old = registry.fileTabs;
  const doc = { name: '', on: (f) => { L.push(f); return () => {}; } }, yukle = () => { doc.name = ad; for (const f of L) f('load'); };
  setHost({ modelDoc: doc, toast() {}, h: () => ({}), openDlg: async () => null, tabCore: { idb: () => ({ get: async () => [], put: async () => {} }) } });
  const h = { name: ad, isSameEntry: async (o) => o === h }, data = new Uint8Array([7]).buffer, tab = { fresh: true };
  registry.fileTabs = { active: tab };
  try {
    F.opened({ name: ad, data, handle: h, file: null }); F.identify(ad, data); const { id } = await F.openingId();
    yukle(); assert.equal(F.openHandle(), null); assert.equal(F.fileId(), null); // çizimsiz girilen panoların yeni çizimi (main.js newDrawing)
    tab.fresh = false; yukle(); assert.equal(F.openHandle(), h); assert.equal(F.fileId(), id); F.notOpened();
  } finally { registry.fileTabs = old; }
});
