// Platform algılama ve platforma göre giriş davranışı — saf mantık, DOM yok (düğümde test edilir).
//
//  • Algılama tek yerde: navigator.userAgentData?.platform || navigator.platform || userAgent; düğümde process.platform.
//    Testler setPlatform('mac' | 'win' | 'linux') ile geçersiz kılar (setPlatform(null) → gerçek algılama).
//  • Kısayol değiştiricisi: Windows/Linux'ta Ctrl, macOS'ta Cmd (⌘). macOS'ta Ctrl de çalışmaya devam eder (çakışmayan
//    yerlerde); ancak macOS'ta Ctrl+tık sağ tıktır (contextmenu) — Ctrl+tık seçim mantığını tetiklememelidir.
//  • Etiketler: "Ctrl+Shift+S" macOS'ta "⇧⌘S" olarak gösterilir (Apple sırası: ⌃ ⌥ ⇧ ⌘).
//  • Fare tekerleği: macOS izleme yüzeyi kıstırma hareketini ctrlKey=true + küçük deltaY (deltaMode 0) olarak yollar;
//    iki parmak kaydırma deltaX/deltaY piksel olarak gelir. classifyWheel kıstırmayı yakınlaştırmaya, yatay bileşenli
//    iki parmak hareketini kaydırmaya çevirir; fare tekerleği her platformda eskisi gibi yakınlaştırır.

let override = null;

/** navigator benzeri nesneden platform: 'mac' | 'ios' | 'win' | 'linux' | 'android' | 'other' */
export function detectPlatform(nav = globalThis.navigator, proc = globalThis.process) {
  const p = String(nav?.userAgentData?.platform || nav?.platform || '').toLowerCase();
  const ua = String(nav?.userAgent || '').toLowerCase();
  const s = p || ua;
  if (s) {
    if (/iphone|ipad|ipod/.test(s)) return 'ios';
    // iPadOS 13+ masaüstü kipinde "MacIntel" bildirir; dokunmatik nokta sayısıyla ayırt edilir
    if (/mac/.test(s)) return nav?.maxTouchPoints > 1 ? 'ios' : 'mac';
    if (/win/.test(s)) return 'win';
    if (/android/.test(s) || /android/.test(ua)) return 'android';
    if (/linux|x11|cros|chrome os|freebsd|openbsd/.test(s)) return 'linux';
  }
  const np = proc?.platform;
  if (np === 'darwin') return 'mac';
  if (np === 'win32') return 'win';
  if (np === 'linux' || np === 'freebsd' || np === 'openbsd') return 'linux';
  if (np === 'android') return 'android';
  return 'other';
}

/** Test / tanılama için platformu sabitler; null → gerçek algılama */
export function setPlatform(p) { override = p == null ? null : String(p); }

/** Geçerli platform (geçersiz kılma varsa o) */
export function platform() { return override || detectPlatform(); }

/** macOS (ve iPadOS/iOS: aynı klavye kuralları) */
export function isMac(p = platform()) { return p === 'mac' || p === 'ios'; }
export function isWindows(p = platform()) { return p === 'win'; }
export function isLinux(p = platform()) { return p === 'linux'; }

/**
 * Uygulama kısayolu değiştiricisi basılı mı? Windows/Linux: Ctrl (Windows tuşu = Meta sayılmaz).
 * macOS: Cmd; Ctrl da kabul edilir (Ctrl+Z gibi tuş kısayolları macOS'ta çakışmaz).
 */
export function isMod(e, mac = isMac()) {
  if (!e) return false;
  return !!(e.ctrlKey || (mac && e.metaKey));
}

/**
 * Fare tıklamasında "seçime ekle" değiştiricisi (Ctrl+tık / ⌘+tık). macOS'ta Ctrl+tık sağ tık olduğundan yalnız Cmd sayılır.
 */
export function isModClick(e, mac = isMac()) {
  if (!e) return false;
  return mac ? !!e.metaKey : !!e.ctrlKey;
}

/** macOS'ta Ctrl + sol tık: işletim sistemi bunu sağ tık (contextmenu) olarak ele alır */
export function isMacCtrlClick(e, mac = isMac()) {
  return !!(mac && e && e.ctrlKey && !e.metaKey && (e.button === 0 || e.button == null) && e.pointerType !== 'touch' && e.pointerType !== 'pen');
}

/** İkincil (sağ) tık mı? Gerçek sağ tuş ya da macOS'ta Ctrl+tık */
export function isSecondaryClick(e, mac = isMac()) {
  if (!e) return false;
  return e.button === 2 || isMacCtrlClick(e, mac);
}

/**
 * Yakalama (OSNAP) menüsü tıklaması: Shift + sağ tık ya da Ctrl + sağ tık (AutoCAD). macOS'ta Ctrl + sol tık zaten sağ tık
 * olduğundan Ctrl'yi değiştirici saymaz (düz sağ tık = Enter); orada Shift + sağ tık / Shift + Ctrl + tık kullanılır.
 */
export function isSnapMenuClick(e, mac = isMac()) {
  if (!isSecondaryClick(e, mac)) return false;
  return !!(e.shiftKey || (e.ctrlKey && e.button === 2));
}

/**
 * Yinele kısayolu mu? Ctrl+Y (her yerde), Ctrl+Shift+Z (her yerde; macOS'ta ⌘⇧Z standarttır), macOS'ta ⌘Y.
 * Geri al: Ctrl/⌘+Z (Shift'siz).
 */
export function undoRedoOf(e, mac = isMac()) {
  if (!isMod(e, mac) || e.altKey) return null;
  const k = String(e.key || '').toLowerCase();
  if (k === 'z') return e.shiftKey ? 'redo' : 'undo';
  if (k === 'y') return 'redo';
  return null;
}

// ---------------------------------------------------------------- kısayol etiketleri

const MAC_MOD = { Ctrl: '⌘', Cmd: '⌘', Meta: '⌘', Alt: '⌥', Option: '⌥', Shift: '⇧', Control: '⌃' };
const MAC_ORDER = ['⌃', '⌥', '⇧', '⌘'];
const MAC_KEY = { Enter: '↩', Return: '↩', Backspace: '⌫', Del: '⌦', Delete: '⌦', Esc: '⎋', Escape: '⎋', Tab: '⇥', Up: '↑', Down: '↓', Left: '←', Right: '→', PgUp: '⇞', PgDn: '⇟', Home: '↖', End: '↘', Plus: '+' };

/**
 * "Ctrl+Shift+S" → macOS: "⇧⌘S", diğerleri: değişmeden. Tanınmayan biçim olduğu gibi döner.
 * Tık/sürükle gibi sözcük tuşlar (ör. "Ctrl+tık") macOS'ta "⌘+tık" olur.
 */
export function shortcutLabel(combo, mac = isMac()) {
  const s = String(combo ?? '');
  if (!mac || !s) return s;
  const parts = s.split('+');
  if (parts.length < 2) return s;
  let key = parts.pop();
  if (key === '' && parts.at(-1) === '') { parts.pop(); key = '+'; } // "Ctrl++"
  const mods = [];
  for (const p of parts) { const m = MAC_MOD[p.trim()]; if (!m) return s; if (!mods.includes(m)) mods.push(m); }
  mods.sort((a, b) => MAC_ORDER.indexOf(a) - MAC_ORDER.indexOf(b));
  if (/^\p{Ll}{2,}/u.test(key)) return `${mods.join('')}+${key}`; // "tık", "sürükle" gibi sözcük
  return mods.join('') + (MAC_KEY[key] || key);
}

// Metin içindeki kısayollar: en az bir Ctrl/Alt içeren "Değiştirici+...+Tuş" dizileri
const COMBO_RE = /(?<![\p{L}\p{N}])((?:(?:Ctrl|Alt|Shift)\+)+)(F(?:1[0-9]|2[0-4]|[1-9])|Enter|Esc|Del|Delete|Tab|Space|Backspace|Up|Down|Left|Right|PgUp|PgDn|Home|End|Ins|Plus|tık\p{L}*|sürükle\p{L}*|[A-Za-z0-9])(?![\p{L}\p{N}])(?:\/[A-Z0-9](?![\p{L}\p{N}]))*/gu;

/** Serbest metindeki "Ctrl+Z", "Ctrl+Shift+S", "Ctrl+tık" vb. kısayolları macOS biçimine çevirir; diğer platformda aynen */
export function localizeShortcuts(text, mac = isMac()) {
  const s = String(text ?? '');
  if (!mac || !/(?:Ctrl|Alt)\+/.test(s)) return s;
  return s.replace(COMBO_RE, (m, mods) => {
    if (!/Ctrl|Alt/.test(mods)) return m;
    // "Ctrl+Z/Y" → "⌘Z/Y" (eğik çizgiden sonraki tek tuşlar aynı değiştiricileri paylaşır)
    const [first, ...rest] = m.split('/');
    const lab = shortcutLabel(first, true);
    return rest.length ? [lab, ...rest].join('/') : lab;
  });
}

// ---------------------------------------------------------------- fare tekerleği / izleme yüzeyi

/** Tekerlek olayının deltaY'sini piksele çevirir (deltaMode 1 = satır, 2 = sayfa) */
export function wheelPixels(e, pageH = 800) {
  const k = e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? pageH : 1;
  return { dx: (Number(e.deltaX) || 0) * k, dy: (Number(e.deltaY) || 0) * k };
}

/**
 * Tekerlek olayını sınıflandırır → { kind: 'zoom', f } | { kind: 'pan', dx, dy }
 *  • Kıstırma (izleme yüzeyi; tarayıcı ctrlKey=true + küçük piksel deltası yollar) → daha güçlü katsayıyla yakınlaştırma.
 *    Yalnız kıstırmayı fareden ayırabildiğimiz yerde uygulanır:
 *      – macOS: Ctrl + deltaMode 0 + |dy| < 50 (macOS'ta Ctrl+tekerlek pratikte kıstırmadır).
 *      – Windows: ayrıca |dy| < 10 ve kesirli olmalı. Windows'ta fare çentiği 100/3 px'in katıdır ("1 satır" ayarında
 *        33,33 px) ve bu eşiğin altına düşmez; hassas dokunmatik yüzey kıstırması küçük kesirli değerler yollar.
 *      – Linux/diğer: yüksek çözünürlüklü tekerlekler (libinput hi-res, Logitech MX) küçük kesirli değerler yollar ve
 *        kıstırmadan ayırt edilemez → eski katsayı (Ctrl+tekerlek eskisi gibi).
 *  • macOS'ta Ctrl'siz, deltaMode 0 ve yatay bileşeni olan olay → iki parmak kaydırma → görünümü kaydır. Oturum (prev)
 *    sürerken aynı tür korunur ki tek bir hareket yakınlaştırma ile kaydırma arasında gidip gelmesin.
 *  • Diğer her şey (fare tekerleği; yalnız dikey iki parmak kaydırma; Windows/Linux varsayılanı): eski davranış —
 *    imleç çevresinde yakınlaştırma.
 * prev: { kind, t } önceki sınıflandırma; now: ms.
 */
export function classifyWheel(e, { mac = isMac(), win = !mac && isWindows(), prev = null, now = 0 } = {}) {
  const { dx, dy } = wheelPixels(e);
  const pixel = (e.deltaMode | 0) === 0;
  if (e.ctrlKey && pixel && looksLikePinch(dy, { mac, win })) return { kind: 'zoom', f: Math.exp(-dy * 0.01), pinch: true };
  if (mac && !e.ctrlKey && pixel) {
    const recent = prev && now - prev.t < 180;
    if (recent && prev.kind === 'pan') return { kind: 'pan', dx: -dx, dy: -dy };
    if (!(recent && prev.kind === 'zoom') && looksLikeTrackpad(e)) return { kind: 'pan', dx: -dx, dy: -dy };
  }
  return { kind: 'zoom', f: Math.exp(-dy * 0.0015) };
}

/** Ctrl + piksel kipi tekerlek olayının dy'si kıstırma gibi mi (platforma göre; bkz. classifyWheel) */
export function looksLikePinch(dy, { mac = isMac(), win = !mac && isWindows() } = {}) {
  const a = Math.abs(dy);
  if (mac) return a < 50;
  if (win) return a < 10 && !Number.isInteger(dy);
  return false;
}

/**
 * İzleme yüzeyi tahmini (tarayıcılar kaynağı bildirmez): yalnız yatay bileşen (deltaX ≠ 0) kanıt sayılır.
 * Kesirli deltaY ya da Chromium'un wheelDeltaY === -3 × deltaY ilişkisi kanıt DEĞİLDİR: macOS Chromium'da hassas olmayan
 * (fare) tekerlek olayı deltaY = çentik × 40, wheelDeltaY = çentik × 120 taşır ve macOS tekerleği hızlandırdığı için
 * çentik kesirlidir (ör. 0,1000061 çentik → deltaY 4,0002, wheelDeltaY −12,0007). Bunları kaydırma saymak sıradan
 * farenin yakınlaştırmasını bozardı. Yalnız dikey iki parmak kaydırma bu yüzden eski davranışla yakınlaştırır.
 */
export function looksLikeTrackpad(e) {
  if ((e.deltaMode | 0) !== 0) return false;
  return (Number(e.deltaX) || 0) !== 0;
}
