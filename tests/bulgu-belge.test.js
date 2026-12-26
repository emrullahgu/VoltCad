// Yardım ile programın uyumu: belgede adı geçen her komut vardır, her komutun belgede yeri vardır, F1 araması komutun anlatıldığı
// bölümü bulur, yardım metnindeki düğme adı pencerede görünen adla aynıdır. Belge: docs/features/yardim.md
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { buildHelpIndex } from '../tools/build-help-index.mjs';
import { loadAll } from '../tools/komut-denetimi.mjs';
import { createHelpSearcher } from '../src/agent/tools/help.js';

const ROOT = new URL('../', import.meta.url);
const read = (p) => fs.readFileSync(new URL(p, ROOT), 'utf8').replace(/\r\n/g, '\n');
const DOCS = [...fs.readdirSync(new URL('docs/features/', ROOT)).filter((f) => f.endsWith('.md')).map((f) => 'docs/features/' + f), 'README.md'];
const M = await loadAll(); // bütün eklentiler: çalışan komut tablosu
const { COMMANDS, resolveCommand, isKnownCommand } = M.E;
const LISP_ROUTED = new Set(['RESUME', 'RSCRIPT', 'APPLOAD', 'VLIDE', 'LISP', 'SCRIPT', 'SCR', 'PDFIMPORT']); // src/main.js app.lispCommand
const ascii = (s) => s.replace(/[ÇĞİÖŞÜ]/g, (c) => 'CGIOSU'['ÇĞİÖŞÜ'.indexOf(c)]); // komut satırı aksanlı yazımı da kabul eder
const known = (n) => { const c = n.replace(/^['_.]+/, ''); return LISP_ROUTED.has(c) || M.SYSVARS.has(c) || isKnownCommand(resolveCommand(c)) || isKnownCommand(resolveCommand(ascii(c))); };
// komut değil seçenek: komut sütununda ya da "yazın" cümlesinde geçen anahtar sözcükler (OSNAP, NAVVCUBE, SELECT)
const OPTIONS = new Set(['NONE', 'ON', 'OFF', 'AÇ', 'KÜÇÜK', 'ORTA', 'BÜYÜK', 'WP', 'ALL']);

const searcher = createHelpSearcher(buildHelpIndex());
const words = new Map(DOCS.map((f) => [f, new Set(read(f).match(/[A-Z0-9_ÇĞİÖŞÜ]+/g))]));

const NAME = /`(['_.]*-?[A-ZÇĞİÖŞÜ0-9][A-ZÇĞİÖŞÜ0-9_]*)`/g;
const names = (s) => [...s.matchAll(NAME)].map((m) => m[1]).filter((x) => /[A-ZÇĞİÖŞÜ]{2}/.test(x));
/** Belgede KOMUT olarak anılan adlar: "Komut" / "Takma ad" başlıklı tablo sütunları, "Komutlar:" satırları, "`AD` komutu", "`AD` yazın" */
function commandMentions(md) {
  const out = [], lines = md.split('\n');
  let cols = null;
  lines.forEach((l, i) => {
    const add = (list) => { for (const n of list) out.push([n, i + 1]); };
    if (l.startsWith('|')) {
      const cells = l.split(/(?<!\\)\|/).slice(1, -1).map((x) => x.trim());
      if (/^\|\s*:?-/.test(lines[i + 1] || '')) { cols = cells.map((c) => /^(Komut|Takma ad|Diğer ad|Türkçe ad|Kısa ad)/i.test(c)); return; }
      if (cols) cells.forEach((c, k) => { if (cols[k]) add(names(c)); });
    } else cols = null;
    if (/^\W*Komut(lar)?:/i.test(l)) add(names(l.split('. ')[0]));
    for (const m of l.matchAll(/`(['_.]*-?[A-ZÇĞİÖŞÜ0-9_]{3,})` (?:komutu|yazın|yazıp)(?![a-zçğıöşü])/g)) add([m[1]]);
  });
  return out;
}

test('belgede komut olarak anılan her ad programda vardır', () => {
  const bad = [], all = DOCS.flatMap((f) => commandMentions(read(f)).map(([n, i]) => [n, f, i]));
  for (const [n, f, i] of all) if (!known(n) && !OPTIONS.has(n)) bad.push(`${f}:${i} ${n}`);
  assert.ok(all.length > 900, String(all.length)); // çıkarma kuralı bozulursa test boşa geçmesin
  assert.deepEqual(bad, []);
});

test('komut denetimi tablosu çalışan komuta "yok" demez', () => {
  const rows = [...read('docs/arastirma/2026-12-24-komut-denetimi.md').matchAll(/^\| (\S+) \| yok \|/gm)].map((m) => m[1]).filter((c) => !LISP_ROUTED.has(c));
  assert.ok(rows.length > 20, String(rows.length));
  assert.deepEqual(rows.filter(known), []); // eskidiyse: node tools/komut-denetimi.mjs --write
});

test('her komutun en az bir adı yardım dizininde geçer', () => {
  const by = new Map();
  for (const [a, tool] of [...Object.entries(M.X.registry.commands), ...Object.entries(COMMANDS)]) by.set(tool, [...(by.get(tool) || []), a]);
  const internal = new Set(['vcversion', 'cancel', 'idpoint', 'zoomext']); // örnek eklenti, Esc; ID ve ZE iki harflidir, dizine girmez (komut-esligi.md)
  const bad = [...by].filter(([tool, a]) => !/^(palet:|sv_)/.test(tool) && !internal.has(tool) && !a.some((n) => searcher.hasCommand(n.replace(/^[-+]/, ''))));
  assert.deepEqual(bad, []);
});

test('F1: komut adıyla arama, adı aynı kökle başlayan başka konuyu değil komutun geçtiği belgeyi verir', () => {
  for (const c of ['DIST', 'BOYUTLANDIR', 'UPDATEFIELD', 'SCALETEXT', 'CLOSE', 'STATUS', 'DEVREBALON', 'MULTIPLE', 'AUTOCONSTRAIN', 'DOSYARAPORU', 'ALIGN']) {
    const r = searcher.search(c);
    assert.ok(r.length, c);
    assert.ok(words.get(r[0].file).has(c), `${c} → ${r[0].file}#${r[0].section}`);
  }
  assert.equal(searcher.search('BOYUTLANDIR')[0].file, 'docs/features/dimension.md');
  assert.equal(searcher.search('SCALETEXT')[0].file, 'docs/features/text-editor.md');
  assert.deepEqual(searcher.search('kablo kesiti'), searcher.search('KABLO KESITI')); // konu araması değişmez
});

test('belgedeki varsayılan sütunu sistem değişkeninin ilk değeridir', () => {
  const app = { renderer: { canvas: { addEventListener() {} }, selection: new Set(), view: { s: 1, cx: 0, cy: 0 }, W: 100, H: 100, request() {}, requestOverlay() {} }, doc: new M.CadDocument(), message() {}, prompt() {}, onTool() {} };
  const ctx = { editor: new M.E.Editor(app), app, doc: app.doc }, bad = [];
  const prefs = new Set(['AUTOSNAP', 'DYNMODE']); // ilk açılışta tercihler POLAR, OTRACK ve DYN'i açar (src/main.js): 63 ve 3
  let n = 0;
  for (const f of DOCS) {
    const lines = read(f).split('\n'); let col = -1;
    lines.forEach((l, i) => {
      if (!l.startsWith('|')) { col = -1; return; }
      const c = l.split('|').map((x) => x.replace(/[`*]/g, '').trim());
      if (/^\|\s*:?-/.test(lines[i + 1] || '')) { col = c.findIndex((x) => /^varsayılan$/i.test(x)); return; }
      if (col < 1) return;
      const vars = c[1].split(/[,/]\s*/).filter((v) => M.SYSVARS.has(v)), vals = vars.length > 1 ? c[col].split(/,\s+|\s*\/\s*/) : [c[col]];
      vars.forEach((v, k) => {
        const want = (vals[k] ?? '').replace('−', '-').replace(/^(-?\d+),(\d+)$/, '$1.$2');
        if (prefs.has(v) || !/^-?\d+(\.\d+)?$/.test(want)) return;
        n++;
        if (Number(M.SYSVARS.get(v, ctx)) !== Number(want)) bad.push(`${f}:${i + 1} ${v}: belge ${want}, program ${M.SYSVARS.get(v, ctx)}`);
      });
    });
  }
  assert.ok(n > 60, String(n));
  assert.deepEqual(bad, []);
});

// Metinde tırnak içinde anılan düğme ve pencere adları: çeviride de o düğmenin çevrilmiş adı yazmalı
const BUTTONS = ['Seçimden al', 'Tek hat + cetveli çizime yerleştir', 'Yeniden yükle', 'Yardımda ara', 'Bağla…', 'Önizle', 'Kesitleri boyutlandır', 'Çizime yaz ve rapora kaydet', 'Uygula',
  'Eksik dosyaları klasörde ara…', 'Seçili sembollere ata', 'Çizimden güncelle', 'Yenile', 'Oto. katman', 'Boş çizim', 'Metraj / keşif özeti', 'Metraj farkı', 'Eklentiler', 'Özel…', 'Klemens'];
test('yardım ve ipucu metinlerindeki düğme adı, çeviride düğmenin üstünde yazanla aynıdır', () => {
  const norm = (s) => s.replace(/…/g, '').replace(/’/g, "'").replace(/\s+/g, ' ').trim().toLowerCase(), bad = [];
  let n = 0;
  for (const l of fs.readdirSync(new URL('src/locales/', ROOT)).filter((x) => x !== 'index.js')) {
    const cat = {};
    for (const f of fs.readdirSync(new URL(`src/locales/${l}/`, ROOT)).sort()) if (!f.startsWith('_')) Object.assign(cat, JSON.parse(read(`src/locales/${l}/${f}`)));
    for (const [k, v] of Object.entries(cat)) if (typeof v === 'string') for (const m of k.matchAll(/"([^"]+)"|“([^”]+)”/g)) {
      const b = m[1] || m[2], label = BUTTONS.includes(b) ? [cat[b], cat[b + '…']].filter((x) => typeof x === 'string') : [];
      if (!label.length) continue;
      n++;
      if (!label.some((x) => norm(v).includes(norm(x)))) bad.push(`${l}: "${label[0]}" ⇐ ${v.slice(0, 120)}`);
    }
  }
  assert.ok(n > 200, String(n));
  assert.deepEqual(bad, []);
});
