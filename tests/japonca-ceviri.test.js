// Japonca katalog: ters anlamlar, yazılınca çalışmayan sözcükler, çevrilmemiş istem seçenekleri ve tek terim
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadCatalogs } from '../tools/i18n-extract.mjs';
import { compileFilter } from '../src/ui/grid.js';
import { parseSelectivityTable } from '../src/tcc/tables.js';

const { merged: ja, groups } = loadCatalogs(process.cwd()).ja, CTX = '\u0004';
/** Bütün katalogların [anahtar, metin] çiftleri (ezilen kopyalar ve çoğul biçimler dahil) */
const all = Object.values(groups).flatMap((g) => Object.entries(g)).filter(([k]) => !k.startsWith('//')).flatMap(([k, v]) => (typeof v === 'string' ? [v] : Object.values(v)).map((s) => [k, s]));
const having = (key, bad) => all.filter(([k, s]) => key.test(k) && bad.test(s)).map(([k, s]) => `${k} → ${s}`);

test('eşzamanlılık katsayısı (≤ 1, çarpılır) tersi olan 不等率 (≥ 1) değildir', () => {
  assert.deepEqual(having(/eşzamanl/i, /(?<!定格)不等率|需要率|同時使用率/), []); // 定格不等率: IEC 61439 RDF adı
  assert.equal(ja['Eşzamanlılık ks'], '同時率 ks'); assert.match(ja[' · Ih ×{kd} (eşzamanlılık)'], /同時率/);
});

test('lisanssız üretim izinsiz üretim değildir; verim menüsü üretimdir; tarih ve fazlalık', () => {
  assert.deepEqual(having(/lisanssız/i, /無許可|無免許/), []);
  assert.deepEqual(having(/kullanıcı doğrulamalı/, /検証済/), [], 'doğrulanacak değer doğrulanmış gösterilmez');
  assert.equal(ja[`menü${CTX}Verim`], '発電量');
  assert.match(ja["Zaman sütunu yok: {year} yılı 1 Ocak 00:00'dan (UTC{v}{tz}) {stepMin} dk adımla ardışık kabul edildi"], /\{year\}年1月1日 00:00/);
  assert.doesNotMatch(ja['IEC 60364-5-53:2019 536.4 (seçicilik; eski baskıda 535.1 — baskıya göre doğrulanmalı)'], /判定基準/);
  assert.deepEqual(having(/doğrulama kutusunu/, /、 フラグ/), []);
});

test('yazılacak sözcük programın kabul ettiği sözcüktür', () => {
  const hint = ja['Süzgeç: metin (içerir), =tam, !içermez, >5, <=3, a*b, (boş), (dolu)'], words = hint.slice(hint.indexOf('a*b')).match(/\([^()]+\)/g);
  assert.equal(words.length, 2);
  assert.deepEqual(words.map((w) => ['', 'x'].map((t) => compileFilter(w)(t, t))), [[true, false], [false, true]]);
  for (const [, s] of all.filter(([k]) => /Süzgeç: metin, =tam/.test(k))) assert.match(s, /\(bos\)/);
  const [, head] = all.find(([k]) => k.startsWith('up_id;down_id'));
  const { rows } = parseSelectivityTable(`${head.split(' ')[0]}\nQ1;Q2;5;;Katalog 7;2026-01-02`);
  assert.deepEqual([rows[0].source, rows[0].date], ['Katalog 7', '2026-01-02']);
  assert.match(ja['{cable}: damarlar belirlenemedi — tip ("5G1,5") ya da DAMARLAR girin'], /DAMARLAR/);
  assert.deepEqual([ja.DT, ja['(DT yok)']], ['DT', '（DT なし）']);
});

test('istem seçeneği ve açıklama İngilizce ya da Türkçe kalmaz', () => {
  assert.deepEqual(all.filter(([, s]) => /<accept>|<Yes>|\((exclusive|inclusive|empty|non-empty)\)|h\/year|→ sema）|'örnek'|failure percentage/.test(s)), []);
});

test('tek terim: 主開閉器, 子分電盤, RCD, レイアウト, 高圧', () => {
  assert.deepEqual(having(/ana şalter/i, /主幹|主遮断器/), []);
  assert.deepEqual(having(/tali (pano|besleme)/i, /サブ(分電)?盤|分岐(分電)?盤|下位分電盤/), []);
  assert.deepEqual(having(/(?<!\p{L})KAK(?!\p{L})/u, /漏電遮断器/).filter((s) => !/RCD/.test(s)), []);
  assert.deepEqual(having(/(?<!\p{L})OG(?!\p{L})|Orta gerilim/u, /中圧|中電圧/), []);
  assert.notEqual(ja['Orta gerilim hattı'], ja['Yüksek gerilim hattı'], 'çizgi tipi listesinde OG ile YG ayrılır');
  assert.deepEqual(['Pafta', 'Paftaları çiz', 'Mod paftaları', 'Paftalar ({n})'].map((k) => /シート/.test(ja[k])), [false, false, false, false]);
  assert.deepEqual(having(/paftada (yerleştirilemez|kullanılamaz)/, /シート/), []);
});
