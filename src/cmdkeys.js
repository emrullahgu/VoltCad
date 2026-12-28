// Komut satırı ve tuval tuş kararları (Ü1.1) — saf mantık, DOM yok; main.js ve editor.js kullanır.
//   spaceSubmits      Boşluk = Enter: komut satırında yazılan komut/değer Boşlukla gönderilir (AutoCAD). İstisnalar:
//                     LISP ifadesi "(…", kapanmamış çift tırnak ("C:\Program Files\…), boşluk kabul eden metin istemi
//                     (getstring T, ad/yol adımları: araç .spaces — adıma göre değişebilir, getter olabilir).
//   F_KEYS            F3/F7/F8/F9/F10/F11/F12 → çizim yardımcısı; komut satırı ya da panel odaktayken de çalışır.
//   rightClickAction  SHORTCUTMENU / SHORTCUTMENUDURATION ile sağ tık: Enter (tekrar) | menü | süreye bağlı (bırakınca karar).

/**
 * Komut satırında Boşluk tuşu girdiyi göndersin mi?
 * @param {string} value komut satırındaki metin
 * @param {object|null} tool etkin araç (editor.tool) — .spaces true ise metin istemi boşluk kabul eder
 */
export function spaceSubmits(value, tool = null) {
  const v = String(value ?? '');
  if (!v.trim()) return true; // boş: Enter (son komutu tekrarla / istemi bitir)
  if (tool?.spaces) return false; // getstring T, sürüm/durum adı, dosya yolu … : boşluk metnin parçası
  if ((v.match(/"/g) || []).length % 2 === 1) return false; // AutoCAD: çift tırnak içindeki boşluk metindir
  const s = v.trimStart();
  if (s.startsWith('(')) return false; // LISP ifadesi: (command "LINE" …)
  return true;
}

/** Tuvaldeyken basılan tuş yazı mı (odak komut satırına geçer)? Türkçe klavyede # { [ AltGr iledir (Ctrl + Alt görünebilir). Boşluk ayrı işlenir. */
export const typesText = (e) => e.key.length === 1 && e.key !== ' ' && (!!e.getModifierState?.('AltGraph') || (!e.ctrlKey && !e.metaKey && !e.altKey));

/** Çizim yardımcısı F tuşları → durum düğmesi anahtarı (main.js toggles) */
export const F_KEYS = Object.freeze({ F3: 'osnap', F7: 'grid', F8: 'ortho', F9: 'snap', F10: 'polar', F11: 'otrack', F12: 'dyn' }); // Ü1.8: F9 yakalama

/**
 * Ortho ve Polar birlikte açık kalamaz (AutoCAD: F8 Polar'ı, F10 Ortho'yu kapatır).
 * @returns {{ortho: boolean, polar: boolean}} yeni durum
 */
export function exclusiveOrthoPolar(state, key, on) {
  const s = { ortho: !!state.ortho, polar: !!state.polar };
  s[key] = !!on;
  if (on && key === 'ortho') s.polar = false;
  if (on && key === 'polar') s.ortho = false;
  return s;
}

/** AutoCAD SHORTCUTMENU bitleri */
export const SCM = Object.freeze({ DEFAULT: 1, EDIT: 2, COMMAND: 4, COMMAND_OPTIONS: 8, TIMED: 16 });
export const SHORTCUTMENU_DEFAULT = 11; // AutoCAD varsayılanı (Ü1.9): boşta ve seçimde menü, komutta seçenek varsa menü, yoksa Enter
export const SHORTCUTMENUDURATION_DEFAULT = 250;

/**
 * Sağ tık ne yapsın?
 * @param {number} bits SHORTCUTMENU
 * @param {{tool?: boolean, options?: boolean, selection?: boolean, pressMs?: number|null, duration?: number}} st
 *   pressMs: süreye bağlı kipte basılı tutma süresi (null: henüz bırakılmadı)
 * @returns {'enter'|'menu'|'defer'}
 */
export function rightClickAction(bits, st = {}) {
  const b = Number(bits) | 0;
  if (b & SCM.TIMED) { // süreye bağlı: hızlı tık = Enter, uzun basış = menü
    if (st.pressMs == null) return 'defer';
    return st.pressMs >= (st.duration ?? SHORTCUTMENUDURATION_DEFAULT) ? 'menu' : 'enter';
  }
  if (st.tool) {
    if (b & SCM.COMMAND) return 'menu';
    if ((b & SCM.COMMAND_OPTIONS) && st.options) return 'menu';
    return 'enter';
  }
  if (st.selection) return b & SCM.EDIT ? 'menu' : 'enter';
  return b & SCM.DEFAULT ? 'menu' : 'enter';
}
