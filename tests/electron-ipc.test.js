// Electron ana süreç: kaydetme / son dosya okuma yalnız güvenilir yollara (sahte electron modülüyle)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Module, { createRequire } from 'node:module';
import { tmpDir } from './_env.js';
import { appIpc } from './_ipc-event.js';

test('save-file: güvenilmeyen yola pencere açmadan yazılmaz; open-path yalnız güvenilir yolları okur', async () => {
  const tmp = tmpDir('vc-ipc-');
  const handlers = {};
  const calls = { save: [] };
  let chosen = null, opened = null;
  const fake = {
    app: { isPackaged: false, getPath: () => path.join(tmp, 'userData'), requestSingleInstanceLock: () => false, quit() {}, on() {}, whenReady: () => new Promise(() => {}) },
    protocol: { registerSchemesAsPrivileged() {}, handle() {} },
    ipcMain: { handle: appIpc(handlers), on() {} },
    dialog: {
      showSaveDialog: async (_w, o) => { calls.save.push(o); return chosen ? { canceled: false, filePath: chosen } : { canceled: true }; },
      showOpenDialog: async () => ({ canceled: false, filePaths: [opened] }),
      showMessageBox: async (_w, o) => { assert.equal(process.platform, 'linux'); assert.match(o.message, /Üzerine yazılsın mı/); return { response: 0 }; }, // yalnız Linux'ta gelir (GTK penceresi sormaz; Windows penceresi kendisi sorar): kullanıcı onaylar
    },
    BrowserWindow: function () {}, shell: {}, Menu: { setApplicationMenu() {} }, net: {},
  };
  const orig = Module._load;
  Module._load = function (req, ...rest) { return req === 'electron' ? fake : orig.call(this, req, ...rest); };
  try {
    const require = createRequire(import.meta.url);
    require('../electron/main.cjs');
  } finally { Module._load = orig; }

  const victim = path.join(tmp, 'baska.dxf');
  fs.writeFileSync(victim, 'ESKI');
  // 1) güvenilmeyen yol: pencere açılır, kullanıcı iptal eder → yazılmaz
  chosen = null;
  assert.equal(await handlers['save-file']({}, { path: victim, data: 'KOTU', defaultName: 'x.dxf' }), null);
  assert.equal(fs.readFileSync(victim, 'utf8'), 'ESKI');
  assert.equal(calls.save.length, 1);
  // 2) güvenilmeyen yol okunmaz
  assert.equal(await handlers['open-path']({}, victim), null);
  // 3) kullanıcı pencerede açtığı dosya güvenilir olur: sessiz kaydetme ve son dosyalardan okuma çalışır
  const mine = path.join(tmp, 'proje.dxf');
  fs.writeFileSync(mine, 'A');
  opened = mine;
  const r = await handlers['open-file']({}, null);
  assert.equal(r.name, 'proje.dxf');
  assert.equal(await handlers['save-file']({}, { path: mine, data: 'B' }), mine);
  assert.equal(fs.readFileSync(mine, 'utf8'), 'B');
  assert.equal(calls.save.length, 1); // pencere açılmadı
  assert.equal((await handlers['open-path']({}, mine)).name, 'proje.dxf');
  // 4) liste kalıcıdır
  assert.ok(JSON.parse(fs.readFileSync(path.join(tmp, 'userData', 'trusted-paths.json'), 'utf8')).includes(path.resolve(mine)));
  // 5) güvenilir yol olsa bile izin verilmeyen uzantıya sessiz yazma yok
  const exe = path.join(tmp, 'a.bat');
  chosen = null;
  assert.equal(await handlers['save-file']({}, { path: exe, data: 'x' }), null);
  assert.equal(fs.existsSync(exe), false);
  // 5b) Ü2.6: güvenilir .dwg'ye DWG baytları penceresiz yazılır (.bak ile); DXF metni .dwg'nin, DWG baytları .dxf'in üzerine yazılmaz
  const dwg = path.join(tmp, 'pano.dwg'), D1 = new Uint8Array([...Buffer.from('AC1032'), 0, 1]), D2 = new Uint8Array([...Buffer.from('AC1032'), 0, 2]);
  fs.writeFileSync(dwg, D1);
  let n = calls.save.length;
  assert.equal(await handlers['save-file']({}, { path: dwg, data: D2 }), null, 'güvenilmeyen .dwg: pencere (iptal)');
  assert.equal(calls.save.length, n + 1); assert.deepEqual([...fs.readFileSync(dwg)], [...D1]);
  opened = dwg; await handlers['open-file']({}, null);
  assert.equal(await handlers['save-file']({}, { path: dwg, data: D2 }), dwg); assert.equal(calls.save.length, n + 1);
  assert.deepEqual([...fs.readFileSync(dwg)], [...D2]); assert.deepEqual([...fs.readFileSync(path.join(tmp, 'pano.bak'))], [...D1]);
  // 5c) Ü2.6: expect verilirse penceresiz yazım yalnız diskte beklenen içerik varken yapılır; başkasının kaydı ve .bak ezilmez
  const { createHash } = await import('node:crypto');
  const ex = (d) => ({ size: d.length, sha256: createHash('sha256').update(d).digest('hex') });
  const D3 = new Uint8Array([...Buffer.from('AC1032'), 0, 3]), bak = path.join(tmp, 'pano.bak'), read = (f) => [...fs.readFileSync(f)];
  n = calls.save.length;
  assert.deepEqual(await handlers['save-file']({}, { path: dwg, data: D3, expect: ex(D1) }), { conflict: true, path: dwg }); // aynı boy, başka içerik
  assert.deepEqual(read(dwg), [...D2]); assert.deepEqual(read(bak), [...D1]);
  assert.deepEqual(await handlers['save-file']({}, { path: dwg, data: D1, expect: ex(D1) }), { conflict: true, path: dwg }); // değişiklik yokken de
  assert.deepEqual(read(dwg), [...D2]);
  assert.deepEqual(await handlers['save-file']({}, { path: dwg, data: D3, expect: {} }), { conflict: true, path: dwg }); // bozuk beklenti: yazılmaz
  const at = fs.statSync(dwg).mtimeMs;
  assert.equal(await handlers['save-file']({}, { path: dwg, data: D2, expect: ex(D2) }), dwg); // içerik aynı: yazılmaz, .bak ezilmez
  assert.equal(fs.statSync(dwg).mtimeMs, at); assert.deepEqual(read(bak), [...D1]);
  assert.equal(await handlers['save-file']({}, { path: dwg, data: D3, expect: ex(D2) }), dwg);
  assert.deepEqual(read(dwg), [...D3]); assert.deepEqual(read(bak), [...D2]);
  fs.unlinkSync(dwg); assert.equal(await handlers['save-file']({}, { path: dwg, data: D2, expect: ex(D3) }), dwg); // silinmiş dosya yeniden yazılır
  assert.equal(calls.save.length, n);
  n = calls.save.length;
  assert.equal(await handlers['save-file']({}, { path: dwg, defaultName: 'pano_rev.dxf', data: '0\nSECTION' }), null); // pencere açılır, önerilen ad .dwg değildir
  assert.equal(calls.save.length, n + 1); assert.equal(path.basename(calls.save.at(-1).defaultPath), 'pano_rev.dxf');
  chosen = dwg; await assert.rejects(handlers['save-file']({}, { path: dwg, data: '0\nSECTION' }), /pano\.dwg/);
  assert.deepEqual([...fs.readFileSync(dwg)], [...D2]);
  chosen = null; assert.equal(await handlers['save-file']({}, { path: mine, defaultName: 'proje.dwg', data: D2 }), null);
  chosen = mine; await assert.rejects(handlers['save-file']({}, { data: D2 }), /proje\.dxf/);
  assert.equal(fs.readFileSync(mine, 'utf8'), 'B');
  // 6) pencerede seçilen yeni yol yazılır ve güvenilir olur
  chosen = path.join(tmp, 'yeni.vcad');
  assert.equal(await handlers['save-file']({}, { defaultName: '../../yeni.vcad', data: '{}' }), chosen);
  // önerilen ad dizin içermez (../../ atılır); Electron 43+ için son kullanılan klasöre (proje.dxf'in klasörü) eklenir
  assert.equal(calls.save.at(-1).defaultPath, path.join(path.dirname(path.resolve(mine)), 'yeni.vcad'));
  assert.equal((await handlers['open-path']({}, chosen)).name, 'yeni.vcad');
  // 7) kullanılan şablon yolu, 200'den çok başka dosya kaydedilse de listeden düşmez; kayıt klasörü şablon klasörüne kaymaz
  const tplDir = path.join(tmp, 'sablon'); fs.mkdirSync(tplDir); const tpl = path.join(tplDir, 'antet.dxf');
  chosen = tpl; await handlers['save-file']({}, { data: 'T' });
  for (let i = 0; i < 230; i++) { chosen = path.join(tmp, `d${i}.dxf`); await handlers['save-file']({}, { data: 'x' }); if (i % 50 === 0) assert.equal((await handlers['open-path']({}, tpl)).name, 'antet.dxf'); }
  assert.equal((await handlers['open-path']({}, tpl)).name, 'antet.dxf');
  assert.equal(await handlers['open-path']({}, path.join(tmp, 'd0.dxf')), null);
  chosen = null; await handlers['save-file']({}, { defaultName: 'a.dxf', data: 'x' }); assert.equal(calls.save.at(-1).defaultPath, path.join(path.resolve(tmp), 'a.dxf'));
});
