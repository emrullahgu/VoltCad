// FV DC kablo (src/pv/dccable.js), DC koruma (src/pv/dcprotect.js), SPD (src/pv/spd.js), birleştirici (src/pv/elecdesign.js)
// ve "pvprot" kural paketi — el hesaplarıyla. Örnek modül / evirici kurgusaldır (tests/pvstrings-fixtures.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { MOD, INV, SITE } from './pvstrings-fixtures.js';
import {
  tempFactorPv, izPv, rAt, dcDrop, conductorTemp, stringCableCurrent, sizeCable, cableLabel, CABLE_DATA, SECTIONS, ALPHA20,
} from '../src/pv/dccable.js';
import { fuseWindow, stringProtection, subArrayProtection, dcSwitch, combinerLayout, protectedPoles, FUSE_FACTORS } from '../src/pv/dcprotect.js';
import { lpsSituation, requiredDcSpdType, dcSpdCheck, acSpdCheck, UP_MARGIN } from '../src/pv/spd.js';
import { analyzePvElec, normalizeElec, acSide, lpsFromProject, elecWorst } from '../src/pv/elecdesign.js';
import { PVE_CODES, projectElecItems, elecFindings, pvProtCtxFindings, PV_PROT_PACK, registerPvProtPack } from '../src/rules/pv-protection.js';
import { getPack } from '../src/rules.js';
import { minSectionForIn } from '../src/ampacity.js';

const near = (a, b, tol = 1e-6, msg = '') => assert.ok(Math.abs(a - b) <= tol, `${msg} ${a} ≠ ${b}`);
const ISCMAX = 10.25 * 1.25; // 12,8125 A (K_I = 1,25)
const VOCMAX = 18 * 49.5 * (1 + (-0.27 / 100) * (-15 - 25)); // 18 × 54,846 = 987,228 V
const design = (cfg = {}, inv = {}) => ({ id: 'fv-1', name: 'Çatı', module: MOD, inverter: { ...INV, inputsPerMppt: 2, ...inv }, site: SITE, config: { ns: 18, np: 3, nInv: 1, ...cfg } });

test('kablo verisi: JSON yapısı, her satır "doğrulanmalı" bayraklı, dirençler artan kesitte azalır', () => {
  const raw = JSON.parse(fs.readFileSync('data/pv/cable-en50618.json', 'utf8'));
  assert.equal(raw.verified, false);
  assert.match(raw.notice, /DOĞRULANMALI/);
  assert.deepEqual(SECTIONS, raw.sections.map((r) => r.S));
  for (let i = 0; i < raw.sections.length; i++) {
    const r = raw.sections[i];
    assert.equal(r.verified, false, `${r.S} mm²`);
    for (const k of Object.keys(raw.installs)) assert.ok(r.Iz[k] > 0, `${r.S} ${k}`);
    assert.ok(r.Iz.free >= r.Iz.surface && r.Iz.surface >= r.Iz.adjacent, 'havada ≥ yüzeyde ≥ bitişik');
    if (i) { assert.ok(r.R20_ohm_km < raw.sections[i - 1].R20_ohm_km); assert.ok(r.Iz.free > raw.sections[i - 1].Iz.free); }
  }
  assert.equal(ALPHA20, 0.00393);
  assert.equal(CABLE_DATA, CABLE_DATA); // modül bir kez yüklenir
});

test('sıcaklık / gruplama katsayısı ve düzeltilmiş Iz′ (el hesabı)', () => {
  assert.equal(tempFactorPv(40), 1); // tablo tabanının (60 °C) altı → 1
  assert.equal(tempFactorPv(60), 1);
  assert.equal(tempFactorPv(65), 0.91); // bir üst sıcaklık
  assert.equal(tempFactorPv(70), 0.91);
  assert.equal(tempFactorPv(115), 0); // tablo dışı
  // 4 mm² bitişik iki kablo 44 A × 0,91 (70 °C) × 0,80 (2 devre demet, B.52.17) = 32,032 A
  const r = izPv(4, { install: 'adjacent', Tamb: 70, group: 2, groupMode: 'bunch' });
  near(r.IzC, 44 * 0.91 * 0.8);
  assert.equal(r.verified, false);
  // kullanıcı değeri (doğrulanmış) önceliklidir
  const u = izPv(4, { install: 'adjacent', Tamb: 60, izOverride: { 4: 50 } });
  assert.equal(u.IzC, 50); assert.equal(u.verified, true);
  assert.equal(izPv(3, {}), null); // tabloda olmayan kesit
});

test('direnç, iletken sıcaklığı, gerilim düşümü ve kayıp (el hesabı)', () => {
  // R′(70 °C) = 5,09 · (1 + 0,00393 · 50) = 6,090185 Ω/km
  near(rAt(4, 70), 5.09 * 1.1965);
  // θ = 40 + (120 − 40)·(10/40)² = 45 °C
  near(conductorTemp(10, 40, 40), 45);
  assert.equal(conductorTemp(100, 40, 40), 120); // taban sıcaklığını aşmaz
  // L = 30 m, I = 9,69 A, 4 mm², 70 °C, U = 18 × 41,3 = 743,4 V
  const R = (2 * 30 * 6.090185) / 1000;
  const d = dcDrop({ L: 30, I: 9.69, S: 4, theta: 70, U: 743.4 });
  near(d.R, R, 1e-6); near(d.dU, R * 9.69, 1e-6); near(d.pct, (100 * R * 9.69) / 743.4, 1e-6); near(d.P, R * 9.69 ** 2, 1e-6);
  near(d.pct, 0.4763, 1e-3);
});

test('string kablosu akımı: korumasız (Np − 1)·ISC MAX, korumalı In', () => {
  const a = stringCableCurrent({ iscMax: ISCMAX, np: 3 });
  near(a.Ireq, 2 * ISCMAX); assert.match(a.basis, /Np − 1/);
  const b = stringCableCurrent({ iscMax: ISCMAX, np: 2 });
  near(b.Ireq, ISCMAX); assert.equal(b.basis, 'ISC MAX');
  const c = stringCableCurrent({ iscMax: ISCMAX, np: 3, protectedIn: 16 });
  assert.equal(c.Ireq, 16); assert.match(c.basis, /In/);
  assert.equal(stringCableCurrent({ iscMax: ISCMAX, np: 1 }).Ireq, ISCMAX);
});

test('kesit seçimi: akım ve gerilim düşümü ölçütlerinin büyüğü (el hesabı)', () => {
  const o = { Ireq: 2 * ISCMAX, Iop: 9.69, L: 30, U: 743.4, install: 'adjacent', Tamb: 70, group: 1 };
  // 1,5 mm²: 24 × 0,91 = 21,84 A < 25,625 A; 2,5 mm²: 33 × 0,91 = 30,03 A ≥ → sIz = 2,5
  // 2,5 mm²: θ = 70 + 50·(9,69/30,03)² = 75,21 °C; R′ = 8,21·(1 + 0,00393·55,21) → %ΔU = 0,781 ≤ 1
  const r = sizeCable({ ...o, vdLimit: 1 });
  assert.equal(r.S, 2.5); assert.equal(r.sIz, 2.5); assert.equal(r.okIz, true); assert.equal(r.okVd, true); assert.equal(r.auto, true);
  const th = 70 + 50 * (9.69 / (33 * 0.91)) ** 2;
  near(r.theta, th, 1e-9);
  near(r.drop.pct, (100 * 2 * 30 * 8.21 * (1 + ALPHA20 * (th - 20)) / 1000 * 9.69) / 743.4, 1e-9);
  near(r.drop.pct, 0.781, 2e-3);
  // %0,5 sınırında 4 mm² gerekir (%0,481)
  const r2 = sizeCable({ ...o, vdLimit: 0.5 });
  assert.equal(r2.S, 4); assert.equal(r2.sVd, 4); assert.equal(r2.sIz, 2.5);
  near(r2.drop.pct, 0.481, 2e-3);
  // sabit kesit: yetersizse işaretlenir
  const r3 = sizeCable({ ...o, vdLimit: 1, S: 1.5 });
  assert.equal(r3.S, 1.5); assert.equal(r3.okIz, false); assert.equal(r3.ok, false);
  // tablo yetmiyorsa en büyük kesit ve not
  const r4 = sizeCable({ ...o, Ireq: 5000, vdLimit: 1 });
  assert.equal(r4.S, 240); assert.equal(r4.okIz, false); assert.ok(r4.notes.some((n) => /taşımıyor/.test(n)));
  assert.equal(cableLabel(6), 'H1Z2Z2-K 1×6 mm²');
});

test('gPV sigorta: gereksinim (Np, Ns değil), anma aralığı ve kutup sayısı (el hesabı)', () => {
  assert.equal(FUSE_FACTORS.verified, false);
  // lo = 1,5 · 10,25 = 15,375 A; hi = 2,4 · 10,25 = 24,6 A; In ≤ 20 A → 16, 20
  const w = fuseWindow(MOD);
  near(w.lo, 15.375); near(w.hi, 24.6); assert.equal(w.max, 20); assert.deepEqual(w.options, [16, 20]);
  // Np = 3: (3 − 1) · 12,8125 = 25,625 A > 20 A → gerekli
  const p = stringProtection({ mod: MOD, np: 3, iscMax: ISCMAX, vocMax: VOCMAX, Un: 1000 });
  assert.equal(p.required, true); assert.equal(p.provided, true); assert.equal(p.In, 16); assert.equal(p.poles, 2); assert.equal(p.count, 6);
  near(p.rev.Irev, 25.625);
  assert.ok(p.checks.find((c) => c.code === 'PVE.FUSE.WIN').ok);
  assert.ok(p.checks.find((c) => c.code === 'PVE.FUSE.UN').ok);
  // Ns büyük olsa da Np = 2 → (2 − 1) · 12,81 = 12,81 A ≤ 20 A → gerekmez
  const q = stringProtection({ mod: MOD, np: 2, iscMax: ISCMAX, vocMax: VOCMAX });
  assert.equal(q.required, false); assert.equal(q.provided, false); assert.equal(q.count, 0);
  // 1,35 çarpanı: 25,625 < 27 → gerekmez
  assert.equal(stringProtection({ mod: MOD, np: 3, iscMax: ISCMAX, revFactor: 1.35 }).required, false);
  // bir kutbu topraklı dizi → tek kutup
  assert.equal(stringProtection({ mod: MOD, np: 3, iscMax: ISCMAX, earthing: 'neg' }).count, 3);
  assert.equal(protectedPoles('floating'), 2); assert.equal(protectedPoles('pos'), 1);
  // "sigorta yok" seçilmiş ama gerekli → hata
  const n = stringProtection({ mod: MOD, np: 3, iscMax: ISCMAX, mode: 'none' });
  assert.deepEqual(n.checks.map((c) => [c.code, c.ok, c.severity]), [['PVE.FUSE.NEED', false, 'error']]);
  // aralık dışı kullanıcı değeri, düşük anma gerilimi
  const bad = stringProtection({ mod: MOD, np: 3, iscMax: ISCMAX, In: 25, Un: 800, vocMax: VOCMAX });
  assert.equal(bad.checks.find((c) => c.code === 'PVE.FUSE.WIN').ok, false);
  assert.equal(bad.checks.find((c) => c.code === 'PVE.FUSE.UN').ok, false);
  // aralıkta standart değer yok (I_MOD_MAX_OCPR = 15 A < 15,375 A)
  const none = stringProtection({ mod: { ...MOD, ImaxOCPR_A: 15 }, np: 3, iscMax: ISCMAX });
  assert.equal(none.In, null); assert.equal(none.checks.find((c) => c.code === 'PVE.FUSE.WIN').ok, false);
  // I_MOD_MAX_OCPR yok → belirlenemedi
  const unk = stringProtection({ mod: { ...MOD, ImaxOCPR_A: undefined }, np: 3, iscMax: ISCMAX });
  assert.equal(unk.required, null); assert.equal(unk.checks[0].severity, 'unchecked');
});

test('alt dizi koruması, DC yük ayırıcı ve birleştirici kutu düzeni (el hesabı)', () => {
  // 3 alt dizi × 3 string: ISC MAX,alt = 38,4375 A; ters akım (3 − 1) · 38,4375 = 76,875 A > Iz′ 60 A → gerekli
  // aralık 38,4375 … min(2,4 · 30,75 = 73,8; 60) → 40, 50 A
  const s = subArrayProtection({ nSub: 3, iscMaxSa: 3 * ISCMAX, iscSa: 3 * 10.25, IzC: 60 });
  assert.equal(s.required, true); assert.equal(s.provided, true); near(s.Irev, 76.875); assert.deepEqual(s.options, [40, 50]); assert.equal(s.In, 40);
  assert.ok(s.checks.find((c) => c.code === 'PVE.SUB.WIN').ok);
  assert.ok(s.checks.some((c) => c.code === 'PVE.SUB.INFO')); // > 2 alt dizi
  const s1 = subArrayProtection({ nSub: 1, iscMaxSa: 3 * ISCMAX, iscSa: 30.75, IzC: 60 });
  assert.equal(s1.required, false); assert.equal(s1.checks.length, 0);
  const sn = subArrayProtection({ nSub: 2, iscMaxSa: 3 * ISCMAX, iscSa: 30.75, IzC: 30, mode: 'none' });
  assert.equal(sn.checks[0].code, 'PVE.SUB.NEED');
  // ayırıcı: Ue 1000 ≥ 987,2 V; Ie 32 < 3 · 12,8125 = 38,44 A
  const w = dcSwitch({ vocMax: VOCMAX, iMax: 3 * ISCMAX, Ue: 1000, Ie: 32 });
  assert.deepEqual(w.checks.map((c) => [c.code, c.ok]), [['PVE.SW.UE', true], ['PVE.SW.IE', false]]);
  assert.equal(dcSwitch({ vocMax: 900, iMax: 20 }).checks.length, 0);
  // 7 string, 3 kutu → 3/2/2 giriş; iki kutup sigorta → 6/4/4
  const b = combinerLayout({ np: 7, nSub: 3, fuse: { provided: true, poles: 2 } });
  assert.deepEqual(b.inputs, [3, 2, 2]); assert.deepEqual(b.fuses, [6, 4, 4]); assert.equal(b.boxes, 3);
  assert.deepEqual(combinerLayout({ np: 2, nSub: 5 }).inputs, [1, 1]); // kutu sayısı string sayısını aşmaz
});

test('SPD: YKS ve ayırma mesafesi (src/lightning.js) → Tip 1 / Tip 2', () => {
  // s = ki · kc / km · l = 0,04 · 0,44 / 0,5 · 10 = 0,352 m
  const a = lpsSituation({ lps: true, sep: { cls: 'III', kc: 0.44, km: 0.5, l: 10, dist: 0.3 } });
  near(a.s, 0.352); assert.equal(a.sepOk, false); assert.equal(requiredDcSpdType(a).type, '1');
  const b = lpsSituation({ lps: true, sep: { cls: 'III', kc: 0.44, km: 0.5, l: 10, dist: 0.5 } });
  assert.equal(b.sepOk, true); assert.equal(requiredDcSpdType(b).type, '2');
  assert.equal(requiredDcSpdType(lpsSituation({ lps: true })).type, '1'); // bilinmiyor → güvenli taraf
  assert.equal(requiredDcSpdType(lpsSituation({ lps: false })).type, '2');
  assert.equal(requiredDcSpdType(lpsSituation({})).type, '2');
  assert.equal(lpsSituation({ lps: 'yes', sepKept: 'yes' }).sepOk, true);
});

test('DC SPD denetimi: Ucpv ≥ Voc,maks, Iscpv, Up ≤ 0,8·Uw, 10 m kuralı, tip', () => {
  assert.equal(UP_MARGIN, 0.8);
  const spd = { type: '2', Ucpv: 1000, Iscpv: 40, Up: 3.5, lead: 0.3 };
  // Up,etkin = 3,5 + 0,3 · 1 = 3,8 kV ≤ 0,8 · 6 = 4,8 kV
  const ok = dcSpdCheck({ vocMax: VOCMAX, iscMax: 3 * ISCMAX, spd, UwInv: 6, Lcable: 8, sit: { lps: false } });
  near(ok.upEff, 3.8);
  assert.deepEqual(ok.checks.filter((c) => c.ok !== true), []);
  // Uw = 4 kV → 3,8 > 3,2; Ucpv 900 < 987; 25 m > 10 m ve modül tarafı SPD yok; YKS var + ayırma yok → Tip 1
  const bad = dcSpdCheck({ vocMax: VOCMAX, iscMax: 3 * ISCMAX, spd: { ...spd, Ucpv: 900, Iscpv: 30 }, UwInv: 4, Lcable: 25, sit: { lps: true, sepOk: false } });
  const by = Object.fromEntries(bad.checks.map((c) => [c.code, c]));
  assert.equal(by['PVE.SPD.UP'].ok, false); near(by['PVE.SPD.UP'].limit, 3.2);
  assert.equal(by['PVE.SPD.UCPV'].ok, false);
  assert.equal(by['PVE.SPD.ISCPV'].ok, false);
  assert.equal(by['PVE.SPD.NEAR'].ok, false);
  assert.equal(by['PVE.SPD.TYPE'].ok, false);
  assert.equal(bad.req.type, '1');
  // modül tarafı SPD: Iscpv ölçütü o noktadaki akım
  const nr = dcSpdCheck({ vocMax: VOCMAX, iscMax: 3 * ISCMAX, iscMaxNear: ISCMAX, spd, spdNear: { type: '2', Ucpv: 1000, Iscpv: 15, Up: 3, lead: 0.2 }, UwInv: 6, UwMod: 8, Lcable: 25, sit: { lps: false } });
  assert.deepEqual(nr.checks.filter((c) => c.ok !== true), []);
  // SPD yok → eksik; Uw yok → denetlenmedi
  assert.equal(dcSpdCheck({ vocMax: 900, iscMax: 10 }).checks[0].code, 'PVE.SPD.MISSING');
  assert.equal(dcSpdCheck({ vocMax: 900, iscMax: 10, spd, Lcable: 5 }).checks.find((c) => c.code === 'PVE.SPD.UP').ok, null);
});

test('AC SPD: src/net/protection.js ölçütleri (Uc ≥ 1,1·U0 / √3·U0, Up + bağlantı ≤ Uw, YKS → Tip 1, 10 m)', () => {
  const spd = { type: '2', Uc: 275, Up: 1.5, lead: 0.5 };
  const a = acSpdCheck({ spd, U0: 230, sys: 'TN-S', lps: false, uwCat: 'II', L: 5 });
  near(a.UcMin, 253); assert.deepEqual(a.checks.filter((c) => c.ok !== true), []); // Up,etkin 2,0 ≤ 2,5
  const it = acSpdCheck({ spd, U0: 230, sys: 'IT', L: 5 });
  assert.equal(it.checks.find((c) => c.code === 'PVE.AC.SPD.UC').ok, false); // 275 < 398,4
  const l = acSpdCheck({ spd, lps: true, L: 15 });
  assert.equal(l.checks.find((c) => c.code === 'PVE.AC.SPD.TYPE').ok, false);
  assert.equal(l.checks.find((c) => c.code === 'PVE.AC.SPD.NEAR').ok, false);
  const m = acSpdCheck({ lps: true });
  assert.equal(m.checks[0].code, 'PVE.AC.SPD.MISSING'); assert.equal(m.checks[0].severity, 'error');
  const up = acSpdCheck({ spd: { ...spd, Up: 2.2 }, uwCat: 'II' }); // 2,2 + 0,5 = 2,7 > 2,5
  assert.equal(up.checks.find((c) => c.code === 'PVE.AC.SPD.UP').ok, false);
});

test('AC çıkışı: Ib = P/(√3·U), kesici, kablo ve gerilim düşümü', () => {
  const a = acSide({ Pac_nom_W: 20000 }, 2, { ...normalizeElec({}).ac, L: 20 });
  near(a.Iac, 20000 / (Math.sqrt(3) * 400));
  assert.equal(a.In, 32);
  // akıma göre 4 mm²; 20 m'de ΔU = 12,5·R: 4 mm² %1,297 > %1, 6 mm² (θ = 48,49 °C, R = 0,066189 Ω) %0,827 → 6 mm²
  assert.equal(acSide({ Pac_nom_W: 20000 }, 2, { ...normalizeElec({}).ac, L: null }).S, minSectionForIn(32, { ins: 'XLPE', method: 'C', ambient: 30, group: 1, loaded: 3 }));
  assert.equal(a.S, 6); near(a.vd, 0.8274, 1e-3);
  // ΔU iletkenin işletme sıcaklığında (XLPE): θ = 30 + 60·(I/Iz′)², R′ = R′20·(1 + 0,00393·(θ − 20)); 20 °C direnciyle %16'ya varan eksik kalırdı
  const th = 30 + 60 * (a.Iac / a.iz.IzC) ** 2;
  near(a.theta, th); near(a.vd, (100 * Math.sqrt(3) * a.Iac * (20 / (56 * a.S)) * (1 + 0.00393 * (th - 20))) / 400);
  near(a.Itot, 2 * a.Iac); assert.equal(a.mainIn, 63);
  const b = acSide({ Pac_nom_W: 5000, phases: 1, Iac_max_A: 23 }, 1, normalizeElec({}).ac);
  assert.equal(b.Iac, 23); assert.equal(b.In, 25); assert.match(b.label, /3×/);
});

test('ayar normalizasyonu: sayısal dizgiler, bilinmeyen değerler varsayılana', () => {
  const c = normalizeElec({ earthing: 'x', string: { L: '45', S: '6' }, nSub: '2', izOverride: { 4: '48', 6: 'x' }, spd: { dc: { type: '2', Ucpv: '1000' } }, ac: { spd: {} } });
  assert.equal(c.earthing, 'floating'); assert.equal(c.string.L, 45); assert.equal(c.string.S, 6); assert.equal(c.nSub, 2);
  assert.deepEqual(c.izOverride, { 4: 48 }); assert.equal(c.spd.dc.type, '2'); assert.equal(c.ac.spd, null);
  assert.equal(c.string.Tamb, 70); assert.equal(c.vd.string, 1);
});

test('birleştirici: STRING tasarımı → MPPT grupları, kutu, sigorta, kablolar, kayıp (el hesabı)', () => {
  // evirici MPPT kısa devre sınırı 40 A: 3 × 12,8125 = 38,44 A ≤ 40 (32 A'lık örnek eviricide PV.ISC hatası karara taşınır — PVE.STRING)
  const r = analyzePvElec(design({}, { Isc_max_mppt_A: 40 }), { main: { L: 40 }, spd: { dc: { type: '2', Ucpv: 1000, Iscpv: 40, Up: 3.5, lead: 0.3 }, UwInv: 6, Lcable: 8 } }, { sit: { lps: false } });
  assert.deepEqual(r.errors, []);
  assert.equal(r.groups.length, 2); // 2 MPPT
  const g = r.groups[0];
  near(g.vocMax, VOCMAX, 1e-6); near(g.iscMax, ISCMAX);
  assert.equal(g.fuse.provided, true); assert.equal(g.fuse.In, 16);
  assert.equal(g.combinerUsed, true); // 3 string > 2 giriş
  assert.equal(g.strCable.S, 2.5); // Ireq = In 16 A (korumalı); ΔU %0,78
  assert.equal(g.strCable.Ireq, 16);
  // ana DC: 3 × 12,8125 = 38,44 A; 70 °C değil 40 °C ortam → 1 (tablo tabanı altı); 6 mm² 57 A ≥ 38,44; ΔU ile 10 mm²
  assert.ok(g.mainCable.iz.IzC >= 3 * ISCMAX);
  assert.ok(g.mainCable.drop.pct <= 1 + 1e-9);
  near(g.vdTotal, g.strCable.drop.pct + g.mainCable.drop.pct);
  // kayıp = (string P · Np + ana P · kutu) · evirici
  near(g.loss_W, g.strCable.drop.P * 3 + g.mainCable.drop.P * 1);
  near(r.totals.loss_W, r.groups.reduce((s, x) => s + x.loss_W, 0));
  assert.equal(r.totals.boxes, 2); assert.equal(r.totals.fuses, 12);
  assert.equal(r.totals.strLen_m, 30 * 2 * 3 * 2); assert.equal(r.totals.mainLen_m, 40 * 2 * 2);
  // DC yük ayırıcı gereksinimi
  near(g.sw.UeReq, VOCMAX); near(g.sw.IeReq, 3 * ISCMAX);
  assert.equal(g.spd.req.type, '2');
  assert.ok(!r.checks.some((k) => k.code.startsWith('PVE.SPD') && k.ok === false));
  assert.equal(elecWorst(r) === 'error', false);
  assert.equal(analyzePvElec(design(), { main: { L: 40 } }, { sit: { lps: false } }).checks.filter((k) => k.code === 'PVE.STRING').length, 2, '32 A sınırında iki MPPT için PV.ISC');
});

test('birleştirici: kutu yok (Np = 2), string koruması gerekmez, ortak bara (parallelGroup) ve STRING "sigorta" işareti', () => {
  const r = analyzePvElec(design({ np: 2 }), {}, { sit: { lps: false } });
  const g = r.groups[0];
  assert.equal(g.combinerUsed, false); assert.equal(g.fuse.provided, false); assert.equal(g.mainCable, null);
  near(g.strCable.Ireq, ISCMAX); // (2 − 1)·ISC MAX = ISC MAX
  assert.equal(r.totals.boxes, 0); assert.equal(r.totals.fuses, 0);
  // ortak baralı birleştirme: 6 string → (6 − 1)·12,81 = 64,06 A > 20 → sigorta; korumalı kablo In
  const p = analyzePvElec({ ...design({ np: 2 }), parallelGroup: 6 }, {}, { sit: { lps: false } });
  assert.equal(p.groups[0].npRev, 6); assert.equal(p.groups[0].fuse.provided, true);
  // STRING'de "string sigortası öngörüldü" → otomatik modda sigorta zorlanır
  const s = analyzePvElec({ ...design({ np: 2 }), stringFuse: true }, {}, { sit: { lps: false } });
  assert.equal(s.groups[0].fuse.provided, true);
  // sigorta yok seçilmiş → bulgu
  const n = analyzePvElec(design(), { fuse: { mode: 'none' } }, { sit: { lps: false } });
  assert.ok(n.checks.some((k) => k.code === 'PVE.FUSE.NEED' && k.ok === false));
  // korumasız string kablosu (Np − 1)·ISC MAX taşımalı
  near(n.groups[0].strCable.Ireq, 2 * ISCMAX);
  // kutu "yok" ama giriş yetersiz → bulgu
  const b = analyzePvElec(design(), { combiner: 'none' }, { sit: { lps: false } });
  assert.ok(b.checks.some((k) => k.code === 'PVE.BOX.NEED'));
});

test('birleştirici: alt diziler (MPPT başına 2 kutu) ve "koruma yok" seçiminde ana kablo ters akıma göre büyür', () => {
  const d = design({ np: 6 }, { inputsPerMppt: 2, Isc_max_mppt_A: 100, Imax_mppt_A: 80 });
  const a = analyzePvElec(d, { nSub: 2, main: { L: 30 }, sub: { mode: 'none' } }, { sit: { lps: false } });
  const g = a.groups[0];
  assert.equal(g.layout.boxes, 2); assert.deepEqual(g.layout.inputs, [3, 3]);
  // ters akım (2 − 1) · 3 · 12,8125 = 38,44 A; kablo bunu taşır → koruma gerekmez
  assert.ok(g.mainCable.iz.IzC >= 3 * ISCMAX - 1e-9);
  assert.equal(g.sub.required, false);
  const b = analyzePvElec(d, { nSub: 2, main: { L: 30, S: 2.5 }, sub: { mode: 'none' } }, { sit: { lps: false } });
  assert.ok(b.checks.some((k) => k.code === 'PVE.SUB.NEED' || k.code === 'PVE.MAIN.IZ'));
});

test('YKS durumu projeden: BOYUTLANDIR koruma ayarı + YILDIRIM ayırma mesafesi verisi', () => {
  const P = { ext: { dimension: { prot: { lps: true } }, lightning: { cls: 'III', kcMode: 'table', nDown: '4', kmKey: 'solid', km: '', l: '10', dist: '0.2' } } };
  const s = lpsFromProject(P, {});
  assert.equal(s.lps, true); near(s.s, 0.352); assert.equal(s.sepOk, false);
  assert.equal(lpsFromProject(P, { lps: 'no' }).lps, false);
  assert.equal(lpsFromProject({}, {}).lps, null);
  const r = analyzePvElec(design(), {}, { project: P });
  assert.equal(r.groups[0].spd.req.type, '1');
});

test('hata: eksik STRING verisi → errors', () => {
  const r = analyzePvElec({ module: {}, inverter: {} }, {});
  assert.ok(r.errors.length); assert.equal(elecWorst(r), 'error');
});

test('"pvprot" kural paketi: yalnız GESDC ayarı olan tasarımlar, kalıcı bulgu kimliği', () => {
  registerPvProtPack();
  assert.ok(getPack('pvprot')?.builtin);
  assert.equal(PV_PROT_PACK.rules.length, Object.keys(PVE_CODES).length);
  const d = design();
  assert.deepEqual(projectElecItems({ ext: { pvstrings: { designs: [d] } } }), []);
  const P = { ext: { pvstrings: { designs: [d] }, pvelec: { items: { 'fv-1': {} } } } };
  assert.equal(projectElecItems(P).length, 1);
  const raw = elecFindings(d, {}, P);
  assert.ok(raw.some((f) => f.code === 'PVE.SPD.MISSING'));
  for (const f of raw) assert.ok(PVE_CODES[f.code], f.code);
  const ctx = { project: P };
  const all = pvProtCtxFindings(ctx);
  assert.equal(all, pvProtCtxFindings(ctx)); // bağlam başına bir kez
  const ids = all.map((f) => f.id);
  assert.equal(new Set(ids).size, ids.length);
  const rule = PV_PROT_PACK.rules.find((r) => r.code === 'PVE.SPD.MISSING');
  assert.equal(rule.check(null, { project: P }).length, 2); // 2 MPPT
  assert.equal(elecFindings({ id: 'x' }, {}, P)[0].code, 'PVE.INPUT');
});
