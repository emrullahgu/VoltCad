// Gözden geçirme düzeltmeleri (araçlar): eklenti imzalama aracında bağ izlenmemesi, eklenti → uygulama iletilerinde
// boyut / derinlik sınırı, LibreDWG WASM derleme betiğinde yama / commit / araç zinciri sabitlemesi.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import * as P from '../src/plugin-host.js';
import { trySymlink, tmpDir } from './_env.js';

const manifest = { id: 'tr.ornek.qodo', name: 'Qodo', version: '1.0.0', apiVersion: 1, permissions: ['read-drawing'] };
const code = 'await voltcad.query({});\n';
const tool = (...a) => spawnSync(process.execPath, ['tools/eklenti-imzala.mjs', ...a], { encoding: 'utf8' });

function pkgDir(tmp) {
  const dir = path.join(tmp, 'paket');
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(manifest));
  fs.writeFileSync(path.join(dir, 'main.js'), code);
  return dir;
}

test('imzalama aracı: signature.json başka dosyaya (sabit) bağlıysa o dosya ezilmez', () => {
  const tmp = tmpDir('vc-qodo-');
  try {
    execFileSync(process.execPath, ['tools/eklenti-imzala.mjs', 'anahtar', path.join(tmp, 'k')], { stdio: 'pipe' });
    const dir = pkgDir(tmp);
    // ilgisiz dosya geçerli JSON (ör. başka bir yapılandırma); signature.json ona sabit bağ
    const victim = path.join(tmp, 'ayar.json');
    const orig = JSON.stringify({ ayar: 1 });
    fs.writeFileSync(victim, orig);
    fs.linkSync(victim, path.join(dir, 'signature.json'));
    const r = tool('imzala', dir, path.join(tmp, 'k.key.pem'));
    assert.equal(r.status, 0, r.stderr);
    assert.equal(fs.readFileSync(victim, 'utf8'), orig, 'bağın gösterdiği dosya ezildi');
    assert.match(tool('dogrula', dir).stdout, /valid-untrusted/);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('imzalama aracı: sembolik bağlı kod dosyası imzalanmaz', (t) => {
  const tmp = tmpDir('vc-qodo-');
  try {
    execFileSync(process.execPath, ['tools/eklenti-imzala.mjs', 'anahtar', path.join(tmp, 'k')], { stdio: 'pipe' });
    const dir = pkgDir(tmp);
    const outside = path.join(tmp, 'disari.js');
    fs.writeFileSync(outside, 'gizli();\n');
    fs.rmSync(path.join(dir, 'main.js'));
    if (!trySymlink(t, outside, path.join(dir, 'main.js'), 'file')) return;
    const r = tool('imzala', dir, path.join(tmp, 'k.key.pem'));
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /sembolik bağ/);
    assert.equal(fs.existsSync(path.join(dir, 'signature.json')), false);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('eklenti iletisi: aşırı büyük / derin argümanlar işleyiciye ulaşmadan EINVAL ile reddedilir', async () => {
  const out = [];
  let calls = 0;
  const M = { ...manifest, permissions: ['read-drawing', 'files'] };
  const ch = P.createHostChannel({
    manifest: M, grants: M.permissions, post: (m) => out.push(m),
    handlers: { 'drawing.query': () => { calls++; return []; }, 'files.save': () => { calls++; return true; } },
  });
  await ch.receive({ vc: P.PROTOCOL_VERSION, t: 'call', id: 1, method: 'drawing.query', args: [{ layer: 'x'.repeat(P.LIMITS.inboundBytes + 10) }] });
  assert.equal(out.at(-1).ok, false); assert.equal(out.at(-1).error.code, 'EINVAL'); assert.match(out.at(-1).error.message, /çok büyük/);
  let deep = {}; for (let i = 0; i < 200; i++) deep = { a: deep };
  await ch.receive({ vc: P.PROTOCOL_VERSION, t: 'call', id: 2, method: 'drawing.query', args: [deep] });
  assert.equal(out.at(-1).error.code, 'EINVAL'); assert.match(out.at(-1).error.message, /derin/);
  const many = new Array(P.LIMITS.inboundBytes).fill(0);
  await ch.receive({ vc: P.PROTOCOL_VERSION, t: 'call', id: 3, method: 'drawing.query', args: [{ ids: many }] });
  assert.equal(out.at(-1).error.code, 'EINVAL');
  assert.equal(calls, 0);
  // olağan çağrı ve 32 MB'a kadar dosya kaydı (base64 ~43 MB) geçer
  await ch.receive({ vc: P.PROTOCOL_VERSION, t: 'call', id: 4, method: 'drawing.query', args: [{ layer: '0' }] });
  assert.equal(out.at(-1).ok, true);
  await ch.receive({ vc: P.PROTOCOL_VERSION, t: 'call', id: 5, method: 'files.save', args: ['a.txt', 'x'.repeat(20 * 1048576), 'text/plain'] });
  assert.equal(out.at(-1).ok, true, JSON.stringify(out.at(-1).error));
  assert.equal(calls, 2);
});

// ---- tools/libredwg-web-build/build.sh (gerçek emscripten derlemesi yapılmaz; sahte emcc + yerel git deposu)
const BUILD = path.resolve('tools/libredwg-web-build/build.sh');
const EMCC_OK = 'emcc (Emscripten gcc/clang-like replacement + linker emulating GNU ld) 7.0.1 (ac0578743420bcbe9a4f77d0b6599c25f8d43702)';
const fwd = (p) => p.replace(/\\/g, '/');
// bash + git var mı ve bash depo yolunu görüyor mu? (Windows'ta PATH'te WSL'in bash.exe'si önce gelirse
// C:/… yolları görünmez — o durumda test başarısız olmak yerine atlanır.)
const hasBash = spawnSync('bash', ['-c', 'command -v git > /dev/null && test -f "$1"', 'bash', fwd(BUILD)], { encoding: 'utf8' }).status === 0;

function buildEnv(tmp, emccLine, extra = {}) {
  const bin = path.join(tmp, 'bin');
  fs.mkdirSync(bin, { recursive: true });
  fs.writeFileSync(path.join(bin, 'emcc'), `#!/bin/sh\necho '${emccLine}'\n`, { mode: 0o755 });
  const env = { ...process.env };
  const pk = Object.keys(env).find((k) => k.toUpperCase() === 'PATH') || 'PATH';
  env[pk] = bin + path.delimiter + env[pk];
  return { ...env, ...extra };
}
function fakeRepo(tmp) {
  const repo = path.join(tmp, 'upstream');
  fs.mkdirSync(repo);
  const g = (...a) => execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { encoding: 'utf8' }).trim();
  g('init', '-q');
  fs.writeFileSync(path.join(repo, 'README'), 'sahte kaynak\n');
  g('add', '.'); g('commit', '-q', '-m', 'ilk'); g('tag', '0.14');
  return { url: 'file://' + fwd(repo).replace(/^([A-Za-z]):/, '/$1:'), sha: g('rev-parse', 'HEAD') };
}

test('build.sh: uygulanamayan yama derlemeyi durdurur ve yarım kaynak ağacı bırakmaz', { skip: !hasBash && 'bash yok' }, () => {
  const tmp = tmpDir('vc-qodo-b-');
  try {
    const up = fakeRepo(tmp);
    const work = path.join(tmp, 'work');
    const r = spawnSync('bash', [fwd(BUILD), fwd(work)], { encoding: 'utf8', env: buildEnv(tmp, EMCC_OK, { LIBREDWG_REPO: up.url, LIBREDWG_COMMIT: up.sha }) });
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /yama uygulanamadı/);
    assert.equal(fs.existsSync(path.join(work, 'libredwg-0.14')), false, 'yamasız kaynak ağacı yeniden kullanılmak üzere bırakıldı');
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('build.sh: LibreDWG commit\'i ve emcc sürümü sabit; uyuşmazsa durur', { skip: !hasBash && 'bash yok' }, () => {
  const tmp = tmpDir('vc-qodo-b-');
  try {
    const up = fakeRepo(tmp);
    const work = path.join(tmp, 'work');
    // etiket başka commit'e taşınmış gibi: varsayılan beklenen commit (d9468ae9…) sahte depoyla uyuşmaz
    let r = spawnSync('bash', [fwd(BUILD), fwd(work)], { encoding: 'utf8', env: buildEnv(tmp, EMCC_OK, { LIBREDWG_REPO: up.url }) });
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /d9468ae948b8f07a08efa756c19f8916052358c0 bekleniyordu/);
    assert.equal(fs.existsSync(path.join(work, 'libredwg-0.14')), false);
    // başka emscripten sürümü
    r = spawnSync('bash', [fwd(BUILD), fwd(work)], { encoding: 'utf8', env: buildEnv(tmp, 'emcc (Emscripten gcc/clang-like replacement) 4.0.10 (deadbeef)', { LIBREDWG_REPO: up.url, LIBREDWG_COMMIT: up.sha }) });
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /emcc 7\.0\.1 \(ac0578743420bcbe9a4f77d0b6599c25f8d43702\) bekleniyordu/);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

// emcc PATH'te yokken: emsdk sürüm etiketinden klonlanır ve commit'i doğrulanmadan emsdk betiği çalıştırılmaz
const hasEmcc = spawnSync('bash', ['-c', 'command -v emcc'], { encoding: 'utf8' }).status === 0;
function fakeEmsdk(tmp) {
  const repo = path.join(tmp, 'emsdk-up');
  fs.mkdirSync(repo);
  const g = (...a) => execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { encoding: 'utf8' }).trim();
  g('init', '-q');
  // sahte emsdk: install/activate işaret dosyası yazar; emsdk_env.sh sahte emcc'yi PATH'e ekler
  fs.writeFileSync(path.join(repo, 'emsdk'), `#!/bin/sh\necho "$1 $2" >> "$(dirname "$0")/.calls"\n`);
  fs.mkdirSync(path.join(repo, 'bin'));
  fs.writeFileSync(path.join(repo, 'bin', 'emcc'), `#!/bin/sh\necho '${EMCC_OK}'\n`);
  fs.writeFileSync(path.join(repo, 'emsdk_env.sh'), 'export PATH="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/bin:$PATH"\n');
  g('add', '.'); g('update-index', '--chmod=+x', 'emsdk', 'bin/emcc'); g('commit', '-q', '-m', 'ilk'); g('tag', '7.0.1');
  return { url: 'file://' + fwd(repo).replace(/^([A-Za-z]):/, '/$1:'), sha: g('rev-parse', 'HEAD') };
}

test('build.sh: emsdk commit\'i sabit; uyuşmazsa emsdk betiği çalıştırılmadan durur', { skip: (!hasBash && 'bash yok') || (hasEmcc && 'emcc PATH\'te (emsdk yolu çalışmaz)') }, () => {
  const tmp = tmpDir('vc-qodo-e-');
  try {
    const up = fakeRepo(tmp);
    const em = fakeEmsdk(tmp);
    const work = path.join(tmp, 'work');
    const run = (extra) => spawnSync('bash', [fwd(BUILD), fwd(work)], { encoding: 'utf8', env: { ...process.env, LIBREDWG_REPO: up.url, EMSDK_REPO: em.url, ...extra } });
    // varsayılan beklenen emsdk commit'i (a7c80883…) sahte depoyla uyuşmaz -> install/activate yok
    let r = run({});
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /emsdk 7\.0\.1 commit'i a7c808831a666cc903fedb906c171a718cd97341 bekleniyordu/);
    assert.equal(fs.existsSync(path.join(work, 'emsdk', '.calls')), false, 'doğrulanmamış emsdk betiği çalıştırıldı');
    // doğru commit: emsdk kurulur, emcc doğrulanır, ardından LibreDWG commit denetimine geçilir
    r = run({ EMSDK_COMMIT: em.sha });
    assert.notEqual(r.status, 0);
    assert.equal(fs.readFileSync(path.join(work, 'emsdk', '.calls'), 'utf8'), 'install 7.0.1\nactivate 7.0.1\n');
    assert.match(r.stderr, /LibreDWG 0\.14 commit'i d9468ae948b8f07a08efa756c19f8916052358c0 bekleniyordu/);
    // var olan emsdk dizini başka commit'e geçmişse yeniden kullanılmaz
    execFileSync('git', ['-C', path.join(work, 'emsdk'), '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'oynanmış']);
    fs.rmSync(path.join(work, 'emsdk', '.calls'));
    r = run({ EMSDK_COMMIT: em.sha });
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, new RegExp(`emsdk 7\\.0\\.1 commit'i ${em.sha} bekleniyordu`));
    assert.equal(fs.existsSync(path.join(work, 'emsdk', '.calls')), false);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('build.sh: SHA-256 özeti üretilemezse SOURCE.txt sessizce özetsiz yazılmaz', () => {
  const src = fs.readFileSync(BUILD, 'utf8');
  assert.doesNotMatch(src, /sha256sum[^\n]*\|\|\s*true/);
  assert.match(src, /SHA-256 özetleri üretilemedi/);
});
