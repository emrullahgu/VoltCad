// Katman durumu komutları (eklenti kayıtları): hazır durum + geri al/yinele, -LAYERSTATE komut satırı, .vcad kancası, yükleme kancası
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CadDocument } from '../src/document.js';
import { registry, setHost } from '../src/ext-api.js';
import { getState, listStates, saveFilter, filtersOf, captureState, saveState } from '../src/layerstates.js';
import '../src/ext/layerstates.js';

function setup() {
  const doc = new CadDocument();
  for (const n of ['E-PRIZ', 'E-ZAYIF-AKIM', 'E-AYDINLATMA', 'MIMARI']) doc.addLayer(n, '#ff0000');
  const [id] = doc.addEntities('ekle', [{ type: 'LINE', layer: 'E-ZAYIF-AKIM', colorIndex: 256, startPoint: { x: 0, y: 0 }, endPoint: { x: 1, y: 0 } }]);
  const msgs = [];
  const ed = {
    doc, currentLayer: '0', sel: new Set([id]), selectionChanged() {}, prompt: '',
    setPrompt(p) { this.prompt = p; }, finishTool(m) { if (m) msgs.push(m); this.tool = null; },
  };
  let renders = 0;
  setHost({ editor: ed, modelDoc: doc, get doc() { return doc; }, app: { message: (m) => msgs.push(m) }, toast: (m) => msgs.push(m), renderLayers: () => { renders++; }, renderer: { request() {} } });
  return { doc, ed, msgs, id, renders: () => renders };
}

test('hazır durum komutu tek geri al adımıdır; gizlenen katmandaki seçim düşer', () => {
  const { doc, ed, id } = setup();
  registry.actions[registry.commands.KUVVETLI](ed, {});
  assert.equal(doc.layers.get('E-ZAYIF-AKIM').off, true);
  assert.ok(!ed.sel.has(id));
  assert.match(doc.undoStack.at(-1).label, /Kuvvetli akım/);
  doc.undo();
  assert.equal(doc.layers.get('E-ZAYIF-AKIM').off, false);
  doc.redo();
  assert.equal(doc.layers.get('E-ZAYIF-AKIM').off, true);
});

test('-LAYERSTATE: kaydet, geri yükle (geçerli katman dahil), ad değiştir, sil, liste', () => {
  const { doc, ed, msgs } = setup();
  assert.equal(registry.commands['-LAYERSTATE'], 'layerstatecl');
  const run = (...inputs) => { const t = registry.tools.layerstatecl(ed); ed.tool = t; for (const s of inputs) assert.equal(t.onValue(s), true, s); };
  ed.currentLayer = 'E-PRIZ';
  run('K', 'Plan 1');
  assert.ok(getState(doc, 'plan 1'));
  doc.layers.get('E-PRIZ').off = true; doc.layers.get('MIMARI').locked = true; ed.currentLayer = '0';
  run('G', 'Plan 1');
  assert.equal(doc.layers.get('E-PRIZ').off, false);
  assert.equal(doc.layers.get('MIMARI').locked, false);
  assert.equal(ed.currentLayer, 'E-PRIZ');
  doc.undo();
  assert.equal(doc.layers.get('E-PRIZ').off, true);
  assert.equal(ed.currentLayer, '0');
  run('N', 'Plan 1', 'Plan A');
  assert.deepEqual(listStates(doc).map((s) => s.name), ['Plan A']);
  run('?');
  assert.ok(msgs.some((m) => /Plan A/.test(m)));
  run('H', 'zayif');
  assert.equal(doc.layers.get('E-PRIZ').off, true);
  run('D', 'plan a');
  assert.equal(listStates(doc).length, 0);
  const t = registry.tools.layerstatecl(ed);
  assert.equal(t.onValue('XYZ'), false); // bilinmeyen seçenek
});

test('.vcad kancası ve DWG/DXF yükleme kancası kayıtlıdır', () => {
  const { doc } = setup();
  const hook = registry.nativeHooks.find((k) => k.key === 'layerstates');
  assert.ok(hook);
  const t = registry.tools.layerstatecl({ setPrompt() {}, finishTool() {} }); t.onValue('S'); t.onValue('X');
  const o = JSON.parse(JSON.stringify(doc.toNative()));
  assert.equal(o.docExt.layerstates.states[0].name, 'X');
  const d2 = new CadDocument();
  d2.loadNative(o, 'x.vcad');
  assert.equal(listStates(d2)[0].name, 'X');
  d2.load({ layers: [{ name: '0', colorIndex: 7 }], blocks: [], entities: [], header: {}, layerStates: [] }, 'yeni.dxf');
  assert.equal(listStates(d2).length, 0, 'yeni çizim durumları sıfırlar');
});

test('inceleme düzeltmesi: katman yeniden adlandırma kancası (registerLayerRename) durum ve grup filtresini izler', () => {
  const { doc } = setup();
  saveState(doc, captureState(doc, 'R', { current: 'E-PRIZ' }));
  saveFilter(doc, { type: 'group', name: 'GR', layers: ['E-PRIZ'] });
  assert.ok(registry.layerRename.length >= 1, 'eklenti kancayı kaydeder');
  for (const fn of registry.layerRename) fn(doc, 'E-PRIZ', 'E-PRIZ-YENI');
  const st = getState(doc, 'R');
  assert.ok(st.layers.some((L) => L.name === 'E-PRIZ-YENI'));
  assert.ok(!st.layers.some((L) => L.name === 'E-PRIZ'));
  assert.equal(st.current, 'E-PRIZ-YENI');
  assert.deepEqual(filtersOf(doc).find((f) => f.name === 'GR').layers, ['E-PRIZ-YENI']);
});

test('inceleme düzeltmesi: Katmanlar sekmesi süzgeci geçersiz filtrede bile hata fırlatmaz', () => {
  const { doc } = setup();
  const p = registry.layerPanel.find((x) => x.filter);
  // .vcad'den gelmiş (doğrulanmamış) geçersiz desenli filtre
  filtersOf(doc).push({ type: 'prop', name: 'kotu', rules: { name: '[Z-A]*' } });
  for (const L of doc.layers.values()) assert.doesNotThrow(() => p.filter(L, { counts: new Map() }));
});
