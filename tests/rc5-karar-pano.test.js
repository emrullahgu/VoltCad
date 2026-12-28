// rc5 denemesi (karar): PANO — kesiti boş besleme 1 mm² sayılıyordu; boş alanın varsayılanı görünmüyordu; yanlış nedenler.
import test from 'node:test';
import assert from 'node:assert/strict';
import { setup, openDialog } from './_diyalog.js';
import { newPanel, exampleCircuits, computeProject, panelStatus } from '../src/panel.js';
import { panelLevelIssues } from '../src/rules/panel-level.js';
import { dimensionProject } from '../src/net/dimension.js';
import { panelDialog } from '../src/ui/panel-ui.js';
import { t } from '../src/i18n.js';

const mk = (o = {}, feeder = {}) => ({ ...newPanel(), supply: 'trafo', Ze: 0.2, Ik3: 5, ...o, feeder: { ...newPanel().feeder, L: 200, ...feeder }, circuits: exampleCircuits() });
const level = (pn) => panelLevelIssues(pn, computeProject([pn]).get(pn.name), String, t, () => '');
const text = (pn, code) => level(pn).filter((q) => q.code === code).map((q) => q.text).join(' | ');

test('besleme kesiti boş: 1 mm² ile düşüm uydurulmaz, devre bununla yargılanmaz, neden doğru', () => {
  const pn = mk({}, { S: '' }), r = computeProject([pn]).get(pn.name);
  assert.equal(r.feed.pct, 0); assert.equal(r.feed.pctMax, 0); assert.equal(r.cumUnk, 'feedS');
  for (const row of r.rows.filter((x) => !x.spare)) { assert.equal(row.cum, null); assert.equal(row.cumMiss, 'feedS'); }
  assert.notEqual(panelStatus(pn, r).status, 'ok');
  assert.match(text(pn, 'PNL.SUMUNK'), /kesiti girilmedi/); assert.doesNotMatch(text(pn, 'PNL.SUMUNK'), /boyu/); assert.equal(text(pn, 'PNL.FEEDVD'), '');
  assert.match(text(mk({}, { S: '', L: '' }), 'PNL.SUMUNK'), /boyu ve kesiti/);
  assert.match(text(mk({}, { L: '' }), 'PNL.SUMUNK'), /boyu girilmedi/);
  assert.match(text(mk({ x: -1 }), 'PNL.SUMUNK'), /x′ geçersiz/);
});

test('BOYUTLANDIR aynı nedeni yazar', () => {
  const pn = mk({}, { S: '' });
  const s = JSON.stringify(dimensionProject({ list: [pn], source: null }));
  assert.match(s, /besleme hattının kesiti girilmedi/); assert.doesNotMatch(s, /besleme hattının boyu girilmedi/);
});

test('ortam sıcaklığı boş: besleme iletisi gruplamayı değil sıcaklığı söyler', () => {
  const s = text(mk({ ambient: '' }), 'PNL.FEEDUNK');
  assert.match(s, /Hava sıcaklığı/); assert.doesNotMatch(s, /gruplama katsayısı/);
});

test('PANO penceresi: boş %e sınırı ve x′ için kullanılan varsayılan alanda ve sonuçta yazar', async () => {
  const H = setup([mk({ x: '', limit: '', limitLight: '' }, { L: 20 })]);
  const f = await openDialog(H, panelDialog), box = f.querySelector('.result').textContent;
  const ph = f.querySelectorAll('input').map((i) => i.getAttribute('placeholder')).filter(Boolean);
  for (const v of ['0,08', '1,5', '3']) assert.ok(ph.includes(v), v);
  assert.match(box, /varsayılan değer kullanıldı: x′ = 0,08 Ω\/km; %e Aydınlatma = 1,5; %e Diğer güç \/ ısıtma = 3/);
  assert.doesNotMatch(box, /sınır %—/);
  const g = await openDialog(setup([mk({}, { L: 20 })]), panelDialog);
  assert.doesNotMatch(g.textContent, /varsayılan değer kullanıldı/);
});

test('PANO penceresi, TT: Ze değil RA istenir; KAK olmayan devrede Ze', async () => {
  const tt = (o, rcd) => ({ ...mk({ sys: 'TT', Ze: '', ...o }), circuits: exampleCircuits().map((c) => ({ ...c, rcd, rcdIdn: 30 })) });
  const box = async (pn) => (await openDialog(setup([pn]), panelDialog)).querySelector('.result').textContent;
  let s = await box(tt({ Ra: '' }, true)); assert.match(s, /RA girilmedi/); assert.doesNotMatch(s, /Ze yok|Ze girin/);
  s = await box(tt({ Ra: 10 }, true)); assert.doesNotMatch(s, /Ze yok|Ze girin|RA girilmedi/);
  s = await box(tt({ Ra: 10 }, false)); assert.match(s, /KAK olmayan devrelerde \(1, 2/);
  s = await box(mk({ Ze: '' })); assert.match(s, /Ze yok/);
});

test('Kesitleri boyutlandır: veri eksikken ya da devre yokken "Tüm kesitler yeterli" demez', async () => {
  const run = async (pn) => {
    const H = setup([pn]), said = []; const f = await openDialog(H, panelDialog);
    H.toast = (m) => said.push(m);
    f.querySelectorAll('button').find((b) => b.textContent === 'Kesitleri boyutlandır').click();
    return [...said].join(' ');
  };
  assert.match(await run({ ...mk(), circuits: [] }), /Panoda devre yok/);
  const one = { ...exampleCircuits()[1], P: 1, L: 10, S: 2.5 };
  assert.match(await run({ ...mk({}, { L: 5 }), circuits: [{ ...one, L: '' }] }), /yetersiz kalan ya da kontrol edilemeyen devreler: 2/);
  assert.match(await run({ ...mk({}, { L: 5 }), circuits: [one] }), /Tüm kesitler yeterli/);
});
