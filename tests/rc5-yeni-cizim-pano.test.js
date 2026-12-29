// Yeni (hiç kaydedilmemiş) çizimde pano / hesap verisi bir değişikliktir: yıldız, kapanış sorusu ve kurtarma kaydı.
// "Boş çizim" önceki oturumun panolarıyla başlamaz. DXF / DWG'de veri bu bilgisayarda saklanır ve bu söylenir.
import test from 'node:test';
import assert from 'node:assert/strict';
import { world, sleep, memStore } from './_sekme-world.js';
import * as API from '../src/ext-api.js';
import { readProjects, projectFor, projectSig, storeProject } from '../src/tabs/projects.js';
import { pathKey } from '../src/tabs/model.js';
import { newPanel } from '../src/panel.js';
import { setup, openDialog } from './_diyalog.js';
import { panelDialog } from '../src/ui/panel-ui.js';

const OVEN = { no: '1', desc: 'Oven', phase: 'L1', P: 3 };
const dev = (w, f = (p) => { p.list[0].circuits = [OVEN]; }) => { f(w.project); w.tabs.projectChanged(); };
const yeni = async (opt) => { const w = world(opt); await sleep(2); w.neu(); await sleep(2); return w; };

test('Yeni çizimde girilen devre: yıldız, kapatma sorusu, program kapanışı', async () => {
  const sor = [], w = await yeni({ ask: (x) => { sor.push(x.id); return null; } });
  w.tabs.projectChanged(); assert.equal(w.doc.dirty, false, 'PANO açılıp kapanınca değişmez');
  dev(w);
  assert.equal(w.doc.dirty, true);
  assert.equal(await w.tabs.closeTab(w.tabs.active), false); assert.equal(sor.length, 1);
  assert.equal(w.tabs.anyDirty(), true); assert.equal(await w.tabs.confirmQuit(), false); assert.equal(sor.length, 2);
});

test('+ ile açılan ikinci sekmede de; sekme değişince devre ve işaret durur, öbür sekme kirlenmez', async () => {
  const w = await yeni(), A = w.tabs.active;
  w.neu(); await sleep(2); const B = w.tabs.active;
  dev(w); await w.tabs.switchTo(A); await sleep(2);
  assert.equal(A.doc.dirty, false); assert.equal(B.doc.dirty, true);
  assert.equal(w.project.list[0].circuits, undefined);
  await w.tabs.switchTo(B); assert.equal(w.project.list[0].circuits[0].desc, 'Oven');
});

test('Kurtarma kaydı yalnız pano verisi olan yeni çizimi de içerir (etkin ve arka planda)', async () => {
  let t = 1e6; const w = await yeni({ over: { now: () => t } });
  dev(w); w.tabs.recTick(); t += 5000; await w.tabs.recTick();
  const oku = () => [...w.idb.m.values()].map((r) => r.vcad).join();
  assert.match(oku(), /Oven/);
  dev(w, (p) => { p.ext = { mvprot: { tms: 0.37 } }; });
  w.neu(); await sleep(2); await w.tabs.flush();
  assert.match(oku(), /0\.37/);
});

for (const [ad, ext] of Object.entries({ FV: { pvstrings: { designs: [{ id: 's1' }] } }, aydınlatma: { photometry: { types: [{ id: 'A' }] } }, OG: { mvprot: { devices: [{ id: 1 }] } }, ağ: { loadflow: { vdRef: 'x' } }, harmonik: { harmonics: { loads: [1] } }, ısıl: { thermal: { panels: { P0: { W: 600 } } } } })) {
  test(`Aynı yerde saklanan veri de değişikliktir: ${ad}`, async () => { const w = await yeni(); dev(w, (p) => { p.ext = ext; }); assert.equal(w.doc.dirty, true); });
}

test('Kendiliğinden oluşan başlangıç ayarı değişiklik değildir; kullanıcının değeri ise hemen öyledir', async () => {
  const w = await yeni(); API.setHost(w.H);
  API.extData('standards', { files: [], builtin: true });
  w.tabs.projectChanged(); assert.equal(w.doc.dirty, false, 'hazır başlangıç');
  const st = API.extData('loadflow', {}); st.vdRef = 'nom'; // pencere açılırken alanlar aynı işte doldurulur
  await sleep(1050);
  w.tabs.projectChanged(); assert.equal(w.doc.dirty, false, 'sonradan doldurulan başlangıç');
  st.vdRef = 'src'; w.tabs.projectChanged(); assert.equal(w.doc.dirty, true);
  const v = await yeni(); API.setHost(v.H);
  API.extData('dimension', {}).dim = { a: 1 }; await sleep(300); v.tabs.projectChanged();
  assert.equal(v.doc.dirty, true, 'oluşturulduğu anda yazılan kullanıcı değeri');
});

test('Eski panoya PANO penceresinin eklediği varsayılanlar imzayı değiştirmez', () => {
  const p = newPanel(), eski = structuredClone(p); delete eski.limit; delete eski.mainRcdType;
  const dolu = { ...eski, limit: p.limit, mainRcdType: 'A' };
  assert.equal(projectSig({ list: [eski] }), projectSig({ list: [dolu] }));
  assert.notEqual(projectSig({ list: [eski] }), projectSig({ list: [{ ...dolu, limit: 4 }] }));
});

test('Yeni çizim DXF olarak kaydedilince temizdir, veri dosyanın yoluyla saklanır ve kullanıcıya söylenir', async () => {
  let t = 1e6; const w = await yeni({ over: { now: () => t } });
  dev(w); w.app.fileName = 'ev.dxf'; w.app.filePath = w.app.savePath = 'C:/ev.dxf'; w.doc.dirty = false; w.tabs.saved();
  assert.equal(w.doc.dirty, false);
  assert.equal(projectFor(w.store, [pathKey('C:/ev.dxf')]).list[0].circuits[0].desc, 'Oven');
  w.tabs.recTick(); assert.ok(!w.said.includes('projlocal'), 'kayıt iletisinin üstüne yazmaz');
  t += 9000; w.tabs.recTick(); assert.ok(w.said.includes('projlocal'));
});

for (const f of ['C:/a.dxf', 'C:/a.dwg']) test(`${f}: çizim değişmiş sayılmaz; veri 1 sn içinde saklanır, bir kez söylenir, yeniden açınca gelir`, async () => {
  const w = world(); await w.open(f.slice(3), f); await sleep(2);
  w.tabs.recTick(); assert.ok(!w.said.includes('projlocal'));
  dev(w); assert.equal(w.doc.dirty, false);
  w.opt.modal = true; w.tabs.recTick(); assert.ok(!w.said.includes('projlocal'), 'pencere açıkken beklenir');
  assert.ok(projectFor(w.store, [pathKey(f)]));
  w.opt.modal = false; w.tabs.recTick(); dev(w, (p) => { p.list[0].ks = 1; }); w.tabs.recTick();
  assert.equal(w.said.filter((x) => x === 'projlocal').length, 1);
  assert.equal(await w.tabs.closeTab(w.tabs.active), true);
  await w.open(f.slice(3), f); assert.equal(w.project.list[0].circuits[0].desc, 'Oven'); assert.equal(w.project.list[0].ks, 1);
});

test('Depo doluysa DXF sekmesi kapanmadan önce sorulur', async () => {
  const sor = [], w = world({ ask: () => { sor.push(1); return null; }, over: { store: memStore(400) } });
  await w.open('a.dxf', 'C:/a.dxf'); await sleep(2);
  dev(w, (p) => { p.list[0].not = 'x'.repeat(500); });
  assert.equal(await w.tabs.closeTab(w.tabs.active), false); assert.equal(sor.length, 1);
});

test('Yeni çizim, aynı adlı dosyanın saklanan panolarını ezmez', async () => {
  const s = memStore(); storeProject(s, ['ad:yeni.dxf'], { list: [{ name: 'DOSYA' }] });
  await yeni({ over: { store: s } });
  assert.equal(projectFor(s, ['ad:yeni.dxf']).list[0].name, 'DOSYA');
});

// ---- Boş çizim, önceki oturumun projesi
const eski = () => ({ list: [{ name: 'ESKI', circuits: [OVEN] }], cur: 0 });
const oturum = async (s) => { const w = world({ over: { store: s } }); w.setProject(eski()); await sleep(2); return w; };
for (const [ad, kur] of Object.entries({
  dxf: (w) => w.open('a.dxf', 'C:/a.dxf'), vcad: (w) => w.open('a.vcad', 'C:/a.vcad'), 'kaydedilmemiş çizim': async (w) => { w.neu(); },
})) test(`Yeniden açılışta "Boş çizim" boş başlar — önceki oturum: ${ad}`, async () => {
  const s = memStore(), once = world({ over: { store: s } });
  await kur(once); await sleep(2); once.setProject(eski()); once.tabs.projectChanged(); once.tabs.keepProject();
  const w = await oturum(s);
  w.tabs.tick(); assert.ok(readProjects(s).owner, 'başlangıç ekranında beklemek sahibini silmez');
  w.neu(); await sleep(2);
  assert.equal(w.project.list[0].name, 'P0'); assert.equal(w.doc.dirty, false);
  if (ad === 'dxf') { await w.open('a.dxf', 'C:/a.dxf'); assert.equal(w.project.list[0].name, 'ESKI'); }
});

test('Çizimsiz girilen panolar kaybolmaz: yeni çizime geçer, değişiklik sayılır ve söylenir', async () => {
  const w = await oturum(memStore()); w.neu(); await sleep(2); // hiçbir çizime ait olmayan tek kopya
  assert.equal(w.project.list[0].name, 'ESKI'); assert.equal(w.doc.dirty, true); assert.ok(w.said.includes('projcarry'));
  const v = world(); await sleep(2); dev(v); v.neu(); await sleep(2); // bu oturumda başlangıç ekranında girildi
  assert.equal(v.project.list[0].circuits[0].desc, 'Oven'); assert.equal(v.doc.dirty, true);
});

test('PANO penceresinden "çizime yerleştir": görülen pano yeni çizime taşınır', async () => {
  const s = memStore(), once = world({ over: { store: s } }); await once.open('a.dxf', 'C:/a.dxf'); await sleep(2);
  const w = await oturum(s); w.tabs.enterNew(true); w.load('Yeni.dxf', null, 0); await sleep(2);
  assert.equal(w.project.list[0].name, 'ESKI'); assert.equal(w.doc.dirty, true);
});

test('Hesap penceresinin gecikmeli kaydı gelmeden sekme değişir ya da kapanırsa değişiklik yine sayılır', async () => {
  const w = await yeni(), A = w.tabs.active; w.project.ext = { pvstrings: { designs: [{ id: 1 }] } };
  w.neu(); await sleep(2); assert.equal(A.doc.dirty, true); assert.equal(w.doc.dirty, false);
  w.project.ext = { harmonics: { loads: [1] } };
  assert.equal(await w.tabs.closeTab(w.tabs.active), false);
});

test('Gerçek PANO penceresini açmak proje imzasını değiştirmez', async () => {
  const eski = newPanel(); delete eski.limitMotor; delete eski.mainRcdType;
  for (const pn of [newPanel(), eski]) {
    const H = setup([pn]), once = projectSig(H.project());
    await openDialog(H, panelDialog); assert.equal(projectSig(H.project()), once);
  }
});

// ---- Bağımsız denetimde bulunanlar
test('Tarayıcıda önerilen adla indirilen çizimin panoları da sonraki oturumda "Boş çizim"e geçmez', async () => {
  const s = memStore(), once = await yeni({ over: { store: s } });
  dev(once); once.doc.dirty = false; once.tabs.saved(); // yol yok, ad hâlâ "Yeni.dxf": veri bu adla saklandı
  assert.ok(projectFor(s, ['ad:yeni.dxf']));
  const w = await oturum(s); w.neu(); await sleep(2);
  assert.equal(w.project.list[0].name, 'P0'); assert.equal(w.doc.dirty, false); assert.ok(!w.said.includes('projcarry'));
  // önceki sürümün kaydında işaret yoktur ve kapanışta sormazdı: tek kopya sayılır
  const e = memStore(); e.setItem('voltcad.panels.byfile', JSON.stringify({ owner: 'ad:yeni.dxf', map: {} }));
  const v = await oturum(e); v.neu(); await sleep(2); assert.equal(v.project.list[0].name, 'ESKI'); assert.equal(v.doc.dirty, true);
});

test('Pencere açılırken panoya eklenen boş alanlar (pano yerleşimi, boyutlandırma) imzayı değiştirmez; girilen değer değiştirir', async () => {
  const { panelRating } = await import('../src/cabinet.js');
  const bos = newPanel(); delete bos.mainRcdType; const once = projectSig({ list: [bos] });
  const p = structuredClone(bos); p.uid = 'u1'; panelRating(p); p.spd = {}; p.mainRcdType = 'A';
  assert.equal(projectSig({ list: [p] }), once);
  p.iec61439.InA = 125; assert.notEqual(projectSig({ list: [p] }), once);
  p.iec61439.InA = ''; p.spd.type = '2'; assert.notEqual(projectSig({ list: [p] }), once);
  p.spd = {}; p.limit = ''; assert.notEqual(projectSig({ list: [p] }), once, 'silinen sınır değişikliktir');
});

test('Açılırken kendiliğinden kaydeden hesap pencereleri yeni çizimi değiştirmez', async () => {
  for (const m of ['gridconn', 'dcsys', 'pvstrings', 'ugr']) await import(`../src/ext/${m}.js`);
  for (const k of ['gridconn', 'dcshortcircuit', 'batterysize', 'pvstring', 'ugrtable']) {
    const H = setup([newPanel()]), once = projectSig(H.project()); let n = 0;
    H.saveProject = () => { n++; API.projectSaved(); };
    await openDialog(H, () => { API.registry.actions[k](); }); await sleep(350);
    if (/^dcshort|^battery/.test(k)) assert.equal(H.project().ext?.dcsys, undefined, k); else assert.ok(n > 0, k); // DC pencereleri açılırken hiç kaydetmez
    assert.equal(projectSig(H.project()), once, k);
  }
});

test('Çizimsiz girilen panolar, kendi panosu olan şablonla da korunur', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8'), f = /if \(tpl\?\.native\) \{ (doc\.loadNative.*?) \}\r?\n/.exec(src)[1];
  const run = (carried) => { let p = 'elle'; new Function('doc', 'tpl', 'name', 'editor', 'EXT', 'setPanelProject', f)({ loadNative() {} }, { native: { panels: { list: [1] } } }, '', { setUcs() {} }, { fileTabs: { active: { carried } } }, () => { p = 'şablon'; }); return p; };
  assert.equal(run('x'), 'elle'); assert.equal(run(null), 'şablon'); assert.equal(run(undefined), 'şablon');
});

test('DWG yazımının program tuttuğu özeti (son dışa aktarma) proje değişikliği değildir', () => {
  const p = { list: [newPanel()] }, once = projectSig(p);
  p.ext = { dwgout: { last: { date: '2026', ok: true } }, dwginplace: { last: { date: '2026', ok: false } } };
  assert.equal(projectSig(p), once);
});

test('Çizimsiz girilen panolar, ardından dosya açılınca kaybolmaz: kendi sekmesine geçer', async () => {
  const w = world(); await sleep(2);
  assert.equal(w.tabs.startTyped(), false, 'boş proje: dosya başlangıç sekmesine açılır');
  dev(w); assert.equal(w.tabs.startTyped(), true);
  w.neu(); await sleep(2); const A = w.tabs.active; // main.js açmadan önce newDrawing çağırır
  assert.equal(w.tabs.startTyped(), false);
  await w.open('a.dxf', 'C:/a.dxf'); await sleep(2);
  assert.notEqual(w.tabs.active, A); assert.equal(w.tabs.tabs.length, 2); assert.equal(A.doc.dirty, true);
  assert.notEqual(w.project.list[0]?.circuits?.[0]?.desc, 'Oven', 'panolar açılan dosyaya karışmaz');
  await w.tabs.switchTo(A); assert.equal(w.project.list[0].circuits[0].desc, 'Oven');
  // önceki oturumun kendi dosyasında duran projesi yeni sekme açtırmaz
  const s = memStore(), once = world({ over: { store: s } }); await once.open('b.dxf', 'C:/b.dxf'); await sleep(2);
  const sonra = await oturum(s); assert.equal(sonra.tabs.startTyped(), false);
  const { readFileSync } = await import('node:fs'), src = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
  assert.equal(src.match(/if \(EXT\.fileTabs\?\.startTyped\(\)\) newDrawing\(\);[^\n]*\n\s*await EXT\.fileTabs\?\.enter\(/g)?.length, 2);
});

test('Çizimsiz girilen panolar: dosya hemen ardından açılsa da (main.js beklemez) sekme değişmiş sayılır, kapanışta sorulur', async () => {
  const w = world(); await sleep(2); dev(w);
  w.neu(); const A = w.tabs.active; await w.open('a.dxf', 'C:/a.dxf'); await sleep(5);
  assert.notEqual(w.tabs.active, A); assert.equal(A.doc.dirty, true); assert.equal(w.tabs.active.doc.dirty, false);
  assert.equal(w.tabs.asksOnClose(), true); assert.equal(await w.tabs.closeTab(A), false);
});
