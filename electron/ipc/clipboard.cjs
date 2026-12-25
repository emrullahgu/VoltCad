// Ü3.5 — Pano okuma (PASTECLIP / PASTEBLOCK / PASTEORIG menüden ya da komut satırından çalışınca). Ayrıntı: docs/features/pano.md
// Oluşturucuya genel pano okuma izni VERİLMEZ (electron/security.cjs 'clipboard-read' ret): bu yöntem yalnız VoltCAD'in
// kendi pano biçimini ("VOLTCAD-CLIP/1 …") döndürür; panoda başka bir şey varsa (parola, e-posta…) içeriği değil null döner.
// Ctrl+V bu yolu kullanmaz: tarayıcının 'paste' olayı veriyi kullanıcı hareketiyle birlikte getirir.
//
//   read   null → {text: string|null}
'use strict';

const HEAD_RE = /^VOLTCAD-CLIP\/1 [0-9a-z]{25} \d{1,9}\r?\n/; // src/clipboard/clip.js HEAD_RE ile aynı

async function readClip(clipboard) { // Electron 45: readText Promise döndürür
  const s = await clipboard.readText();
  return { text: typeof s === 'string' && HEAD_RE.test(s.slice(0, 80)) ? s : null };
}

module.exports = {
  ns: 'clipboard',
  readClip,
  register(ipc, ctx = {}) {
    ipc.handle('read', { type: 'null' }, () => readClip(ctx.clipboard || require('electron').clipboard));
  },
};
