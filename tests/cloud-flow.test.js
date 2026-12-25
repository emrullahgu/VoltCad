// Bulut depo (Ü6.9) arayüz akışları: gerçek CadDocument + sahte ana uygulama (main.js openVcad / confirmDiscard davranışı)
// ve aynı süreçteki depo sunucusu. Yarış durumları: yükleme sürerken düzenleme / başka çizim açma, reddedilen açma.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setHost, registry } from '../src/ext-api.js';
import { CadDocument } from '../src/document.js';
import { encodeVcad, decodeVcad, isZip } from '../src/vcadfile.js';
import { _test, localPins, downloadLimit } from '../src/ext/cloud.js';
import { watchDirty } from '../src/savedrawing.js';
import { createCloudClient } from '../src/cloud/client.js';
import { utf8 } from '../src/cloud/format.js';
import { BASE, world } from './_cloud-world.js';
import '../src/ext/cmdparity.js'; // docExt.time (TIME sayacı) saatle ilerler: kayıt sonrası çizim yine temiz sayılmalı

const line = (x) => ({ type: 'LINE', layer: '0', startPoint: { x, y: 0 }, endPoint: { x: x + 10, y: 5 } });
const bytesOf = (doc) => { const p = encodeVcad(doc.toNative()); return typeof p.data === 'string' ? utf8(p.data) : new Uint8Array(p.data); };
const drawing = (...xs) => { const d = new CadDocument(); d.addEntities('çiz', xs.map(line)); return d; };

async function setup() {
  const W = await world();
  const { s, client } = W.sessionFor({ sub: 'ali' });
  await s.setup('ali-nin uzun parolası');
  const doc = new CadDocument();
  const ui = { discard: true, answers: [], toasts: [], titles: 0 };
  doc.on((k) => { if (k === 'change') ui.titles++; });
  const app = { fileName: '' };
  setHost({
    modelDoc: doc, app, toast: (m) => ui.toasts.push(m), confirm: async () => false,
    openDlg: async () => ui.answers.shift() ?? null,
    vcadData: () => doc.toNative({ view: { x: Math.random() }, saved: new Date().toISOString() + Math.random() }),
    async openVcad(name, buffer) {
      if (doc.dirty && !ui.discard) return;
      try {
        const o = decodeVcad(isZip(buffer) ? buffer : new TextDecoder().decode(buffer)).obj;
        if (o?.format !== 'voltcad') throw new Error('proje değil');
        doc.loadNative(o, name); app.fileName = name;
      } catch { /* main.js: hata iletisi */ }
    },
  });
  Object.assign(_test.S, { cfg: { server: BASE, shareBase: '' }, session: s, client, lastFolder: null });
  const edit = (x) => doc.addEntities('çiz', [line(x)]);
  return { W, s, doc, ui, app, edit, fid: s.personalFolder.id };
}
const hostOf = (doc, ui) => ({ modelDoc: doc, app: { fileName: 'pano.vcad' }, toast: (m) => ui.toasts.push(m), confirm: async () => false, openDlg: async () => ui.answers.shift() ?? null, vcadData: () => doc.toNative({}) });
const second = async (W) => { const s = W.sessionFor({ sub: 'ali' }).s; await s.refresh(); await s.unlock('ali-nin uzun parolası'); return s; };

test('aynı proje yeniden açılırken "vazgeç" denirse bağ eski sürümde kalır; sonraki kayıt buluttaki yeni sürümü ezmez', async () => {
  const { W, s, doc, ui, app, edit, fid } = await setup();
  const p = await s.saveNew({ folderId: fid, name: 'pano', bytes: bytesOf(drawing(1)) });
  assert.equal(await _test.openProject(p.projectId), true);
  assert.equal(app.fileName, 'pano.vcad');
  assert.equal(_test.currentLink().baseRev, 1);
  edit(50);
  const other = await second(W);
  await other.push({ projectId: p.projectId, baseRev: 1, bytes: bytesOf(drawing(1, 2)) });
  ui.discard = false; // "Kaydedilmemiş değişiklikler var" → Vazgeç
  assert.equal(await _test.openProject(p.projectId), false);
  assert.equal(app.fileName, 'pano.vcad', 'ad zaten aynı: ada bakmak yanıltır');
  assert.equal(_test.currentLink().baseRev, 1);
  await _test.cloudSave(); // çakışma penceresi → vazgeç
  assert.equal((await s.versions(p.projectId)).head, 2, 'rev 2 üzerine yazılmadı');
  ui.answers.push('both');
  await _test.cloudSave();
  assert.equal(_test.currentLink().projectId === p.projectId, false, 'yerel çizim ayrı kopya oldu');
  assert.equal(doc.dirty, false);
});

test('açılamayan bulut dosyası (aynı ad) bağı değiştirmez', async () => {
  const { W, s, edit, fid } = await setup();
  const p = await s.saveNew({ folderId: fid, name: 'pano', bytes: bytesOf(drawing(1)) });
  await _test.openProject(p.projectId);
  edit(9);
  const other = await second(W);
  await other.push({ projectId: p.projectId, baseRev: 1, bytes: utf8('bozuk') });
  assert.equal(await _test.openProject(p.projectId), false);
  assert.equal(_test.currentLink().baseRev, 1);
});

test('yükleme sürerken yapılan düzenleme kaydedilmiş sayılmaz; değişiklik yoksa temizlenir ve başlık yenilenir', async () => {
  const { W, s, doc, ui, edit, fid } = await setup();
  edit(1);
  ui.answers.push({ name: 'pano', folderId: fid });
  const before = ui.titles;
  await _test.cloudSave();
  assert.equal(doc.dirty, false);
  assert.ok(ui.titles > before, 'main.js başlık / kapanış koruması haberdar edilir');
  assert.equal(_test.currentLink().baseRev, 1);
  edit(2);
  W.gate.before = async (r) => { if (r.method === 'PUT') { W.gate.before = null; edit(3); assert.match(String((await _test.cloudSave(), ui.toasts.at(-1))), /sürüyor/, 'ikinci kayıt beklemeye alınır'); } };
  await _test.cloudSave();
  assert.equal(doc.dirty, true, 'sonradan çizilen nesne kaydedilmemiş');
  assert.equal(_test.currentLink().baseRev, 2);
  assert.match(ui.toasts.at(-1), /henüz bulutta değil/);
  const got = decodeVcad(new TextDecoder().decode((await s.download(_test.currentLink().projectId)).bytes)).obj;
  assert.equal(got.entities.length, 2, 'buluttaki kopya gönderildiği andaki çizim');
  await _test.cloudSave();
  assert.equal(doc.dirty, false);
  // olay yayınlamadan yapılan değişiklik de (ör. ltscale) yakalanır
  doc.dirty = true;
  W.gate.before = async (r) => { if (r.method === 'PUT') { W.gate.before = null; doc.ltscale = 7; doc.dirty = true; } };
  await _test.cloudSave();
  assert.equal(doc.dirty, true);
});

test('yükleme sürerken başka çizim açılırsa ona bağ kurulmaz ve kaydedildi denmez', async () => {
  const { W, s, doc, ui, edit, fid } = await setup();
  edit(1);
  ui.answers.push({ name: 'pano', folderId: fid });
  await _test.cloudSave();
  const pid = _test.currentLink().projectId;
  edit(2);
  W.gate.before = async (r) => { if (r.method === 'PUT') { W.gate.before = null; doc.loadNative(drawing(100, 200, 300).toNative(), 'baska.vcad'); edit(400); } };
  await _test.cloudSave();
  assert.equal(_test.currentLink(), null);
  assert.equal(doc.dirty, true);
  assert.match(ui.toasts.at(-1), /başka/);
  assert.equal((await s.versions(pid)).head, 2);
});

// ---- Ü5.9: her çizim ayrı CadDocument (sekme) ----
async function twoTabs() {
  const W = await world(), { s, client } = W.sessionFor({ sub: 'ali' });
  await s.setup('ali-nin uzun parolası');
  const A = drawing(1), B = drawing(100, 200), ui = { cur: A, answers: [], toasts: [], closed: [] };
  const tabs = [{ doc: A }, { doc: B }];
  setHost({
    get modelDoc() { return ui.cur; }, app: { fileName: 'x.vcad' }, toast: (m) => ui.toasts.push(m), confirm: async () => true, vcadData: () => ui.cur.toNative({}),
    openDlg: async () => ui.answers.shift() ?? null,
    async openVcad(name, buffer) { const d = new CadDocument(); d.loadNative(decodeVcad(isZip(buffer) ? buffer : new TextDecoder().decode(buffer)).obj, name); tabs.push({ doc: d }); ui.cur = d; },
  });
  registry.fileTabs = { tabs, closeTab: async (x) => { ui.closed.push(x.doc); return true; } };
  Object.assign(_test.S, { cfg: { server: BASE, shareBase: '' }, session: s, client, lastFolder: null });
  ui.answers.push({ name: 'A', folderId: s.personalFolder.id }); await _test.cloudSave();
  return { W, s, A, B, ui, pid: _test.LINKS.get(A).projectId };
}
test('sekmeler: kayıt hazırlanırken başka çizime geçildiyse o çizim bağlı projeye gönderilmez', async () => {
  const { W, s, A, B, ui, pid } = await twoTabs();
  try {
    A.addEntities('çiz', [line(7)]); s.boot.projects.length = 0; // önbellek eski: ağ beklenir
    W.gate.before = async () => { W.gate.before = null; ui.cur = B; };
    await _test.cloudSave();
    assert.equal((await s.versions(pid)).head, 1, 'B çizimi A projesine yazılmadı'); assert.match(ui.toasts.at(-1), /durduruldu/);
    assert.equal(_test.LINKS.get(B), undefined); assert.equal(A.dirty, true);
  } finally { registry.fileTabs = null; }
});
test('sekmeler: yükleme sürerken arka plana geçen çizimin bağı güncellenir (sonra yanlış çakışma çıkmaz)', async () => {
  const { W, s, A, B, ui, pid } = await twoTabs();
  try {
    A.addEntities('çiz', [line(7)]);
    W.gate.before = async (r) => { if (r.method === 'PUT') { W.gate.before = null; ui.cur = B; } };
    await _test.cloudSave();
    assert.equal(_test.LINKS.get(A).baseRev, 2); assert.equal(_test.LINKS.get(B), undefined); assert.equal(A.dirty, true);
    ui.cur = A; await _test.cloudSave(); assert.equal((await s.versions(pid)).head, 3); assert.equal(A.dirty, false);
  } finally { registry.fileTabs = null; }
});
test('sekmeler: bulut projesi yeniden açılınca eski ve değişmemiş sekmesi kapanır', async () => {
  const { A, ui, pid } = await twoTabs();
  try {
    await _test.openProject(pid); assert.deepEqual(ui.closed, [A]);
    const cur = ui.cur; cur.addEntities('çiz', [line(9)]); await _test.openProject(pid); assert.equal(ui.closed.length, 1, 'değişmiş çizim kapanmaz');
  } finally { registry.fileTabs = null; }
});

test('proje başka oturumda yeniden adlandırıldıysa kayıt adı geri çevirmez; bağdaki ad güncellenir', async () => {
  const { W, s, ui, edit, fid } = await setup();
  edit(1);
  ui.answers.push({ name: 'eski ad', folderId: fid });
  await _test.cloudSave();
  const pid = _test.currentLink().projectId;
  await (await second(W)).rename(pid, 'yeni ad');
  await s.refresh();
  edit(2);
  await _test.cloudSave();
  assert.equal(_test.currentLink().name, 'yeni ad');
  assert.equal(await (await second(W)).projectName(pid), 'yeni ad');
});

test('kasa açıldıktan sonra başka bilgisayarda oluşturulan proje: "artık yok" denmez, yeni sürüm kaydedilir', async () => {
  const { W, s, ui, doc, edit, fid } = await setup();
  const other = await second(W);
  const p = await other.saveNew({ folderId: fid, name: 'yeni', bytes: bytesOf(drawing(1)) });
  assert.equal(s.boot.projects.length, 0, 'bu oturumun önbelleği eski');
  doc.loadNative(drawing(1).toNative(), 'yeni.vcad');
  _test.setLink({ server: BASE, projectId: p.projectId, folderId: fid, baseRev: 1, name: 'yeni' });
  edit(2);
  await _test.cloudSave();
  assert.ok(!ui.toasts.some((m) => /artık yok/.test(m)), ui.toasts.join(' | '));
  assert.equal((await s.versions(p.projectId)).head, 2);
});

test('doğrulanmış parmak izleri: depo + hesap kapsamında kalıcı, bozuk kayda dayanıklı', () => {
  const m = new Map(), store = { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) };
  const a = localPins(() => 'https://d|ali', store);
  a.add('veli', 'AAAA'); a.add('veli', 'BBBB');
  assert.deepEqual(localPins(() => 'https://d|ali', store).all(), { veli: ['AAAA', 'BBBB'] });
  assert.deepEqual(localPins(() => 'https://d|baska', store).all(), {});
  m.set('voltcad.cloud.pins', '{bozuk');
  assert.deepEqual(localPins(() => 'https://d|ali', store).all(), {});
  const off = localPins(() => 'x', { getItem() { throw new Error('kapalı'); }, setItem() { throw new Error('kapalı'); } });
  off.add('veli', 'CCCC');
  assert.deepEqual(off.all(), { veli: ['CCCC'] });
});

test('depo belirteci reddederse (TOKEN_STALE / süresi dolmuş) istek bir kez yeni belirteçle yinelenir; yenisi yoksa asıl hata', async () => {
  const W = await world();
  const { service } = W;
  const old = W.tokenFor({ sub: 'ali' }), asked = [];
  let next = () => W.tokenFor({ sub: 'ali', iat: Math.floor(Date.now() / 1000) + 2 });
  const client = createCloudClient({ baseUrl: BASE, send: W.send, token: async ({ refresh }) => { asked.push(refresh); return refresh ? next() : old; } });
  await client.bootstrap();
  await new Promise((r) => { setTimeout(r, 1100 - (Date.now() % 1000)); }); // kesme anı belirteçten sonraki saniyede olsun
  await service.serviceRemoveTeamMember('T1', 'ali');
  W.sent.length = 0; asked.length = 0;
  assert.equal((await client.bootstrap()).user.id, 'ali');
  assert.deepEqual([asked, W.sent.length], [[false, true], 2]);
  assert.notEqual(W.sent[0].headers.authorization, W.sent[1].headers.authorization);
  // aynı (elle girilmiş) belirteç ya da boş yanıt: sonsuz deneme yok
  for (const v of [old, null]) {
    next = () => v; W.sent.length = 0;
    await assert.rejects(client.bootstrap(), (e) => e.code === 'TOKEN_STALE');
    assert.equal(W.sent.length, 1);
  }
});

test('BULUTESITLE: yerel kayıt (.vcad ya da DXF) sonrası buluta gönderilmemiş değişiklik "eşit" sayılmaz; .vcad yeniden açılınca da bilinir', async () => {
  for (const app of [false, true]) { // app: uygulamadaki gibi savedrawing.js dirty sayacıyla
    const { W, s, doc, ui, edit, fid } = await setup();
    if (app) watchDirty(doc, () => {});
    const sync = async () => { ui.toasts.length = 0; const n = ui.asked; await registry.actions.cloudSync(); return ui.asked > n ? 'sor' : ui.toasts.join('|'); };
    ui.asked = 0;
    setHost({ ...hostOf(doc, ui), confirm: async () => { ui.asked++; return false; } });
    edit(1);
    ui.answers.push({ name: 'pano', folderId: fid });
    await _test.cloudSave();
    assert.match(await sync(), /eşit/);
    if (app) doc.dirty = true; else edit(2); // olay yayımlamayan değişiklik de sayılır
    doc.dirty = false; // DXF kaydı
    assert.equal(await sync(), 'sor');
    const file = structuredClone(doc.toNative());
    doc.loadNative(file, 'pano.vcad');
    assert.equal(doc.dirty, false);
    assert.equal(await sync(), 'sor', 'dosyadan yeniden açıldı');
    const link = _test.currentLink();
    await (await second(W)).push({ projectId: link.projectId, baseRev: 1, bytes: bytesOf(drawing(9)) });
    ui.answers.push('both'); // yerel değişiklik + bulutta yeni sürüm: çakışma, sessizce bulut sürümü açılmaz
    await registry.actions.cloudSync();
    assert.match(_test.currentLink().name, /çakışan kopya/);
    assert.match(await sync(), /eşit/, 'gönderilince eşitlenir');
    doc.loadNative(structuredClone(doc.toNative()), 'pano.vcad');
    assert.match(await sync(), /eşit/, 'değişmemiş dosya yeniden açıldı');
    assert.equal(s.boot.projects.length, 2);
  }
});

test('paylaş / sürümler: önbellekte olmayan bağlı proje yenilenir; silinmişse pencere açılmaz, bildirilir', async () => {
  const { W, s, ui, doc, fid } = await setup();
  let opened = 0;
  setHost({ ...hostOf(doc, ui), openDlg: async () => { opened++; return null; } });
  const other = await second(W);
  const p = await other.saveNew({ folderId: fid, name: 'yeni', bytes: bytesOf(drawing(1)) });
  _test.setLink({ server: BASE, projectId: p.projectId, folderId: fid, baseRev: 1, name: 'yeni' });
  assert.equal(s.boot.projects.length, 0);
  await registry.actions.cloudShare();
  assert.equal(opened, 1); assert.equal(s.boot.projects.length, 1);
  await other.deleteProject(p.projectId); await s.refresh();
  for (const a of ['cloudShare', 'cloudVersions']) { ui.toasts.length = 0; await registry.actions[a](); assert.match(ui.toasts.join('|'), /artık yok/, a); }
  assert.equal(opened, 1);
});

test('paylaşım indirme sınırı: boş = sınırsız; okunamayan ya da geçersiz sayı sınırsız sayılmaz', () => {
  assert.equal(downloadLimit({ value: '' }), null);
  assert.equal(downloadLimit({ value: '5' }), 5);
  assert.equal(downloadLimit({ value: '', validity: { badInput: true } }), undefined);
  for (const v of ['0', '-3', '2.5', '100001', 'x']) assert.equal(downloadLimit({ value: v }), undefined, v);
});

test('BULUTESITLE: yeni sekmede açılan değişmemiş .vcad, yüklerken geri konan değişkenler yüzünden "değişmiş" sayılmaz', async () => {
  const { doc, ui, edit, fid } = await setup();
  edit(1);
  ui.answers.push({ name: 'pano', folderId: fid });
  await _test.cloudSave();
  const file = structuredClone(doc.toNative());
  const hook = { key: 'sinama', save: () => undefined, load: (d) => { d.dirty = true; } }; // ör. src/cmdvars.js değişken geri yükleme
  registry.nativeHooks.push(hook);
  try {
    const tab = new CadDocument();
    watchDirty(tab, () => {});
    setHost(hostOf(tab, ui));
    tab.loadNative(file, 'pano.vcad');
    assert.equal(tab.dirty, false);
    await registry.actions.cloudSync();
    assert.match(ui.toasts.at(-1), /eşit/);
  } finally { registry.nativeHooks.splice(registry.nativeHooks.indexOf(hook), 1); }
});
