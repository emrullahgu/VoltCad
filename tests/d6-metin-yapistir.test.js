// Başka programdan kopyalanan düz metin PASTECLIP / Ctrl+V ile yazı (MTEXT) olur (AutoCAD gibi)
import test from 'node:test';
import assert from 'node:assert/strict';
import { cizim } from './_senaryo.js';
import { onPasteEvent } from '../src/ext/clipboard.js';

const clip = (text) => ({ defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }, clipboardData: { getData: (k) => (k === 'text/plain' ? text : '') } });
test('düz metin gösterilen noktaya TEXTSIZE yüksekliğinde MTEXT olarak yerleşir, tek adımda geri alınır', async () => {
  const R = cizim(); R.app.textHeight = 180;
  const e = clip('Pano A\nPano {B}');
  globalThis.document = { activeElement: null, getElementById: () => null };
  try { onPasteEvent(e); } finally { delete globalThis.document; }
  assert.equal(e.defaultPrevented, true);
  await new Promise((r) => { setTimeout(r, 5); });
  R.go('100,200');
  const m = R.last('MTEXT');
  assert.equal(m.text, 'Pano A\\PPano \\{B\\}'); assert.equal(m.textHeight, 180);
  assert.deepEqual([m.insertionPoint.x, m.insertionPoint.y], [100, 200]);
  R.go('U'); assert.equal(R.all().length, 0);
});
