// Eski sürümün parmak izi taşımayan aydınlatma ve FV verim kayıtları: MESAJLAR ve pencere "güncelliği kontrol edilemedi" der, susmaz
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cizim } from './_senaryo.js';
import { h as dom } from './_dom.js';
import { getHost, setHost, registry } from '../src/ext-api.js';
import { evaluate, createContext } from '../src/rules.js';

const kur = (ext) => { const S = cizim(), project = { list: [], cur: 0, ext }; setHost({ ...getHost(), project: () => project, saveProject() {}, h: dom }); return { ...S, project }; };
const bul = (S, re) => evaluate(createContext({ doc: S.doc, project: S.project }), {}).findings.filter((f) => re.test(f.code)).map((f) => [f.severity, f.message]);

test('aydınlatma: izi olmayan FOTOMETRİ, UGR, dış alan, hesap yüzeyi ve ARMYERLES kaydı "kontrol edilemedi" olur, uygun sayılmaz', () => {
  const S = kur({ photometry: { runs: [{ name: 'Salon', Eavg: 500 }] }, ugr: { runs: [{ name: 'Göz 1', eyes: [] }] }, outdoor: { runs: [{ name: 'Otopark', Em: 20 }], obtr: [] } });
  const [id, yazi] = S.doc.addEntities('y', [{ type: 'LWPOLYLINE', layer: 'E-AYD-HESAP', flag: 1, vertices: [[0, 0], [9, 0], [9, 9], [0, 9]].map(([x, y]) => ({ x, y })), _calcsurf: { r: 'task', o: 'h', z: 0.85, E: 100, n: 'Ofis' } },
    { type: 'MTEXT', layer: 'E-HESAP', text: 'Koridor\\PĒ=120 lx', insertionPoint: { x: 1, y: 1, z: 0 }, textHeight: 1, _lauto: 'g' }]);
  registry.nativeHooks.find((k) => k.key === 'lightcalc').load(S.doc, { results: [{ uid: S.doc.items.get(id).e.uid, name: 'Ofis', role: 'task', Em: 510, Emin: 300, Uo: 0.6, MF: 0.8, reqEm: 500, reqUo: 0.6, ok: true }] });
  const l = bul(S, /^AYDG\.BAYAT$/);
  for (const re of [/^FOTOMETRI — Salon/, /^UGRNOKTA — Göz 1/, /^DISALAN — Otopark/, /^YUZEYHESAP — Ofis/, /^ARMYERLES — Koridor/]) assert.ok(l.some(([s, m]) => s === 'unchecked' && re.test(m) && /güncelliği kontrol edilemedi/.test(m)), `${re}: ${JSON.stringify(l)}`);
  assert.equal(l.length, 5); assert.match(registry.staleDrawing(), /güncelliği bilinmeyen/); void yazi;
});

test('GESVERIM: kayıtlı özet MESAJLAR\'da ve yeniden açılan pencerede durumuyla yazılır; kurulu gücü artık hesaplanamıyorsa BAYAT', async () => {
  const ext = { pvyield: { lastSummary: { at: '2026-01-05T10:00:00Z', E_grid: 12000, Yf: 1400, PR: 0.8, H_poa: 1700 } } }, S = kur(ext);
  let f = null; setHost({ ...getHost(), openDlg: (b) => { f = dom('form'); b(f, () => {}, () => {}); return Promise.resolve(null); } });
  registry.actions.pvyield(); assert.match(f.textContent.slice(f.textContent.indexOf("Kayıtlı sonuç")), /^Kayıtlı sonuç: şebekeye 12.*yıl.*2026-01-05.*güncelliği kontrol edilemedi/);
  assert.deepEqual(bul(S, /^GESV\./).map((x) => x[0]), ['unchecked']);
  ext.pvstrings = { v: 1, designs: [], cur: null }; ext.pvyield.lastSummary.Pstc_W = 10; assert.equal(bul(S, /^GESV\./)[0][0], 'warning'); assert.match(bul(S, /^GESV\./)[0][1], /BAYAT/);
  assert.deepEqual(bul({ ...S, project: { ...S.project, ext: {} } }, /^GESV\./), []);
});
