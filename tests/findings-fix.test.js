// Dalga 2c-14b inceleme düzeltmeleri: NETDENETIM'in src/ext/rules.js'i tembel yüklemesi (menü/kanca sırası),
// HARMONIK / KORUMA / YK girdilerinin canlı kural denetimini tetiklemesi, PROT.INRUSH / PROT.WITHSTAND kararlı anahtarı.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { coordinate, exampleState } from '../src/mvprot.js';
import { protFindings } from '../src/rules/calcfind.js';
import { findingId } from '../src/rules.js';

test('impact.js src/ext/rules.js modülünü statik içe aktarmaz; Araçlar menüsü sırası dalga-1 ile aynı', async () => {
  const src = readFileSync(new URL('../src/ext/impact.js', import.meta.url), 'utf8');
  assert.ok(!/^\s*import\s[^;]*from\s+'\.\/rules\.js'/m.test(src), 'statik import kaldırılmalı');
  const { registry } = await import('../src/ext-api.js');
  await import('../src/ext/impact.js');
  const labels = () => registry.menu.map((m) => m.label);
  assert.ok(labels().some((l) => /NETDENETIM/.test(l)));
  assert.ok(!labels().some((l) => /KURALDENETIM/.test(l)), 'impact.js yüklenince kural menüsü henüz kayıtlı olmamalı');
  await import('../src/ext/messages.js'); // dalga-1'de src/ext/rules.js'in ilk içe aktarıcısı
  const L = labels();
  assert.ok(L.findIndex((l) => /KURALDENETIM/.test(l)) > L.findIndex((l) => /NETDENETIM/.test(l)), 'kural menüsü ETKI/NETDENETIM öğelerinden sonra');
});

test('hesap penceresi girdisi değişince canlı kural denetimi planlanır (calcInputChanged)', async () => {
  const { setSysvar, registry } = await import('../src/ext-api.js');
  const { R, cancelSchedule } = await import('../src/ext/rules.js');
  const { calcInputChanged } = await import('../src/ext/findings.js');
  const ever = R.everRun;
  try {
    R.everRun = false;
    assert.equal(await calcInputChanged(), false, 'denetim hiç çalışmadıysa planlanmaz');
    R.everRun = true;
    setSysvar('RULELIVE', 1);
    assert.equal(await calcInputChanged(), true, 'RULELIVE = 1 → yeniden denetim planlanır');
    cancelSchedule();
    // kablo tavası (sweeptray.js) aynı denetimi kayıt defterinden ister: web görüntüleyicide kural denetimi yoktur
    R.stale = false;
    assert.equal(registry.rulesSchedule(), true);
    assert.equal(R.stale, true, 'bulgular eski işaretlenir');
    cancelSchedule();
    setSysvar('RULELIVE', 0);
    assert.equal(await calcInputChanged(), false, 'RULELIVE = 0 → planlanmaz');
  } finally { cancelSchedule(); R.everRun = ever; setSysvar('RULELIVE', 1); }
  // üç pencerenin kaydetme yolu da bu çağrıyı içerir
  for (const f of ['harmonics', 'mvprot', 'lightning']) {
    const s = readFileSync(new URL(`../src/ext/${f}.js`, import.meta.url), 'utf8');
    assert.match(s, /const persist = [^\n]*calcInputChanged\(\)/, f);
  }
  assert.match(readFileSync(new URL('../src/ext/sweeptray.js', import.meta.url), 'utf8'), /const findingsChanged = \(\) => registry\.rulesSchedule\?\.\(\)/);
});

test('PROT.WITHSTAND / PROT.INRUSH kimliği trafo tk değişince korunur (yok sayma kaybolmaz)', () => {
  const base = exampleState(); // aygıt kimlikleri rastgele: iki hesap aynı durumun kopyasıyla
  const ids = (tk) => {
    const st = structuredClone(base);
    const tr = st.devices.find((d) => d.kind === 'trafo');
    tr.tk = tk;
    const coord = coordinate(st);
    const t = coord.trafos.find((x) => x.tr === tr || x.tr.name === tr.name);
    assert.ok(t.checks.length >= 2, 'trafo kontrolleri');
    for (const c of t.checks) {
      assert.ok(['inrush', 'th3', 'th1'].includes(c.key), c.key);
      c.status = 'bad'; // kontrolü uygunsuz say: kimlik yalnız anahtara bağlı olmalı
    }
    return protFindings(coord).filter((x) => /^PROT\.(INRUSH|WITHSTAND)$/.test(x.code))
      .map((x) => ({ code: x.code, label: x.message, id: findingId(x.code, {}, x.key) }));
  };
  const a = ids(2), b = ids(3);
  assert.equal(a.length, b.length);
  assert.ok(a.some((x) => x.code === 'PROT.WITHSTAND') && a.some((x) => x.code === 'PROT.INRUSH'));
  assert.notDeepEqual(a.map((x) => x.label), b.map((x) => x.label), 'etiket tk içerir');
  assert.deepEqual(a.map((x) => x.id), b.map((x) => x.id), 'kimlik tk değişiminden bağımsız');
});
