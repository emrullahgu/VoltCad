// Gün ışığı gölgeleme elemanları ve jaluzi/perde durumları (src/daylight/shading.js, Dalga 4 dl-shading).
// Kabul (plan §3.3): profil açısı eşiğinin üstünde pencere tam gölgededir (rowshade ile çapraz denetim); jaluzi kapalıyken
// DF τ_kapalı oranında düşer; .vcad gidiş-dönüşü korunur.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  SHADE_KINDS, sunDirection, normalAzimuth, profileAngle, horizontalShadowAngle, windowFrame, normalizeDevice, newDevice,
  emptyState, normalizeState, serializeState, upsertDevice, removeDevice, assignDevice, devicesFor, getDevice, nextDeviceId,
  overhangCutoff, overhangShadedFraction, finShadedFraction, finCutoff, slatOpenFraction, cutoffSlatAngle,
  slatDiffuseTransmittance, devicePlates, sunShadedFraction, shadingObstructions, resolveState, deviceTransmittance,
  applyShading, shadeBoxRoom,
} from '../src/daylight/shading.js';
import { profileAngle as rowProfile, limitAngle as rowLimit, shadedFraction as rowShaded } from '../src/pv/rowshade.js';
import { roomDF, skyComponent } from '../src/daylight/df.js';
import { encodeVcad, decodeVcad } from '../src/vcadfile.js';
import { registry, setHost } from '../src/ext-api.js';
import { CadDocument } from '../src/document.js';
import { shadeStateOf, commitShade, shadeLoadIssues, shadeRoom, shadeWindows } from '../src/ext/daylightshade.js';

const near = (a, b, tol, msg = '') => assert.ok(Math.abs(a - b) <= tol, `${msg} ${a} ≉ ${b} (±${tol})`);
// güneye bakan 2 m × 1,5 m pencere, denizlik 1 m (dışarıdan bakışta saat tersi köşe sırası → normal −y, azimut 180°)
const SOUTH = [[0, 0, 1], [2, 0, 1], [2, 0, 2.5], [0, 0, 2.5]];

test('pencere çerçevesi: dışa normal, sağa u, yukarı v, azimut', () => {
  const f = windowFrame(SOUTH);
  near(f.azimuth, 180, 1e-9); near(f.width, 2, 1e-12); near(f.height, 1.5, 1e-12);
  assert.deepEqual(f.u.map((x) => Math.round(x) + 0), [1, 0, 0]); // güneye bakan pencerede dışarıdan sağ = doğu
  assert.deepEqual(f.v.map((x) => Math.round(x) + 0), [0, 0, 1]);
  assert.deepEqual(f.origin, [0, 0, 1]);
  const west = windowFrame([[0, 3, 0], [0, 1, 0], [0, 1, 2], [0, 3, 2]]);
  near(west.azimuth, 270, 1e-9);
  near(normalAzimuth([1, 0, 0]), 90, 1e-12);
  const s = sunDirection(30, 180);
  near(s[1], -Math.cos(Math.PI / 6), 1e-12); near(s[2], 0.5, 1e-12);
  near(horizontalShadowAngle(200, 180), 20, 1e-12); near(horizontalShadowAngle(170, 180), -10, 1e-12);
  assert.throws(() => windowFrame([[0, 0, 0], [1, 0, 0]]), (e) => e.code === 'shade/window');
});

test('kabul: profil açısı eşiğinin üstünde pencere tam gölgede (rowshade çapraz denetimi)', () => {
  const ov = { depth: 0.8, gap: 0.2, height: 1.5 };
  const cut = overhangCutoff(ov);
  // aynı bağıntı: rowshade limitAngle(L = g + H, β = 90°, d = D)
  near(cut, rowLimit(ov.gap + ov.height, 90, ov.depth), 1e-9, 'eşik açısı');
  near(cut, Math.atan(1.7 / 0.8) * 180 / Math.PI, 1e-9);
  // farklı güneş konumlarında profil açısı rowshade ile aynı; eşik üstünde tam gölge, altında kısmi
  const dev = newDevice('overhang', { id: 'sa1', depth: 0.8, gap: 0.2, extL: 50, extR: 50 }).device;
  const fr = windowFrame(SOUTH);
  let above = 0, below = 0;
  for (const az of [120, 150, 180, 200, 230]) {
    for (let el = 5; el < 89; el += 7) {
      const ap = profileAngle(el, az, 180);
      assert.equal(ap, rowProfile(el, az, 180));
      const fa = overhangShadedFraction(ov, ap);
      const fs = sunShadedFraction(fr, [dev], sunDirection(el, az), { samples: 40 });
      if (ap > cut + 0.5) { assert.equal(fa, 1); assert.equal(fs, 1, `el ${el} az ${az} ap ${ap}`); above++; }
      else if (ap < cut - 3) { assert.ok(fa < 1); assert.ok(fs < 1); below++; }
      near(fs, fa, 1 / 40 + 1e-9, `örnekleme ↔ çözümlü (el ${el}, az ${az})`);
    }
  }
  assert.ok(above > 5 && below > 5);
  // rowshade ile ikinci denetim: düşey (β = 90°) "ön sıra" ile aynı açıda gölge sınırı
  //   arka masa (L = g + H) için rowshade gölgesi, eşik altındaki profil açısında var, üstünde yok (ters yönlü olay)
  const lowSun = { el: cut - 10, az: 180 }, highSun = { el: cut + 10, az: 180 };
  assert.ok(rowShaded(1.7, 90, 0.8, lowSun.el, lowSun.az, 180) > 0);
  assert.equal(overhangShadedFraction(ov, profileAngle(highSun.el, highSun.az, 180)), 1);
  // güneş pencerenin arkasında: doğrudan güneş yok → tam gölge sayılır, çözümlü saçak oranı 0
  assert.equal(profileAngle(40, 0, 180), null);
  assert.equal(overhangShadedFraction(ov, null), 0);
  assert.equal(sunShadedFraction(fr, [dev], sunDirection(40, 0)), 1);
  assert.equal(sunShadedFraction(fr, [], sunDirection(40, 180)), 0);
});

test('yan kanat: yalnız kendi tarafındaki güneşi keser; eşik ve örnekleme uyumu', () => {
  const f = { depth: 0.5, gap: 0, width: 2 };
  // γh = +30: güneş dışarıdan bakışta solda → yalnız sol kanat keser
  assert.equal(finShadedFraction({ ...f, side: 'right' }, 30), 0);
  near(finShadedFraction({ ...f, side: 'left' }, 30), 0.5 * Math.tan(Math.PI / 6) / 2, 1e-12);
  near(finShadedFraction({ ...f, side: 'right' }, -30), 0.5 * Math.tan(Math.PI / 6) / 2, 1e-12);
  near(finCutoff(f), Math.atan(4) * 180 / Math.PI, 1e-12);
  // sonlu kanat (çok uzun) ile örnekleme: güneş batıdan (az 240 → γh = +60; güneye bakan pencerede batı = dışarıdan sol)
  const dev = newDevice('fin', { id: 'yk1', side: 'left', depth: 0.5, gap: 0, extTop: 50, extBottom: 50 }).device;
  const fr = windowFrame(SOUTH);
  const el = 20, az = 240;
  const fs = sunShadedFraction(fr, [dev], sunDirection(el, az), { samples: 50 });
  assert.ok(fs > 0.1);
  near(fs, finShadedFraction({ ...f, side: 'left' }, horizontalShadowAngle(az, 180)), 1 / 50 + 1e-9);
  // sağ (doğu) kanat bu güneşi kesmez
  const left = newDevice('fin', { id: 'yk2', side: 'right', depth: 0.5, extTop: 50, extBottom: 50 }).device;
  assert.equal(sunShadedFraction(fr, [left], sunDirection(el, az)), 0);
  assert.equal(devicePlates(newDevice('fin', { side: 'both' }).device, fr).length, 2);
});

test('lamel geometrisi: açık oran, kesme açısı ve dağınık geçirgenlik', () => {
  const s = { width: 0.05, spacing: 0.04, angle: 0 };
  assert.equal(slatOpenFraction(s, 0), 1); // yatay lamel, yatay ışın
  near(slatOpenFraction(s, 30), 1 - (0.05 * 0.5) / (0.04 * Math.cos(Math.PI / 6)), 1e-12);
  for (const ap of [5, 20, 40, 60]) {
    const phi = cutoffSlatAngle(s, ap);
    assert.ok(phi !== null);
    near(slatOpenFraction({ ...s, angle: phi }, ap), 0, 1e-9, `kesme açısında açık oran 0 (αp ${ap})`);
    assert.ok(slatOpenFraction({ ...s, angle: phi - 3 }, ap) > 0, 'kesme açısının altında ışık geçer');
  }
  // s > w iken yatay ışın kesilemez
  assert.equal(cutoffSlatAngle({ width: 0.04, spacing: 0.05 }, 0), null);
  // dağınık geçirgenlik: kapalıya yaklaşan açıda azalır, yatay lamelde 0 ile 1 arasında
  const t0 = slatDiffuseTransmittance(s), t45 = slatDiffuseTransmittance({ ...s, angle: 45 }), t80 = slatDiffuseTransmittance({ ...s, angle: 80 });
  assert.ok(t0 > 0 && t0 < 1, String(t0));
  assert.ok(t0 > t45 && t45 > t80, `${t0} ${t45} ${t80}`);
  // lamel yoksa (genişlik ≈ 0) geçirgenlik 1
  near(slatDiffuseTransmittance({ width: 1e-9, spacing: 0.04, angle: 0 }), 1, 1e-6);
});

test('kabul: jaluzi kapalıyken DF τ_kapalı oranında düşer (SC, ERC, IRC hepsi)', () => {
  const room = { width: 4, depth: 5, height: 3, windows: [{ key: 'P1', wall: 'south', u0: 1, u1: 3, z0: 0.9, z1: 2.1, tau: 0.7 }] };
  const base = roomDF(room, { spacing: 1 });
  const st = emptyState();
  const { device } = upsertDevice(st, { kind: 'blind', name: 'J', state: 'closed', tauClosed: 0.12 });
  assert.equal(assignDevice(st, ['P1'], device.id), 1);
  const sh = shadeBoxRoom(room, st);
  near(sh.room.windows[0].tau, 0.7 * 0.12, 1e-12);
  assert.equal(sh.obstructions, null);
  const shaded = roomDF(sh.room, { spacing: 1 });
  for (let i = 0; i < base.df.length; i++) near(shaded.df[i] / base.df[i], 0.12, 1e-9, `nokta ${i}`);
  near(shaded.irc / base.irc, 0.12, 1e-12, 'IRC');
  near(shaded.averageDF / base.averageDF, 0.12, 1e-12, 'ortalama DF');
  // açık durumda DF değişmez
  getDevice(st, device.id).state = 'open';
  const opened = roomDF(shadeBoxRoom(room, st).room, { spacing: 1 });
  for (let i = 0; i < base.df.length; i++) near(opened.df[i], base.df[i], 1e-12);
  // perde kapalı, geçirgenlik girilmemiş → opak + uyarı
  const st2 = emptyState();
  const p = upsertDevice(st2, { kind: 'screen', state: 'closed' }).device;
  assignDevice(st2, ['P1'], p.id);
  const r2 = shadeBoxRoom(room, st2);
  assert.equal(r2.room.windows[0].tau, 0);
  assert.equal(r2.factors[0].devices[0].source, 'missing');
  assert.ok(r2.warnings.length === 1);
});

test('saçak DF engeli olarak: gök bileşenini düşürür, engelsiz pencerede değişiklik yok', () => {
  const win = [{ key: 'S', polygon: [[1, 0, 0.9], [3, 0, 0.9], [3, 0, 2.1], [1, 0, 2.1]] }];
  const st = emptyState();
  const ov = upsertDevice(st, { kind: 'overhang', depth: 1, gap: 0.1, extL: 1, extR: 1 }).device;
  assignDevice(st, ['S'], ov.id);
  const r = applyShading(win, st);
  assert.ok(r.obstructions && r.obstructions.positions.length === 18);
  assert.equal(r.windows[0].tau, 1);
  const P = [2, 1.5, 0.85];
  const a = skyComponent(P, [0, 0, 1], win);
  const b = skyComponent(P, [0, 0, 1], win, { obstructions: r.obstructions });
  assert.ok(b.sc < a.sc, `${b.sc} < ${a.sc}`);
  assert.ok(b.erc > 0);
  assert.ok(b.obstructedAngle > 0);
  // atanmamış pencere: engel yok
  const none = applyShading([{ key: 'X', polygon: win[0].polygon }], st);
  assert.equal(none.obstructions, null);
  assert.equal(none.windows[0].tau, undefined, 'atanmamış pencere değişmeden döner');
  // saçak + kutu oda roomDF: ortalama DF (Littlefair) değişmez, nokta DF'leri düşer ya da eşit kalır
  const room = { width: 4, depth: 5, height: 3, windows: [{ key: 'S', wall: 'south', u0: 1, u1: 3, z0: 0.9, z1: 2.1 }] };
  const sh = shadeBoxRoom(room, st);
  const r0 = roomDF(room, { spacing: 1 }), r1 = roomDF(sh.room, { spacing: 1, obstructions: sh.obstructions });
  assert.ok(r1.stats.mean < r0.stats.mean);
});

test('kontrol kuralları: elle, kesme açısı izleme, güneş vurunca kapat', () => {
  const b = normalizeDevice({ kind: 'blind', id: 'j', control: 'cutoff', width: 0.05, spacing: 0.04, tauClosed: 0.1 }).device;
  // güneş önde: kesme açısına döner, doğrudan ışın geçmez
  const ctx = { sunElev: 35, sunAz: 190, winAz: 180, sunlitFraction: 1 };
  const r = resolveState(b, ctx);
  assert.equal(r.state, 'tilted');
  near(slatOpenFraction({ ...b, angle: r.angle }, profileAngle(35, 190, 180)), 0, 1e-9);
  const tr = deviceTransmittance(b, ctx);
  assert.equal(tr.source, 'geometric'); assert.ok(tr.tau > 0 && tr.tau < 1);
  // güneş arkada: açık
  assert.equal(resolveState(b, { ...ctx, sunAz: 10 }).state, 'open');
  // güneş bilgisi yoksa elle durum
  assert.equal(resolveState(b, {}).state, 'open');
  const s = normalizeDevice({ kind: 'screen', control: 'sun', tauClosed: 0.05, minSunlit: 0.2 }).device;
  assert.equal(resolveState(s, ctx).state, 'closed');
  assert.equal(resolveState(s, { ...ctx, sunlitFraction: 0.1 }).state, 'open', 'saçak gölgesinde perde açık kalır');
  assert.equal(deviceTransmittance(s, ctx).tau, 0.05);
  // perde için kesme açısı kuralı yok → elle
  assert.equal(normalizeDevice({ kind: 'screen', control: 'cutoff' }).device.control, 'manual');
  // applyShading güneşle: saçak güneşli oranı düşürür, kural buna göre perdeyi açık tutar
  const st = emptyState();
  const ov = upsertDevice(st, { kind: 'overhang', depth: 3, gap: 0, extL: 20, extR: 20 }).device;
  const sc = upsertDevice(st, { kind: 'screen', control: 'sun', tauClosed: 0.05, minSunlit: 0.2 }).device;
  assignDevice(st, ['S'], ov.id); assignDevice(st, ['S'], sc.id);
  const hi = applyShading([{ key: 'S', polygon: SOUTH }], st, { sun: { elevation: 70, azimuth: 180 } });
  assert.equal(hi.factors[0].sunlitFraction, 0);
  assert.equal(hi.factors[0].devices[1].state, 'open');
  const lo = applyShading([{ key: 'S', polygon: SOUTH }], st, { sun: { elevation: 10, azimuth: 180 } });
  assert.ok(lo.factors[0].sunlitFraction > 0.5);
  assert.equal(lo.factors[0].devices[1].state, 'closed');
  near(lo.windows[0].tau, 0.05, 1e-12);
});

test('durum: doğrulama, kimlik, atama ve silme', () => {
  assert.deepEqual(SHADE_KINDS, ['overhang', 'fin', 'louvre', 'blind', 'screen']);
  assert.equal(normalizeDevice({ kind: 'x' }).device, null);
  const bad = normalizeDevice({ kind: 'overhang', depth: -1, tauClosed: 3 });
  assert.equal(bad.device.depth, 0.6); assert.equal(bad.errors.length, 1);
  const bt = normalizeDevice({ kind: 'blind', tauClosed: 1.5 });
  assert.equal(bt.device.tauClosed, null); assert.equal(bt.errors.length, 1);
  const st = emptyState();
  const a = upsertDevice(st, { kind: 'overhang' }).device;
  const b = upsertDevice(st, { kind: 'overhang' }).device;
  assert.notEqual(a.id, b.id);
  assert.equal(nextDeviceId(st, 'overhang'), 'sa3');
  assert.equal(assignDevice(st, ['w1', 'w2'], a.id), 2);
  assert.equal(assignDevice(st, ['w1'], a.id), 0, 'çift atama yok');
  assert.equal(assignDevice(st, ['w1'], 'yok'), 0);
  assert.equal(devicesFor(st, 'w1').length, 1);
  assert.equal(assignDevice(st, ['w2'], a.id, { remove: true }), 1);
  assert.equal(st.assign.w2, undefined);
  assert.ok(removeDevice(st, a.id));
  assert.deepEqual(st.assign, {});
  assert.equal(serializeState(emptyState()), undefined);
  // bozuk ham veri
  const n = normalizeState({ v: 1, devices: [{ kind: 'blind', id: 'j1' }, { kind: 'nope' }, { kind: 'fin', id: 'j1' }], assign: { w: ['j1', 'ghost'] } });
  assert.equal(n.state.devices.length, 2);
  assert.notEqual(n.state.devices[1].id, 'j1', 'çakışan kimlik yeniden üretilir');
  assert.deepEqual(n.state.assign, { w: ['j1'] });
  assert.ok(n.errors.length >= 2);
  assert.ok(normalizeState('x').errors.length === 1);
  assert.deepEqual(normalizeState(undefined).state, emptyState());
});

test('kabul: .vcad gidiş-dönüşü korunur (docExt.daylightshade)', () => {
  const st = emptyState();
  const ov = upsertDevice(st, { kind: 'overhang', name: 'Balkon', depth: 1.2, gap: 0.3, extL: 0.5, extR: 0.4 }).device;
  const fn = upsertDevice(st, { kind: 'fin', side: 'left', depth: 0.4 }).device;
  const lv = upsertDevice(st, { kind: 'louvre', width: 0.2, spacing: 0.15, angle: 20, tau: 0.45 }).device;
  const bl = upsertDevice(st, { kind: 'blind', state: 'tilted', angle: 30, control: 'cutoff', position: 'external', tauClosed: 0.08, tauTilted: 0.3 }).device;
  const sc = upsertDevice(st, { kind: 'screen', state: 'closed', tauClosed: 0.04, position: 'internal' }).device;
  assignDevice(st, ['uid-12', 'uid-13'], ov.id); assignDevice(st, ['uid-12'], fn.id); assignDevice(st, ['uid-13'], lv.id);
  assignDevice(st, ['uid-12'], bl.id); assignDevice(st, ['oda1:P2'], sc.id);
  const ser = serializeState(st);
  const vcad = { version: 1, entities: [], docExt: { daylightshade: ser } };
  for (const zip of [false, true]) {
    const enc = encodeVcad(vcad, { zip });
    assert.equal(enc.zip, zip);
    const back = decodeVcad(enc.data).obj;
    const { state, errors } = normalizeState(back.docExt.daylightshade);
    assert.deepEqual(errors, []);
    assert.deepEqual(state, st);
    assert.deepEqual(serializeState(state), ser);
  }
  // ikinci tur: normalleştirme kararlı (değişmez)
  assert.deepEqual(normalizeState(JSON.parse(JSON.stringify(ser))).state, st);
});

test('shadingObstructions: üçgen kimlikleri levha sırası', () => {
  const ov = newDevice('overhang', { id: 'a' }).device, fb = newDevice('fin', { id: 'b', side: 'both' }).device;
  const o = shadingObstructions([{ polygon: SOUTH, devices: [ov, fb] }]);
  assert.equal(o.positions.length, 3 * 18);
  assert.deepEqual([...o.ids], [0, 0, 1, 1, 2, 2]);
  assert.deepEqual(o.plates.map((p) => p.kind), ['overhang', 'fin', 'fin']);
  assert.equal(shadingObstructions([]), null);
});

test('ext: komutlar, CadDocument .vcad gidiş-dönüşü, geri al / yinele', () => {
  assert.equal(registry.commands.GOLGELEME, 'daylightshade');
  assert.equal(registry.commands.DLSHADE, 'daylightshade');
  assert.ok(registry.actions.daylightshade);
  assert.ok(registry.collabFields.some((f) => f.key === 'daylightshade' && f.scope === 'doc'));
  const doc = new CadDocument();
  setHost({ get doc() { return doc; }, get modelDoc() { return doc; }, toast() {} });
  assert.equal(doc.toNative().docExt.daylightshade, undefined, 'boş durum yazılmaz');
  let id;
  assert.equal(commitShade(doc, 'ekle', (S) => { id = upsertDevice(S, { kind: 'blind', state: 'closed', tauClosed: 0.1 }).device.id; assignDevice(S, ['P1'], id); }), true);
  assert.equal(commitShade(doc, 'aynı', () => {}), false);
  const nat = JSON.parse(JSON.stringify(doc.toNative()));
  assert.equal(nat.docExt.daylightshade.devices.length, 1);
  const d2 = new CadDocument();
  d2.loadNative(nat, 'kopya.vcad');
  assert.deepEqual(shadeLoadIssues(d2), []);
  assert.deepEqual(shadeStateOf(d2), shadeStateOf(doc));
  assert.equal(JSON.stringify(JSON.parse(JSON.stringify(d2.toNative())).docExt.daylightshade), JSON.stringify(nat.docExt.daylightshade));
  // yardımcılar belgenin durumunu kullanır
  const r = shadeWindows(d2, [{ key: 'P1', polygon: SOUTH, tau: 0.8 }]);
  near(r.windows[0].tau, 0.08, 1e-12);
  const room = shadeRoom(d2, { width: 3, depth: 4, height: 3, windows: [{ key: 'P1', wall: 'south', u0: 0.5, u1: 2.5, z0: 1, z1: 2 }] });
  near(room.room.windows[0].tau, 0.1, 1e-12);
  // geri al / yinele (belgenin commit düzeni)
  doc.undo();
  assert.equal(shadeStateOf(doc).devices.length, 0);
  doc.redo();
  assert.equal(shadeStateOf(doc).devices.length, 1);
  // prototip anahtarları reddedilir
  const n = normalizeState(JSON.parse('{"v":1,"devices":[{"kind":"screen","id":"p"}],"assign":{"__proto__":["p"],"ok":["p"]}}'));
  assert.deepEqual(Object.keys(n.state.assign), ['ok']);
  assert.equal(assignDevice(n.state, ['__proto__'], 'p'), 0);
  assert.deepEqual(devicesFor(n.state, 'constructor'), []);
});
