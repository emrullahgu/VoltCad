// Dosya kilidi (checkout) saf mantığı: electron/vclock.cjs — gerçek geçici klasörde
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { tmpDir as mkTmp } from './_env.js';

const require = createRequire(import.meta.url);
const V = require('../electron/vclock.cjs');

const tmpDir = () => mkTmp('vc-lock-');
const ME = V.identity({ user: 'emre', machine: 'OFIS-PC', pid: 4242, session: 'oturum-A' });
const OTHER = V.identity({ user: 'ali', machine: 'SAHA-PC', pid: 77, session: 'oturum-B' });
const T0 = Date.parse('2026-11-28T10:00:00Z');
const alive = () => true;

test('isLockable / lockPathFor: yalnız DWG/DXF/VCAD, kilit yolu çizimin yanında', () => {
  assert.ok(V.isLockable('C:\\proje\\pano.dxf'));
  assert.ok(V.isLockable('/x/y/Kat 1.DWG'));
  assert.ok(V.isLockable('a/b.vcad'));
  for (const bad of ['a.txt', 'a.dxf.vclock', 'a.dxf\0.exe', '', null, 42, '.dxf'.padStart(5000, 'x')]) assert.equal(V.isLockable(bad), false, String(bad).slice(0, 20));
  assert.equal(V.lockPathFor('C:\\proje\\pano.dxf'), 'C:\\proje\\pano.dxf.vclock');
  // aynı adlı DWG ve DXF ayrı kilitlenir
  assert.notEqual(V.lockPathFor('a.dwg'), V.lockPathFor('a.dxf'));
});

test('parse: bozuk/boş/yabancı içerik güvenli çözülür, alanlar sınırlanır', () => {
  assert.equal(V.parse(null), null);
  assert.deepEqual(V.parse(''), { corrupt: true });
  assert.deepEqual(V.parse('{yarım'), { corrupt: true });
  assert.deepEqual(V.parse('[1,2]'), { corrupt: true });
  assert.deepEqual(V.parse('{}'), { corrupt: true });
  const i = V.parse('\uFEFF' + V.serialize(V.makeInfo(ME, '/x/pano.dxf', T0)));
  assert.equal(i.user, 'emre'); assert.equal(i.machine, 'OFIS-PC'); assert.equal(i.pid, 4242); assert.equal(i.session, 'oturum-A');
  assert.equal(i.file, 'pano.dxf'); assert.equal(i.opened, '2026-11-28T10:00:00.000Z'); assert.equal(i.beat, i.opened);
  const long = V.parse(JSON.stringify({ user: 'u'.repeat(5000), machine: 3, session: 's', pid: '12' }));
  assert.equal(long.user.length, 256); assert.equal(long.machine, ''); assert.equal(long.pid, 0);
});

test('classify: yok / benim / başkasının / bayat (süreç kapalı, zaman aşımı, bozuk)', () => {
  const mine = V.makeInfo(ME, 'a.dxf', T0);
  const theirs = V.makeInfo(OTHER, 'a.dxf', T0);
  assert.equal(V.classify(null, ME).state, 'none');
  assert.equal(V.classify(mine, ME, { now: T0 }).state, 'mine');
  const f = V.classify(theirs, ME, { now: T0 + 60000, alive });
  assert.equal(f.state, 'foreign'); assert.equal(f.own, false); assert.equal(f.ageMs, 60000);
  // başka makinede kalp atışı 30 dk'dan eski → bayat
  const st = V.classify(theirs, ME, { now: T0 + V.STALE_MS + 1, alive });
  assert.equal(st.state, 'stale'); assert.equal(st.reason, 'zaman aşımı');
  assert.equal(V.classify(theirs, ME, { now: T0 + 1000, staleMs: 500, alive }).state, 'stale');
  // aynı makine + aynı kullanıcı, başka oturum, süreç kapalı → bayat ve "kendi" kilidi
  const crashed = V.makeInfo({ ...ME, session: 'eski', pid: 999 }, 'a.dxf', T0);
  const c = V.classify(crashed, ME, { now: T0 + 1000, alive: () => false });
  assert.deepEqual([c.state, c.reason, c.own], ['stale', 'süreç kapalı', true]);
  // aynı makine, süreç yaşıyor (ör. başka Windows oturumundaki kullanıcı) → geçerli
  assert.equal(V.classify(crashed, ME, { now: T0 + 1000, alive }).state, 'foreign');
  // makine adı büyük/küçük harf duyarsız
  assert.equal(V.classify({ ...crashed, machine: 'ofis-pc' }, ME, { now: T0, alive: () => false }).state, 'stale');
  assert.equal(V.classify({ corrupt: true }, ME).state, 'stale');
  assert.equal(V.classify({ ...theirs, beat: 'dün', opened: '' }, ME).reason, 'bozuk');
  // saat farkı: gelecekteki kalp atışı geçerli sayılır
  assert.equal(V.classify(theirs, ME, { now: T0 - 3600000, alive }).state, 'foreign');
});

test('acquire / release / refresh: dosya sisteminde uçtan uca', () => {
  const dir = tmpDir();
  const dwg = path.join(dir, 'pano.dxf');
  fs.writeFileSync(dwg, '0\nEOF\n');
  const lp = V.lockPathFor(dwg);

  const a = V.acquire(fs, dwg, ME, { now: T0 });
  assert.equal(a.status, 'acquired');
  assert.equal(JSON.parse(fs.readFileSync(lp, 'utf8')).session, 'oturum-A');
  // ikinci kez: yeniden alınır, açılış zamanı korunur
  const again = V.acquire(fs, dwg, ME, { now: T0 + 5000 });
  assert.equal(again.status, 'acquired'); assert.ok(again.again);
  assert.equal(again.info.opened, '2026-11-28T10:00:00.000Z'); assert.equal(again.info.beat, '2026-11-28T10:00:05.000Z');

  // başkası: zorlamadan alamaz, kilide dokunulmaz
  const before = fs.readFileSync(lp, 'utf8');
  const b = V.acquire(fs, dwg, OTHER, { now: T0 + 6000, alive });
  assert.equal(b.status, 'locked'); assert.equal(b.state, 'foreign'); assert.equal(b.info.user, 'emre');
  assert.equal(fs.readFileSync(lp, 'utf8'), before);
  // başkası benim kilidimi bırakamaz
  assert.equal(V.release(fs, dwg, OTHER), false);
  assert.ok(fs.existsSync(lp));

  // devralma (force): kilit sahibi değişir, eski sahip "lost" görür
  const c = V.acquire(fs, dwg, OTHER, { now: T0 + 7000, force: true, alive });
  assert.equal(c.status, 'acquired'); assert.equal(c.tookOver.user, 'emre'); assert.equal(c.tookOverState, 'foreign');
  const lost = V.refresh(fs, dwg, ME, T0 + 8000);
  assert.equal(lost.status, 'lost'); assert.equal(lost.info.user, 'ali');
  assert.equal(V.release(fs, dwg, ME), false); // artık benim değil: silmez
  assert.ok(fs.existsSync(lp));

  // kalp atışı: sahibi yeniler; kilit silinmişse yeniden oluşturur
  assert.equal(V.refresh(fs, dwg, OTHER, T0 + 9000).status, 'ok');
  assert.equal(JSON.parse(fs.readFileSync(lp, 'utf8')).beat, '2026-11-28T10:00:09.000Z');
  fs.unlinkSync(lp);
  assert.equal(V.refresh(fs, dwg, OTHER, T0 + 10000).status, 'recreated');
  assert.equal(V.release(fs, dwg, OTHER), true);
  assert.equal(fs.existsSync(lp), false);
  assert.equal(V.release(fs, dwg, OTHER), false); // ikinci bırakma zararsız

  // bayat kilit: force olmadan "locked/stale", own bilgisiyle
  fs.writeFileSync(lp, V.serialize(V.makeInfo({ ...ME, session: 'cokmus', pid: 31337 }, dwg, T0)));
  const s = V.acquire(fs, dwg, ME, { now: T0 + 1000, alive: () => false });
  assert.deepEqual([s.status, s.state, s.reason, s.own], ['locked', 'stale', 'süreç kapalı', true]);
  assert.equal(V.acquire(fs, dwg, ME, { now: T0 + 1000, alive: () => false, force: true }).tookOverState, 'stale');
  // bozuk kilit (ör. yarım yazılmış): bayat sayılır
  fs.writeFileSync(lp, '');
  assert.equal(V.acquire(fs, dwg, OTHER).state, 'stale');
  // geçici dosya artığı kalmaz
  assert.deepEqual(fs.readdirSync(dir).sort(), ['pano.dxf', 'pano.dxf.vclock']);
});

test('acquire: yazılamayan klasör hata döndürür (istisna fırlatmaz)', () => {
  const dir = tmpDir();
  const missing = path.join(dir, 'yok', 'a.dxf');
  const r = V.acquire(fs, missing, ME);
  assert.equal(r.status, 'error'); assert.equal(r.error, 'ENOENT');
  // kilit yolunda klasör varsa: bozuk/bayat sayılır, force olmadan dokunulmaz
  const p = path.join(dir, 'b.dxf');
  fs.mkdirSync(V.lockPathFor(p));
  assert.equal(V.acquire(fs, p, ME).status, 'locked');
});

test('describe / stamp / age: Türkçe özet', () => {
  const info = V.makeInfo(OTHER, 'a.dxf', new Date(2026, 10, 28, 14, 5).getTime());
  const d = V.describe(info, new Date(2026, 10, 28, 16, 10).getTime());
  assert.equal(d, 'ali (SAHA-PC) — 28.11.2026 14:05 tarihinden beri, son etkinlik 2 sa 5 dk önce');
  assert.equal(V.describe(null), 'Kilit yok');
  assert.match(V.describe({ corrupt: true }), /bozuk/);
  assert.equal(V.age(30000), "1 dk'dan az");
  assert.equal(V.age(3 * 86400000), '3 gün');
  assert.equal(V.age(120 * 60000), '2 sa');
  assert.equal(V.stamp('geçersiz'), '?');
});

test('sameStat / statOf', () => {
  assert.ok(V.sameStat(null, null));
  assert.ok(!V.sameStat(null, { mtimeMs: 1, size: 1 }));
  assert.ok(V.sameStat({ mtimeMs: 1000.2, size: 5 }, { mtimeMs: 1000.7, size: 5 }));
  assert.ok(!V.sameStat({ mtimeMs: 1000, size: 5 }, { mtimeMs: 1000, size: 6 }));
  assert.ok(!V.sameStat({ mtimeMs: 1000, size: 5 }, { mtimeMs: 3000, size: 5 }));
  assert.deepEqual(V.statOf({ mtimeMs: 12.6, size: 3, other: 1 }), { mtimeMs: 13, size: 3 });
});

test('geçici okuma hatası (EBUSY/EACCES) kilit kaybı sayılmaz; okunamayan kilit başkasının geçerli kilidi sayılır', () => {
  const dir = tmpDir();
  const dwg = path.join(dir, 'pano.dxf');
  fs.writeFileSync(dwg, '0\nEOF\n');
  const lp = V.lockPathFor(dwg);
  assert.equal(V.acquire(fs, dwg, ME, { now: T0 }).status, 'acquired');
  const before = fs.readFileSync(lp, 'utf8');
  const flaky = (code, where = 'read') => ({
    ...fs,
    statSync: (p, ...r) => { if (where === 'stat' && String(p).endsWith('.vclock')) throw Object.assign(new Error(code), { code }); return fs.statSync(p, ...r); },
    readFileSync: (p, ...r) => { if (where === 'read' && String(p).endsWith('.vclock')) throw Object.assign(new Error(code), { code }); return fs.readFileSync(p, ...r); },
  });
  for (const [code, where] of [['EBUSY', 'read'], ['EACCES', 'read'], ['ETIMEDOUT', 'stat']]) {
    const F = flaky(code, where);
    assert.deepEqual(V.readLock(F, lp), { unreadable: true, error: code });
    // kalp atışı: 'lost' değil 'error' — ana süreç kilidi tutmaya devam eder, sonraki atışta yeniden dener
    assert.deepEqual(V.refresh(F, dwg, ME, T0 + 1000), { status: 'error', error: code });
    // başkası için: bayat değil, geçerli (kaydetme koruması engeller)
    const c = V.classify(V.readLock(F, lp), OTHER);
    assert.deepEqual([c.state, c.reason], ['foreign', 'okunamıyor']);
    // zorlamasız alınamaz, kilide dokunulmaz; sahiplik doğrulanamadan silinmez
    assert.equal(V.acquire(F, dwg, OTHER, { alive }).status, 'locked');
    assert.equal(V.release(F, dwg, ME), false);
    assert.match(V.describe(V.readLock(F, lp)), new RegExp(code));
  }
  assert.equal(fs.readFileSync(lp, 'utf8'), before);
  // hata geçince kalp atışı sürer, çıkışta silinir
  assert.equal(V.refresh(fs, dwg, ME, T0 + 2000).status, 'ok');
  assert.equal(V.release(fs, dwg, ME), true);
  // bozuk İÇERİK (okunabilen ama çözülemeyen) hâlâ bayat / kayıp sayılır
  fs.writeFileSync(lp, '{yarım');
  assert.equal(V.classify(V.readLock(fs, lp), OTHER).state, 'stale');
  assert.equal(V.refresh(fs, dwg, ME, T0 + 3000).status, 'lost');
});

test('saat farkı: kalp atışı ilerliyorsa eski görünen kilit bayat sayılmaz (gözlem süresi dolunca yine bayatlar)', () => {
  const seen = new Map();
  const key = 'C:\\p\\a.dxf';
  // A makinesinin saati B'den 31 dk geride: A'nın yazdığı beat B'ye göre hep 31 dk eski
  const skew = 31 * 60000;
  const at = (t) => V.makeInfo(OTHER, 'a.dxf', t - skew, new Date(T0 - skew).toISOString());
  // ilk okuma: tek gözlem — zaman aşımı (karar arayüzde kullanıcıya bırakılır, varsayılan salt okunur)
  assert.equal(V.classify(at(T0), ME, { now: T0, alive, seen, key }).reason, 'zaman aşımı');
  // aynı beat yeniden okununca hâlâ bayat
  assert.equal(V.classify(at(T0), ME, { now: T0 + 60000, alive, seen, key }).state, 'stale');
  // A kalp attı (beat değişti) → canlı: geçerli kilit
  assert.equal(V.classify(at(T0 + V.BEAT_MS), ME, { now: T0 + V.BEAT_MS, alive, seen, key }).state, 'foreign');
  assert.equal(V.classify(at(T0 + V.BEAT_MS), ME, { now: T0 + V.BEAT_MS + 60000, alive, seen, key }).state, 'foreign');
  // sonra A çöktü: son değişiklikten staleMs geçince (bizim saatimizle) yine bayat
  assert.equal(V.classify(at(T0 + V.BEAT_MS), ME, { now: T0 + V.BEAT_MS + V.STALE_MS + 1, alive, seen, key }).state, 'stale');
  // gözlem çizim başınadır: aynı oturumun başka çizimdeki farklı beat'i bu çizimi canlı göstermez
  const seen2 = new Map();
  V.classify(at(T0), ME, { now: T0, alive, seen: seen2, key: 'C:\\p\\b.dxf' });
  assert.equal(V.classify(at(T0 + 1000), ME, { now: T0, alive, seen: seen2, key: 'C:\\p\\c.dxf' }).state, 'stale');
  // gözlem kaydı sınırlı boyda
  const big = new Map();
  for (let i = 0; i < 400; i++) V.noteBeat(big, { session: 's' + i, beat: 'b', file: 'f' });
  assert.equal(big.size, 256);
});
