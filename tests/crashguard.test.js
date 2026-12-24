// r6: çizim penceresi çökerse / yanıt vermezse (electron/crashguard.cjs, electron/ipc/savesafe.cjs releaseOwn)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { guardWindow } = require('../electron/crashguard.cjs');
const { createAutosaveStore } = require('../electron/ipc/savesafe.cjs');

function rig(answer) {
  const on = {}, wc = {}, log = [], msgs = [];
  const win = { isDestroyed: () => false, on: (k, f) => { on[k] = f; }, webContents: { on: (k, f) => { wc[k] = f; }, forcefullyCrashRenderer: () => { log.push('crash'); return wc['render-process-gone']({}, { reason: 'crashed' }); } } };
  const dialog = { showMessageBox: (_w, o) => { msgs.push(o); return typeof answer === 'function' ? answer(o) : Promise.resolve({ response: answer }); } };
  guardWindow({ win, dialog, t: (s) => s, onLost: () => log.push('lost'), reload: () => log.push('reload'), close: () => log.push('close') });
  return { on, wc, log, msgs };
}
const tick = () => new Promise((r) => setTimeout(r, 0));

test('çökme: önce durum bırakılır, sonra sorulur; Yeniden aç / Kapat; normal çıkışta sorulmaz', async () => {
  const A = rig(0);
  await A.wc['render-process-gone']({}, { reason: 'oom' });
  assert.deepEqual(A.log, ['lost', 'reload']); assert.match(A.msgs[0].message, /Bellek/); assert.match(A.msgs[0].detail, /otomatik kaydı/);
  const B = rig(1);
  await B.wc['render-process-gone']({}, { reason: 'crashed' });
  assert.deepEqual(B.log, ['lost', 'close']); assert.doesNotMatch(B.msgs[0].message, /Bellek/);
  const C = rig(0);
  await C.wc['render-process-gone']({}, { reason: 'clean-exit' });
  assert.deepEqual([C.log, C.msgs], [[], []]);
});

test('yanıt vermeme: Bekle bir şey yapmaz, zorla başlatma tek soruyla yeniden yükler, kendine gelirse soru kapanır', async () => {
  const A = rig(0); await A.on.unresponsive(); assert.deepEqual(A.log, []);
  const B = rig(1); await B.on.unresponsive(); await tick();
  assert.deepEqual(B.log, ['crash', 'lost', 'reload']); assert.equal(B.msgs.length, 1);
  const C = rig((o) => new Promise((res) => o.signal.addEventListener('abort', () => res({ response: 0 }))));
  const p = C.on.unresponsive(); C.on.unresponsive(); assert.equal(C.msgs.length, 1, 'ikinci soru açılmaz');
  C.on.responsive(); await p; assert.deepEqual(C.log, []);
});

test('çökmeden sonra program normal kapansa da .sv$ silinmez ve kurtarma listesinde görünür', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vc-crash-'));
  try {
    const s = createAutosaveStore({ fs, root });
    s.write({ key: 'abcdef123456', name: 'pano.dwg', path: null, bytes: new Uint8Array([1, 2]) });
    assert.equal(s.list()[0].own, true);
    s.releaseOwn(); s.cleanupOwn();
    assert.equal(s.list().length, 1); assert.equal(s.list()[0].own, false);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('birleşim: çöken pencerede ana süreç tanımlı izleyiciyi durdurur', async () => {
  const src = (await import('node:fs')).readFileSync(new URL('../electron/main.cjs', import.meta.url), 'utf8');
  assert.match(src, /onLost\(\) \{ watcher\.stop\(\); releaseAllLocks\(\);/); assert.doesNotMatch(src, /\bunwatch\(/);
});
