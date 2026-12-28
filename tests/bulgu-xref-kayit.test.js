// Farklı kaydet: göreli dış referans ve resim yolları .vcad dosyasında da yeni klasöre göre yazılır (gerçek kayıt akışı, sahte disk)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { CadDocument } from '../src/document.js';
import { registry as EXT, setHost, getSysvar, setSysvar, runSaveHandlers, savePathNeedsRewrite } from '../src/ext-api.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { writeDxf } from '../src/dxfwriter.js';
import { encodeVcad } from '../src/vcadfile.js';
import { createSaver } from '../src/savedrawing.js';

const EXT_DIR = new URL('../src/ext/', import.meta.url);
for (const f of fs.readdirSync(EXT_DIR).filter((x) => x.endsWith('.js')).sort()) await import(new URL(f, EXT_DIR));

test('.vcad başka klasöre kaydedilince dış referansın göreli yolu dosyada da yenilenir', async () => {
  for (const format of ['vcad', 'dxf2004']) {
    const doc = new CadDocument(), disk = {}, toasts = [];
    doc.blocks.set('wall', { name: 'wall', basePoint: { x: 0, y: 0, z: 0 }, entities: [{ type: 'LINE', layer: '0', startPoint: { x: 0, y: 0, z: 0 }, endPoint: { x: 9, y: 0, z: 0 } }],
      _xref: { path: './wall.dxf', pathType: 'relative', found: 'D:/A/wall.dxf', file: 'wall.dxf', status: 'loaded' } });
    doc.addEntities('k', [{ type: 'INSERT', layer: '0', name: 'wall', insertionPoint: { x: 0, y: 0, z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0 }]);
    const app = { fileName: 'ana.dxf', filePath: 'D:/A/ana.dxf', savePath: 'D:/A/ana.dxf', version: '', message: (m) => toasts.push(m), prompt() {}, onTool() {}, aliases: {}, doc };
    const saver = createSaver({ doc, app, desktop: { saveFile: async (o) => { disk[o.path] = o.data; return o.path; }, openPath: async () => null }, EXT, h: () => ({}), openDlg: async () => null, toast: (m) => toasts.push(m),
      writeDxf2004, writeDxf, vcadPack: () => encodeVcad(doc.toNative({ app: 'VoltCAD' })), getSysvar, setSysvar, runSaveHandlers, savePathNeedsRewrite, updateTitle() {}, untitled: () => false });
    setHost({ app, doc, modelDoc: doc, toast: app.message });
    const to = 'D:/B/ana.' + (format === 'vcad' ? 'vcad' : 'dxf');
    assert.equal(await saver.save({ saveAs: true, format, path: to, quiet: true }), true, toasts.join('\n'));
    const live = doc.blocks.get('wall')._xref.path;
    assert.equal(live, String.raw`..\A\wall.dxf`);
    const raw = typeof disk[to] === 'string' ? disk[to] : new TextDecoder().decode(disk[to]);
    assert.ok(raw.includes(format === 'vcad' ? JSON.stringify(live) : live), format + ' dosyasındaki yol: ' + /[^"\n]*wall\.dxf/.exec(raw)?.[0]);
  }
});
