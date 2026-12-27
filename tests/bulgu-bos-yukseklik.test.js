// Boş bırakılan kot / çalışma düzlemi / göz yüksekliği 0 m (döşeme) sayılmaz (pro-aydinlatma 11).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registry, setHost } from '../src/ext-api.js';
import { CadDocument } from '../src/document.js';
import { addFile } from '../src/light/phfile.js';
import { surfaceFromDef, taskSurfaces } from '../src/light/calcsurf.js';
import '../src/ext/photometry.js';
import '../src/ext/ugr.js';
import { computeStudy, createStudy } from '../src/ext/scenes.js';
import { ldtText, G19, C24 } from './photometry-fixtures.js';

const pl = (pts) => ({ type: 'LWPOLYLINE', layer: '0', colorIndex: 256, flag: 1, constantWidth: 0, vertices: pts.map(([x, y]) => ({ x, y, bulge: 0 })) });
const ins = (x, y) => ({ type: 'INSERT', layer: '0', colorIndex: 256, name: 'VC_ARMATUR_PANEL', insertionPoint: { x, y, z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0 });
const LDT = ldtText({ Isym: 1, Mc: 24, Dc: 15, cAngles: C24, gAngles: G19, planes: [G19.map((g) => (g <= 90 ? 300 : 0))], flux: 4000 });
const node = (tag, attrs, ...kids) => ({ tag, attrs: attrs || {}, style: {}, value: attrs?.value ?? '', kids: kids.flat().filter((k) => k != null), replaceChildren(...k) { this.kids = k.flat().filter((x) => x != null); }, append(...k) { this.kids.push(...k.flat().filter((x) => x != null)); } });
const textOf = (n) => (n == null ? '' : typeof n !== 'object' ? String(n) : (n.kids || []).map(textOf).join(''));
function find(n, pred) { if (!n || typeof n !== 'object') return null; if (pred(n)) return n; for (const k of n.kids || []) { const r = find(k, pred); if (r) return r; } return null; }

function kur() {
  const doc = new CadDocument(); doc.units = 6;
  const project = { ext: {} };
  const S = project.ext.photometry = { params: { Hm: 2.8, wp: 0.85, MF: 0.8, spacing: 0.5, defType: 'A' }, runs: [], calc: {}, files: {}, types: [], blockMap: {} };
  S.types.push({ id: 'A', hash: addFile(S, 't.ldt', LDT), phi: '', lampSet: 0, Hm: '', c0: 0, emitL: 0.6, emitW: 0.6 });
  const app = { message() {} };
  const ed = { doc, sel: new Set(), app, ucs: { a: 0 }, tol: () => 0.1, run(n) { return registry.actions[registry.commands[n] || n]?.(this, app); }, setTool() {}, setPrompt() {}, finishTool() {} };
  const H = { app, editor: ed, doc, modelDoc: doc, h: node, toast() {}, fmt: (v, d = 2) => (+v).toFixed(d), project: () => project, saveProject() {}, unitMm: () => 1000, renderLayers() {}, renderer: { request() {} },
    openDlg: (b) => { const f = node('form'); b(f, () => {}, () => {}); H.dlg = f; return Promise.resolve(null); } };
  setHost(H);
  const ids = doc.addEntities('a', [ins(1, 1), ins(3, 1), pl([[0, 0], [4, 0], [4, 2], [0, 2]])]);
  const hesapla = () => { find(H.dlg, (n) => n.tag === 'button' && textOf(n) === 'Hesapla').attrs.onclick(); return textOf(H.dlg); };
  return { doc, ed, S, H, ids, project, hesapla };
}

test('hesap yüzeyi: kot boşsa pencerede gösterilen 0,85 m kullanılır, yazılan 0 korunur', () => {
  const loops = [[{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 4, y: 2 }, { x: 0, y: 2 }]];
  for (const o of ['h', 'i']) { assert.equal(surfaceFromDef({ r: 'free', o }, { loops }).O[2], 0.85, o); assert.equal(surfaceFromDef({ r: 'free', o, z: 0 }, { loops }).O[2], 0, o); }
  const T = taskSurfaces({ r: 'task', o: 'h', E: 500 }, { loops }, null).surfaces;
  assert.deepEqual(T.map((s) => s.O[2]), [0.85, 0.85, 0.85]);
  assert.equal(surfaceFromDef({ o: 'v', h: 2 }, { line: [[0, 0], [3, 0]] }).O[2], 0, 'düşey yüzeyin gösterilen alt kotu 0');
});

test('FOTOMETRİ: boş çalışma düzlemi ya da montaj yüksekliği ile sonuç üretilmez', async () => {
  const k = kur();
  k.ed.sel = new Set(k.ids); k.ed.run('FOTOMETRI');
  assert.match(k.hesapla(), /Emin = /);
  const P = k.S.params;
  P.wp = ''; let s = k.hesapla(); assert.doesNotMatch(s, /Emin = /); assert.match(s, /Çalışma düzlemi yüksekliği geçersiz/);
  P.wp = 0; assert.match(k.hesapla(), /Emin = /, 'yazılan 0 geçerlidir');
  P.Hm = ''; s = k.hesapla(); assert.doesNotMatch(s, /Emin = /); assert.match(s, /montaj yüksekliği yok/);
});

test('SAHNE: boş çalışma düzlemi ya da montaj yüksekliği ile hesap yapılmaz', () => {
  const k = kur();
  const st = createStudy(k.doc, k.ids.slice(0, 2), [0, 0, 4, 0, 4, 2, 0, 2]);
  assert.deepEqual(st.issues, []);
  st.params.wp = ''; assert.throws(() => computeStudy(k.doc, st), /Çalışma düzlemi/);
  st.params.wp = 0; computeStudy(k.doc, st);
  st.params.Hm = ''; assert.throws(() => computeStudy(k.doc, st), /montaj yüksekliği/);
});

test('UGRNOKTA: boş göz yüksekliği ile sonuç üretilmez', async () => {
  const k = kur();
  k.ed.sel = new Set(k.ids); k.ed.run('UGRNOKTA');
  const tool = registry.tools.ugr_point || registry.tools[Object.keys(registry.tools).find((x) => /ugr/i.test(x))];
  const a = tool(k.ed); a.onPoint([2, 0.2]); a.finish();
  assert.match(k.hesapla(), /göz 1\.20 m/);
  k.project.ext.ugr.params.eyeH = '';
  const s = k.hesapla(); assert.doesNotMatch(s, /göz 0\.00 m/); assert.match(s, /Göz yüksekliği geçersiz/);
});
