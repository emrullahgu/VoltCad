// Eklentiler belge ve düzenleyici yöntemlerini sarar. Sarmalayıcı bağımsız değişken ya da dönüş değeri düşürürse iş sessizce yarım kalır
// (AYD "Değiştir": yeni armatürler eklendi, eskiler silinmedi). Burada bütün eklentiler programdaki gibi yüklenir ve sarılan her yöntem denenir.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installDom, h } from './_dom.js';
import { CadDocument } from '../src/document.js';
import { Editor } from '../src/editor.js';
import { registry } from '../src/ext-api.js';

// Casuslar eklentilerden ÖNCE kurulur: sarmalayıcıların çağırdığı "asıl" yöntem casustur
const spies = new Map();
let probe = null;
for (const [cls, P] of [['doc', CadDocument.prototype], ['ed', Editor.prototype]]) {
  for (const [k, d] of Object.entries(Object.getOwnPropertyDescriptors(P))) {
    if (k === 'constructor' || typeof d.value !== 'function') continue;
    const real = d.value, spy = function (...a) { if (probe?.key !== `${cls}.${k}`) return real.apply(this, a); probe.calls.push(a); return probe.ret; };
    P[k] = spy; spies.set(`${cls}.${k}`, { spy, params: /^[^(]*\(([^]*?)\)\s*\{/.exec(real.toString())?.[1].trim() ?? '' });
  }
}
// pencere varken kurulan sarmalayıcılar da (3B yükseklik) yüklensin; arayüzün kendisi burada denenmez
installDom();
Object.assign(globalThis, { location: { origin: 'http://localhost', href: 'http://localhost/', search: '', hash: '', protocol: 'http:' }, MutationObserver: class { observe() {} disconnect() {} } });
for (const k of ['setInterval', 'setTimeout']) { const f = globalThis[k]; globalThis[k] = (fn, ms, ...a) => { const z = f(fn, ms, ...a); if (k === 'setInterval' || ms >= 1000) z.unref?.(); return z; }; } // yoklama sayaçları süreci açık tutmasın
registry.inits.unshift((H) => { H.h ||= h; });
const { cizim } = await import('./_senaryo.js');
const { startRecording } = await import('../src/ext/actrec.js');

// Yönteme verilen bağımsız değişkenler: asıl yöntemin bütün parametreleri kadar
const ARGS = {
  'doc.addEntities': ['etiket', [{ type: 'LINE' }], [{ id: 'eski', before: {}, after: null }]],
  'doc.commit': ['etiket', [{ id: 'a' }], { undo() {} }, { remote: true }],
  'doc.undo': [], 'doc.redo': [],
  'ed.run': ['LINE'], 'ed.input': ['0,0'], 'ed.enter': [], 'ed.cancel': [true], 'ed.newEntityProps': [], 'ed.dimProps': [],
};

const R = cizim();
await new Promise((r) => setTimeout(r, 200)); // setTimeout(install, 0) kuranlar

test('sarılan her belge / düzenleyici yöntemi bütün bağımsız değişkenleri ve dönüş değerini geçirir', async () => {
  R.lsp('(vl-load-com)'); await R.lsp('(vlr-command-reactor nil (list (cons :vlr-commandEnded (function (lambda (a b) nil)))))');
  await startRecording(R.ed);
  const wrapped = [...spies].filter(([key, { spy }]) => { const [c, k] = key.split('.'); return (c === 'doc' ? R.doc : R.ed)[k] !== spy; }).map(([key]) => key);
  for (const k of ['doc.addEntities', 'doc.commit', 'ed.run', 'ed.cancel', 'ed.enter', 'ed.input', 'ed.newEntityProps']) assert.ok(wrapped.includes(k), `${k} sarılı olmalı: ${wrapped}`);
  for (const key of wrapped) {
    const args = ARGS[key], { params } = spies.get(key), [c, k] = key.split('.'), o = c === 'doc' ? R.doc : R.ed;
    assert.ok(args, `yeni sarmalayıcı: ${key}(${params}) — bağımsız değişkenlerini ARGS'a ekleyin`);
    assert.equal(args.length, params ? params.split(/,(?![^[{(]*[\]})])/).length : 0, `${key}(${params})`);
    const ret = key === 'ed.newEntityProps' || key === 'ed.dimProps' ? {} : ['dönüş'];
    probe = { key, calls: [], ret };
    let out; try { out = o[k](...args); } finally { var { calls } = probe; probe = null; }
    assert.equal(calls.length, 1, key);
    assert.deepEqual(calls[0].slice(0, args.length), args, `${key}: bağımsız değişken düştü`);
    assert.equal(out, ret, `${key}: dönüş değeri düştü`);
  }
});

test('addEntities: silinecekler (pre) bütün eklentiler yüklüyken de aynı adımda uygulanır', () => {
  const { doc } = R, L = (x) => ({ type: 'LINE', layer: '0', startPoint: { x, y: 0, z: 0 }, endPoint: { x: x + 1, y: 0, z: 0 } });
  doc.deleteIds('boş', [...doc.items.keys()]);
  const old = doc.addEntities('eski', [L(0), L(5)]), n = doc.undoStack.length;
  doc.addEntities('yeni', [L(9)], old.map((id) => ({ id, before: structuredClone(doc.items.get(id).e), after: null })));
  assert.equal(doc.items.size, 1); assert.equal(doc.undoStack.length, n + 1);
  doc.undo(); assert.deepEqual([...doc.items.keys()].sort(), [...old].sort());
});
