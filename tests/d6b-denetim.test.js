// Bağımsız denetimde bulunanlar: ağdan küçük girilen Ze en büyük akım denetimini gevşetmez, Ik1 min iyimser kalmaz, IT'de ARIZASIM Ze'yi tek arıza akımı saymaz.
import test from 'node:test';
import assert from 'node:assert/strict';
import { newPanel, exampleCircuits, computeProject } from '../src/panel.js';
import { icnStatus } from '../src/rules/panel-level.js';
import { ikFromPanelResult } from '../src/tcc/overlays.js';
import { buildNetGraph } from '../src/netgraph.js';
import { buildNetModel } from '../src/net/model.js';
import { prepareFaultSim, faultCurrent } from '../src/net/faultsim.js';
import { fileURLToPath } from 'node:url';
import { LibreDwg, Dwg_File_Type } from '@mlightcad/libredwg-web';
import { CadDocument } from '../src/document.js';
import { bindTextSize } from '../src/props/current.js';
import { celFinalize } from '../src/props/dxfcel.js';
import { registerDxfFinalizer } from '../src/ext-api.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { dxfToDwgR2000 } from '../src/dwg/r2000.js';
import { isolateTitle } from '../src/ui/bidi.js';

const SRC = { SkQ: 500, Sr: 630, uk: 6, Pk: 6.5, Ur: 400, c: 1.1 };
const pano = (o = {}) => ({ ...newPanel(), supply: 'trafo', Icn: 10, feeder: { cable: 'NYY 5x16', L: 60, S: 16, mat: 'Cu' }, ...o, circuits: exampleCircuits() });
const pan = (o, src = SRC) => { const p = pano(o); return [p, computeProject([p], src).get(p.name)]; };

test('girilen Ze ağ değerinden küçük: kesme kapasitesi ve seçicilik girilen Ze ile (büyük akım) denetlenir', () => {
  // U0/Ze = 230/0,02 = 11,5 kA > Icn 10 kA; ağ döngüsü ≈ 0,15 Ω → 1,5 kA
  const [p, r] = pan({ Ze: 0.02 });
  assert.ok(r.zeNet > 0.1); assert.ok(Math.abs(r.IkLow - 11500) < 1);
  const s = icnStatus(p, r); assert.equal(s.ok, false); assert.ok(Math.abs(s.low - 11.5) < 1e-6);
  assert.ok(r.Ik >= 11500 - 1);
  // otomatik kesme yine büyük empedansla
  assert.ok(r.rows[0].loop.Zs > r.zeNet);
});

test('uyuşmayan Ze: panonun Ik1 min değeri otomatik kesmede kullanılan büyük empedanstan bulunur', () => {
  const [, r] = pan({ Ze: 0.02 });
  assert.ok(Math.abs(r.Ik1min - (0.9 * 230) / r.zeNet) < 1e-6);
  assert.equal(ikFromPanelResult(r).Ikmin, r.Ik1min);
  const [, q] = pan({ Ze: 2 }); assert.ok(Math.abs(q.Ik1min - 103.5) < 1e-6);
});

test('ARIZASIM: IT sistemde girilen Ze (ikinci arıza döngüsü) tek faz-toprak arıza akımına çevrilmez', () => {
  const run = (source, system, feeder = pano().feeder) => { const project = { list: [pano({ Ze: 2, feeder })], source }, M = buildNetModel({ project, graph: buildNetGraph(null, project), net: { system } }); return faultCurrent(prepareFaultSim(M, { project }), 'P:TP-1', 'Ik1min').I; };
  for (const s of [SRC, null]) assert.equal(run(s, 'IT'), null, String(!!s));
  const kisa = { cable: 'NYY 5x16', L: 0, S: 16, mat: 'Cu' }; assert.equal(run(null, 'IT', kisa), null, 'sonsuz kaynak, bara');
  assert.ok(Math.abs(run(null, 'TN-S', kisa) - 103.5) < 0.5);
  assert.ok(Math.abs(run(null, 'TN-S') - 103.5) < 0.5);
});

test('ipucu yalıtımı yinelenince büyümez', () => {
  const a = isolateTitle('S = 2×185\nمحسوب 5 A'); assert.equal(isolateTitle(a), a);
});

test('TEXTSIZE yeni DWG R2000 kaydında başlığa yazılır', async () => {
  registerDxfFinalizer(celFinalize);
  const doc = new CadDocument(), app = bindTextSize({ doc, textHeight: null });
  doc.addEntities('ç', [{ type: 'LINE', layer: '0', startPoint: { x: 0, y: 0, z: 0 }, endPoint: { x: 9, y: 0, z: 0 } }]);
  app.textHeight = 180;
  const { bytes } = dxfToDwgR2000(writeDxf2004(doc));
  const lib = await LibreDwg.create(fileURLToPath(new URL('../node_modules/@mlightcad/libredwg-web/wasm/', import.meta.url)) + '/');
  const ptr = lib.dwg_read_data(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), Dwg_File_Type.DWG), db = lib.convert(ptr); lib.dwg_free(ptr);
  assert.equal(db.header.TEXTSIZE, 180);
});
