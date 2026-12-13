// macOS'ta arayüzdeki kısayol etiketlerini (ipucu, menü kbd, yer tutucu, ileti) "Ctrl+S" → "⌘S" biçimine çevirir.
// Yalnız macOS'ta kurulur; Windows/Linux'ta hiçbir şey yapmaz. Metin dönüşümü saf işlevdedir (src/platform.js
// localizeShortcuts); bu dosya yalnız DOM'u gezer ve sonradan eklenen düğümleri MutationObserver ile izler.
// Kullanıcı verisi taşıyan alanlara (metin kutusu, kod, LISP çıktısı, düzenlenebilir içerik) dokunulmaz.
import { isMac, localizeShortcuts } from '../platform.js';

const ATTRS = ['title', 'placeholder', 'aria-label', 'data-tip'];
const SKIP = new Set(['TEXTAREA', 'INPUT', 'SCRIPT', 'STYLE', 'CODE', 'PRE', 'SELECT']);
const HAS = /(?:Ctrl|Alt)\+/;

function skipped(el) {
  for (let n = el; n && n.nodeType === 1; n = n.parentNode) {
    if (SKIP.has(n.tagName) || n.isContentEditable || n.hasAttribute?.('data-no-kbd-label')) return true;
  }
  return false;
}

function fixAttrs(el) {
  for (const a of ATTRS) {
    const v = el.getAttribute?.(a);
    if (v && HAS.test(v)) { const t = localizeShortcuts(v, true); if (t !== v) el.setAttribute(a, t); }
  }
}

function fixText(node) {
  const v = node.nodeValue;
  if (!v || !HAS.test(v) || skipped(node.parentNode)) return;
  const t = localizeShortcuts(v, true);
  if (t !== v) node.nodeValue = t;
}

function walk(root) {
  if (!root) return;
  if (root.nodeType === 3) { fixText(root); return; }
  if (root.nodeType !== 1 && root.nodeType !== 9 && root.nodeType !== 11) return;
  if (root.nodeType === 1) fixAttrs(root);
  const doc = root.ownerDocument || root;
  const tw = doc.createTreeWalker(root, 1 | 4); // öğe + metin
  for (let n = tw.nextNode(); n; n = tw.nextNode()) {
    if (n.nodeType === 1) fixAttrs(n); else fixText(n);
  }
}

let installed = null;
/** macOS'ta kurar (diğer platformda no-op); dönen işlev gözlemciyi kaldırır */
export function installShortcutLabels(root = globalThis.document?.body, { mac = isMac() } = {}) {
  if (!mac || !root || installed || typeof MutationObserver === 'undefined') return () => {};
  walk(root);
  const mo = new MutationObserver((list) => {
    for (const m of list) {
      if (m.type === 'childList') for (const n of m.addedNodes) walk(n);
      else if (m.type === 'characterData') fixText(m.target);
      else if (m.type === 'attributes') fixAttrs(m.target);
    }
  });
  mo.observe(root, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ATTRS });
  installed = mo;
  return () => { mo.disconnect(); installed = null; };
}
