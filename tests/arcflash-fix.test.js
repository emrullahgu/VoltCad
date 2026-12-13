// İnceleme düzeltmesi (2e-1): iki senaryodan biri açma süresiz kalınca sonuç sessizce diğerine düşmemeli
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { arcFlash } from '../src/arcflash/ieee1584.js';
import { runArcStudy, normalizeState, DEFAULT_STATE, normalizeBusCfg } from '../src/arcflash/study.js';
import { labelData } from '../src/arcflash/labels.js';
import { arcRulePack } from '../src/rules/arc.js';
import { newDevice } from '../src/mvprot.js';

const D2 = { config: 'VCB', Voc_kV: 0.48, Ibf_kA: 45, G_mm: 32, D_mm: 609.6, H_mm: 610, W_mm: 610, Dp_mm: 254 };

test('arcFlash: azaltılmış senaryo açma süresiz → ok=false, hata; tersi de', () => {
  const r = arcFlash({ ...D2, tripTime: (I, w) => (w === 'full' ? { t_s: 0.05 } : null) });
  assert.equal(r.ok, false); assert.equal(r.worst, null); assert.equal(r.E, null);
  assert.match(r.errors.join(' '), /azaltılmış Iarc .* açma süresi yok/);
  assert.ok(Number.isFinite(r.full.E)); // tek senaryo yine raporda görünür
  const r2 = arcFlash({ ...D2, tripTime: (I, w) => (w === 'reduced' ? { t_s: 0.05 } : null) });
  assert.equal(r2.ok, false); assert.match(r2.errors.join(' '), /tam Iarc .* açma süresi yok/);
  // cihaz / süre hiç yok (null) → sınır seçili olsa bile uygulanmaz
  const r3 = arcFlash({ ...D2, capT_s: 2, tripTime: (I, w) => (w === 'full' ? { t_s: 0.05 } : null) });
  assert.equal(r3.ok, false);
});

test('arcFlash: açmayan (noTrip) senaryoya yalnız kullanıcı seçerse 2 s Ek B sınırı uygulanır', () => {
  const tripTime = (I, w) => (w === 'full' ? { t_s: 0.05 } : { t_s: null, note: 'açma yok', noTrip: true });
  assert.equal(arcFlash({ ...D2, tripTime }).ok, false);
  const c = arcFlash({ ...D2, tripTime, capT_s: 2 });
  assert.equal(c.ok, true); assert.equal(c.worst, 'reduced');
  assert.equal(c.reduced.T_ms, 2000); assert.equal(c.reduced.capped, true); assert.equal(c.reduced.noTrip, true);
  assert.match(c.reduced.Tnote, /Ek B/);
  assert.ok(c.E > c.full.E);
});

function mvSetup(capT) {
  const d = newDevice('relay', 1);
  Object.assign(d, { id: 'r1', U: 11 });
  d.ph.I1.on = false;
  d.ph.I2 = { on: true, Is: 9100, t: 0.05 };
  const st = normalizeState(DEFAULT_STATE());
  st.settings.engineer = 'Deneme'; st.settings.capT = capT;
  st.buses['M:1'] = normalizeBusCfg({ name: 'OG1', Un_V: 11000, Ibf_kA: 10, config: 'VCB', G: 152, D: 914.4, H: 1143, W: 762, Dp: 762, prot: { src: 'mvprot', id: 'r1', tOpen_s: 0.05 } });
  return { st, R: runArcStudy({ sc: null, state: st, mv: [d] }) };
}

test('çalışma: OG rölesi azaltılmış Iarc\'ta açmıyor → ARC.NOTIME, kural bulgusu, etiket yok', () => {
  const { st, R } = mvSetup(false);
  const row = R.rows.find((r) => r.busId === 'M:1');
  assert.equal(row.res.ok, false);
  assert.ok(Number.isFinite(row.res.full.T_ms) && row.res.reduced.T_ms == null);
  assert.ok(R.issues.some((i) => i.code === 'ARC.NOTIME' && i.busId === 'M:1' && /azaltılmış/.test(i.text)));
  const L = labelData(R.buses.find((b) => b.id === 'M:1'), st.settings, { version: '1', date: '2026-12-01' });
  assert.equal(L.ok, false);
  const f = arcRulePack(() => R).rules[0].check({}, {});
  assert.ok(f.some((x) => /azaltılmış/.test(x.text || x.message || JSON.stringify(x))));
});

test('çalışma: 2 s sınırı seçiliyse açmayan senaryo sınırla hesaplanır, ARC.NOTRIP ve etikette belirtilir', () => {
  const { st, R } = mvSetup(true);
  const row = R.rows.find((r) => r.busId === 'M:1');
  assert.equal(row.res.ok, true); assert.equal(row.which, 'reduced'); assert.equal(row.T_ms, 2000);
  assert.ok(R.issues.some((i) => i.code === 'ARC.NOTRIP' && i.busId === 'M:1'));
  assert.ok(!R.issues.some((i) => i.code === 'ARC.NOTIME'));
  const L = labelData(R.buses.find((b) => b.id === 'M:1'), st.settings, { version: '1', date: '2026-12-01' });
  assert.equal(L.ok, true, L.reason);
  assert.match(L.foot.join('\n'), /açma yok; IEEE 1584 Ek B süre sınırı/);
});

test('etiket: baranın bir satırı (mod / Ibf durumu) süresizse diğer satırdan etiket basılmaz', () => {
  const { st, R } = mvSetup(false);
  const ent = R.buses.find((b) => b.id === 'M:1');
  const res = arcFlash({ ...D2, T_ms: 50 });
  const good = { ...ent.rows[0], res, inRange: true, modeName: 'X', kase: 'max', which: res.worst, E_J: res.E, E_cal: res.E_cal };
  const L = labelData({ ...ent, worst: good, rows: [good, ...ent.rows] }, st.settings, { version: '1' });
  assert.equal(L.ok, false); assert.match(L.reason, /Açma süresi eksik/);
});
