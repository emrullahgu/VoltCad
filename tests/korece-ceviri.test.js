// Korece katalog: ters anlamlar, yazılınca çalışmayan sözcükler, çevrilmemiş istem seçenekleri ve tek terim
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadCatalogs } from '../tools/i18n-extract.mjs';
import { compileFilter } from '../src/ui/grid.js';
import { parseSelectivityTable } from '../src/tcc/tables.js';

const { merged: ko, groups } = loadCatalogs(process.cwd()).ko, CTX = '\u0004';
/** Bütün katalogların [anahtar, metin] çiftleri (ezilen kopyalar ve çoğul biçimler dahil) */
const all = Object.values(groups).flatMap((g) => Object.entries(g)).filter(([k]) => !k.startsWith('//')).flatMap(([k, v]) => (typeof v === 'string' ? [v] : Object.values(v)).map((s) => [k, s]));
const having = (key, bad) => all.filter(([k, s]) => key.test(k) && bad.test(s)).map(([k, s]) => `${k} → ${s}`);

test('ters anlam: alt iletken yalıtkan değildir, eşzamanlılık (≤ 1) tersi olan 부등률 değildir, lisanssız izinsiz değildir', () => {
  assert.deepEqual(having(/alt iletken/i, /부도체/), []); assert.equal(ko['Alt iletken sayısı n'], '소도체 수 n');
  assert.deepEqual(having(/eşzamanl/i, /(?<!정격 )부등률|수용률/), []); // 정격 부등률: IEC 61439 RDF adı
  assert.equal(ko['Eşzamanlılık ks'], '동시율 ks');
  assert.deepEqual(having(/talep katsayı/i, /수요 계수|수요율/), []);
  assert.deepEqual(having(/lisanssız/i, /무허가|무면허/), []);
  assert.deepEqual(having(/kullanıcı doğrulamalı/, /검증한|검증된/), [], 'doğrulanacak değer doğrulanmış gösterilmez');
  assert.equal(ko[`menü${CTX}Verim`], '발전량');
  assert.doesNotMatch(ko['IEC 60364-5-53:2019 536.4 (seçicilik; eski baskıda 535.1 — baskıya göre doğrulanmalı)'], /기준$/);
});

test('yazılacak sözcük programın kabul ettiği sözcüktür', () => {
  const hint = ko['Süzgeç: metin (içerir), =tam, !içermez, >5, <=3, a*b, (boş), (dolu)'], words = hint.slice(hint.indexOf('a*b')).match(/\([^()]+\)/g);
  assert.equal(words.length, 2);
  assert.deepEqual(words.map((w) => ['', 'x'].map((t) => compileFilter(w)(t, t))), [[true, false], [false, true]]);
  for (const [, s] of all.filter(([k]) => /Süzgeç: metin, =tam/.test(k))) assert.match(s, /\(bos\)/);
  const { rows } = parseSelectivityTable(`${/[a-z]+\/[a-z]+/.exec(ko['Tablo biçimi tanınmadı (up/down sütunları ya da matris başlığı gerekli)'])?.[0].replace('/', ';')};Is_kA\nQ1;Q2;5`);
  assert.deepEqual([rows[0].up, rows[0].down], ['Q1', 'Q2']);
  assert.match(ko['{cable}: damarlar belirlenemedi — tip ("5G1,5") ya da DAMARLAR girin'], /DAMARLAR/);
  assert.deepEqual(having(/scripts el yazısı/, /필기체는/), [], 'scripts bir yazı tipi dosyasının adıdır');
  assert.deepEqual([ko.DT, ko['(DT yok)']], ['DT', '(DT 없음)']);
});

test('istem seçeneği ve açıklama İngilizce ya da Türkçe kalmaz', () => {
  assert.deepEqual(all.filter(([, s]) => /\[Yes|<Yes>|\((exclusive|inclusive)\)|h\/year|→ sema\)|failure percentage|SAMPLE-A|또는 default/.test(s)), []);
});

test('tek terim: 주 차단기, 하위 분전반, 누전차단기, 단절점, 배치, 도면층, 심벌, 전압강하, 고압', () => {
  assert.deepEqual(having(/ana şalter/i, /주 ?(개폐기|스위치)/), []);
  assert.deepEqual(having(/tali (pano|besleme)/i, /분기 ?(분전)?반|Sub-dist/), []);
  assert.deepEqual(having(/^(?!sembol\u0004).*(?<!\p{L})KAK(?!\p{L})/su, /(?<!누전차단기 ?\()(?<![A-Za-z{_])RCD(?![A-Za-z_])/).filter((s) => !/누전차단기/.test(s.split(' → ').at(-1))), []);
  assert.deepEqual(having(/[Kk]esinti nokta/, /중단점|차단점/), []);
  assert.deepEqual(having(/^(Pafta|Paftaları çiz|Mod paftaları|Paftalar \(\{n\}\))$|paftada (yerleştirilemez|kullanılamaz)/, /시트/), []);
  assert.deepEqual(having(/^(?!.*PDF).*[Kk]atman/s, /레이어/), []);
  assert.deepEqual(having(/Sembol sekmesi/, /기호 탭|심볼/), [], `sekmenin adı: ${ko.Sembol}`);
  assert.deepEqual(having(/gerilim düşümü/i, /전압 강하/), []);
  assert.deepEqual(having(/(?<!\p{L})OG(?!\p{L})|Orta gerilim/u, /중압|중전압|(?<!\p{L})MV(?!A)/u), []);
  assert.notEqual(ko['Orta gerilim hattı'], ko['Yüksek gerilim hattı'], 'çizgi tipi listesinde OG ile YG ayrılır');
  assert.equal(ko.YG, '특고압');
});
