// Hakkında penceresi verisi (GPL-3 §6 "Corresponding Source" ve plan §2.2 "Hakkında penceresinde sürüm etiketli kaynak
// kodu bağlantısı; kökte NOTICE") — saf veri. Kökteki NOTICE dosyasıyla eşleşmesi tests/license-client.test.js'te denetlenir.
import PKG from '../../package.json' with { type: 'json' };

export const SOURCE_REPO = 'https://github.com/emrullahgu/VoltCad';
export const LICENSE_ID = 'GPL-3.0-or-later';
export const LICENSE_URL = 'https://www.gnu.org/licenses/gpl-3.0.html';
export const APP_VERSION = String(PKG.version || '0.0.0');

/** Sürüm etiketli kaynak bağlantısı (v0.9.0 → /tree/v0.9.0). Sürüm SemVer değilse depo kökü. */
export function sourceUrl(version = APP_VERSION) {
  return /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(String(version)) ? `${SOURCE_REPO}/tree/v${version}` : SOURCE_REPO;
}

/** NOTICE dosyasının aynı sürümdeki adresi (web sürümünde kurulum klasörü yoktur) */
export function noticeUrl(version = APP_VERSION) { return `${sourceUrl(version).replace('/tree/', '/blob/')}${sourceUrl(version) === SOURCE_REPO ? '' : '/NOTICE'}`; }

/** Dağıtılan üçüncü taraf bileşenler (NOTICE ile aynı sıra) */
export const THIRD_PARTY = Object.freeze([
  { name: '@mlightcad/libredwg-web', license: 'GPL-3.0', url: 'https://github.com/mlightcad/libredwg-web' },
  { name: 'LibreDWG (libredwg-write)', license: 'GPL-3.0-or-later', url: 'https://github.com/LibreDWG/libredwg' },
  { name: '@noble/ed25519', license: 'MIT', url: 'https://github.com/paulmillr/noble-ed25519' },
  { name: '@salusoft89/planegcs', license: 'LGPL-2.0-or-later', url: 'https://github.com/Salusoft89/planegcs' },
  { name: 'pdfjs-dist', license: 'Apache-2.0', url: 'https://github.com/mozilla/pdf.js' },
  { name: 'three', license: 'MIT', url: 'https://github.com/mrdoob/three.js' },
  { name: 'yjs', license: 'MIT', url: 'https://github.com/yjs/yjs' },
  { name: 'lib0', license: 'MIT', url: 'https://github.com/dmonad/lib0' },
  { name: 'occt-wasm', license: '(MIT OR Apache-2.0) AND LGPL-2.1-only WITH OCCT-exception-1.0', url: 'https://github.com/andymai/occt-wasm' },
  { name: 'electron', license: 'MIT', url: 'https://github.com/electron/electron' },
]);
