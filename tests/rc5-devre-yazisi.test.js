// rc5 denemesi: 180° dönük sembolde devre numarası baş aşağıydı; düşey linye etiketini kendi çizgisi kesiyordu; örnek projede AUDIT bulgusu
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { CadDocument } from '../src/document.js';
import { ensureSymbolBlock } from '../src/symbols.js';
import { ensureAttdefs, setAttr, tagPanel, getAttr, collectCircuits } from '../src/electrical.js';
import { routeEntities } from '../src/autocircuit.js';
import { blockAudit } from '../src/block/audit.js';
import { decodeVcad } from '../src/vcadfile.js';

const D = Math.PI / 180, S = 100;
const place = (deg, name = 'VC_PRIZ_TOPRAKLI') => {
  const doc = new CadDocument(); ensureSymbolBlock(doc, name); ensureAttdefs(doc, name);
  const e = { type: 'INSERT', layer: '0', name, insertionPoint: { x: 0, y: 0 }, xScale: S, yScale: S, rotation: deg * D };
  return { doc, e };
};
/** Yazının kapladığı dikdörtgen (hizalama ve dönüş dahil; genişlik 0,8·h·karakter) */
const rect = (a) => {
  const h = a.textHeight, w = a.text.length * h * 0.8, al = a.halign || a.valign, p = al ? a.endPoint : a.startPoint;
  const u0 = a.halign === 2 ? -w : 0, v0 = a.valign === 3 ? -h : 0, c = Math.cos(a.rotation), s = Math.sin(a.rotation);
  const P = [[u0, v0], [u0 + w, v0 + h]].map(([u, v]) => [p.x + u * c - v * s, p.y + u * s + v * c]);
  return [Math.min(P[0][0], P[1][0]), Math.min(P[0][1], P[1][1]), Math.max(P[0][0], P[1][0]), Math.max(P[0][1], P[1][1])];
};

test('devre numarası her dönüşte okunur (soldan sağa ya da aşağıdan yukarı) ve sembole göre aynı yerde durur', () => {
  for (const deg of [0, 90, 180, 270, -90, -180]) {
    const { doc, e } = place(deg);
    setAttr(doc, e, 'DEVRE', '12');
    const a = e.attribs[0], c = Math.cos(a.rotation), s = Math.sin(a.rotation);
    assert.ok(c > 1e-6 || (Math.abs(c) < 1e-6 && s > 0), `${deg}°: yazı ters (${a.rotation / D}°)`);
    // 0°'deki dikdörtgenin sembolle birlikte dönmüş hâli
    const x0 = 45, y0 = 35, h = 28, w = 2 * h * 0.8, C = Math.cos(deg * D), N = Math.sin(deg * D);
    const Q = [[x0, y0], [x0 + w, y0 + h]].map(([x, y]) => [x * C - y * N, x * N + y * C]);
    const want = [Math.min(Q[0][0], Q[1][0]), Math.min(Q[0][1], Q[1][1]), Math.max(Q[0][0], Q[1][0]), Math.max(Q[0][1], Q[1][1])];
    rect(a).forEach((v, i) => assert.ok(Math.abs(v - want[i]) < 1e-6, `${deg}° ${rect(a)} ≠ ${want}`));
  }
  const { doc, e } = place(180); setAttr(doc, e, 'DEVRE', '3'); setAttr(doc, e, 'DEVRE', '12'); // uzayan numara sembole binmez
  assert.ok(rect(e.attribs[0])[2] <= -45 + 1e-6);
});

test('düşey linyenin etiketi çizginin yanında durur, hangi yönde çizilirse çizilsin aşağıdan yukarı okunur', () => {
  for (const pts of [[[0, 0], [0, 1000]], [[0, 1000], [0, 0]]]) {
    const [, l] = routeEntities('TP-1/2', pts, { cable: 'NYM 3x2,5', textHeight: 50 });
    assert.ok(Math.abs(l.rotation - Math.PI / 2) < 1e-9);
    assert.ok(l.startPoint.x < -1, 'yazı çizginin solunda'); // yazı yukarı doğru okunurken gövdesi taban çizgisinin solundadır
  }
  // DEVRE komutu etiketi kendi hesabıyla değil aynı işlevle koyar
  const src = fs.readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
  assert.match(src, /routeEntities\(key, rp,/); assert.doesNotMatch(src, /_circuitLabel: key/);
});

test('pano sembolü adlandırılınca blokta tanımlı bütün öznitelikler oluşur; devre sayılmaz', () => {
  const { doc, e } = place(0, 'VC_ANA_PANO');
  tagPanel(doc, e, 'TP-1'); doc.addEntities('x', [e]);
  assert.equal(getAttr(e, 'PANO'), 'TP-1');
  assert.deepEqual(blockAudit(doc).issues, []);
  assert.equal(collectCircuits(doc).circuits.size, 0);
});

test('örnek proje: AUDIT blok bulgusu yok ve üretici aynı baytları verir', () => {
  const url = new URL('../public/ornekler/ornek-proje.vcad', import.meta.url), bytes = fs.readFileSync(url);
  const doc = new CadDocument(); doc.loadNative(decodeVcad(new Uint8Array(bytes)).obj, 'x.vcad');
  assert.deepEqual(blockAudit(doc).issues, []);
  const gen = fileURLToPath(new URL('../tools/ornek-proje.mjs', import.meta.url)).replace(/\\/g, '/');
  const code = `import{buildSample}from'file:///${gen.replace(/^\//, '')}';import{createHash}from'node:crypto';const b=(await buildSample()).bytes;console.log('OZET '+createHash('sha256').update(b).digest('hex'))`;
  const run = () => /OZET (\w+)/.exec(execFileSync(process.execPath, ['--input-type=module', '-e', code], { encoding: 'utf8' }))[1];
  assert.equal(run(), run());
});
