// Ü6.6: web görüntüleyici paketine eklenen üçüncü taraf bildirimleri (dist-viewer/THIRD-PARTY.txt). Web'de yayımlamak
// GPL-3 anlamında "conveying" sayılır (plan §2.2): paket lisans metnini, bildirimleri ve kaynak kodu bağlantısını taşır.
// Metin kurulu paketlerden (package.json dependencies, geçişli) üretilir; lisansı okunamayan paket derlemeyi durdurur.
import fs from 'node:fs';
import path from 'node:path';

const readJson = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));
const repoUrl = (r) => {
  const s = String((typeof r === 'string' ? r : r?.url) || '');
  if (/^github:/.test(s)) return 'https://github.com/' + s.slice(7);
  return s.replace(/^git\+/, '').replace(/\.git$/, '');
};

/** package.json dependencies ve onların bağımlılıkları (isteğe bağlılar hariç), ada göre sıralı. */
export function runtimePackages(root) {
  const out = new Map();
  const visit = (name) => {
    if (out.has(name)) return;
    const dir = path.join(root, 'node_modules', name);
    const p = readJson(path.join(dir, 'package.json'));
    if (!p.license) throw new Error(`web görüntüleyici: ${name} paketinin lisansı bilinmiyor`);
    const files = fs.readdirSync(dir).filter((f) => /^(licen[cs]e|copying|notice)/i.test(f) && fs.statSync(path.join(dir, f)).isFile()).sort();
    out.set(name, { name, version: p.version, license: p.license, url: repoUrl(p.repository) || p.homepage || '', text: files.map((f) => fs.readFileSync(path.join(dir, f), 'utf8').trim()).join('\n\n') });
    for (const d of Object.keys(p.dependencies || {})) visit(d);
  };
  for (const d of Object.keys(readJson(path.join(root, 'package.json')).dependencies || {})) visit(d);
  return [...out.values()].sort((a, b) => (a.name < b.name ? -1 : 1));
}

/** public/wasm altındaki, node_modules'ta paketi olmayan bileşenler (kaynak ve lisans dosyaları yanlarında durur). */
function vendored(root) {
  const out = [];
  if (fs.existsSync(path.join(root, 'public/wasm/libredwg-write.mjs')))
    out.push('wasm/libredwg-write.* — GNU LibreDWG (VoltCAD build), GPL-3.0-or-later\n  https://github.com/LibreDWG/libredwg — source, patches and build steps: wasm/libredwg-write.SOURCE.txt');
  const occt = path.join(root, 'public/wasm/occt');
  for (const v of fs.existsSync(occt) ? fs.readdirSync(occt).filter((d) => /^\d/.test(d)).sort() : [])
    out.push(`wasm/occt/${v}/ — occt-wasm ${v}, (MIT OR Apache-2.0) AND LGPL-2.1-only WITH OCCT-exception-1.0\n  https://github.com/andymai/occt-wasm — license texts and source notes are in the same directory`);
  return out;
}

/**
 * @param {string} root depo kökü
 * @param {{version?: string, commit?: string, sourceUrl?: string}} cfg src/viewer/config.js makeViewerConfig
 */
export function thirdPartyNotices(root, cfg = {}) {
  const rule = '='.repeat(80);
  const pkgs = runtimePackages(root);
  return [
    `VoltCAD Viewer ${[cfg.version, cfg.commit].filter(Boolean).join(' ')}`.trim(),
    'Copyright (C) 2024-2026 VoltCAD contributors',
    'License: GPL-3.0-or-later (full text: LICENSE.txt). This program comes with ABSOLUTELY NO WARRANTY.',
    `Corresponding source code of this version, including the build scripts: ${cfg.sourceUrl || ''}`,
    '',
    'Modifications: the JavaScript glue code of @mlightcad/libredwg-web and @salusoft89/planegcs is changed at build time',
    'so that it runs without dynamic code generation (src/viewer/noeval.js in the source code). All code is minified.',
    'GNU LibreDWG: https://www.gnu.org/software/libredwg/',
    '',
    'Third-party components',
    rule,
    ...pkgs.map((p) => `${p.name} ${p.version} — ${p.license}\n  ${p.url}`),
    ...vendored(root),
    'Liberation Sans 1.07.4 — GPL-2.0 with the font embedding exception\n  https://github.com/liberationfonts',
    '',
    ...pkgs.flatMap((p) => [rule, `${p.name} ${p.version} — ${p.license}`, rule, p.text || (/^GPL-3/.test(p.license) ? 'License text: see LICENSE.txt (GPL-3.0).' : `License: ${p.license}. ${p.url}`), '']),
    rule, 'Liberation Sans 1.07.4', rule, fs.readFileSync(path.join(root, 'public/legal/LICENSE_LIBERATION.txt'), 'utf8').trim(),
  ].join('\n');
}
