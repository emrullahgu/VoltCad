// Web görüntüleyici derlemesi: dil başına TEK, süzülmüş çeviri kataloğu. Belge: docs/features/web-goruntuleyici.md §Dil katalogları
//
// Tam üründe her dil ~100 ayrı JSON dosyasıdır ve bütün ürünün metinlerini taşır. Görüntüleyicide bu, her dil için ~100 boş
// aracı parça (hepsi çevrimdışı kurulumda ayrı istek) ve hiç kullanılmayan yüz binlerce bayt demekti. Burada:
//   1. görüntüleyici girişinden erişilen kaynak dosyalar bulunur (reachableSources: içe aktarma, işçi, glob);
//   2. bu dosyalardaki BÜTÜN dizgiler toplanır (usedStrings: yalnız t('…') çağrıları değil; değişkenle çevrilen
//      metinler — t(etiket) — de tabloda düz dizgi olarak geçtiği için korunur);
//   3. katalog bu kümeye süzülüp birleştirilir (mergeCatalogs: çalışma anındaki addCatalog ile aynı öncelik).
// Süzgeç yalnız fazlalığı atar: eksik kalan bir anahtar metni Türkçe gösterirdi, bu yüzden küme bilerek geniştir ve derleme,
// pakete giren her kaynak modülün taramada bulunduğunu denetler (missingModules → derleme durur).
import fs from 'node:fs';
import path from 'node:path';
import { tokenize, extractCalls, extractDataAttrs } from './i18n-extract.mjs';

const CTX = '\u0004';
const slash = (p) => String(p).replace(/\\/g, '/');
/** Birleşik katalogun modül yolu: src/pwa/plan.js localeOf dili bu yoldan tanır (src/locales/<dil>/*.json). */
export const MERGED_FILE = 'goruntuleyici.birlesik.json';

const IMPORT_RE = /(?:import|export)\s*(?:[^'"`;]*?\sfrom\s*)?['"](\.{1,2}\/[^'"]+)['"]|import\(\s*(?:\/\*[^*]*\*\/\s*)?['"](\.{1,2}\/[^'"]+)['"]\s*\)|new URL\(\s*['"](\.{1,2}\/[^'"]+)['"]/g;
const GLOB_RE = /import\.meta\.glob\(\s*(\[[^\]]*\]|'[^']*'|"[^"]*")/g;

/** Basit glob: yalnız son bölümde ya da tek klasörde '*' (depodaki kullanım). Olumsuz desenler ('!…') çıkarılır. */
function globFiles(dir, spec) {
  const pats = [...spec.matchAll(/['"]([^'"]+)['"]/g)].map((m) => m[1]);
  const one = (pat) => {
    let list = [dir];
    for (const seg of pat.split('/')) {
      const next = [];
      const re = seg.includes('*') ? new RegExp('^' + seg.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*+/g, '.*') + '$') : null;
      for (const d of list) {
        if (!re) { next.push(path.resolve(d, seg)); continue; }
        let names = [];
        try { names = fs.readdirSync(d); } catch { /* klasör yok */ }
        for (const n of names) if (re.test(n)) next.push(path.join(d, n));
      }
      list = next;
    }
    return list.map(slash);
  };
  const out = new Set(pats.filter((p) => !p.startsWith('!')).flatMap(one));
  for (const p of pats) if (p.startsWith('!')) for (const f of one(p.slice(1))) out.delete(f);
  return [...out];
}

/**
 * Girişten erişilen proje dosyaları (mutlak, '/' ayraçlı). transform(kod, dosya): derlemedeki kaynak değişikliği
 * (görüntüleyicinin daraltılmış eklenti glob'u) taramaya da uygulanır. Dil katalogları izlenmez.
 */
export function reachableSources(entries, { transform = (code) => code } = {}) {
  const seen = new Set();
  const stack = entries.map((e) => slash(path.resolve(e)));
  while (stack.length) {
    const f = stack.pop();
    if (seen.has(f) || !fs.existsSync(f) || !fs.statSync(f).isFile()) continue;
    if (/\/src\/locales\/[^/]+\/[^/]+\.json$/.test(f)) continue;
    seen.add(f);
    if (!/\.[cm]?js$/.test(f)) continue;
    const code = transform(fs.readFileSync(f, 'utf8'), f), dir = path.dirname(f);
    for (const m of code.matchAll(IMPORT_RE)) stack.push(slash(path.resolve(dir, (m[1] || m[2] || m[3]).replace(/[?#].*$/, ''))));
    for (const m of code.matchAll(GLOB_RE)) stack.push(...globFiles(dir, m[1]));
  }
  return seen;
}

/** Dosyalardaki bütün dizgiler (JS dizgileri ve ifadesiz şablonlar, JSON yaprakları, HTML data-i18n*). */
export function usedStrings(files) {
  const out = new Set();
  const leaves = (v) => {
    if (typeof v === 'string') out.add(v);
    else if (Array.isArray(v)) v.forEach(leaves);
    else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { out.add(k); leaves(x); }
  };
  for (const f of files) {
    const src = fs.readFileSync(f, 'utf8');
    if (/\.json$/.test(f)) { try { leaves(JSON.parse(src)); } catch { /* bozuk veri dosyası: derleme ayrıca hata verir */ } continue; }
    if (/\.html$/.test(f)) { for (const a of extractDataAttrs(src)) out.add(a.key ?? a.msg ?? a); continue; }
    if (!/\.[cm]?js$/.test(f)) continue;
    for (const c of extractCalls(src, { requireImport: false })) if (c.key) out.add(c.key);
    for (const tk of tokenize(src)) {
      if (tk.t === 'str') out.add(tk.v);
      else if (tk.t === 'tpl' && !tk.exprs) out.add(tk.quasis.join(''));
    }
  }
  return out;
}

/** Bir dilin kataloglarını dosya adı sırasıyla birleştirir (sonraki kazanır; '//' açıklamaları atılır) ve süzer. */
export function mergeCatalogs(dir, used) {
  const out = {};
  for (const n of fs.readdirSync(dir).filter((x) => x.endsWith('.json') && !x.startsWith('_')).sort()) {
    for (const [k, v] of Object.entries(JSON.parse(fs.readFileSync(path.join(dir, n), 'utf8')))) if (!k.startsWith('//')) out[k] = v;
  }
  if (!used) return out;
  // bağlamlı anahtar ("bağlam\u0004metin"): bağlam ve metin ayrı dizgi olarak geçebilir (tc(bağlam, değişken))
  return Object.fromEntries(Object.entries(out).filter(([k]) => used.has(k) || (k.includes(CTX) && used.has(k.slice(k.indexOf(CTX) + 1)))));
}

/** Pakete girip taramada bulunmayan proje modülleri (boş olmalı; doluysa katalogda eksik metin kalabilir). */
export function missingModules(moduleIds, files, root) {
  const base = slash(path.resolve(root)) + '/';
  const out = new Set();
  for (const id of moduleIds || []) {
    const f = slash(id).replace(/\0/g, '').replace(/[?#].*$/, '');
    if (!f.startsWith(base) || f.startsWith(base + 'node_modules/') || !/\.[cm]?js$/.test(f)) continue;
    if (!files.has(f)) out.add(f.slice(base.length));
  }
  return [...out].sort();
}

/**
 * Vite eklentisi: src/locales/index.js, dil başına tek tembel içe aktarmaya çevrilir.
 * @param {{root?: string, entries: string[], transform?: Function}} o
 */
export function viewerLocales({ root = path.resolve('.'), entries, transform }) {
  const dir = path.join(root, 'src/locales');
  const index = slash(path.join(dir, 'index.js'));
  let scan = null;
  const files = () => (scan ||= reachableSources(entries.map((e) => path.join(root, e)), { transform }));
  let used = null;
  return {
    name: 'voltcad-viewer-locales',
    enforce: 'pre',
    buildStart() { scan = null; used = null; },
    transform(code, id) {
      if (slash(id).replace(/[?#].*$/, '') !== index) return null;
      const langs = fs.readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort();
      return {
        code: "import { registerCatalogLoader } from '../i18n.js';\n"
          + langs.map((l) => `registerCatalogLoader(${JSON.stringify(l)}, () => import(${JSON.stringify(`./${l}/${MERGED_FILE}`)}));`).join('\n') + '\n',
        map: null,
      };
    },
    resolveId(id, importer) {
      return id.endsWith('/' + MERGED_FILE) && importer ? slash(path.resolve(path.dirname(importer), id)) : null;
    },
    load(id) {
      if (!id.endsWith('/' + MERGED_FILE)) return null;
      used ||= usedStrings(files());
      return JSON.stringify(mergeCatalogs(path.dirname(id), used)); // Vite JSON eklentisi modüle çevirir
    },
    generateBundle(_o, bundle) {
      const ids = Object.values(bundle).flatMap((o) => (o.type === 'chunk' ? o.moduleIds || Object.keys(o.modules || {}) : []));
      const miss = missingModules(ids, files(), root);
      if (miss.length) this.error(`web görüntüleyici: çeviri taramasının bulamadığı modül pakette: ${miss.slice(0, 5).join(', ')} (tools/viewer-locales.mjs)`);
    },
  };
}
