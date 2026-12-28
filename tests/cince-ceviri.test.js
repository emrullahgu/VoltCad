// Basitleştirilmiş Çince katalog: ters ve kaymış anlamlar, yazılınca çalışmayan sözcükler, çevrilmemiş istem seçenekleri ve tek terim (GB)
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadCatalogs } from '../tools/i18n-extract.mjs';
import { compileFilter } from '../src/ui/grid.js';
import { parseCableText } from '../src/cabletext.js';
import { CORES_TAG } from '../src/cables.js';
import { parseSelectivityTable } from '../src/tcc/tables.js';

const { merged: zh, groups } = loadCatalogs(process.cwd())['zh-CN'], CTX = '\u0004';
/** Bütün katalogların [anahtar, metin] çiftleri (ezilen kopyalar ve çoğul biçimler dahil) */
const all = Object.values(groups).flatMap((g) => Object.entries(g)).filter(([k]) => !k.startsWith('//')).flatMap(([k, v]) => (typeof v === 'string' ? [v] : Object.values(v)).map((s) => [k, s]));
const having = (key, bad) => all.filter(([k, s]) => key.test(k) && bad.test(s)).map(([k, s]) => `${k} → ${s}`);

test('şalter açık = 断开, kapalı = 闭合; donuk ile kilitli ayrı; lisanssız izinsiz değildir', () => {
  assert.deepEqual(['AÇIK', 'açık', 'kapalı'].map((k) => zh[`şalter${CTX}${k}`]), ['断开', '断开', '闭合']);
  assert.deepEqual(['açık', 'kapalı'].map((k) => zh[`ayar${CTX}${k}`]), ['开', '关']);
  assert.deepEqual(having(/^(?!.*[Kk]ili[td]).*([Dd]onu[kğ]|[Dd]ondur|[Dd]onmuş)/s, /锁/), []);
  assert.deepEqual(having(/lisanssız/i, /非法|未经许可|无证|无许可/), []);
  assert.deepEqual(having(/kullanıcı doğrulamalı/, /已(核实|验证)/), [], 'doğrulanacak değer doğrulanmış gösterilmez');
});

test('ters ya da kaymış anlam', () => {
  assert.deepEqual(having(/[Ss]ınırlı yaklaşma/, /限制接近|受限接近/), [], 'NFPA 70E Limited');
  assert.deepEqual(having(/[Kk]ısıtlı yaklaşma/, /(?<!受)限制?接近|有限接近/), [], 'NFPA 70E Restricted');
  assert.deepEqual(having(/etkin güç/, /有效功率(?!损耗)/), [], 'Qeff tepkin güçtür; 有效功率 aktif güç demektir');
  assert.deepEqual(having(/[Ee]şzamanlılık katsayı/, /需要系数/), [], '需要系数 talep katsayısıdır');
  assert.equal(zh.Bulunan, '计算值', 'hesapla bulunan değer ölçülmüş (实测) değildir');
  assert.deepEqual(having(/kısa devre hesaplanamadı/, /未计算/), []);
  assert.equal(zh[' (3B görünümde uygulanır)'], ' （在三维视图中应用）');
  assert.deepEqual(having(/\(korunur\)$/, /已保留/), [], 'henüz yapılmamış iş yapılmış görünmez');
  assert.match(zh['  ·  AG fazörsel %{rise} (U %{Uref} → %{Ugen})'], /\{Uref\}% → \{Ugen\}%/);
  assert.match(zh['Delikli tava'], /有孔/);
  assert.match(zh['Ed25519 imza doğrulama modülü yüklenemedi'], /签名验证/);
  assert.deepEqual(having(/doğrulama kutusunu/, /设置 +标志/), []);
});

test('yazılacak sözcük programın kabul ettiği sözcüktür', () => {
  const hint = zh['Filtre: metin (içerir), =tam, !içermez, >5, <=3, a*b, (boş), (dolu)'], words = hint.slice(hint.indexOf('a*b')).match(/\([^()]+\)/g);
  assert.equal(words.length, 2);
  assert.deepEqual(words.map((w) => ['', 'x'].map((t) => compileFilter(w)(t, t))), [[true, false], [false, true]]);
  for (const [, s] of all.filter(([k]) => /Filtre: metin, =tam/.test(k))) assert.match(s, /\(bos\)/);
  const [, head] = all.find(([k]) => k.startsWith('up_id;down_id'));
  const { rows } = parseSelectivityTable(`${head.split(' ')[0]}\nQ1;Q2;5;;Katalog 7;2026-01-02`);
  assert.deepEqual([rows[0].source, rows[0].date], ['Katalog 7', '2026-01-02']);
  const cable = zh['{cable}: damarlar belirlenemedi — tip ("5G1,5") ya da DAMARLAR girin'];
  assert.ok(cable.includes(CORES_TAG)); assert.equal(parseCableText(/“(.+?)”/.exec(cable)[1]).S, 1.5);
  assert.deepEqual(having(/-LAYOUT Sil/, /-LAYOUT 删除/), []);
  assert.deepEqual(having(/scripts el yazısı/, /脚本字体/), [], 'scripts bir yazı tipi dosyasının adıdır');
});

test('istem seçeneği ve açıklama İngilizce ya da Türkçe kalmaz', () => {
  assert.deepEqual(all.filter(([, s]) => /tOlerance|\[Create|\((exclusive|inclusive)\)|failure percentage|<environment>|→ sema|SAMPLE-A|'örnek'|"Uygula"|t_latest|或 ?default|的 facet：/.test(s)), []);
  assert.equal(zh['OVERKILL seçeneği [tOlerance/Done] <Done>: '], 'OVERKILL 选项 [公差(O)/完成(D)] <完成(D)>: ');
  assert.equal(zh['LINETYPE seçeneği [Create/Load/Set/?]: '], 'LINETYPE 选项 [创建(C)/加载(L)/设置(S)/?]: ');
});

test('tek terim: 总开关, 配电箱系统表, 布局, 电涌保护器, 电弧闪光, 中断点, 撤销', () => {
  assert.deepEqual(having(/ana şalter/i, /主开关|主断路器/), []); assert.deepEqual(having(/ana kesici/i, /主断路器/), []);
  assert.deepEqual(having(/cetvel/i, /明细表|回路表|配电箱表|(?<!干线)系统图/), [], 'cetvel tek hat şeması (系统图) değildir');
  assert.equal(zh['Pano cetveli'], '配电箱系统表');
  assert.deepEqual(['Pafta', 'Paftaları çiz', 'Mod paftaları', 'Paftalar ({n})', 'Yeni pafta…'].filter((k) => /图纸/.test(zh[k])), []);
  assert.deepEqual(having(/pafta sekmesi|[Pp]aftada (yerleştirilemez|kullanılamaz)/, /图纸/), []);
  assert.deepEqual(having(/./, /浪涌保护器|电弧闪络|撤消|配电盘|伪色|裁剪边界|辐射度/), []);
  assert.deepEqual(having(/[Kk]esinti nokta/, /(?<!中)断点/), []);
  assert.deepEqual(having(/[Kk]açış yol/, /疏散路线/), []); assert.deepEqual(having(/[Vv]urgu nokta/, /强调点|重点照明点/), []);
  assert.deepEqual(having(/PLC|^Kart (sayısı|kanalı|sayfaları)$/, /卡件|每卡/), []);
  assert.deepEqual(having(/(?<!\p{L})OG(?!\p{L})/u, /^(?!.*中压).*高压/s), []);
});
