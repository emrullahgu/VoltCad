// rc.8 son denetim: 'Hayır, kaydetme' yalnız bu sekmenin kaydedilmemiş verisini geri alır; dışa aktarılan kopyanın verisi başka dosyaya yüklenmez.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { world, sleep, memStore } from './_sekme-world.js';
import { readProjects, revertProjects } from '../src/tabs/projects.js';

const P = (n) => ({ list: [{ name: n }], cur: 0 });
const A = 'C:/a.dxf', B = 'C:/b.dxf', key = (p) => p.toLowerCase();
const nameOf = (store, p) => readProjects(store).map[key(p)]?.p?.list?.[0]?.name;
let clock = 1000;
const win = (store, over = {}) => { const w = world({ ask: () => w.answer, over: { store, now: () => ++clock, dropMs: 1e6, ...over } }); w.answer = 'discard'; return w; };
const base = (p) => p.split('/').pop();
const open = async (w, p, sum) => { const ok = await w.tabs.beforeOpen(p); if (!ok) return false; await w.tabs.enter({ name: base(p), path: p, sum }); w.load(base(p), p); await sleep(1); return true; };
const type = (w, n) => { w.setProject(P(n)); w.tabs.projectChanged(); w.tabs.keepProject(); w.doc.dirty = true; };
const save = (w, p) => { if (p) { w.app.filePath = w.app.savePath = p; w.app.fileName = base(p); } w.doc.dirty = false; w.tabs.saved(); };

test('iki pencere: öbür pencerenin arada kaydettiği veri "Hayır" ile silinmez', async () => {
  const s = memStore(), w1 = win(s), w2 = win(s);
  await open(w1, A); await open(w2, A);
  type(w2, 'W2'); save(w2);
  type(w1, 'W1'); await w1.tabs.closeActive();
  assert.equal(nameOf(s, A), 'W2');
});
test('iki pencere: değişiklik yapılmamış pencere, öbürünün yeni verisini 15 saniyelik kayıtla, kapanışla ya da Kaydet ile ezmez', async () => {
  const s = memStore(), w1 = win(s), w2 = win(s);
  await open(w1, A); await open(w2, A);
  type(w2, 'W2'); save(w2);
  w1.tabs.keepProject(); assert.equal(nameOf(s, A), 'W2');
  w1.doc.dirty = true; save(w1); assert.equal(nameOf(s, A), 'W2');
  await w1.tabs.closeActive(); assert.equal(nameOf(s, A), 'W2');
});
test('kurtarılan kopyadan vazgeçmek, özgün dosyada sonradan KAYDEDİLEN aynı veriyi silmez', async () => {
  const s = memStore(), w0 = win(s);
  await open(w0, A); type(w0, 'X'); await w0.tabs.writeRec(w0.tabs.active);
  const r = [...w0.idb.m.values()][0], w = win(s); // program çöktü, yeniden açıldı
  await w.open('a (kurtarılan).vcad', null); await sleep(1); w.doc.dirty = true; w.tabs.active.from = r.base;
  const rec = w.tabs.active;
  await open(w, A); assert.equal(w.project.list[0].name, 'X');
  save(w); await w.tabs.closeActive();
  await w.tabs.closeTab(rec);
  assert.equal(nameOf(s, A), 'X');
  revertProjects(s, r.base); assert.equal(nameOf(s, A), 'X', 'kurtarma kaydını silmek de');
});
test('DWG yerinde "Farklı kaydet" sürerken düzenlendi (saved çağrılmaz): ilk dosyanın verisi durur', async () => {
  const s = memStore(), w = win(s), D1 = 'C:/a.dwg', D2 = 'C:/b.dwg';
  await open(w, D1); type(w, 'X');
  w.app.filePath = D2; w.app.fileName = 'b.dwg'; w.doc.dirty = true; w.tabs.keepProject();
  await w.tabs.closeActive();
  assert.equal(nameOf(s, D1), 'X'); assert.equal(nameOf(s, D2), 'X');
});
test('rastgele: iki pencere, iki dosya; kaydedilen veri hiçbir sırada eskisine dönmez, reddedilen tek penceredeyse kalmaz', async () => {
  let seed = 7; const rnd = (n) => (seed = (seed * 1103515245 + 12345) & 0x7fffffff, (seed >> 8) % n);
  for (let run = 0; run < 120; run++) {
    const s = memStore(), ws = run % 2 ? [win(s)] : [win(s), win(s)], C = {}, log = [];
    let n = 0;
    const has = (w) => w.tabs.info(w.tabs.active).name, at = (w) => w.tabs.info(w.tabs.active).path;
    const num = (v) => (v === undefined || v === 'P0' ? 0 : +v);
    // iki pencerede reddedilmiş veri artık olarak kalabilir; kaydedilmiş veri kaybolamaz
    const check = () => { for (const p of [A, B]) { const v = num(nameOf(s, p)), c = C[p] || { v: 0, at: 0 }; assert.ok(v === c.v || v > c.at || (c.v === 0 && ws.length > 1), `${run}: ${p} ${v}, beklenen ${JSON.stringify(c)}\n${log.join('\n')}`); } };
    const commit = (w, p, v) => { C[p] = { v, at: n }; };
    const edited = new Map();
    for (let i = 0; i < 25; i++) {
      const w = ws[rnd(ws.length)], id = ws.indexOf(w), op = rnd(9), tab = w.tabs.active, p = at(w);
      log.push([id, op, p, n].join(' '));
      if (op < 2) await open(w, [A, B][rnd(2)]);
      else if (!has(w)) continue;
      else if (op < 5) { type(w, String(++n)); edited.set(tab, n); }
      else if (op === 5) { if (edited.has(tab)) { commit(w, p, edited.get(tab)); edited.delete(tab); } save(w); }
      else if (op === 6) { const q = p === A ? B : A; if (w.tabs.openElsewhere(q)) continue; const v = num(w.project.list[0].name); save(w, q); commit(w, q, v); const mine = edited.get(tab); edited.delete(tab); /* ilk dosyanın verisi, kimse reddetmediği için durur */ if (mine > (C[p]?.at ?? 0)) C[p] = { v: mine, at: mine }; }
      else if (op === 7) { await w.tabs.closeActive(); edited.delete(tab); if (ws.length === 1) assert.equal(num(nameOf(s, p)), C[p]?.v ?? 0, `${run} kaldı\n${log.join('\n')}`); }
      else w.tabs.keepProject();
      check();
    }
    for (const w of ws) { assert.equal(await w.tabs.confirmQuit(), true); w.tabs.keepProject(); check(); }
    if (ws.length === 1) for (const p of [A, B]) assert.equal(num(nameOf(s, p)), C[p]?.v ?? 0, `${run} çıkış\n${log.join('\n')}`);
  }
});

const sum = (x) => Promise.resolve({ size: 1, sha256: x });
test('dışa aktarılan kopya: içerik aynıysa veri sorulmadan gelir; yola başka dosya gelmişse sorulur', async () => {
  const K = 'C:/kopya.dwg', asked = [];
  for (const [yes, want] of [[true, 'X'], [false, 'P0'], [null, null]]) {
    const s = memStore(); let w = win(s);
    await open(w, A); type(w, 'X'); await w.tabs.keepCopy(K, sum('aa'));
    const again = async (x) => { w = win(s, { askCopy: (name) => { asked.push(name); return yes; } }); await open(w, K, sum(x)); };
    await again('aa'); assert.equal(w.project.list[0].name, 'X'); assert.equal(asked.length, 0);
    if (yes === null) { await assert.rejects(again('bb'), { cancelled: true }); assert.equal(nameOf(s, K), 'X', 'yanıt yok: kayıt durur'); } else { await again('bb'); assert.equal(w.project.list[0].name, want); }
    assert.deepEqual(asked.splice(0), ['kopya.dwg']);
    if (yes !== null) { await again('bb'); assert.equal(asked.length, 0, 'yanıt saklanır'); assert.equal(w.project.list[0].name, want); }
    assert.equal(nameOf(s, A), 'X', 'asıl çizimin verisi durur');
  }
});
test('kopya VoltCAD ile açılıp kaydedilince artık sıradan dosyadır: sonraki açılış sormaz', async () => {
  const s = memStore(), K = 'C:/kopya.dxf'; let w = win(s);
  await open(w, A); type(w, 'X'); await w.tabs.keepCopy(K, sum('aa'));
  w = win(s, { askCopy: () => assert.fail('sorulmamalı') }); await open(w, K, sum('aa')); w.doc.dirty = true; save(w);
  w = win(s, { askCopy: () => assert.fail('sorulmamalı') }); await open(w, K, sum('cc')); assert.equal(w.project.list[0].name, 'X');
});
test('kendi dosyasının üzerine dışa aktarma kayıttır: "Hayır" o ana döner', async () => {
  const s = memStore(), w = win(s);
  await open(w, A); type(w, 'X'); await w.tabs.keepCopy(A, sum('aa')); type(w, 'Y'); await w.tabs.closeActive();
  assert.equal(nameOf(s, A), 'X');
});
