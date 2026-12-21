// Ü0 Y-3 düzeltme: elle açılan .lsp / .scr TRUSTEDPATHS'e uyar (AutoCAD: SECURELOAD 1 ve 2'de güvenilir konum sorulmaz).
// src/ext/pluginhost.js ayarlarını modül yüklenirken localStorage'dan okur: bu dosya ayrı süreçte SECURELOAD=2 ile başlar.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as E from '../src/ext-api.js';

const store = new Map([
  ['voltcad.secureload', JSON.stringify({ secureload: 2, trustedPaths: 'C:/firma/lisp/...' })],
  ['voltcad.lisptrust', JSON.stringify([{ hash: 'eski', name: 'eski.lsp', at: 1 }])],
]);
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => { store.set(k, String(v)); },
  removeItem: (k) => { store.delete(k); },
};

test('lispOpenGuard: SECURELOAD=2 — TRUSTEDPATHS içindeki .lsp / .scr yüklenir, dışındakiler engellenir', async () => {
  const PH = await import('../src/ext/pluginhost.js');
  assert.equal(E.getSysvar('SECURELOAD'), 2);
  const toasts = [];
  E.setHost({ doc: { emit() {} }, editor: {}, toast: (m, err) => toasts.push([m, !!err]) });
  assert.equal(await PH.lispOpenGuard({ kind: 'lsp', name: 'yeni.lsp', code: '(princ)', path: 'C:\\Firma\\LISP\\yeni.lsp' }), true, 'güvenilir klasör');
  assert.equal(await PH.lispOpenGuard({ kind: 'scr', name: 'toplu.scr', code: 'LINE 0,0 1,1\n', path: 'C:\\Firma\\LISP\\alt\\toplu.scr' }), true, '"\\..." alt klasör');
  assert.equal(toasts.length, 0, 'güvenilir konumda uyarı yok');
  assert.equal(await PH.lispOpenGuard({ kind: 'lsp', name: 'yeni.lsp', code: '(princ)', path: 'C:\\Indirilenler\\yeni.lsp' }), false, 'güvenilir olmayan klasör');
  assert.equal(await PH.lispOpenGuard({ kind: 'lsp', name: 'yeni.lsp', code: '(princ)' }), false, 'yol yok (tarayıcı / sürükle-bırak)');
  assert.equal(await PH.lispOpenGuard({ kind: 'lsp', name: 'x.lsp', code: '(princ)', path: 'C:\\Firma\\LISP\\..\\..\\Kotu\\x.lsp' }), false, '".." kaçışı');
  assert.equal(toasts.length, 3);
  assert.ok(toasts.every(([m, err]) => err && /TRUSTEDPATHS/.test(m)), 'engel iletisi TRUSTEDPATHS\'i gösterir');
  // güvenilir konumdan yükleme güven listesine yazılmaz (konum güveni yeter)
  assert.deepEqual(JSON.parse(store.get('voltcad.lisptrust')).map((x) => x.hash), ['eski']);
});
