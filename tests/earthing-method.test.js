// Topraklama yöntem profili (src/earthing/method.js) ve IEEE 80 ağına UTp(tf) eğrisi / r çarpanı bağlantısı (src/earthgrid.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeProfile, builtinProfile, effectiveProfile, interpLogLog, utpAt, resolveUTp, earthPotentialRise, evaluateEarthing,
  parsePoints, formatPoints, verifyFinding, projectEarthing, withEarthMethod, METHODS, PROFILE_IDS,
} from '../src/earthing/method.js';
import { ieee80 } from '../src/earthgrid.js';
import { DEFAULTS as EG } from '../src/ext/earthgrid.js';
import { earthLpFindings, EARTHLP_CODES } from '../src/rules/earthlp.js';
import EN from '../data/regs/earthing/en50522.json' with { type: 'json' };
import TR from '../data/regs/earthing/tr-topraklama.json' with { type: 'json' };

const close = (a, b, rel = 1e-9) => assert.ok(Math.abs(a - b) <= rel * Math.max(1, Math.abs(b)), `${a} ≠ ${b}`);

test('veri dosyaları: zorunlu alanlar, doğrulanmamış dağıtım, TR profili boş', () => {
  for (const p of [EN, TR]) {
    for (const k of ['surum', 'kaynak_madde', 'kullanici_dogruladi', 'noktalar']) assert.ok(k in p, k);
    assert.equal(p.kullanici_dogruladi, false); // dağıtılan veri hiçbir zaman "doğrulandı" değildir
  }
  assert.ok(EN.noktalar.length >= 2);
  assert.equal(TR.noktalar.length, 0); // yönetmelik noktaları gömülmez; kullanıcı girer
  assert.deepEqual(PROFILE_IDS, ['en50522', 'tr']);
  assert.ok(METHODS.some((m) => m.id === 'manual'));
  const b = builtinProfile('en50522');
  assert.equal(b.errors.length, 0);
  for (let i = 1; i < b.noktalar.length; i++) { assert.ok(b.noktalar[i][0] > b.noktalar[i - 1][0]); assert.ok(b.noktalar[i][1] <= b.noktalar[i - 1][1]); }
});

test('normalizeProfile: sıralama, geçersiz/yinelenen nokta, artan UTp uyarısı', () => {
  const p = normalizeProfile({ noktalar: [[1, 100], [0.1, 600], ['0,5', '200'], [0.5, 999], [-1, 5], [2, 150]] });
  assert.deepEqual(p.noktalar, [[0.1, 600], [0.5, 200], [1, 100], [2, 150]]);
  assert.equal(p.errors.length, 3); // yinelenen, negatif, artan
  assert.equal(p.kullanici_dogruladi, false);
});

test('log-log enterpolasyon: düğümde tam değer, arada güç yasası, uçlarda sabit', () => {
  const P = [[0.1, 600], [1, 100]];
  assert.deepEqual(interpLogLog(P, 0.1), { y: 600, clamped: null });
  assert.deepEqual(interpLogLog(P, 1), { y: 100, clamped: null });
  // log-log doğru: U = 600·(t/0,1)^k, k = ln(100/600)/ln(10) → t = 0,316… (geometrik orta) → √(600·100)
  close(interpLogLog(P, Math.sqrt(0.1)).y, Math.sqrt(600 * 100));
  const k = Math.log(100 / 600) / Math.log(10);
  close(interpLogLog(P, 0.3).y, 600 * (0.3 / 0.1) ** k);
  assert.deepEqual(interpLogLog(P, 0.01), { y: 600, clamped: 'low' });
  assert.deepEqual(interpLogLog(P, 50), { y: 100, clamped: 'high' });
  assert.equal(interpLogLog([], 1), null);
  assert.equal(interpLogLog(P, 0), null);
});

test('EN 50522 profili: tablo noktalarında aynen, aralarda log-log', () => {
  const p = builtinProfile('en50522');
  for (const [t, u] of EN.noktalar) close(utpAt(p, t).UTp, u);
  const u = utpAt(p, 0.3).UTp;
  const [a, b] = [EN.noktalar.find((x) => x[0] === 0.2), EN.noktalar.find((x) => x[0] === 0.5)];
  close(u, Math.exp(Math.log(a[1]) + (Math.log(0.3 / a[0]) / Math.log(b[0] / a[0])) * Math.log(b[1] / a[1])));
  assert.ok(u < a[1] && u > b[1]);
  assert.equal(utpAt(p, 0).ok, false);
  assert.equal(utpAt(builtinProfile('tr'), 0.5).ok, false); // TR boş
});

test('resolveUTp: elle değer eğriden önce gelir; eğri kaynağı ve doğrulama durumu metinde', () => {
  const m = resolveUTp({ method: 'en50522', tf: 0.5, manual: 150 });
  assert.equal(m.source, 'manual'); assert.equal(m.UTp, 150); assert.equal(m.unverified, false);
  const c = resolveUTp({ method: 'en50522', tf: 0.5 });
  assert.equal(c.source, 'curve'); close(c.UTp, 220); assert.equal(c.unverified, true);
  assert.match(c.text, /EN 50522/); assert.match(c.text, /DOĞRULANMADI/); assert.match(c.text, /Ek B/);
  assert.ok(c.warnings.some((w) => /TOPRAK\.VERI/.test(w)));
  // kullanıcı doğruladı → uyarı yok
  const v = resolveUTp({ method: 'en50522', tf: 0.5, override: { kullanici_dogruladi: true } });
  assert.equal(v.unverified, false); assert.match(v.text, /kullanıcı doğruladı/);
  // TR boş: eğri yok → UTp yok, eksik eğri
  const t = resolveUTp({ method: 'tr', tf: 0.5 });
  assert.equal(t.UTp, null); assert.equal(t.missingCurve, true);
  // TR'ye kullanıcı noktaları
  const t2 = resolveUTp({ method: 'tr', tf: 1, override: { noktalar: [[0.1, 500], [1, 90], [10, 70]], kullanici_dogruladi: true, kaynak_madde: 'Yönetmelik eki (kullanıcı)' } });
  assert.equal(t2.source, 'curve'); close(t2.UTp, 90); assert.equal(t2.profile.userPoints, true); assert.match(t2.text, /kullanıcı/);
  // yöntem yok → eski davranış
  assert.equal(resolveUTp({ tf: 0.5 }).UTp, null);
  assert.equal(resolveUTp({ method: 'manual', tf: 0.5 }).source, 'none');
  // uçta sabit uyarısı
  assert.ok(resolveUTp({ method: 'en50522', tf: 30 }).warnings.some((w) => /son noktasında/.test(w)));
});

test('UE = r·IE·ZE ve değerlendirme', () => {
  close(earthPotentialRise({ r: 0.6, IE: 1000, ZE: 0.5 }), 300);
  close(earthPotentialRise({ IE: 1000, ZE: 0.5 }), 500); // r boş → 1
  assert.equal(earthPotentialRise({ r: 1, IE: 0, ZE: 1 }), null);
  const e = evaluateEarthing({ method: 'en50522', override: { kullanici_dogruladi: true }, tf: 1, r: 0.5, IE: 400, ZE: 0.5, UT: 90 });
  close(e.utp.UTp, 117); close(e.UE, 100); assert.equal(e.checks.ue, true); assert.equal(e.ok, true);
  const e2 = evaluateEarthing({ method: 'en50522', tf: 1, r: 1, IE: 1000, ZE: 0.5, UT: 130 });
  assert.equal(e2.checks.ue, false); assert.equal(e2.checks.ut, false); assert.equal(e2.ok, false);
});

test('nokta metni ayrıştırma ve biçimleme', () => {
  const { points, errors } = parsePoints('# başlık\n0,05 716\n0.5;220\n1\t117\nbozuk\n');
  assert.deepEqual(points, [[0.05, 716], [0.5, 220], [1, 117]]);
  assert.equal(errors.length, 1);
  assert.equal(formatPoints([[0.5, 220]]), '0,5 220');
});

test('TOPRAK.VERI ham bulgusu', () => {
  assert.equal(verifyFinding(resolveUTp({ method: 'en50522', tf: 0.5 })).code, 'TOPRAK.VERI');
  assert.equal(verifyFinding(resolveUTp({ method: 'tr', tf: 0.5 })).severity, 'unchecked');
  assert.equal(verifyFinding(resolveUTp({ method: 'en50522', tf: 0.5, manual: 100 })), null);
  assert.equal(verifyFinding(resolveUTp({ method: 'en50522', tf: 0.5, override: { kullanici_dogruladi: true } })), null);
});

test('proje ayarı: seçilmemişse yöntem yok (eski davranış), seçilince profil ve geçersiz kılma', () => {
  assert.equal(projectEarthing({ ext: {} }).method, null);
  assert.equal(projectEarthing({ ext: { earthing: { method: 'tr' } } }).method, 'tr');
  const st = withEarthMethod({ a: 1 }, { ext: { earthing: { method: 'en50522', profiles: { en50522: { kullanici_dogruladi: true } } } } });
  assert.equal(st.earthMethod, 'en50522'); assert.equal(st.earthOverride.kullanici_dogruladi, true); assert.equal(st.a, 1);
  assert.equal(effectiveProfile('xx'), null);
});

test('IEEE 80: yöntem verilmezse sonuç değişmez (geriye uyum); elle UTp eğriden önce gelir', () => {
  const a = ieee80({ ...EG });
  assert.equal(a.UTp, null); assert.equal(a.checks.etty, undefined); assert.equal(a.checks.ue, undefined);
  const m = ieee80({ ...EG, UTp: 100, earthMethod: 'en50522' });
  assert.equal(m.UTp, 100); assert.equal(m.utp.source, 'manual');
  assert.equal(m.checks.etty, m.Em <= 100);
});

test('IEEE 80: EN 50522 eğrisi tf\'de okunur, r çarpanı ile UE; profil değişince kaynak değişir', () => {
  const base = { ...EG, igMode: 'fault', If: 3180, Sf: 0.6, Df: '', XR: '', tf: 0.5, ts: 0.5 };
  const r = ieee80({ ...base, earthMethod: 'en50522' });
  assert.equal(r.ok, true);
  assert.equal(r.utp.source, 'curve'); close(r.UTp, 220); assert.equal(r.tUTp, 0.5);
  // r boş + If girişi → r = Sf; IE = If; UE = r·If·Rg
  close(r.rFactor, 0.6); close(r.IE, 3180); close(r.UE, 0.6 * 3180 * r.Rg);
  assert.equal(r.checks.ue, r.UE <= 220);
  assert.equal(r.checks.etty, r.Em <= 220);
  assert.equal(r.safe, r.checks.touch && r.checks.step && r.checks.etty);
  assert.ok(r.warnings.some((w) => /TOPRAK\.VERI/.test(w)));
  // r girdisi
  const r2 = ieee80({ ...base, earthMethod: 'en50522', rFactor: 0.3 });
  close(r2.UE, 0.3 * 3180 * r2.Rg);
  // tf boşsa ts ile okunur
  const r3 = ieee80({ ...base, tf: '', ts: 1, earthMethod: 'en50522' });
  close(r3.UTp, 117);
  // TR profili + kullanıcı noktaları
  const r4 = ieee80({ ...base, earthMethod: 'tr', earthOverride: { noktalar: [[0.1, 400], [1, 80]], kullanici_dogruladi: true } });
  assert.equal(r4.utp.method, 'tr'); assert.notEqual(r4.UTp, r.UTp);
  // IG doğrudan → r = 1, IE = IG
  const r5 = ieee80({ ...EG, earthMethod: 'en50522' });
  close(r5.rFactor, 1); close(r5.IE, r5.IG); close(r5.UE, r5.GPR);
});

test('kural paketi: doğrulanmamış eğri → TOPRAK.VERI; Em > UTp → TOPRAK.UTP; yöntem seçilmemiş → bulgu yok', () => {
  assert.ok(EARTHLP_CODES['TOPRAK.VERI']);
  const P = { ext: { earthgrid: { ...EG } } };
  assert.deepEqual(earthLpFindings(P), []);
  P.ext.earthing = { method: 'en50522', profiles: {} };
  const f = earthLpFindings(P);
  assert.ok(f.some((x) => x.code === 'TOPRAK.VERI'));
  assert.ok(f.some((x) => x.code === 'TOPRAK.UTP' && /UTp = 220 V/.test(x.message)), JSON.stringify(f));
  P.ext.earthing.profiles.en50522 = { kullanici_dogruladi: true };
  assert.ok(!earthLpFindings(P).some((x) => x.code === 'TOPRAK.VERI'));
  P.ext.earthing.method = 'tr';
  const g = earthLpFindings(P);
  assert.ok(g.some((x) => x.code === 'TOPRAK.VERI' && x.severity === 'unchecked'));
});
