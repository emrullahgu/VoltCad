// VoltCAD yerel yardım dizini üreticisi (agent-docs-help). Ayrıntı: docs/features/agent-docs-help.md
//
// Kullanım:
//   node tools/build-help-index.mjs            src/agent/help-index.json dosyasını yeniden üretir
//   node tools/build-help-index.mjs --check    dosya güncel değilse çıkış kodu 1 (belge değişti ama dizin üretilmedi)
//   --root=<dizin>                             başka kök (sınama fikstürleri)
//
// Kaynaklar:
//   - README.md: bölümler; tablo satırları ayrı girdidir. docs/features/<ad>.md bağlantısı olan satır o belgenin
//     giriş bölümüne özet olarak eklenir (kullanıcı dostu özet + komut sütunu belgeyi bulmayı kolaylaştırır).
//   - docs/features/*.md: ilk H1 belge başlığı; her H2/H3 bir bölüm. Kod blokları dizine girmez.
//   - Komut adları: src/ext/*.js registerCommand([...]) kayıtları (döngüyle ve def([...]) ile kaydedilenler dâhil), çekirdek komut tablosu (src/editor.js COMMANDS) ve
//     src/main.js app.lispCommand içindeki adlar (PUBLISH, APPLOAD …). Çekirdek tablodaki 3 harften kısa takma adlar
//     (L, CO, TR, PE …) alınmaz: düz metindeki kısaltmalarla (PE iletkeni gibi) karışır. Bölüm metninde geçen kayıtlı
//     komutlar sonuçta `commands` alanında listelenir.
//   - Bu birimin kendi belgesi (docs/features/agent-docs-help.md) dizine girmez: kabul sorgularını ve beklenen dosyaları
//     aynen andığı için aramada gürültü olur. YARDIMARA komutu README satırından yine bulunur.
// Belirlenimci: dosyalar kod noktası sırasıyla okunur, tarih/saat yazılmaz, anahtarlar sıralıdır; aynı girdi → aynı bayt.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { tokenize, commandKey, COMMAND_TOPIC, COMMAND_DEFINE, encodePostings, HELP_INDEX_FORMAT, HELP_INDEX_VERSION, TITLE_WEIGHT, HEADING_WEIGHT } from '../src/agent/tools/help.js';
import { howtoDoc } from '../src/help/howto.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const DEFAULT_ROOT = path.resolve(HERE, '..');
export const OUT_REL = 'src/agent/help-index.json';
export const GUIDE_REL = 'docs/features/nasil-yapilir.md';
export const EXCERPT_CHARS = 240;
export const MAX_COMMANDS = 8;
/** Dizine alınmayan belgeler (gerekçe: dosya başı yorumu) */
export const EXCLUDED_DOCS = Object.freeze(['docs/features/agent-docs-help.md']);
/** Çekirdek komut tablosundan alınan en kısa ad */
export const MIN_CORE_COMMAND = 3;

const byCode = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const toPosix = (p) => p.split(path.sep).join('/');

/** Markdown → düz metin (bağlantı metni kalır, biçim işaretleri atılır) */
export function mdToText(md) {
  return String(md)
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/<\/?(?:br|sub|sup|kbd|b|i|p|img|a|div|span|details|summary)(?:\s[^>\n]*)?\/?>/gi, ' ') // yalnız HTML: istemdeki <varsayılan> kalır
    .replace(/^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/gm, ' ') // tablo ayırıcı satırı
    .replace(/\|/g, ' · ')
    .replace(/^\s{0,3}>\s?/gm, '')
    .replace(/^\s*[-*+]\s+/gm, '')
    .replace(/(\*\*|__)/g, '')
    .replace(/(^|\s)[*_](\S)/g, '$1$2') // ters tırnaktan önce: `_LINE` ve `*U` olduğu gibi kalır
    .replace(/`/g, '')
    .replace(/[ \t]+/g, ' ')
    .replace(/\s*\n\s*/g, '\n')
    .trim();
}

/** GitHub tarzı başlık bağlantısı (küçük harf, noktalama atılır, boşluk → -) */
export function slug(heading) {
  return mdToText(heading).toLowerCase().replace(/[^\p{L}\p{N}\s-]/gu, '').trim().replace(/\s/g, '-');
}

const excerptOf = (text) => {
  const s = text.replace(/\s*\n\s*/g, ' ').replace(/\s+/g, ' ').trim();
  if (s.length <= EXCERPT_CHARS) return s;
  const cut = s.slice(0, EXCERPT_CHARS);
  const sp = cut.lastIndexOf(' ');
  return (sp > EXCERPT_CHARS * 0.6 ? cut.slice(0, sp) : cut) + ' …';
};

/** Kod bloklarını atar (``` ya da ~~~ çitli) */
export function stripCode(md) {
  return String(md).replace(/\r\n?/g, '\n').replace(/^(```|~~~)[^\n]*\n[\s\S]*?^\1[^\n]*$/gm, ' ');
}

/** Kullanıcının okuyacağı kod bloğu: bağıntı, istem sırası ya da kurulum komutu; program kodu, veri kalıbı ve JSON değil */
const CODE_BODY = /\{\s*\w+\??\s*[:,]|\{ [^}\n]*[:,]|=>|\w\(\)|\bnode |\b(?:registerSysvar|extData|undefined)\b|'\w+'|[ (]\w+\.js\b/;
const keepText = (md) => String(md).replace(/\r\n?/g, '\n').replace(/^(```|~~~)([^\n]*)\n([\s\S]*?)^\1[^\n]*$/gm, (all, q, lang, body) => (/^(?:text|bash)?\s*$/.test(lang) && !CODE_BODY.test(body) ? `\n${body}\n` : ' '));

/** Bütünüyle geliştirici metni olan bölüm başlıkları (alt başlıklarıyla birlikte dizine girmez) */
export const DEV_HEADING = /^(?:\d+\.\s*)?(?:Algoritma(?:lar)?(?: ve (?:kaynaklar|kodlar))?|[^(]* \(algoritma\)|(?:Boolean|OVERKILL|Yerleşim) algoritması|DWG R2000 dosya modeli|Dosyalar|Çıktılar \(API\)|Testler|Sınamalar|Kaynak dosyalar|Kod|Kod \/ test|API|API özeti|Mimari|Dosyalar ve testler|Kancalar|Eklenti noktaları|Uzantı noktaları|Uzantı|Genişletme|Geliştirme|Yayınlama|Geliştirici(?: .*)?|Doğrulama \(testler\)|Diğer birimler için arayüz|Eklenti API'si|İşçi protokolü|Hatalar ve worker|Sınama verisi|Ext API|Programlama arayüzü|İşlem API'si v1|Model ve dosyalar|Dosya yapıları|Yeni durum eklemek|Bütünleştirme(?: notları)?|Bağlantı noktaları|Kancalar? .*|Kanca|(?:Eklenti|Katkı) kancası|Sorgu API'si|Diğer (?:oturumlar|birimler) için.*|Entegrasyon \(başka oturum.*|Kabul \(testler\)|Kaynak notu|Sonraki (?:birimlere|modüllere)(?: THDi)? arayüzü?)(?:\s*\(.*\))?$/;
const CODE_REF = String.raw`(?:\x60register[A-Z][^\x60]*\x60|\bregister[A-Z]\w*|\x60(?:src|tests|tools|electron|server|docs|data|forms|public)\/[^\x60]*\x60|(?:src|tests|tools|electron|server|docs)\/[^\s\x60(),;]+|\x60(?!three\.|pdf\.)[\w./-]+\.(?:m?js|cjs)(?: [^\x60]*)?\x60|(?<![\w./-])(?!three\.|pdf\.)[\w./-]+\.(?:m?js|cjs)\b|Dalga \d+[A-Za-z]?(?:-[\dA-Za-z]+)?(?: \+ \d[a-z]-\d+)?|Ü\d+(?:\.\d+[a-z]?)*|K-[A-Z]?\d+|O-\d)`;
const REF_WORD = String.raw`(?:\s|,|;|·|:|\+|\/|–|→|(?:bkz\.?|ayrıntı(?:lar)?|kaynak|kod|test(?:ler)?|sınama|belge|modül|saf|mantık|bağı|vb\.|kancası|kancaları|kabul|ölçütü|açık|birleşik|ve|ile|içinde|başı|birimi|plan|planı|kararı?|madde|§[\d.]+|\x60[^\x60\s]*\x60)(?![\p{L}\p{N}]))`;
const REFS = `${CODE_REF}(?:${REF_WORD}|${CODE_REF})*`;
/** Ayraçtaki kod başvurusu: bütünüyle ("(src/x.js, Ü1.7)"), sonda ("(yalnız R2013; src/x.js)") ya da başta */
const REF_PAREN = new RegExp(String.raw`\s*\(${REF_WORD}*${REFS}\)`, 'gu');
const REF_TAIL = new RegExp(String.raw`\s*[;,—–]\s*(?:bkz\.?\s*|ayrıntı:?\s*)?${REFS}(?=\))`, 'gu');
const REF_HEAD = new RegExp(String.raw`\(${REFS}[;,—–]\s*(?=[^()]*\))`, 'gu');
/**
 * Programın iç adı: `syncPanel`, `_tray`, `project.ext.tcc`, `computeCost(…)`. Kullanıcı bu adları göremez ve yazamaz.
 * Komut seçeneği yazımı (`aLign`, `seTtings`), birim (`kWh`), hesap işlevi (`atan2(y; x)`) ve dosya adı (`acad.pgp`) iç ad değildir.
 */
const INNER = String.raw`\x60(?!stAte|seTtings|cuTting|three\.|pdf\.)(?:_[a-z]\w*(?![\w-])|[a-z][a-z\d]+(?:[A-Z][a-z\d]*)+(?![\w-])|[a-z]\w*(?:\.[a-zA-Z_]\w*)+(?<!\.(?:dwg|dxf|vcad|pdf|csv|xlsx|json|ies|ldt|xml|ifc|png|pgp|lsp|scr|ctb|stb|shx|lin|pat|ttf|bak|dwl2?|las|voltcad))(?![\w-])|[a-z][a-z\d]*[A-Z]\w*\(|\{(?!min)\s*[a-z]\w*\??(?:,\s*[a-z]\w*\??){2,})[^\x60]*\x60`;
const HAS_INNER = new RegExp(INNER);
/** Yalnız iç adlardan oluşan ayraç gider, cümle kalır: "kanal sınırı (`fillMax`) %50" */
const INNER_PAREN = new RegExp(String.raw`\s*\(${INNER}(?:(?:,| \/| ve| \+|;) ${INNER})*\)`, 'g');
const TEST_PAREN = /\s*\((?:(?:testte|testle|testler|testlerde|sınamada|sınamalarda)(?![\p{L}])[^()]*|(?:bir )?test(?: edildi| vardır|: [^()]*|))\)/gu;
/** Tablonun yalnız kod başvurusu olan hücresi: "| `src/panel.js computePanel` |" */
const REF_CELL = new RegExp(String.raw`\|${REF_WORD}*${REFS}(?=\|)`, 'gu');
const TITLE_CODE = /\s*\([^()]*(?:Dalga \d|Ü\d|\b(?:r\d|d\db)\b|src\/)[^()]*\)|\s+—\s+(?:Dalga \d|Ü\d).*$/g; // "# Tutamaçlar (grips) — Ü3.3"
/** Kod ya da test dosyasıyla başlayan madde ve tablo satırı: modül listesi */
const REF_ITEM = new RegExp(String.raw`^\s*(?:[-*|]|\d+\.)\s+(?:\*\*)?(?:Yeni\s+)?${CODE_REF.replace('|Dalga', '|(?!)Dalga')}`);
/** Belgenin kaynağını ya da kodunu söyleyen cümle */
const REF_SENTENCE = new RegExp(String.raw`^\s*(?:[-*]\s+)?(?:\*\*)?(?:\x60(?:src|tests|tools|electron|server)\/|(?:Dosyalar|Dosya|Kaynak(?:lar)?|Kaynak (?:dosyalar|plan)|Araştırma(?: belgesi| dayanağı)?|Plan|Kod|Kod ve testler|Saf (?:mantık|modüller|çekirdek)|Arayüz|Motor|Diyalog|Testler|Test|Sınama(?:lar)?|Birim|Modül|Modüller|Biçim belgesi|Uygulama|Bağımlılık|\*\*Birleştirme notu|Birleştirme notu)\b[^.:]*:|(?:Bu birim )?Dalga \d|(?:Ürünleşme|Dalga) [^.]*planı|Plan )`);
/** Plan ve araştırma belgesine başvuru: "(plan §2.1)", "(2c-8)", "(S21)" */
const PLAN_PAREN = /\s*\((?:4[A-E]|2[a-f]-\d+[a-z]?|S\d\d(?:'nin)?(?: kalanı)?|[^()]*(?:[Pp]lan[ıi]?|araştırma(?: belgesi)?) §[^()]*)\)/g;
const HAS_REF = new RegExp(`${CODE_REF}|[Aa]raştırma(?:sı)? (?:belgesi|§)|[Pp]lan[ıi]? §|\\b2[a-f]-\\d`);

const sentences = (b) => b.split(/(?<=[.:](?:\*\*|\*)?)(?<!(?<!\p{L})(?:bkz|vb|ör|md|No|Bkz|Ör)\.)\s+(?=(?:\*\*|\*)?[A-ZÇĞİÖŞÜ\x60])/u).reduce((o, s) => { if (o.length && /:(?:\*\*)?$/.test(o.at(-1))) o[o.length - 1] += ' ' + s; else o.push(s); return o; }, []);

/**
 * Belgenin kullanıcıya gösterilen metni. Depodaki belge kod notlarını da taşır; F1, YARDIMARA ve ajan yalnız bu metni görür:
 *   - `<!-- geliştirici -->` … `<!-- /geliştirici -->` arası atılır; kapanış yoksa sayfanın sonuna kadar (başlığın hemen altındaysa sayfa bütünüyle geliştiricinindir)
 *   - DEV_HEADING bölümleri, kod dosyasıyla başlayan maddeler, "Kod: …", "Kaynak: …" cümleleri ve ayraçtaki kod başvuruları atılır
 *   - iç ad (INNER) yalnız ayraçtaysa ayraç, değilse o cümle ya da tablo satırı atılır: kullanıcının sınırı, ayarı ya da uyarısı iç ad geçmeden yazılır
 *   - `[yardim.md](yardim.md)` yerine o sayfanın başlığı yazılır (titleOf(dosya adı))
 * code: kullanıcının okuyacağı kod bloğu çitiyle kalır (programdaki sayfa); dizinde düz metindir
 * Kalan metinde kod yolu, test adı, plan kodu bulunmaz: tests/yardim-kullanici.test.js
 */
export function userText(md, titleOf = () => '', { code = false } = {}) {
  const title = (f) => { const x = titleOf(f); return x ? `"${x}"` : ''; };
  const fences = [], fence = (s) => (code ? s.replace(/^(```|~~~)([^\n]*)\n([\s\S]*?)^\1[^\n]*$/gm, (all, q, lang, body) => {
    if (!/^(?:text|bash)?\s*$/.test(lang) || CODE_BODY.test(body) || HAS_REF.test(body) || HAS_INNER.test(body)) return all; // dizindeki gibi süzülür
    return `\n\u0001${fences.push(body) - 1}\u0001\n`;
  }) : s);
  const lines = keepText(fence(String(md).replace(/\r\n?/g, '\n'))).replace(/<!--\s*geliştirici\s*-->[^]*?(?:<!--\s*\/geliştirici\s*-->|$(?![^]))/g, '')
    .replace(/\[([\w-]+)\]\((?:docs\/features\/)?\1\.md[^)\n]*\)/g, (all, a) => `[${title(`${a}.md`) || a}](#${a})`)
    .replace(/(\[[^\]\n]*\])\((?!#)(?:[^)\n]*?([\w-]+)\.md)?[^)\n]*\)/g, '$1(#$2)')
    .replace(/\[`?(?:docs\/features\/)?([\w-]+\.md)`?\]\([^)]*\)|`(?:docs\/features\/)?([\w-]+\.md)`/g, (all, a, b) => title(a || b) || all)
    .replace(/(?<![\w./-])([\w-]+\.md)(?=[\s,;.)]|$)/gm, (all, a) => title(a) || all).split('\n');
  const blocks = []; // başlık, madde, tablo satırı ya da paragraf: devam satırlarıyla
  for (const l of lines) {
    if (!blocks.length || !l.trim() || !blocks.at(-1).trim() || /^(?:#{1,6}\s|\s*[-*|]\s?|\s*\d+\.\s)/.test(l) || /^#{1,6}\s/.test(blocks.at(-1)) || /^\s*\|/.test(blocks.at(-1))) blocks.push(l);
    else blocks[blocks.length - 1] += '\n' + l;
  }
  const out = [];
  let skip = 0;
  for (let b of blocks) {
    const m = /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(b);
    if (m && !(skip && m[1].length > skip)) skip = m[1].length > 1 && (DEV_HEADING.test(mdToText(m[2])) || HAS_INNER.test(m[2].replace(INNER_PAREN, ''))) ? m[1].length : 0;
    if (skip) continue;
    b = b.replace(INNER_PAREN, '').replace(TEST_PAREN, '');
    if (m && m[1].length === 1) b = b.replace(TITLE_CODE, '');
    b = b.replace(/ \(r\d\)/g, '').replace(PLAN_PAREN, '');
    if (/^\s*\|/.test(b)) {
      const t = b.replace(REF_CELL, '');
      if (t !== b && t.split('|').filter((c) => c.trim()).length < 2) continue; // "İş | dosya" satırı: modül listesi
      b = t;
    }
    if (HAS_REF.test(b)) {
      if (REF_ITEM.test(b)) continue;
      b = b.replace(REF_PAREN, '').replace(REF_TAIL, '').replace(REF_HEAD, '(');
      if (!m && !/^\s*\|/.test(b)) b = sentences(b).filter((s) => !(HAS_REF.test(s) && REF_SENTENCE.test(s))).join(' ');
      if (!b.trim()) continue;
    }
    if (HAS_INNER.test(b)) { // iç adı ayraç dışında geçiren cümle, madde ve tablo satırı geliştiricinindir
      if (/^\s*\|/.test(b)) continue;
      const lead = /^\s*(?:(?:[-*]|\d+\.)\s+)?/.exec(b)[0];
      b = lead + sentences(b.slice(lead.length)).filter((s) => !HAS_INNER.test(s)).join(' ');
      if (!b.trim()) continue;
    }
    if (!/^\s*(?:[-*]|\d+\.)\s*$/.test(b)) out.push(b);
  }
  // satırı kalmayan tablonun başlığı ve listesi kalmayan "Kod:" satırı da gider
  return out.join('\n').replace(/^\|.*\n\|[\s:|-]+$(?!\n\|)/gm, '').replace(/^(?:\*\*)?(?:Kod|Dosyalar|Testler|Şablonlar|Çekirdekteki [^\n]*):(?:\*\*)?$/gm, '')
    .replace(/^\u0001(\d+)\u0001$/gm, (all, i) => `\`\`\`\n${fences[i]}\`\`\``);
}

/**
 * Markdown'u bölümlere ayırır: {title (H1), sections: [{heading, path, level, body}]}.
 * Giriş (ilk H2'den önceki metin) heading '' ile ilk bölümdür. H3, üst H2 ile "H2 › H3" yolunu taşır.
 */
export function splitSections(md) {
  const lines = stripCode(md).split('\n');
  let title = '';
  const sections = [];
  let cur = { heading: '', path: '', level: 1, body: [] };
  let h2 = '';
  for (const line of lines) {
    const m = /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line);
    if (m) {
      const level = m[1].length;
      const text = mdToText(m[2]);
      if (level === 1 && !title) { title = text; continue; }
      if (level <= 3) {
        sections.push(cur);
        if (level <= 2) h2 = text;
        cur = { heading: text, path: level === 3 && h2 ? `${h2} › ${text}` : text, level, body: [] };
        continue;
      }
    }
    cur.body.push(line);
  }
  sections.push(cur);
  return { title, sections: sections.map((s) => ({ ...s, body: s.body.join('\n') })).filter((s) => s.heading || s.body.trim()) };
}

/** Tablo satırlarını hücrelere böler (ayırıcı ve başlık satırı hariç). Dönüş: [{cells, raw}] */
export function tableRows(body) {
  const lines = body.split('\n');
  const rows = [];
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i].trim();
    if (!l.startsWith('|')) continue;
    if (/^\|?\s*:?-{2,}/.test(l)) continue;
    const next = (lines[i + 1] || '').trim();
    if (/^\|\s*:?-{2,}/.test(next)) continue; // başlık satırı
    const cells = l.replace(/^\|/, '').replace(/\|\s*$/, '').split(/(?<!\\)\|/).map((c) => c.trim());
    rows.push({ cells, raw: l });
  }
  return rows;
}

/**
 * Kayıtlı komut adları: Map(ad → kaynak). Kaynaklar: src/ext/*.js registerCommand([...]) (kaynak: modül adı),
 * src/editor.js COMMANDS tablosu (kaynak: 'editor'; MIN_CORE_COMMAND harften kısa takma adlar hariç) ve src/main.js
 * app.lispCommand içindeki `n === 'AD'` sınamaları (kaynak: 'main').
 */
export function scanCommands(root) {
  const out = new Map();
  const put = (name, from) => { const n = name.toLocaleUpperCase('tr'); if (!out.has(n)) out.set(n, from); };
  const dir = path.join(root, 'src', 'ext');
  if (fs.existsSync(dir)) {
    for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.js')).sort(byCode)) {
      const src = fs.readFileSync(path.join(dir, f), 'utf8');
      for (const m of src.matchAll(/registerCommand\(\s*\[([^\]]*)\]/g)) {
        for (const a of m[1].matchAll(/['"]([^'"]+)['"]/g)) put(a[1], f.replace(/\.js$/, ''));
      }
      // döngüyle / yardımcıyla kayıt: def(['AD', …], …) ve [['AD', …], 'araç', …] ya da ['id', ['AD', …], …] satırları
      if (/registerCommand\(\s*[A-Za-z_$]/.test(src)) {
        for (const m of src.matchAll(/(?:\bdef\(|\[|'[^']*',)\s*\[((?:'[-A-Z0-9_ÇĞİÖŞÜ]+'(?:,\s*)?)+)\]\s*,/g)) {
          for (const a of m[1].matchAll(/'([^']+)'/g)) if (!/^-/.test(a[1])) put(a[1], f.replace(/\.js$/, ''));
        }
      }
      // for (const [ad, …] of [['AD', …], …]) { registerCommand([ad]) … }: değişkenin sütunu
      for (const m of src.matchAll(/for \(const \[([\w, ]+)\] of \[(.*)\]\) \{\n([^]{0,700}?)registerCommand\(\[([\w, ]+)\]/g)) {
        const cols = m[1].split(', '), use = m[4].split(', ').map((x) => cols.indexOf(x));
        for (const r of m[2].matchAll(/\[((?:'[^']*'|\w+\[\d+\])(?:, (?:'[^']*'|\w+\[\d+\]))*)/g)) {
          const v = r[1].split(', ');
          for (const i of use) if (/^'[^']+'$/.test(v[i] || '')) put(v[i].slice(1, -1), f.replace(/\.js$/, ''));
        }
      }
      // const X = { anahtar: ['AD', …], … }; for (const [k, adlar] of Object.entries(X)) registerCommand(adlar, …)
      for (const m of src.matchAll(/of Object\.entries\((\w+)\)\) \{\s*registerCommand\([a-z]/g)) {
        const o = new RegExp(`const ${m[1]} = \\{(.*)\\};`).exec(src);
        for (const a of (o ? o[1] : '').matchAll(/'([^']+)'/g)) put(a[1], f.replace(/\.js$/, ''));
      }
    }
  }
  const editor = path.join(root, 'src', 'editor.js');
  if (fs.existsSync(editor)) {
    const tbl = /export const COMMANDS = \{([\s\S]*?)\n\};/.exec(fs.readFileSync(editor, 'utf8'));
    if (tbl) {
      for (const m of tbl[1].matchAll(/(?:^|[\s,{])(?:'([A-Z0-9_]+)'|([A-Z][A-Z0-9_]*))\s*:/g)) {
        const name = m[1] || m[2];
        if (name.length >= MIN_CORE_COMMAND && /[A-Z]/.test(name) && name !== 'ESC') put(name, 'editor');
      }
    }
  }
  const main = path.join(root, 'src', 'main.js');
  if (fs.existsSync(main)) {
    const fn = /app\.lispCommand = [\s\S]*?\n\};/.exec(fs.readFileSync(main, 'utf8'));
    if (fn) for (const m of fn[0].matchAll(/n === '([A-Z][A-Z0-9_]+)'/g)) put(m[1], 'main');
  }
  return out;
}

const commandsIn = (raw, cmdSet) => {
  const found = [];
  for (const m of String(raw).matchAll(/[A-Za-z0-9_ÇĞİÖŞÜçğıöşü]+/g)) {
    const w = m[0];
    if (w !== w.toLocaleUpperCase('tr') || !/[A-ZÇĞİÖŞÜ]/.test(w) || w.length < 2) continue;
    if (cmdSet.has(w) && !found.includes(w)) found.push(w);
    if (found.length >= MAX_COMMANDS) break;
  }
  return found;
};

/** Tablo satırının başındaki, yalnız komut adlarından oluşan hücrelerin bittiği yer ("| `BOQCOST` | `MALIYET`, `KESIFMALIYET` | …") */
const nameCells = (line) => { let end = 0; for (const m of line.matchAll(/\|([^|]*)/g)) { if (!/[A-Z]/.test(m[1]) || /[^`*A-Z0-9_ÇĞİÖŞÜ,;/·()\s-]/.test(m[1])) break; end = m.index + m[0].length; } return end; };
/** Metinde geçen bütün komut adları → ağırlık: satırın konusuysa (madde ya da tablo satırının başı, "Komutlar:") COMMAND_TOPIC, düz geçişte 1 */
const commandWeights = (raw, cmdSet, heading) => {
  const out = new Map(), own = new Set(), list = /komut/i.test(heading);
  for (const line of String(raw).split('\n')) {
    const head = /^\s*(?:[-*|]\s*)?(?:\*\*Komut(?:lar)?:?\*\*:?\s*)?/.exec(line)[0].length, topic = /^\s*(?:[-|]|\*\*)/.test(line), cells = nameCells(line);
    for (const m of line.matchAll(/[A-Z0-9_ÇĞİÖŞÜ]+/g)) {
      // "PANO.INA", "AYD.SUREKLI" bulgu kodu, "E-PANO", "ISARET-…" katman adıdır; komut değildir
      if (!cmdSet.has(m[0]) || /^[.-][A-Z0-9*]/.test(line.slice(m.index + m[0].length)) || /[.-]$/.test(line.slice(0, m.index))) continue;
      if (list && m.index < cells) own.add(m[0]);
      out.set(m[0], (out.get(m[0]) || 0) + (m.index < cells || (topic && m.index <= head + 4) ? COMMAND_TOPIC : 1));
    }
  }
  for (const [c, w] of out) out.set(c, own.has(c) ? COMMAND_DEFINE : Math.min(w, COMMAND_DEFINE - 1));
  return out;
};

const featureDocs = (root) => {
  const dir = path.join(root, 'docs', 'features');
  const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.md') && !EXCLUDED_DOCS.includes(`docs/features/${f}`)).sort(byCode) : [];
  const text = new Map(files.map((f) => [f, fs.readFileSync(path.join(dir, f), 'utf8')]));
  return { files, text, titleOf: (f) => (text.has(f) ? mdToText(userText(/^# .*$/m.exec(text.get(f))?.[0] || '')).replace(/^# /, '') : '') };
};

/** Programda okunan yardım sayfaları: Map(ad → kullanıcı metni). Dizindeki dosyalarla aynıdır; bütünüyle geliştirici metni olan sayfa yoktur */
export function helpPages(root = DEFAULT_ROOT) {
  const { text, titleOf } = featureDocs(root), out = new Map();
  const readme = path.join(root, 'README.md');
  if (fs.existsSync(readme)) text.set('README.md', fs.readFileSync(readme, 'utf8'));
  for (const [f, md] of text) if (splitSections(userText(md, titleOf)).sections.length) out.set(f.slice(0, -3), userText(md, titleOf, { code: true }).replace(/<!--[^]*?-->/g, '').replace(/\n{3,}/g, '\n\n').trim() + '\n');
  return out;
}

/**
 * Dizini kurar. Dönüş: {format, version, note, sources, avgLen, files, docs, postings}
 *   files[i] = {file, title}; docs[i] = {f (files sırası), section, anchor, excerpt, len, commands?}
 *   postings[kök] = sıkıştırılmış dizgi (help.js encodePostings: belge no farkı ve tf, 36 tabanında)
 */
export function buildHelpIndex({ root = DEFAULT_ROOT } = {}) {
  const cmds = scanCommands(root);
  const cmdSet = new Set(cmds.keys());
  const entries = []; // {file, title, section, anchor, raw (komut arama), titleText, headingText, bodyText}
  const sources = [];

  // 1) docs/features/*.md
  const { files: featFiles, text: featText, titleOf } = featureDocs(root);
  const introByFile = new Map(), devOnly = new Set();
  for (const f of featFiles) {
    const rel = `docs/features/${f}`;
    const { title, sections } = splitSections(userText(featText.get(f), titleOf));
    if (!sections.length) { devOnly.add(f); continue; } // bütün sayfa geliştirici metni
    sources.push(rel);
    const docTitle = title || f.replace(/\.md$/, '');
    for (const s of sections) {
      if (s.heading && !s.body.trim()) continue; // yalnız başlık: metni alt başlıklarındadır ya da geliştirici metnidir
      // belge başlığı yalnız giriş girdisine sayılır (her bölüme değil): yoksa başlığı sorguya uyan belgenin kısa
      // bölümleri, konuyu asıl anlatan bölümlerin önüne geçer (BM25 kısa belgeyi kayırır)
      // komut tablosunun her satırı ayrı girdidir: COPY arayan, OFFSET ile başlayan alıntıyı okumasın
      const rows = tableRows(s.body).filter((r) => r.cells[0].match(/[A-Z0-9_ÇĞİÖŞÜ]+/g)?.some((c) => cmdSet.has(c)) && nameCells(r.raw) > 1);
      if (rows.length > 2) {
        for (const r of rows) entries.push({ file: rel, title: docTitle, titleInTf: false, section: s.path, anchor: slug(s.heading), raw: r.raw, headingText: s.path, bodyText: mdToText(r.cells.join(' | ')), extra: [] });
        s.body = s.body.split('\n').filter((l) => !rows.some((r) => r.raw === l.trim())).join('\n').replace(/^\|.*\n\|[\s:|-]+$(?!\n\|)/gm, '');
        if (s.heading && !s.body.trim()) continue;
      }
      const e = { file: rel, title: docTitle, titleInTf: !s.heading, section: s.path, anchor: s.heading ? slug(s.heading) : '', raw: s.body, headingText: s.path, bodyText: mdToText(s.body), extra: [] };
      entries.push(e);
      if (!s.heading && !introByFile.has(rel)) introByFile.set(rel, e);
    }
    if (!introByFile.has(rel)) {
      const e = { file: rel, title: docTitle, titleInTf: true, section: '', anchor: '', raw: '', headingText: '', bodyText: '', extra: [] };
      entries.push(e); introByFile.set(rel, e);
    }
  }

  // 2) README.md
  const readme = path.join(root, 'README.md');
  if (fs.existsSync(readme)) {
    sources.push('README.md');
    const { title, sections } = splitSections(userText(fs.readFileSync(readme, 'utf8'), titleOf));
    for (const s of sections) {
      const rows = tableRows(s.body);
      const anchor = s.heading ? slug(s.heading) : '';
      const nonTable = s.body.split('\n').filter((l) => !l.trim().startsWith('|')).join('\n');
      if (nonTable.trim() || !rows.length) {
        entries.push({ file: 'README.md', title: title || 'VoltCAD', titleInTf: !s.heading, section: s.path, anchor, raw: nonTable, headingText: s.path, bodyText: mdToText(nonTable), extra: [] });
      }
      for (const r of rows) {
        const link = /\]\(#([\w-]+)\)/.exec(r.raw); // userText bağlantıyı (#belge adı) biçimine çevirir
        const target = link ? introByFile.get(`docs/features/${link[1]}.md`) : null;
        if (target) { target.extra.push(r.raw.replace(/\|\s*\[[^\]]*\]\([^)]*\)\s*(?=\|)/g, '')); continue; } // özet: belgenin giriş bölümüne
        if (link && devOnly.has(`${link[1]}.md`)) continue;
        const rowTitle = mdToText(r.cells[0] || '').replace(/\s+/g, ' ').slice(0, 120);
        // satırın konusu (ilk hücre) alıntıda görünsün diye gövde tüm satırdır; konu ayrıca girdi başlığıdır
        entries.push({ file: 'README.md', title: rowTitle || s.path, titleInTf: true, section: s.path, anchor, raw: r.raw, headingText: s.path, bodyText: mdToText(r.cells.join(' | ')), extra: [] });
      }
    }
  }

  // 3) belgeler ve sözcük listeleri
  const files = [];
  const fileNo = new Map();
  const docs = [];
  const post = new Map();
  let total = 0;
  entries.forEach((e) => {
    const extraText = e.extra.map((x) => mdToText(x)).join('\n');
    const body = [e.bodyText, extraText].filter(Boolean).join('\n');
    const tf = new Map();
    const add = (toks, w) => { for (const k of toks) tf.set(k, (tf.get(k) || 0) + w); };
    if (e.titleInTf) add(tokenize(e.title), TITLE_WEIGHT);
    add(tokenize(e.headingText), HEADING_WEIGHT);
    add(tokenize(body), 1);
    if (!tf.size) return;
    const names = commandWeights([e.titleInTf ? e.title : '', e.headingText, e.raw, ...e.extra].join('\n'), cmdSet, e.headingText);
    const len = [...tf.values()].reduce((s, x) => s + x, 0);
    total += len;
    for (const [c, w] of names) tf.set(commandKey(c), (tf.get(commandKey(c)) || 0) + w); // uzunluğa sayılmaz
    const key = e.file + '\u0000' + e.title;
    if (!fileNo.has(key)) { fileNo.set(key, files.length); files.push({ file: e.file, title: e.title }); }
    const di = docs.length;
    const d = { f: fileNo.get(key), section: e.section, anchor: e.anchor, excerpt: excerptOf(body || e.title), len };
    const commands = commandsIn([e.raw, ...e.extra].join('\n'), cmdSet);
    if (commands.length) d.commands = commands;
    docs.push(d);
    for (const [k, n] of tf) {
      if (!post.has(k)) post.set(k, []);
      post.get(k).push([di, n]);
    }
  });
  const postings = {};
  for (const k of [...post.keys()].sort(byCode)) postings[k] = encodePostings(post.get(k));
  return {
    format: HELP_INDEX_FORMAT, version: HELP_INDEX_VERSION,
    note: 'Üretilen dosya: elle düzenlemeyin. node tools/build-help-index.mjs',
    sources, avgLen: docs.length ? Math.round((total / docs.length) * 1000) / 1000 : 0,
    files, docs, postings,
  };
}

/** Kararlı ve fark dostu JSON: belge ve sözcük başına bir satır */
export function serializeHelpIndex(idx) {
  const { files, docs, postings, ...head } = idx;
  const lines = ['{'];
  for (const [k, v] of Object.entries(head)) lines.push(`  ${JSON.stringify(k)}: ${JSON.stringify(v)},`);
  lines.push('  "files": [');
  files.forEach((d, i) => lines.push(`    ${JSON.stringify(d)}${i < files.length - 1 ? ',' : ''}`));
  lines.push('  ],');
  lines.push('  "docs": [');
  docs.forEach((d, i) => lines.push(`    ${JSON.stringify(d)}${i < docs.length - 1 ? ',' : ''}`));
  lines.push('  ],');
  lines.push('  "postings": {');
  const keys = Object.keys(postings);
  keys.forEach((k, i) => lines.push(`    ${JSON.stringify(k)}: ${JSON.stringify(postings[k])}${i < keys.length - 1 ? ',' : ''}`));
  lines.push('  }');
  lines.push('}');
  return lines.join('\n') + '\n';
}

function main(argv) {
  const rootArg = argv.find((a) => a.startsWith('--root='));
  const root = rootArg ? path.resolve(rootArg.slice(7)) : DEFAULT_ROOT;
  const out = path.join(root, OUT_REL);
  const guide = path.join(root, GUIDE_REL), own = root === DEFAULT_ROOT; // --root: başka ağaç, kılavuz üretilmez
  if (own && argv.includes('--check') && fs.readFileSync(guide, 'utf8').replace(/\r\n/g, '\n') !== howtoDoc()) { console.error(`${GUIDE_REL} güncel değil: node tools/build-help-index.mjs`); process.exit(1); }
  if (own && !argv.includes('--check')) fs.writeFileSync(guide, howtoDoc());
  const text = serializeHelpIndex(buildHelpIndex({ root }));
  if (argv.includes('--check')) {
    const cur = fs.existsSync(out) ? fs.readFileSync(out, 'utf8').replace(/\r\n/g, '\n') : '';
    if (cur !== text) { console.error(`${toPosix(path.relative(process.cwd(), out))} güncel değil: node tools/build-help-index.mjs`); process.exit(1); }
    console.log('Yardım dizini güncel.');
    return;
  }
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, text);
  const idx = JSON.parse(text);
  console.log(`Yardım dizini yazıldı: ${idx.docs.length} bölüm, ${Object.keys(idx.postings).length} kök, ${idx.sources.length} kaynak, ${(text.length / 1024).toFixed(0)} KB`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) main(process.argv.slice(2));
