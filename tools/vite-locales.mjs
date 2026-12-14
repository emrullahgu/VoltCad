// Vite eklentisi (i18n/misc): src/locales/<dil>/*.json kataloglarını derlemede dist/locales/<dil>/ altına kopyalar.
// Oluşturucu katalogları import.meta.glob ile JS parçası olarak paketler; Electron ana süreci (electron/i18n.cjs)
// ise aynı katalogları düz JSON olarak okur — paketlenmiş uygulamada src/ yoktur, dist/ vardır (package.json build.files).
// '_' ile başlayan dosyalar (çıkarıcı raporları) kopyalanmaz.
import fs from 'node:fs';
import path from 'node:path';

export function localeFiles(root) {
  const out = [];
  let langs = [];
  try { langs = fs.readdirSync(root, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name); } catch { return out; }
  for (const code of langs.sort()) {
    let names = [];
    try { names = fs.readdirSync(path.join(root, code)); } catch { continue; }
    for (const n of names.sort()) if (n.endsWith('.json') && !n.startsWith('_')) out.push({ code, name: n, file: path.join(root, code, n) });
  }
  return out;
}

export default function copyLocales({ src = 'src/locales', dest = 'locales' } = {}) {
  return {
    name: 'voltcad-copy-locales',
    apply: 'build',
    generateBundle() {
      for (const f of localeFiles(path.resolve(src))) {
        this.emitFile({ type: 'asset', fileName: `${dest}/${f.code}/${f.name}`, source: fs.readFileSync(f.file, 'utf8') });
      }
    },
  };
}
