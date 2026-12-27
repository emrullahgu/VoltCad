// Ü1.5 — Dinamik giriş (DYN, F12) saf mantığı: alan modeli, girdi dönüşümü, imleç kilidi. DOM yok.
// Arayüz: src/ext/dyninput.js · Belge: docs/features/dynamic-input.md · Plan: docs/arastirma/2026-12-21-urunlesme-plani.md §8.1 Ü1.5
//
// AutoCAD kuralları:
//   - DYNMODE bitleri: 1 işaretçi girişi (X/Y alanları), 2 boyut girişi (uzunluk/açı alanları). Eksi değer F12 ile kapalı.
//   - İkinci ve sonraki noktada işaretçi girişi göreli çalışır (DYNPICOORDS=0): "10,5" = "@10,5", "10<30" = "@10<30".
//     "#10,5" mutlak, "@10,5" her zaman göreli, "*10,5" dünya (WCS) mutlak.
//   - Boyut girişinde sayı uzunluk alanına yazılır; Tab alanı kilitler ve açı alanına geçer. Kilitli alan kilit simgesi
//     gösterir ve imleç ona uyar (uzunluk kilidinde çember, açı kilidinde ışın üzerinde kalır).
//   - Açı alanı 0–180° gösterilir ve imlecin bulunduğu yarıda ölçülür: imleç tabanın altındayken 30 yazmak 330° verir.
//   - Yalnız uzunluk yazıp Enter: imleç yönünde doğrudan mesafe (izleme/polar yolu varsa yol boyunca).
//   - "<45" açı geçersiz kılma: sonraki nokta 45° ışınına kilitlenir (DYN kapalıyken de çalışır; editor.js).
import { packSpaces } from './coord.js';
import { unitsOf, isDecimal, isPlainAngle, convertInput, parseLength, parseAngle, formatLength, formatDirection, formatAngle, toUserAngle } from '../units.js';

const D2R = Math.PI / 180;
const STD_UNITS = unitsOf(null);

export const DYN_BITS = Object.freeze({ POINTER: 1, DIM: 2 });

/** Sayı alanı girdisi: yalnız nokta ondalık ayırıcı (virgül koordinat ayırıcıdır — AutoCAD) */
const NUM = /^[+-]?(\d+\.?\d*|\.\d+)$/;
export const isNum = (s) => NUM.test(String(s ?? '').trim());

/** Sayıyı komut satırı girdisine yazar (nokta ondalık, gereksiz sıfırsız) */
export const numText = (v) => String(+(+v).toFixed(8));

/**
 * DYN bayrakları.
 * @param {{dyn?: boolean, dynBits?: number}} ed
 * @param {(name: string) => any} [get] sistem değişkeni okuyucu (SYSVARS.get)
 */
export function dynFlags(ed, get = () => undefined) {
  const on = !!ed?.dyn;
  const bits = on ? (ed.dynBits || 3) : 0;
  const v = (n, d) => { const x = get(n); return x == null ? d : Number(x); };
  return {
    on, bits,
    pointer: !!(bits & DYN_BITS.POINTER), dim: !!(bits & DYN_BITS.DIM),
    prompt: v('DYNPROMPT', 1) !== 0, picoords: v('DYNPICOORDS', 0), piformat: v('DYNPIFORMAT', 0),
  };
}

/**
 * İkinci noktada DYN uzunluk/açı alanları gösteriliyor mu (boyut girişi ya da kutupsal işaretçi girişi)? Doğruysa
 * eski tuval uzunluk/açı etiketi (editor.js lenLabel) aynı bilgiyi ikinci kez yazmasın.
 */
export const dynShowsLenAng = (f) => !!f?.on && (f.dim || (f.pointer && !f.piformat));

/** Kutupsal alan türleri: 'polar' boyut girişi (tuvalde ölçü çizgisi ve yay), 'ppolar' işaretçi girişi (imleç kutusunda) */
export const isPolarKind = (k) => k === 'polar' || k === 'ppolar';

/**
 * İstemin alan türü.
 *   'xy'     X ve Y (mutlak, UCS)            — işaretçi girişi, ilk nokta (ya da DYNPICOORDS=1, kartezyen)
 *   'rxy'    X ve Y farkı (göreli, UCS)      — boyut girişi kapalı, DYNPIFORMAT=1
 *   'polar'  uzunluk ve açı (tabana göre)    — boyut girişi (tuvalde ölçü çizgisi ve açı yayıyla)
 *   'ppolar' uzunluk < açı (tabana göre)     — yalnız işaretçi girişi, DYNPIFORMAT=0 (imleç kutusunda, ölçü çizgisiz)
 *   'single' tek alan (yazılan metin)        — mesafe/açı/sayı/seçenek istemleri
 *   null     DYN kapalı
 * @param {ReturnType<typeof dynFlags>} f
 * @param {{pointPrompt: boolean, hasBase: boolean}} st
 */
export function fieldKind(f, { pointPrompt, hasBase }) {
  if (!f?.on) return null;
  if (!pointPrompt) return 'single';
  if (!hasBase) return f.pointer ? 'xy' : 'single';
  if (f.dim) return 'polar';
  if (f.pointer) return f.piformat ? (f.picoords ? 'xy' : 'rxy') : 'ppolar';
  return 'single';
}

/**
 * Yazılan nokta girdisini editörün okuyacağı biçime çevirir (yalnız etkileşimli giriş; betik/LISP girdisi mutlak kalır).
 * @param {string} str
 * @param {{hasBase: boolean, relative: boolean}} o relative: DYN işaretçi girişi açık ve DYNPICOORDS=0
 */
export function pointInputText(str, { hasBase = false, relative = false, units = STD_UNITS } = {}) {
  const s = packSpaces(str); // 6 1/2 → 6-1/2 (61/2 değil)
  if (s == null) return String(str).trim(); // "1 2" sayı değildir: istem geri çevirir
  if (!hasBase || !relative || /^[#@*]/.test(s)) return s;
  const c = convertInput(s, units) ?? s; // 1'6",2' · 10<45d30' (UNITS)
  if (/^-?[\d.]+[,;]-?[\d.]+([,;]-?[\d.]+)?$/.test(c) || /^-?[\d.]+<-?[\d.]+$/.test(c)) return '@' + s;
  return s;
}

/** "<45" açı geçersiz kılma → derece; değilse null. Ondalık virgül de olur ("<22,5"). */
export function parseAngleOverride(str) {
  const m = String(str ?? '').trim().match(/^<\s*([+-]?(?:\d+(?:[.,]\d*)?|[.,]\d+))$/);
  return m ? +m[1].replace(',', '.') : null;
}

/** Görünen açı (0–180°): imleç yönünün X ekseniyle yaptığı açı, imlecin bulunduğu yarıda (UCS, derece) */
export function displayAngle(du) {
  const a = Math.atan2(du[1], du[0]) / D2R;
  return Math.abs(a) < 1e-9 ? 0 : Math.abs(a);
}

/**
 * Açı alanına yazılan değer → mutlak açı (UCS, derece). 0–180 arası değer imlecin bulunduğu yarıda ölçülür
 * (imleç alttaysa 30 → -30 = 330°). Eksi ya da 180'den büyük değer olduğu gibi alınır.
 */
export function sideAngle(typed, du) {
  const a = +typed;
  if (a < 0 || a > 180) return a;
  return du && du[1] < -1e-12 ? -a : a;
}

/**
 * İmleç kilidi: kilitli alan(lar)a uyan nokta (dünya). lock alanları:
 *   a: açı (dünya, radyan) — tabandan ışın; len: uzunluk; x / y: UCS koordinatı (rel: tabana göre fark)
 * @param {{a?: number, len?: number, x?: number, y?: number, rel?: boolean}} lock
 * @param {number[]|null} base dünya (mutlak X/Y kilidinde gerekmez)
 * @param {number[]} p imleç (dünya)
 * @param {{toU?: Function, toW?: Function}} [cv] UCS dönüşümleri
 */
export function lockPoint(lock, base, p, { toU = (v) => v, toW = (v) => v } = {}) {
  if (!lock) return p;
  if (lock.x != null || lock.y != null) {
    if (lock.rel && !base) return p;
    const u = toU([p[0], p[1]]), b = lock.rel ? toU([base[0], base[1]]) : [0, 0];
    if (lock.x != null) u[0] = b[0] + lock.x;
    if (lock.y != null) u[1] = b[1] + lock.y;
    return toW(u);
  }
  if (!base) return p;
  const dx = p[0] - base[0], dy = p[1] - base[1];
  if (lock.a != null) {
    const ux = Math.cos(lock.a), uy = Math.sin(lock.a);
    const d = lock.len != null ? lock.len : Math.max(0, dx * ux + dy * uy);
    return [base[0] + d * ux, base[1] + d * uy];
  }
  if (lock.len != null) {
    const L = Math.hypot(dx, dy);
    const [ux, uy] = L > 1e-12 ? [dx / L, dy / L] : [1, 0];
    return [base[0] + lock.len * ux, base[1] + lock.len * uy];
  }
  return p;
}

/**
 * Bir istemin dinamik giriş alanları. Etkin alanın metni komut satırındaki metindir (buffer); öteki alanlar
 * kilitliyse kendi değerini, değilse imleçten ölçülen canlı değeri gösterir.
 */
export class DynFields {
  /** @param {'xy'|'rxy'|'polar'|'ppolar'|'single'} kind */
  constructor(kind, units = STD_UNITS) {
    this.kind = kind;
    this.u = units;
    this.n = kind === 'single' ? 1 : 2;
    this.f = Array.from({ length: this.n }, () => ({ text: '', val: null, locked: false, abs: null }));
    this.active = 0;
  }

  isAngle(i) { return isPolarKind(this.kind) && i === 1; }
  /** ANGBASE/ANGDIR/kerterizde açı alanı 0–180° iç açı değil yöndür */
  get dirMode() { return !!(this.u.angbase || this.u.angdir || this.u.aunits === 4); }
  /** i. alana yazılan metnin değeri (uzunluk birimi / derece); sayı değilse null */
  num(i, s) {
    s = String(s ?? '').trim();
    if (!s || /[,;<@#*]/.test(s)) return null;
    if (this.isAngle(i)) {
      if (isPlainAngle(this.u) && isNum(s)) return +s;
      const v = parseAngle(s, this.u, this.dirMode ? 'dir' : 'size');
      return Number.isFinite(v) && !/^[a-z]+$/i.test(s) ? v : null;
    }
    if (isNum(s)) return +s;
    if (isDecimal(this.u) || !/\d/.test(s)) return null;
    const v = parseLength(s, this.u);
    return Number.isFinite(v) ? v : null;
  }
  /** Canlı değerin metni; ondalık/derecede null (çağıran fmtNum + ° yazar) */
  liveText(i, v, ctx) {
    if (this.isAngle(i)) {
      if (isPlainAngle(this.u)) return null;
      if (!this.dirMode) return formatAngle(v, this.u);
      const d = this.delta(ctx) || [1, 0];
      return formatDirection(Math.atan2(d[1], d[0]) / D2R, this.u);
    }
    return isDecimal(this.u) ? null : formatLength(v, this.u);
  }
  absAngle(v, du) { return this.dirMode ? v : sideAngle(v, du); }

  get anyLocked() { return this.f.some((x) => x.locked); }

  /**
   * Canlı değerler (imleçten). ctx: {base (dünya|null), cursor (dünya), toU}
   * @returns {number[]} xy: [X, Y]; rxy: [dX, dY]; polar: [uzunluk, görünen açı]; single: []
   */
  live(ctx) {
    const toU = ctx.toU || ((v) => v);
    const cu = toU([ctx.cursor[0], ctx.cursor[1]]);
    if (this.kind === 'xy') return cu;
    if (!ctx.base) return [];
    const bu = toU([ctx.base[0], ctx.base[1]]), du = [cu[0] - bu[0], cu[1] - bu[1]];
    if (this.kind === 'rxy') return du;
    if (isPolarKind(this.kind)) return [Math.hypot(du[0], du[1]), displayAngle(du)];
    return [];
  }

  /**
   * Tab (geri: Shift+Tab): etkin alandaki sayı kilitlenir, sıradaki alana geçilir. Dönüş: komut satırının yeni metni
   * (geçilen alan kilitliyse onun değeri, değilse boş) ya da null (sayı olmayan girdi: Tab işlenmez).
   */
  tab(buffer, ctx = null, back = false) {
    if (this.n < 2) return null;
    const b = String(buffer ?? '').trim();
    const f = this.f[this.active];
    if (b) {
      const v = this.num(this.active, b);
      if (v == null) return null;
      f.text = b; f.val = v; f.locked = true;
      if (this.isAngle(this.active)) f.abs = this.absAngle(v, ctx ? this.delta(ctx) : null);
    } else if (f.locked) { f.locked = false; f.text = ''; f.val = null; f.abs = null; } // boşaltılmış kilitli alan çözülür
    this.active = (this.active + (back ? this.n - 1 : 1)) % this.n;
    const g = this.f[this.active];
    return g.locked ? g.text : '';
  }

  /** Virgül (xy/rxy): ilk alanda sayı yazılmışsa Y alanına geçer (AutoCAD). Dönüş tab() gibi; geçmezse null. */
  comma(buffer, ctx = null) {
    if ((this.kind !== 'xy' && this.kind !== 'rxy') || this.active !== 0 || this.num(0, buffer) == null) return null;
    return this.tab(buffer, ctx);
  }

  /** Tabandan imlece fark (UCS) */
  delta(ctx) {
    if (!ctx?.base) return null;
    const toU = ctx.toU || ((v) => v);
    const cu = toU([ctx.cursor[0], ctx.cursor[1]]), bu = toU([ctx.base[0], ctx.base[1]]);
    return [cu[0] - bu[0], cu[1] - bu[1]];
  }

  /** Alan değerleri: etkin alanda yazılan sayı, öteki alanlarda kilitli değer; yoksa null */
  values(buffer) {
    const b = String(buffer ?? '').trim();
    return this.f.map((x, i) => (i === this.active ? this.num(i, b) : x.locked ? x.val : null));
  }

  /**
   * İmleç kilidi (editor.inputLock alanları). ua: UCS açısı (radyan).
   * @returns {{a?: number, len?: number, x?: number, y?: number, rel?: boolean}|null}
   */
  lock(ua = 0) {
    const L = (i) => (this.f[i].locked && i !== this.active ? this.f[i].val : null);
    const lk = {};
    if (isPolarKind(this.kind)) {
      if (L(0) != null) lk.len = L(0);
      if (this.f[1].locked && this.active !== 1) lk.a = this.f[1].abs * D2R + ua;
    } else if (this.kind === 'xy' || this.kind === 'rxy') {
      if (L(0) != null) lk.x = L(0);
      if (L(1) != null) lk.y = L(1);
      if (this.kind === 'rxy') lk.rel = true;
    }
    return Object.keys(lk).filter((k) => k !== 'rel').length ? lk : null;
  }

  /**
   * Enter/Boşluk: alanlardan komut satırı girdisi.
   * ctx: {base, cursor, toU, hasBase, relative}
   * @returns {{enter: true}|{text: string}} enter: boş girdi (varsayılanı kabul / bitir); text: editöre gidecek metin
   */
  compose(buffer, ctx) {
    const b = String(buffer ?? '').trim();
    // X kilitli, Y alanında "5,3" (3B): X önüne eklenir
    if ((this.kind === 'xy' || this.kind === 'rxy') && this.active === 1 && this.f[0].locked && /^-?[\d.]+[,;]-?[\d.]+$/.test(convertInput(b, this.u) ?? b)) {
      return { text: `${this.kind === 'rxy' ? '@' : ctx?.hasBase ? '#' : ''}${isNum(this.f[0].text) ? this.f[0].text : numText(this.f[0].val)},${b}` };
    }
    if (this.kind === 'single' && b) return { text: b };
    if (b && this.num(this.active, b) == null) return { text: pointInputText(b, ctx) }; // koordinat, seçenek, komut…
    if (this.kind === 'single') return { enter: true };
    const v = this.values(b);
    if (v.every((x) => x == null)) return { enter: true };
    if (isPolarKind(this.kind)) {
      const [len, ang] = v;
      if (ang == null) return { text: numText(len) }; // doğrudan mesafe: imleç yönünde (izleme/polar/açı kilidi yolu boyunca)
      const du = this.delta(ctx) || [1, 0];
      const abs = this.active === 1 || this.f[1].abs == null ? this.absAngle(ang, du) : this.f[1].abs;
      const a = abs * D2R;
      const L = len != null ? len : Math.max(0, du[0] * Math.cos(a) + du[1] * Math.sin(a));
      return { text: `@${numText(L)}<${isPlainAngle(this.u) ? numText(abs) : `${numText(toUserAngle(abs, this.u))}d`}` }; // kullanıcının ölçtüğü derece: geçmiş ve makro kaydı yeniden aynı okunur
    }
    // Yalnız X alanında sayı, hiçbir alan kilitli değil: canlı Y eklenmez, metin olduğu gibi gider. Eski (spec'siz)
    // araçların sayı istemleri (ÇOKGEN kenar sayısı, BÖL parça sayısı, SEMBOL açısı) ve doğrudan mesafe bunu okur;
    // "5" → "5,<imleç Y>" olmamalı. Nokta isteyen yerde editör parsePoint ile doğrudan mesafe olarak yorumlar.
    if (this.active === 0 && !this.anyLocked) return { text: b };
    const lv = this.live(ctx);
    const x = v[0] ?? lv[0], y = v[1] ?? lv[1];
    if (this.kind === 'rxy') return { text: `@${numText(x)},${numText(y)}` };
    return { text: `${ctx?.hasBase ? '#' : ''}${numText(x)},${numText(y)}` };
  }
}
