// İspanyolca katalog: yapılamayan denetim, ters anlam, çalışmayan istem harfi, çevrilmiş veri alanı ve iki türlü yazılan terimler
import test from 'node:test';
import assert from 'node:assert/strict';
import { addCatalog, setLang, t, tn, pluralCategory } from '../src/i18n.js';
import { loadCatalogs } from '../tools/i18n-extract.mjs';
import { registry } from '../src/ext-api.js';
import { CadDocument } from '../src/document.js';
import { validateLimits } from '../src/net/harmlimits.js';
import '../src/ext/annot.js';
import { wipeoutTool } from '../src/ext/geomtools.js';

const { merged: es, groups } = loadCatalogs(process.cwd()).es;
for (const g of Object.values(groups)) addCatalog('es', g);
const dilde = (fn) => { setLang('es', { persist: false }); try { return fn(); } finally { setLang('tr', { persist: false }); } };
const CTX = '\u0004', every = Object.entries(es).flatMap(([k, v]) => (typeof v === 'string' ? [v] : Object.values(v)).map((s) => [k.slice(k.indexOf(CTX) + 1), s]));
const bul = (key, val, ok = () => false) => every.filter(([k, s]) => key.test(k) && val.test(s) && !ok(k, s));

test('yapılamayan denetim "bekliyor / bakılmadı" diye çevrilmez', () => {
  assert.deepEqual(bul(/(denetlen|değerlendiril|kontrol edil)eme(di|yen)|karar verilemedi/i, /pendiente|sin (verificar|comprobar|evaluar|decisión)|no (comprobad|verificad|evaluad)/i, (k, s) => /no se pud/i.test(s)), []);
  dilde(() => {
    assert.equal(tn(' · {n} denetim kontrol edilemedi', 1), ' · no se pudo realizar 1 comprobación');
    assert.equal(tn('ACILDENETIM: {n} denetim kontrol edilemedi', 3), 'ACILDENETIM: no se pudieron realizar 3 comprobaciones');
    assert.equal(t('KONTROL EDİLEMEDİ –'), 'no se pudo determinar –');
  });
});

test('uygun / uygun değil tek karşılık: cumple / no cumple', () => {
  assert.deepEqual([es['✓ uygun'], es['✖ uygun değil'], es['✗ uygun değil'], es['{level} uygun']], ['✓ cumple', '✖ no cumple', '✗ no cumple', '{level} cumple']);
});

test('anlamı kaymış çeviriler', () => {
  const beklenen = {
    'AÇIK {circuit}': 'ABIERTO {circuit}', 'Beslendiği': 'Alimentado desde', 'Güvenlik düzeyini düşür': 'Reducir el nivel de seguridad', 'ani akım {k}·Ir': 'corriente de conexión {k}·Ir',
    'Ayırıcı Ue [V] / Ie [A]': 'Interruptor-seccionador Ue [V] / Ie [A]', 'Sigorta In (A)': 'Protección In (A)', '3B tutamaçla taşı': 'Desplazar con pinzamiento 3D', 'Uç (K / H)': 'Extremo (O / D)',
  };
  for (const [k, v] of Object.entries(beklenen)) assert.equal(es[k], v);
  assert.notEqual(es.Ortala, es['hizalama' + CTX + 'Orta'], 'öznitelik hizalama listesinde iki ayrı seçenek aynı adı taşımaz');
  assert.deepEqual(bul(/eksik olabilir/, /insuficiente/), []);
  assert.deepEqual(bul(/(?<![A-Z0-9])[13]F(?![A-Z0-9])/, /(?<![A-Z0-9])[13]P(?![A-Z0-9])/, (k) => /[13]P/.test(k)), [], 'faz sayısı kutup sayısı değildir');
  assert.deepEqual(bul(/Tenerji/, /Tcon /), []);
});

const NUMS = { one: 1, many: 1e6, other: 5 };
test('"many" biçimi yalnız milyonlarda seçilir ("1 000 000 de capas"); küçük sayıda "de" yoktur', () => {
  for (const [c, n] of Object.entries(NUMS)) assert.equal(pluralCategory(n, 'es'), c);
  assert.equal(dilde(() => tn('{n} çizgi tipi yüklendi', 5)), 'Se han cargado 5 tipos de línea');
});

test('veri alanı, paket ve özellik adları çevrilmez', () => {
  const errs = (p) => dilde(() => validateLimits({ format: 'x', id: 'a', source: 'a', ...p }).errors).join('\n');
  assert.match(errs({ kind: 'ieee519', voltage: [] }), /^current: \{bands, classes: \[\{lim \(uno por banda\)/m);
  assert.match(errs({ kind: 'capacitor-duty' }), /^duty: \{Vrms/m);
  for (const [key, ad] of [[/^Yapı: lmf\.intervals/, 'lamps: {type'], [/"cabinet" paketinde/, '"cabinet"'], [/cihazın montaj açıklığı/, '"clearance"'], [/^Lineweight:/, 'Lineweight:'], [/^Radius:/, 'Radius:'], [/^Circumference:/, 'Circumference:'], [/^Area:/, 'Area:'], [/^Height:/, 'Height:'], [/^Coordinates:/, 'Coordinates:']]) {
    const l = every.filter(([k]) => key.test(k)); assert.ok(l.length, String(key));
    for (const [, s] of l) assert.ok(s.includes(ad), s);
  }
});

test('metinde yazılması istenen komut adı gerçekten vardır', () => {
  assert.deepEqual(every.filter(([, s]) => /\bDESCOMPONER \(X\)|\((DESCOMPONER|CONTORNO)\)/.test(s)), []);
});

/** Araç istemindeki "X=…" ve "…(X)" harfleri */
const harfler = (p) => [...p.matchAll(/(?<=[·[/ ])([\p{Lu}]{1,2})=/gu), ...p.matchAll(/\(([A-Z]{1,5})\)/g)].map((m) => m[1]);
function dunya() {
  const doc = new CadDocument({}); let son = '';
  const ed = { doc, sel: new Set(), app: { message() {} }, tol: () => 1, setPrompt(p) { son = p; }, finishTool() {}, selectionChanged() {}, hitTest: () => null, newEntityProps: () => ({ layer: '0' }), r: { request() {} } };
  return { ed, doc, istem: () => son };
}
test('İspanyolca istemde gösterilen her harf aracın kabul ettiği harftir ve klavyede vardır', () => dilde(() => {
  const dene = (kur, beklenen) => {
    const { istem } = kur(); const l = harfler(istem()); assert.deepEqual(l, beklenen, istem());
    for (const h of l) { const { tool } = kur(); assert.equal(tool.onValue(h), true, `${h}: ${istem()}`); }
  };
  const ml = (once = []) => () => { const w = dunya(), tool = registry.tools.mleader(w.ed); tool.askText = async () => false; for (const v of once) tool.onValue(v); return { ...w, tool }; };
  dene(ml(), ['L', 'C', 'N', 'T', 'ST']);
  dene(ml(['T']), ['S', 'P', 'N']);
  const tur = (h) => { const { tool } = ml(['T'])(); tool.onValue(h); return tool.ltype; };
  assert.deepEqual([tur('S'), tur('P'), tur('N')], [1, 2, 0], 'Recta / Spline / Ninguna');
  const mle = (once = []) => () => { const w = dunya(), tool = registry.tools.mleaderedit(w.ed); tool.id = 1; for (const v of ['A', ...once]) tool.onValue(v); return { ...w, tool }; };
  dene(mle(), ['R']); dene(mle(['R']), ['A']);
  const { tool } = mle()(); tool.onValue('R'); assert.equal(tool.mode, 'remove'); tool.onValue('A'); assert.equal(tool.mode, 'add');
  dene(() => { const w = dunya(), tl = wipeoutTool(w.ed); tl.onValue('F'); return { ...w, tool: tl }; }, ['ON', 'OFF']);
  assert.match(es['ÖLÇÜYÜ İLİŞKİLENDİR ({v}/{idsCount}) — {label} için nokta seçin <atla> · O=otomatik (kalan tüm noktalar şimdiki yerinde)'], /· A=automático/);
}));

test('İspanyolca istem seçeneği İngilizce kalmaz', () => {
  assert.deepEqual(every.filter(([k, s]) => /Evet\/Hayır\]|\(ON\).*\(OFF\)|\[Tara\(T\)|\[Tümü\(ALL\)|A=Açık K=Kapalı/.test(k) && /[[/ ]Yes\b|\[ON ?\/ ?OFF|\[ALL\/|\[SCAN/.test(s)), []);
});

test('REBT / UNE-HD 60364 terimleri tek türlü: diferencial, PIA, DPS, SPCR, CC / CA, MF', () => {
  const sozcuk = (re) => (k) => re.test(k);
  assert.deepEqual(bul(/./, /\b(RCD|DDR)\b/, sozcuk(/ADET ve RCD|\{RCD_TYPES\}/)), []);
  assert.deepEqual(bul(/./, /\bMCB\b/, (k, s) => /MCB \(PIA, IEC 60898-1\) o MCCB/.test(s)), [], 'pano penceresindeki seçenek adı MCB dışında');
  assert.deepEqual(bul(/./, /\bSPD\b|\bLPS\b/), []);
  assert.deepEqual(bul(/\bMF\b/, /\bFM\b/), []);
  assert.deepEqual(bul(/\bDC\b|\bAC\b/, /DC\/AC|\bDC\b(?!-)|(?<!tipo )\bAC\b(?!-)/, sozcuk(/\bAC\/A\/F\/B\b|AC sinüs|AC tipi/)), []);
  for (const [, s] of every.filter(([k]) => /pano cetvel(i…|indeki L)|^Pano cetveli farkları/.test(k))) assert.match(s, /cuadro de cargas/);
});
