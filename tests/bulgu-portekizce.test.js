// Brezilya Portekizcesi katalog: yapılamayan işlem, işlemden önce geçmiş zaman, çalışmayan örnek / komut / seçenek ve iki türlü yazılan NBR 5410 terimleri.
import test from 'node:test';
import assert from 'node:assert/strict';
import { addCatalog, setLang, t, tn } from '../src/i18n.js';
import { loadCatalogs } from '../tools/i18n-extract.mjs';
import { parseRequirementText } from '../src/devselect.js';
import { evaluateFormula } from '../src/formula/deps.js';
import { proposalDiff } from '../src/ui/agent-proposal.js';
import { CORES_TAG } from '../src/cables.js';
import { DC_KINDS } from '../src/dc/schema.js';

const { merged: pt, groups, conflicts } = loadCatalogs(process.cwd())['pt-BR'];
for (const g of Object.values(groups)) addCatalog('pt-BR', g);
const dilde = (fn) => { setLang('pt-BR', { persist: false }); try { return fn(); } finally { setLang('tr', { persist: false }); } };
// Birden çok çevirisi olan çıplak anahtarlar tests/fixtures/ceviri-cakisma.json listesindedir; burada sınanmaz
const cakisan = new Set(conflicts.map((c) => c.key)), CTX = '\u0004';
const every = Object.values(groups).flatMap((g) => Object.entries(g)).filter(([k]) => !k.startsWith('//') && !cakisan.has(k))
  .flatMap(([k, v]) => (typeof v === 'string' ? [v] : Object.values(v)).map((s) => [k.slice(k.indexOf(CTX) + 1), s]));
const bul = (key, val, ok = () => false) => every.filter(([k, s]) => key.test(k) && val.test(s) && !ok(k, s));
const biri = (key) => { const l = every.filter(([k]) => key.test(k)); assert.ok(l.length, String(key)); return l.map(([, s]) => s); };

test('yapılamadı "yapılmadı" diye çevrilmez; hüküm tek sözcüktür: conforme / não conforme', () => {
  assert.equal(pt['Hesap yapılamadı: {neden}'], 'Não foi possível calcular: {neden}');
  assert.deepEqual(bul(/hesaplanamadı|[Hh]esap yapılamadı/, /não calculad/i, (k) => /hesaplanmadı/.test(k)), []);
  for (const k of [/^ · birim çevrilemedi/, /değer yazılamadı \(birleşik/, /tarama parçalanamadı/]) for (const s of biri(k)) assert.match(s, /não foi possível/i);
  assert.deepEqual(bul(/uygun değil/i, /não (OK|adequado \()|inadequado\(s\)/i), []);
  assert.deepEqual([pt['✓ uygun'], pt['✖ uygun değil'], pt['{level} uygun']], ['✓ conforme', '✖ não conforme', '{level} conforme']);
  assert.deepEqual(bul(/UYGUN/, /\bOK\b/), []);
  assert.deepEqual(every.filter(([, s]) => /verificável\(s\)/.test(s)), []);
  // tablodaki U / Y / D harfleri çevrilmez, açıklaması hüküm sözcükleriyle aynıdır
  assert.match(biri(/^U: uygun, Y: yetersiz/)[0], /^U: conforme, Y: insuficiente, \?: não verificável/);
  assert.ok(biri(/'HAYIR — doğrulanmalı' satırları/)[0].includes(`'${pt['HAYIR — doğrulanmalı']}'`));
});

test('uygulanmamış öneri ve denetim önizlemesi geçmiş zamanla yazılmaz', () => dilde(() => {
  const doc = { items: new Map(), layers: new Map([['A', { name: 'A' }]]), blocks: new Map([['B', {}]]) };
  const ops = [{ op: 'layer', name: 'A', delete: true }, { op: 'layer', name: 'A', props: { colorIndex: 1 } }, { op: 'block', name: 'B', delete: true },
    { op: 'block', name: 'B', def: { entities: [{}, {}] } }, { op: 'order', uids: ['x'] }, { op: 'order', uids: ['x', 'y'] }];
  const labels = proposalDiff({ ops }, doc).rows.map((r) => r.label);
  assert.deepEqual(labels, ['A camada será excluída: A', 'A camada será alterada: A', 'O bloco será excluído: B', 'A definição do bloco será alterada: B (2 objetos)',
    'Ordem de desenho: 1 objeto será trazido para a frente', 'Ordem de desenho: 2 objetos serão trazidos para a frente']);
  assert.equal(t('onarılır'), 'será reparado'); assert.equal(t('Yayınlanır'), 'Será publicada');
}));

test('-CIHAZSEC isteminde gösterilen örnek ayrıştırıcıda Türkçe örnekle aynı sonucu verir', () => {
  const src = every.find(([k]) => k.startsWith('-CIHAZSEC gereksinim')), ornek = (s) => [...s.matchAll(/"([^"]+)"/g)].map((m) => parseRequirementText(m[1]));
  assert.deepEqual(ornek(src[1]), ornek(src[0]));
  assert.equal(ornek(src[1])[1].role, 'contactor'); assert.equal(ornek(src[1])[1].NC, 1);
});

test('yazılacak sözcük çalışan sözcüktür: komut, öznitelik, tür adı, formül, seçenek', () => {
  assert.deepEqual(every.filter(([, s]) => /\bEXPLODIR\b/.test(s)), [], 'komut EXPLODE (X)');
  for (const s of biri(/damarlar belirlenemedi — tip \("5G1,5"\) ya da DAMARLAR/)) assert.ok(s.includes(CORES_TAG), s);
  for (const s of biri(/^DC verisi yalnız BATTERY/)) for (const k of DC_KINDS) assert.ok(s.includes(k), s);
  const f = biri(/^(Klavye: oklar|Türkçe yazım: ondalık)/).join(' ').match(/=IF\((?:[^()"]|"[^"]*")*\)/g) || [];
  assert.equal(f.length, 2, 'örnek formül ABNT2 klavyede olmayan Ğ istemez');
  assert.equal(evaluateFormula(f.find((x) => x.includes('3>2'))), 'a');
  assert.deepEqual(bul(/Evet|\[Tümü\(ALL\)/, /\[(Yes|ALL)\b|<Yes>/), [], 'seçenek adı çevrilir, harfi kalır');
  for (const s of biri(/^Kaynak nesneler silinsin mi \[Evet/)) assert.match(s, /\[Sim\(Y\)\/Não\(N\)\] <N>/);
  assert.deepEqual(every.filter(([, s]) => /No trim/.test(s)), []);
});

test('ana şalter = disjuntor geral, kök pano = quadro principal, pano içi = quadro (NBR 5410)', () => {
  assert.deepEqual(bul(/ana şalter|ANA ŞALTER/i, /(chave|interruptor)(es|s)? gera/i), []);
  assert.deepEqual(bul(/kök pano/i, /quadros? raiz/), []);
  assert.deepEqual(bul(/kompanzasyon panosu|pano yerleşim|pano iç/i, /painel/), []);
  // yük ayırıcı da olabilen satırda kesici denmez
  assert.match(biri(/Ana şalter tipi \(MCB\/MCCB\/yük ayırıcı\)/)[0], /dispositivo geral/);
});

test('birim ve kısaltma tek türlü: kvar, CC / CA, MF, NP, UCS, DPS Classe, CLP', () => {
  assert.deepEqual(every.filter(([, s]) => /kVAr/.test(s)), []);
  // AC: KAK tipi ve AC-3; DC-PV: kullanım sınıfı — bunlar ad, çevrilmez
  assert.deepEqual(bul(/\b[AD]C\b/, /\bDC\b(?!-PV)|(?<!tipo )\bAC\b(?!-3)/, (k) => /AC\/A\/F\/B|AC sinüs/.test(k)), []);
  assert.deepEqual(bul(/\bMF\b/, /\bFM\b/), []); assert.deepEqual(every.filter(([, s]) => /\bSCU\b|DPS LPL|\bPLC\b/.test(s)), []);
  assert.deepEqual(bul(/SPD|YKS/, /[Tt]ipo ([123]|\{)/), []);
  assert.deepEqual(bul(/\bMCB\b/, /\bMCB\b/, (k, s) => k === 'MCB' || /\(MCB\)/.test(s) || /MCB \(IEC 60898-1\) ou MCCB/.test(s)), [], 'pencerede seçenek adı MCB dışında');
});

test('tek terim: string box, a string, falsa cor, fluxo de potência, isenta de licença, publicador, Medição', () => {
  assert.deepEqual(every.filter(([, s]) => /caixa combinadora|\b[Dd]?[Oo] string\b|[Cc]or(es)? falsas?|[Ff]luxo de carga|[Rr]esistência de isolação|DE ISOLAÇÃO/.test(s)), []);
  assert.deepEqual(bul(/birleştirici kutu/i, /caixa de junção/, (k, s) => /string box/i.test(s)), []);
  assert.deepEqual(bul(/lisanssız/i, /sem licença|não licenciada/i), []);
  assert.deepEqual(bul(/yayımcı/i, /editor/), []); assert.deepEqual(bul(/çıkış kapısı|ağ izni|izniniz sorulur/, /portão/), []);
  assert.equal(pt['Hak ediş {no}'], 'Medição nº {no}'); assert.equal(pt['Uç (K / H)'], 'Extremidade (O / D)');
  dilde(() => assert.equal(tn('{n} tarama parçalanamadı: desen çok sık (en çok 200.000 parça); desen ölçeğini HATCHEDIT ile büyütün', 1).startsWith('Não foi possível explodir 1 hachura:'), true));
});
