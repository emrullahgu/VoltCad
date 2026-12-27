// Panoyu jeneratör, KGK ya da ikinci trafo da besleyebiliyorken "kontrol edilemedi" iletisi eksik veriyi, pencereyi ve düğmeyi adıyla söyler; söyleneni yapınca sonuç çıkar.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newPanel, computeProject, panelStatus, setPanelNet, setPanelSc } from '../src/panel.js';
import { panelNetSc, scAnalyze } from '../src/net/shortcircuit.js';
import { buildNetModel, normalizeNet, SOURCE_DEFAULTS } from '../src/net/model.js';
import { suggestModes, topology } from '../src/net/opmodes.js';
import { dimensionProject } from '../src/net/dimension.js';
import fs from 'node:fs';
import { setLang, addCatalog } from '../src/i18n.js';
import pack from '../src/rules/panel.js';

const source = { kind: 'trafo', Sr: 400, uk: 4, Pk: 4.6, SkQ: 250 };
const list = () => [
  { ...newPanel(), name: 'ADP', supply: 'trafo', mainIn: 250, feeder: { cable: 'NYY', L: 10, S: 120, mat: 'Cu' }, circuits: [{ no: '1', desc: 'Pompa', kind: 'motor', phase: '3F', P: 15, cos: 0.85, L: 20, S: 10, cable: 'NYY', In: 40, curve: 'C' }] },
  { ...newPanel(), name: 'TP', parent: 'ADP', mainIn: 63, feeder: { cable: 'NYY', L: 15, S: 35, mat: 'Cu' }, circuits: [{ no: '1', desc: 'Işık', kind: 'aydinlatma', phase: 'L1', P: 1, cos: 0.95, L: 15, S: 2.5, cable: 'NYM', In: 10, curve: 'B' }] }];
const kaynak = (kind = 'gen', params = {}, o = {}) => ({ id: 'G1', kind, name: 'G1', bus: 'ADP', params: { ...SOURCE_DEFAULTS[kind], ...params }, sw: {}, ...o });
function kos(raw, { modlu = true, duzenle } = {}) {
  let net = normalizeNet(raw); const L = list(), P = { list: L, source };
  if (modlu) net = normalizeNet({ ...net, modes: suggestModes(buildNetModel({ project: P, net })) });
  duzenle?.(net);
  const a = setPanelNet(() => net), b = setPanelSc((l, s) => panelNetSc(l, s, net));
  try {
    const res = computeProject(L, source), pn = L[0], r = res.get('ADP'), q = panelStatus(pn, r).level.find((x) => x.code === 'PNL.LOOPUNK');
    const sc = scAnalyze(buildNetModel({ project: P, net }), { settings: { motors: 'off' } });
    const c3 = dimensionProject(P, { checkOnly: true, net, sc: () => sc }).rows.find((x) => x.pano === 'ADP').criteria.c3;
    const rule = pack.rules.find((x) => x.code === 'PNL.LOOPUNK').check({ pn, res: r });
    return { net, P, res, miss: r.rows[0].loopMiss, ok: r.rows[0].loop?.ok ?? null, text: q?.text || '', c3, rule };
  } finally { b(); a(); }
}

test('ek kaynağın eksik alanı adıyla söylenir; alan girilince sonuç çıkar', () => {
  for (const [kind, params, alan] of [['gen', { Sr: null }, /Sr \(kVA\)/], ['gen', { xd2: null }, /x"d \(%\)/], ['ups', { Sr: null }, /Sr \(kVA\)/], ['mvtrafo', { Sr: null }, /Sr \(kVA\)/], ['mvtrafo', { SkQmax: null }, /S"kQ max \(MVA\)/]]) {
    const k = `${kind} ${JSON.stringify(params)}`, r = kos({ sources: [kaynak(kind, params)] });
    assert.equal(r.miss, 'SRC', k); assert.match(r.text, /\[G1\]/, k); assert.match(r.text, alan, k); assert.match(r.text, /AGMODELI/, k);
    assert.equal(r.c3.status, 'unchecked', k); assert.match(JSON.stringify(r.c3), /AGMODELI/, k);
    assert.equal(r.rule.fixCmd, 'AGMODELI', k);
    assert.equal(kos({ sources: [kaynak(kind)] }).miss, null, k);
  }
});

test('modu olmayan ya da hesaba katılmayan kaynakta işletme modu penceresi ve düğmesi söylenir; yapılınca sonuç çıkar', () => {
  const yok = kos({ sources: [kaynak()] }, { modlu: false });
  assert.equal(yok.miss, 'SRC'); assert.match(yok.text, /ISLETMEMODU.*"Önerilen modları ekle"/); assert.equal(yok.rule.fixCmd, 'ISLETMEMODU');
  const kapali = kos({ sources: [kaynak()] }, { duzenle: (n) => { n.modes.find((m) => m.kind === 'emergency').active = false; } });
  assert.equal(kapali.miss, 'SRC'); assert.match(kapali.text, /"G1 ile acil besleme".*"hesaba kat"/);
  const tam = kos({ sources: [kaynak()] }); assert.equal(tam.miss, null); assert.equal(tam.ok, true); assert.equal(tam.text, '');
});

test('IT sisteminde sonuç getirmeyecek pencere önerilmez', () => {
  const r = kos({ system: 'IT', sources: [kaynak('gen', {}, { earthing: 'IT' })] });
  assert.equal(r.miss, 'SRC'); assert.match(r.text, /IT.*elle doğrulanmalı/); assert.doesNotMatch(r.text, /ISLETMEMODU|AGMODELI/); assert.equal(r.rule.fixCmd, undefined);
});

test('tali panodaki yedek kaynağın önerilen modu üst panoyu geri beslemez; kilitli ana şaltere dokunulmaz', () => {
  // el hesabı: 60 kVA KGK, Ir = 60000/(√3·400) = 86,6 A, sınır 1,5·Ir = 130 A < C40'ın 400 A açma akımı: KGK ADP'yi beslerse pompa "uygun değil" çıkardı
  assert.ok(1.5 * 60000 / (Math.sqrt(3) * 400) < 10 * 40);
  const r = kos({ sources: [kaynak('ups', {}, { bus: 'TP' })] });
  const mod = r.net.modes.find((m) => m.kind === 'emergency'), T = topology(buildNetModel({ project: r.P, net: r.net }), mod);
  assert.equal(mod.sw['M:TP'], 'open'); assert.equal(T.energized.has('P:TP'), true); assert.equal(T.energized.has('P:ADP'), false);
  assert.ok(!T.issues.some((i) => i.code === 'backfeed')); assert.equal(r.ok, true);
  const M = buildNetModel({ project: r.P, net: normalizeNet({ sources: [kaynak('ups', {}, { bus: 'TP' })] }) }); M.switches.get('M:TP').locked = true;
  assert.equal(suggestModes(M).find((m) => m.kind === 'emergency').sw['M:TP'], undefined);
});

test('kilitli şalter iletisi arayüz dilindedir', () => {
  const net = normalizeNet({ sources: [kaynak('gen')], couplings: [{ id: 'K1', a: 'ADP', b: 'TP', normal: 'open', locked: true }] }), M = buildNetModel({ project: { list: list(), source }, net });
  const al = () => topology(M, { id: 'X', name: 'M1', sw: { 'Q:K1': 'closed' } }).issues.find((i) => i.code === 'lockedChanged').text;
  assert.match(al(), /açık konumda kilitli ama "M1" modunda kapalı/);
  const dir = new URL('../src/locales/en/', import.meta.url);
  for (const f of fs.readdirSync(dir)) if (f.endsWith('.json') && !f.startsWith('_')) addCatalog('en', JSON.parse(fs.readFileSync(new URL(f, dir), 'utf8')));
  setLang('en'); try { assert.match(al(), /is locked in the open position but is closed in mode "M1"/); assert.doesNotMatch(al(), /kilitli|modunda/); } finally { setLang('tr'); }
});
