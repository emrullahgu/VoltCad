// Ü4.6: sistem yazı tipi IPC modülü (electron/ipc/fonts.cjs) — geçici klasörle; gerçek sistem klasörlerine dokunmaz.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { makeTestFont } from './_ttf-fixture.js';
import { parseTTF } from '../src/ttf.js';

const req = createRequire(import.meta.url);
const fonts = req('../electron/ipc/fonts.cjs');
const { createHub } = req('../electron/ipc/_hub.cjs');

test('fonts IPC: yalnız tanımlı klasörlerdeki .ttf/.ttc listelenir, öncelikli dosya önde, kimlikle okunur; yol kabul edilmez', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vc-fonts-'));
  try {
    fs.mkdirSync(path.join(dir, 'alt'));
    fs.writeFileSync(path.join(dir, 'zeta.ttf'), makeTestFont());
    fs.writeFileSync(path.join(dir, 'alt', 'DejaVuSans.ttf'), makeTestFont({ name: 'DejaVuTest' }));
    fs.writeFileSync(path.join(dir, 'notlar.txt'), 'x');
    fs.writeFileSync(path.join(dir, 'bos.ttf'), '');
    const store = fonts.createFontStore({ fs, dirs: [dir, path.join(dir, 'yok')] });
    const list = store.list();
    assert.deepEqual(list.map((f) => f.file), ['DejaVuSans.ttf', 'zeta.ttf']);
    const got = store.read({ id: list[0].id });
    assert.equal(parseTTF(got.bytes).psName, 'DejaVuTest');
    assert.equal(store.read({ id: 'f999' }), null);

    const hub = createHub({ handle() {} }, {}, { isTrustedSender: () => true, log() {} });
    hub.use({ ns: 'fonts', register: (ipc) => { for (const m of Object.keys(fonts.SCHEMAS)) ipc.handle(m, fonts.SCHEMAS[m], (p) => store[m](p || {})); } }, 'fonts.cjs');
    const r = await hub.call({}, 'fonts', 'list', null);
    assert.equal(r.ok, true, r.error);
    const bad = await hub.call({}, 'fonts', 'read', { id: '../../etc/passwd' });
    assert.equal(bad.ok, false);
    const bad2 = await hub.call({}, 'fonts', 'read', { path: 'C:\\Windows\\Fonts\\arial.ttf' });
    assert.equal(bad2.ok, false);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('fonts IPC: platform klasörleri', () => {
  assert.deepEqual(fonts.fontDirs({ platform: 'win32', env: { WINDIR: 'C:\\Windows' }, home: 'C:\\u' }), [path.join('C:\\Windows', 'Fonts')]);
  assert.ok(fonts.fontDirs({ platform: 'darwin', env: {}, home: '/Users/a' }).includes('/Library/Fonts'));
  assert.ok(fonts.fontDirs({ platform: 'linux', env: {}, home: '/home/a' }).includes('/usr/share/fonts'));
});
