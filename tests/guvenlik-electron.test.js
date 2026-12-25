// Güvenlik gerileme sınamaları: Electron, CSP, prototip (docs/features/guvenlik-sertlestirme.md § Kötü niyetli dosya)
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
test('Electron: yazım denetimi sözlüğü indirilmez, WebRTC doğrudan UDP kapalı, tek köken app://local', () => {
  const sec = require('../electron/security.cjs'), plat = require('../electron/platform.cjs');
  let on = true, pol = null;
  assert.equal(sec.disableSpellcheck?.({ setSpellCheckerEnabled: (v) => { on = v; } }), true); assert.equal(on, false);
  sec.lockWebContents({ on() {}, setWindowOpenHandler() {}, setWebRTCIPHandlingPolicy: (p) => { pol = p; } });
  assert.equal(pol, 'disable_non_proxied_udp');
  const main = fs.readFileSync(path.join(ROOT, 'electron/main.cjs'), 'utf8'), plot = fs.readFileSync(path.join(ROOT, 'electron/ipc/plot.cjs'), 'utf8');
  for (const s of [main, plot]) { const L = [...s.matchAll(/webPreferences: \{([^}]*)\}/g)]; assert.ok(L.length); for (const m of L) assert.match(m[1], /spellcheck: false/); }
  assert.match(main, /sec\.disableSpellcheck\(session\.defaultSession\)/);
  assert.ok(plat.resolveAppPath('/d', 'app://local/index.html', 'linux'));
  for (const u of ['app://baska/index.html', 'app://local.evil/index.html', 'file:///index.html', 'app://local:8080/index.html']) assert.equal(plat.resolveAppPath('/d', u, 'linux'), null, u);
});
test('CSP: form gönderimi dış adrese gidemez (connect-src formları kapsamaz)', async () => {
  const { CSP_POLICY } = await import('../src/privacy/egress.js');
  assert.match(CSP_POLICY, /form-action 'self'/);
});
test('Aydınlatma varsayılan tablosu: JSON\'daki __proto__ / constructor anahtarı sonuca karışmaz', async () => {
  const { defaultsTable } = await import('../src/light/energy.js');
  const r = defaultsTable(JSON.parse('{"__proto__":{"kirli":1},"constructor":{"prototype":{"kirli":1}},"yeni":2}'));
  assert.equal(r.kirli, undefined); assert.equal(r.yeni, 2); assert.equal(r.constructor, Object); assert.equal({}.kirli, undefined);
});
