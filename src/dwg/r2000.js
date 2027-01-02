// Deneysel DWG R2000 (AC1015) yazıcı — saf JavaScript yedek arka uç.
// Girdi: DXF metni (VoltCAD DXF 2004 çıktısı). Çıktı: R2000 DWG baytları + dönüşüm raporu.
// Düzen (ODA Open Design Specification v5.4.1 §3 "R13–R15 file format"):
//   dosya başlığı (bölüm konumlayıcıları + CRC + nöbetçi) → başlık değişkenleri → sınıflar → nesneler → nesne haritası → ölçü birimi.
// Desteklenen varlıklar ve bilinen kayıplar docs/features/dwgwrite.md içindedir. Saf modül (DOM yok).
import { BitWriter, crc16, modularShort, modularChar, modularCharU, encodeTv } from './bits.js';
import { writeHeaderVars, HEADER_R2000 } from './r2000header.js';
import { Enc, SPECS, T, CLASS_DEFS, DIMSTYLE_FIELDS, entityCommon, entityHandles, objectCommon } from './r2000spec.js';
import { DEFAULT_STYLE_FONT } from '../textltype.js';
import { scanDxf, hdrVal, hdrPt, Rec } from './dxfscan.js';
import { N_, interpolate } from '../i18n.js';

/**
 * Değişkenli DWG yazma iletileri. Yazıcı ve öz denetim worker'da çalışır (katalog yok): ileti Türkçe şablondan
 * doldurularak DÜZ DİZGİ olarak taşınır (rapor yapısı değişmez); gösterimde ana iş parçacığı trDwgMsg() ile şablonu
 * geri tanıyıp parametreleriyle çevirir. Yeni değişkenli ileti eklerken şablonu buraya da yazın.
 */
export const DWG_MSG_TEMPLATES = [
  N_('{type} tablo kayıtları R2000 biçiminde henüz yazılamıyor (atlandı)'),
  N_('{type} nesneleri R2000\'e yazılmadı (sözlük girdileri kaldırıldı)'),
  N_('XDATA uygulaması APPID tablosunda yok: {app} (atlandı)'),
  N_('{type} nesneleri R2000 biçiminde yazılamıyor (atlandı)'),
  N_('LibreDWG çöktü ({err})'),
  N_('LibreDWG yazma hatası (kod {code}: {names})'),
  N_('LibreDWG DWG dosyası üretmedi (kod {code})'),
  N_('LibreDWG sabit nesne kimliği (handle) çakışması için yeniden numaralandı: {list}'),
  N_('R2000\'de karşılığı olmayan nesneler çıkarıldı: {list}'),
  N_('{n} yay uzunluğu ölçüsü blok eklemesi olarak yazıldı'),
  N_('{n} dizili ekleme MINSERT olarak işaretlendi'),
  N_('{n} eğride (kontrol + uydurma noktalı) uydurma noktaları atıldı'),
  N_('{n} MTEXT\'e varsayılan satır aralığı (73=1, 44=1,0) eklendi'),
  N_('Tabloda olmayan katmanlar eklendi: {list}'),
  N_('$DIMSTYLE düzeltildi: {value}'),
  N_('LibreDWG yazma uyarı kodu {code} ({names}; kritik değil)'),
  N_('LibreDWG bileşeni yazamadı ({err}); yerleşik kayıt modülüne geçildi'),
  N_('Yazılan DWG LibreDWG ile yeniden okunamadı (hata kodu {code})'),
  N_('LibreDWG okuma uyarı kodu {code} (kritik değil)'),
  N_('Okunan sürüm beklenmedik: {version}'),
  N_('R2000 karşılığı belirsiz türlerde sayı farkı: {list}'),
  N_('Nesne sayısı farkı: {list}'),
  N_('Eksik katman: {list}'),
  N_('Eksik blok: {list}'),
  N_('Nesne kimliğinin (handle) türü uyuşmuyor: {list}'),
  N_('Kayıp nesne kimliği (handle): {n} ({list})'),
  N_('{n} nesne kimliği (handle) çakışma nedeniyle yeniden numaralandı'),
  N_('R2000\'e yazılamayan nesneler atlandı: {list}'),
  N_('{n} polyline\'ın kapalılık ya da çizgi tipi sürekliliği farklı okundu: {list}'),
  N_('{n} blok eklemesinin yeri, ölçeği ya da açısı farklı okundu: {list}'),
  N_('Çizimdeki bu nesneler DWG\'ye yazılamadı, dosyada yok: {list}'),
  N_('DWG\'ye yazılamayan çizim verisi: {list}'),
  N_('{n} nesne ya da katmanın gerçek rengi R2000\'de yok; en yakın renk indeksi yazıldı'), // r2000loss.js
  N_('{n} nesnenin saydamlığı R2000\'de yok; yazılmadı'), // r2000loss.js
  N_('{n} katmanın saydamlığı R2000\'de yok; yazılmadı'), // r2000loss.js
  N_('{n} bölge (REGION) kapalı polyline olarak yazıldı'), // r2000loss.js
  N_('{n} MTEXT\'in arka planı R2000\'de yok; yazılmadı'), // r2000loss.js
  N_('{n} 3DFACE\'in gizli kenar bilgisi yazılamadı (bütün kenarlar görünür)'), // r2000loss.js
];

/** Şablonu doldur (worker'da da güvenli: çeviri yok, yalnız yer tutucu doldurma) */
export const dwgMsg = (tpl, params) => interpolate(tpl, params);

let msgRes = null;
/**
 * Worker'dan gelen düz DWG iletisini çevir: önce birebir (N_ ile işaretli statik iletiler), sonra DWG_MSG_TEMPLATES
 * şablonlarından biriyle eşleşirse parametreleri ayıklayıp çevirir; tanınmazsa olduğu gibi döner.
 * @param {string} s
 * @param {(msg: string, params?: object) => string} tr  çeviri işlevi (ör. t)
 */
export function trDwgMsg(s, tr) {
  const str = String(s ?? '');
  const direct = tr(str);
  if (direct !== str) return direct;
  if (!msgRes) {
    msgRes = DWG_MSG_TEMPLATES.map((tpl) => {
      const names = [];
      const src = tpl.split(/(\{\w+\})/).map((part) => {
        const m = /^\{(\w+)\}$/.exec(part);
        if (m) { names.push(m[1]); return '([\\s\\S]*?)'; }
        return part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      }).join('');
      return { tpl, names, re: new RegExp('^' + src + '$') };
    });
  }
  for (const { tpl, names, re } of msgRes) {
    const m = re.exec(str);
    if (!m) continue;
    const params = {};
    names.forEach((n, i) => { params[n] = m[i + 1]; });
    return tr(tpl, params);
  }
  return str;
}

const D2R = Math.PI / 180;
export const SENTINELS = {
  FILE_HEADER_END: [0x95, 0xA0, 0x4E, 0x28, 0x99, 0x82, 0x1A, 0xE5, 0x5E, 0x41, 0xE0, 0x5F, 0x9D, 0x3A, 0x4D, 0x00],
  HEADER_BEGIN: [0xCF, 0x7B, 0x1F, 0x23, 0xFD, 0xDE, 0x38, 0xA9, 0x5F, 0x7C, 0x68, 0xB8, 0x4E, 0x6D, 0x33, 0x5F],
  HEADER_END: [0x30, 0x84, 0xE0, 0xDC, 0x02, 0x21, 0xC7, 0x56, 0xA0, 0x83, 0x97, 0x47, 0xB1, 0x92, 0xCC, 0xA0],
  CLASSES_BEGIN: [0x8D, 0xA1, 0xC4, 0xB8, 0xC4, 0xA9, 0xF8, 0xC5, 0xC0, 0xDC, 0xF4, 0x5F, 0xE7, 0xCF, 0xB6, 0x8A],
  CLASSES_END: [0x72, 0x5E, 0x3B, 0x47, 0x3B, 0x56, 0x07, 0x3A, 0x3F, 0x23, 0x0B, 0xA0, 0x18, 0x30, 0x49, 0x75],
};
/** Bölüm konumlayıcı sayısına göre dosya başlığı CRC'sinin XOR değeri (ODA §3.2.6) */
const LOCATOR_XOR = { 3: 0xA598, 4: 0x8101, 5: 0x3CC4, 6: 0x8461 };
/** DWG çizgi kalınlığı indeksleri (mm×100); 29 KATMANDAN, 30 BLOKTAN, 31 VARSAYILAN */
export const LW_DWG = [0, 5, 9, 13, 15, 18, 20, 25, 30, 35, 40, 50, 53, 60, 70, 80, 90, 100, 106, 120, 140, 158, 200, 211];
export function lwIndex(v) {
  v = Number(v);
  if (!Number.isFinite(v) || v === -1) return 29;
  if (v === -2) return 30;
  if (v === -3 || v < 0) return 31;
  let best = 0; for (let i = 1; i < LW_DWG.length; i++) if (Math.abs(LW_DWG[i] - v) < Math.abs(LW_DWG[best] - v)) best = i;
  return best;
}
/** Desteklenen DXF varlık türleri (diğerleri raporda "atlandı") */
export const SUPPORTED_ENTITIES = ['LINE', 'CIRCLE', 'ARC', 'POINT', 'ELLIPSE', 'SPLINE', 'LWPOLYLINE', 'POLYLINE', 'TEXT', 'MTEXT', 'ATTDEF', 'INSERT',
  'SOLID', 'TRACE', '3DFACE', 'HATCH', 'XLINE', 'RAY', 'LEADER', 'DIMENSION', 'ARC_DIMENSION', 'LARGE_RADIAL_DIMENSION', 'VIEWPORT', 'IMAGE', 'WIPEOUT'];
export const SUPPORTED_OBJECTS = ['DICTIONARY', 'ACDBDICTIONARYWDFLT', 'ACDBPLACEHOLDER', 'LAYOUT', 'DICTIONARYVAR', 'XRECORD', 'PLOTSETTINGS', 'SORTENTSTABLE',
  'IMAGEDEF', 'IMAGEDEF_REACTOR', 'RASTERVARIABLES', 'WIPEOUTVARIABLES']; // Ü2.4

const up = (s) => String(s ?? '').trim().toUpperCase();
const pt3 = (p) => ({ x: +p?.x || 0, y: +p?.y || 0, z: +p?.z || 0 });
const ZAXIS = { x: 0, y: 0, z: 1 };

/**
 * DXF metnini R2000 DWG'ye çevirir.
 * @returns {{bytes: Uint8Array, report: {written: Object, skipped: Object, notes: string[], handles: number, remapped: number}}}
 */
export function dxfToDwgR2000(dxfText, opts = {}) {
  const dxf = typeof dxfText === 'string' ? scanDxf(dxfText) : dxfText;
  const ctx = new Ctx(dxf, opts);
  ctx.build();
  const bytes = ctx.assemble();
  return { bytes, report: ctx.report() };
}

class Ctx {
  constructor(dxf, opts) {
    this.dxf = dxf; this.opts = opts;
    this.objs = []; // {key, typeNum?, handle, o}
    this.map = new Map(); // DXF tutamacı (büyük harf) → yeni tutamaç
    this.used = new Set();
    this.maxH = 0;
    this.skipped = {}; this.written = {}; this.notes = new Set(); this.remapped = 0;
    this.codepage = 30;
  }
  note(s) { this.notes.add(s); }
  skip(type, why) { this.skipped[type] = (this.skipped[type] || 0) + 1; if (why) this.note(why); }
  // ------------------------------------------------------------ tutamaçlar
  hexNum(hex) { if (hex == null) return 0; const s = String(hex).trim(); if (!/^[0-9A-Fa-f]{1,16}$/.test(s)) return 0; const n = parseInt(s, 16); return Number.isSafeInteger(n) ? n : 0; }
  reserveAll() {
    const visit = (r) => { if (!r) return; const n = this.hexNum(r.handle); if (n > this.maxH) this.maxH = n; for (const c of r.children || []) visit(c); visit(r.seqend); };
    for (const t of this.dxf.tables.values()) { visit(t.head); t.records.forEach(visit); }
    for (const b of this.dxf.blocks) { visit(b.block); visit(b.endblk); b.ents.forEach(visit); }
    this.dxf.entities.forEach(visit); this.dxf.objects.forEach(visit);
  }
  alloc() { let h = this.maxH + 1; while (this.used.has(h)) h++; this.maxH = h; this.used.add(h); return h; }
  /** DXF kaydının tutamacını sahiplen (yoksa/çakışırsa yeni) */
  claim(rec) {
    const hex = rec?.handle; const n = this.hexNum(hex);
    if (n > 0 && !this.used.has(n)) { this.used.add(n); this.map.set(up(hex), n); return n; }
    const h = this.alloc(); if (n > 0) { this.remapped++; this.note(N_('Çakışan nesne kimlikleri (handle) yeniden numaralandı')); }
    if (hex != null && !this.map.has(up(hex))) this.map.set(up(hex), h);
    return h;
  }
  ref(hex) { if (hex == null) return 0; return this.map.get(up(hex)) || 0; }
  add(key, handle, o) {
    const spec = SPECS[typeof key === 'string' && T[key] != null ? T[key] : key];
    if (!spec) throw new Error('Tanımsız DWG türü: ' + key);
    this.objs.push({ key, handle, o });
    const name = typeof key === 'number' ? (Object.keys(T).find((k) => T[k] === key) || String(key)) : key;
    this.written[name] = (this.written[name] || 0) + 1;
    return o;
  }

  // ------------------------------------------------------------ inşa
  build() {
    const { dxf } = this;
    this.reserveAll();
    this.cpFromHeader();
    // 1) denetim nesneleri + tablo kayıtları (tutamaç sahiplenme önce: başvurular bunlara çözülür)
    const TBL = [['BLOCK_RECORD', 'BLOCK_CONTROL'], ['LAYER', 'LAYER_CONTROL'], ['STYLE', 'STYLE_CONTROL'], ['LTYPE', 'LTYPE_CONTROL'],
      ['VIEW', 'VIEW_CONTROL'], ['UCS', 'UCS_CONTROL'], ['VPORT', 'VPORT_CONTROL'], ['APPID', 'APPID_CONTROL'], ['DIMSTYLE', 'DIMSTYLE_CONTROL']];
    this.ctl = {};
    for (const [tn, ck] of TBL) { const t = dxf.tables.get(tn); this.ctl[ck] = { handle: t ? this.claim(t.head) : this.alloc(), entries: [], rec: t }; }
    this.ctl.VX_CONTROL = { handle: this.alloc(), entries: [] };
    // kayıt tutamaçları
    this.layers = new Map(); this.ltypes = new Map(); this.styles = new Map(); this.appids = new Map(); this.brs = new Map();
    const recs = (tn) => dxf.tables.get(tn)?.records || [];
    for (const r of recs('LAYER')) if (r.type === 'LAYER' && !this.layers.has(up(r.s(2)))) this.layers.set(up(r.s(2)), { rec: r, h: this.claim(r) });
    for (const r of recs('LTYPE')) if (r.type === 'LTYPE' && !this.ltypes.has(up(r.s(2)))) this.ltypes.set(up(r.s(2)), { rec: r, h: this.claim(r) });
    for (const r of recs('STYLE')) if (r.type === 'STYLE' && !this.styles.has(up(r.s(2)))) this.styles.set(up(r.s(2) || ('_SHAPE' + this.styles.size)), { rec: r, h: this.claim(r) });
    for (const r of recs('APPID')) if (r.type === 'APPID' && !this.appids.has(up(r.s(2)))) this.appids.set(up(r.s(2)), { rec: r, h: this.claim(r) });
    for (const r of recs('BLOCK_RECORD')) if (r.type === 'BLOCK_RECORD' && !this.brs.has(up(r.s(2)))) this.brs.set(up(r.s(2)), { rec: r, h: this.claim(r) });
    this.dimstyles = new Map(); this.vports = [];
    for (const r of recs('DIMSTYLE')) if (r.type === 'DIMSTYLE' && !this.dimstyles.has(up(r.s(2)))) this.dimstyles.set(up(r.s(2)), { rec: r, h: this.claim(r) });
    for (const r of recs('VPORT')) if (r.type === 'VPORT') this.vports.push({ rec: r, h: this.claim(r) });
    for (const tn of ['VIEW', 'UCS']) for (const r of recs(tn)) { void r; this.skip(tn, dwgMsg(N_('{type} tablo kayıtları R2000 biçiminde henüz yazılamıyor (atlandı)'), { type: tn })); }
    // zorunlu kayıtlar
    const need = (m, name, mk) => { if (!m.has(name)) m.set(name, { rec: null, h: this.alloc(), mk }); };
    need(this.layers, '0'); need(this.ltypes, 'BYBLOCK'); need(this.ltypes, 'BYLAYER'); need(this.ltypes, 'CONTINUOUS'); need(this.styles, 'STANDARD');
    need(this.appids, 'ACAD'); need(this.brs, '*MODEL_SPACE'); need(this.brs, '*PAPER_SPACE'); need(this.dimstyles, 'STANDARD');
    // bloklar: BLOCKS bölümü ↔ BLOCK_RECORD
    this.blockDefs = new Map();
    for (const b of dxf.blocks) {
      const name = up(b.block.s(2));
      if (!name || this.blockDefs.has(name)) continue;
      if (!this.brs.has(name)) this.brs.set(name, { rec: null, h: this.alloc() });
      this.blockDefs.set(name, { def: b, blockH: this.claim(b.block), endH: b.endblk ? this.claim(b.endblk) : this.alloc() });
    }
    for (const [name] of this.brs) if (!this.blockDefs.has(name)) this.blockDefs.set(name, { def: null, blockH: this.alloc(), endH: this.alloc() });
    // varlık ve nesne tutamaçlarını sahiplen
    const claimEnt = (e) => { e._h = this.claim(e); for (const c of e.children || []) claimEnt(c); if (e.seqend) claimEnt(e.seqend); };
    for (const b of dxf.blocks) b.ents.forEach(claimEnt);
    dxf.entities.forEach(claimEnt);
    this.objRecs = [];
    for (const r of dxf.objects) {
      if (SUPPORTED_OBJECTS.includes(r.type)) { r._h = this.claim(r); this.objRecs.push(r); } else { this.skip(r.type, dwgMsg(N_('{type} nesneleri R2000\'e yazılmadı (sözlük girdileri kaldırıldı)'), { type: r.type })); }
    }
    // kök sözlük
    this.root = this.objRecs.find((r) => r.type === 'DICTIONARY');
    if (!this.root) { this.rootH = this.alloc(); this.note(N_('Kök sözlük yoktu, boş sözlük oluşturuldu')); } else this.rootH = this.root._h;

    // 2) kayıtların gövdeleri
    this.buildTables();
    this.buildBlocksAndEntities();
    this.buildObjects();
    this.buildControls();
    this.buildHeader();
  }

  cpFromHeader() {
    // R2000 metinleri kod sayfası + \U+XXXX kaçışı; ANSI_1252 (30) sabit — Türkçe karakterler kaçışla korunur
    this.codepage = 30;
  }

  layerH(name) { return (this.layers.get(up(name || '0')) || this.layers.get('0')).h; }
  styleH(name) { return (this.styles.get(up(name || 'STANDARD')) || this.styles.get('STANDARD')).h; }
  ltypeOf(name) {
    const n = up(name);
    if (!n || n === 'BYLAYER') return { flags: 0, h: 0 };
    if (n === 'BYBLOCK') return { flags: 1, h: 0 };
    if (n === 'CONTINUOUS') return { flags: 2, h: 0 };
    const lt = this.ltypes.get(n); return lt ? { flags: 3, h: lt.h } : { flags: 0, h: 0 };
  }

  tableEntry(rec, ctlKey, name) {
    const flags = rec ? rec.i(70) : 0;
    return { name, flag64: (flags & 64) ? 1 : 0, xrefIndex: 0, xdep: (flags & 16) ? 1 : 0, owner: this.ctl[ctlKey].handle, xdic: this.ref(rec?.xdic), eed: rec ? this.eedOf(rec) : [] };
  }

  buildTables() {
    // LAYER
    for (const [key, L] of this.layers) {
      const r = L.rec; const flags = r ? r.i(70) : 0;
      let color = r ? r.i(62, 7) : 7; const off = color < 0; if (color === 0) color = 7;
      const lw = lwIndex(r?.has(370) ? r.i(370) : -3);
      const plot = r?.has(290) ? r.i(290) : 1;
      const o = this.tableEntry(r, 'LAYER_CONTROL', r ? r.s(2) : '0');
      o.flags = ((flags & 1) ? 1 : 0) | (off ? 2 : 0) | ((flags & 2) ? 4 : 0) | ((flags & 4) ? 8 : 0) | (plot ? 16 : 0) | ((lw & 31) << 5);
      o.color = Math.abs(color); // R2000: kapalılık bayrakta (bit 2), renk pozitif (LibreDWG layer.spec ile uyumlu)
      o.plotstyle = this.ref(r?.s(390));
      o.ltype = this.ltypeH(r?.s(6) || 'CONTINUOUS');
      this.add('LAYER', L.h, o); this.ctl.LAYER_CONTROL.entries.push(L.h);
      if (key === '0' && !r) this.note(N_('Katman 0 yoktu, eklendi'));
    }
    // LTYPE
    for (const [key, L] of this.ltypes) {
      const r = L.rec;
      const nm = r ? r.s(2) : key === 'BYBLOCK' ? 'ByBlock' : key === 'BYLAYER' ? 'ByLayer' : 'Continuous';
      const o = this.tableEntry(r, 'LTYPE_CONTROL', nm);
      o.desc = r ? r.s(3, '') : key === 'CONTINUOUS' ? 'Solid line' : '';
      o.patternLen = r ? r.n(40) : 0; o.align = r ? r.i(72, 65) : 65;
      o.dashes = []; const strings = new Array(256).fill(0); let sp = 0;
      if (r) {
        // her 49 yeni bir çizgi parçası başlatır; ardından 74, 75, 340, 46, 50, 44, 45, 9
        let d = null;
        for (const [c, v] of r.body) {
          if (c === 49) { d = { len: Number(v) || 0, shape: 0, dx: 0, dy: 0, scale: 1, rot: 0, flags: 0, styleH: 0 }; o.dashes.push(d); continue; }
          if (!d) continue;
          if (c === 74) d.flags = Number(v) | 0; else if (c === 75) d.shape = Number(v) | 0; else if (c === 340) d.styleH = this.ref(v);
          else if (c === 46) d.scale = Number(v) || 1; else if (c === 50) d.rot = (Number(v) || 0) * D2R; else if (c === 44) d.dx = Number(v) || 0; else if (c === 45) d.dy = Number(v) || 0;
          else if (c === 9 && (d.flags & 2)) {
            // gömülü metin: 256 baytlık metin alanına yazılır, parça "shape" alanı metnin konumunu taşır
            const b = encodeTv(v);
            if (sp + b.length + 1 <= 256) { d.shape = sp; for (const x of b) strings[sp++] = x; strings[sp++] = 0; } else this.note(N_('Çizgi tipi gömülü metinleri 256 bayt sınırını aştı (kısaltıldı)'));
          }
        }
      }
      o.strings = strings;
      this.add('LTYPE', L.h, o);
      if (key !== 'BYBLOCK' && key !== 'BYLAYER') this.ctl.LTYPE_CONTROL.entries.push(L.h);
    }
    // STYLE
    for (const [key, S] of this.styles) {
      const r = S.rec; const flags = r ? r.i(70) : 0;
      const o = this.tableEntry(r, 'STYLE_CONTROL', r ? r.s(2, '') : 'Standard');
      o.vertical = (flags & 4) ? 1 : 0; o.shapeFile = (flags & 1) ? 1 : 0;
      o.fixedHeight = r ? r.n(40) : 0; o.widthFactor = r ? r.n(41, 1) : 1; o.oblique = (r ? r.n(50) : 0) * D2R;
      o.generation = r ? r.i(71) : 0; o.lastHeight = r ? r.n(42, 2.5) : 2.5; o.font = r ? r.s(3, '') : DEFAULT_STYLE_FONT; o.bigFont = r ? r.s(4, '') : '';
      this.add('STYLE', S.h, o); this.ctl.STYLE_CONTROL.entries.push(S.h);
      void key;
    }
    // DIMSTYLE (eksik değerler başlık değişkeni varsayılanlarından)
    const hdef = new Map(HEADER_R2000.map(([, n, d]) => [n, d]));
    for (const [key, Dm] of this.dimstyles) {
      const r = Dm.rec;
      const o = this.tableEntry(r, 'DIMSTYLE_CONTROL', r ? r.s(2) : 'Standard');
      for (const [t, k, code] of DIMSTYLE_FIELDS) {
        const def = hdef.get(k);
        if (!r || !r.has(code)) { o[k] = def ?? 0; continue; }
        o[k] = t === 'TV' ? r.s(code, '') : t === 'B' ? (r.i(code) ? 1 : 0) : r.n(code);
      }
      o.flag0 = 0;
      o.DIMTXSTY = r?.has(340) ? this.ref(r.s(340)) : this.styleH('STANDARD');
      for (const [k, c] of [['DIMLDRBLK', 341], ['DIMBLK', 342], ['DIMBLK1', 343], ['DIMBLK2', 344]]) o[k] = this.ref(r?.s(c));
      this.add('DIMSTYLE', Dm.h, o); this.ctl.DIMSTYLE_CONTROL.entries.push(Dm.h);
      void key;
    }
    // VPORT (*Active vb.)
    for (const V of this.vports) {
      const r = V.rec; const vm = r.i(71);
      const o = this.tableEntry(r, 'VPORT_CONTROL', r.s(2, '*Active'));
      const vh = r.n(40, 100);
      Object.assign(o, {
        viewHeight: vh, aspect: r.n(41, 1) * vh, center: { x: r.n(12), y: r.n(22) }, target: r.pt(17), dir: r.has(16) ? r.pt(16) : ZAXIS, twist: r.n(51) * D2R,
        lens: r.n(42, 50), frontClip: r.n(43), backClip: r.n(44), vm0: (vm >> 3) & 1, vm1: (vm >> 2) & 1, vm2: (vm >> 1) & 1, vm3: vm & 1, renderMode: r.i(281),
        lowerLeft: { x: r.n(10), y: r.n(20) }, upperRight: { x: r.n(11, 1), y: r.n(21, 1) }, ucsFollow: (vm & 8) ? 1 : 0, circleZoom: r.i(72, 1000), fastZoom: r.i(73, 1),
        ucsIcon: r.i(74, 3) & 3, gridOn: r.i(76), gridSpacing: { x: r.n(15, 10), y: r.n(25, 10) }, snapOn: r.i(75), snapStyle: r.i(77), snapIso: r.i(78), snapRot: r.n(50) * D2R,
        snapBase: { x: r.n(13), y: r.n(23) }, snapSpacing: { x: r.n(14, 10), y: r.n(24, 10) }, unknownBit: 0, ucsPerVp: r.i(65, 1), ucsOrigin: r.pt(110),
        ucsX: r.has(111) ? r.pt(111) : { x: 1, y: 0, z: 0 }, ucsY: r.has(112) ? r.pt(112) : { x: 0, y: 1, z: 0 }, ucsElevation: r.n(146), ucsOrtho: r.i(79),
        baseUcs: 0, namedUcs: 0,
      });
      this.add('VPORT', V.h, o); this.ctl.VPORT_CONTROL.entries.push(V.h);
    }
    // APPID
    for (const [key, A] of this.appids) {
      const o = this.tableEntry(A.rec, 'APPID_CONTROL', A.rec ? A.rec.s(2) : key); o.unknown = 0;
      this.add('APPID', A.h, o); this.ctl.APPID_CONTROL.entries.push(A.h);
    }
  }
  ltypeH(name) { const n = up(name); const lt = this.ltypes.get(n) || this.ltypes.get('CONTINUOUS'); return lt ? lt.h : 0; }

  // ------------------------------------------------------------ EED (XDATA)
  eedOf(rec) {
    const out = [];
    for (const x of rec.xdata()) {
      const app = this.appids.get(up(x.app));
      if (!app) { this.note(dwgMsg(N_('XDATA uygulaması APPID tablosunda yok: {app} (atlandı)'), { app: x.app })); continue; }
      const d = [];
      const rd = (v) => { const f = new Float64Array([Number(v) || 0]); for (const b of new Uint8Array(f.buffer)) d.push(b); };
      const items = x.items;
      for (let i = 0; i < items.length; i++) {
        const [c, v] = items[i];
        if (c === 1000) { const b = encodeTv(v).slice(0, 255); d.push(0, b.length, this.codepage & 0xFF, this.codepage >> 8, ...b); } else if (c === 1002) d.push(2, String(v).trim() === '}' ? 1 : 0);
        else if (c === 1003) { this.note(N_('XDATA 1003 (katman başvurusu) R2000\'e yazılmadı')); } else if (c === 1004) { const hx = String(v).trim(); const b = []; for (let k = 0; k + 1 < hx.length && b.length < 255; k += 2) b.push(parseInt(hx.slice(k, k + 2), 16) & 0xFF); d.push(4, b.length, ...b); } else if (c === 1005) { let h = this.ref(v) || this.hexNum(v); d.push(5); const q = []; for (let k = 0; k < 8; k++) { q.unshift(h % 256); h = Math.floor(h / 256); } d.push(...q); /* yüksek bayt önce (örnek AutoCAD dosyasındaki dizilim) */ }
        else if (c >= 1010 && c <= 1013) { const y = items[i + 1]?.[0] === c + 10 ? items[++i][1] : 0; const z = items[i + 1]?.[0] === c + 20 ? items[++i][1] : 0; d.push(c - 1000); rd(v); rd(y); rd(z); }
        else if (c >= 1040 && c <= 1042) { d.push(c - 1000); rd(v); } else if (c === 1070) { const n = Number(v) | 0; d.push(70, n & 0xFF, (n >> 8) & 0xFF); } else if (c === 1071) { const n = Number(v) | 0; d.push(71, n & 0xFF, (n >> 8) & 0xFF, (n >> 16) & 0xFF, (n >>> 24) & 0xFF); }
      }
      if (d.length) out.push({ app: app.h, data: d });
    }
    return out;
  }

  // ------------------------------------------------------------ varlıklar
  /** İlişkili taramanın sınır nesnesi: {ACAD_REACTORS} içindeki taramalar (öteki reaktörler yazılmaz) */
  hatchReactors(r) {
    const l = r.reactors || [];
    if (!l.length) return { numReactors: 0, reactors: [] };
    this.hatchSet ||= new Set([...this.dxf.entities, ...this.dxf.blocks.flatMap((b) => b.ents)].filter((e) => e.type === 'HATCH' && e.i(71)).map((e) => up(e.handle)));
    const reactors = l.filter((x) => this.hatchSet.has(up(x))).map((x) => ({ h: this.ref(x) })).filter((x) => x.h);
    return { numReactors: reactors.length, reactors };
  }
  entCommon(r, h) {
    const lt = this.ltypeOf(r.s(6));
    return {
      handle: h, color: r.has(62) ? r.i(62) : 256, ltscale: r.n(48, 1), ltflags: lt.flags, ltype: lt.h, psflags: 0,
      invisible: r.i(60), lw: lwIndex(r.has(370) ? r.i(370) : -1), layer: this.layerH(r.s(8, '0')), xdic: this.ref(r.xdic), eed: this.eedOf(r),
      nolinks: 0, prev: 0, next: 0, ...this.hatchReactors(r), entmode: 2, owner: 0,
    };
  }
  /** DXF varlığı → [{key, handle, o, subs}] (alt varlıklar sırayla); desteklenmiyorsa [] */
  convertEnt(r) {
    const h = r._h; const o = this.entCommon(r, h);
    const ext = r.has(210) ? r.pt(210) : ZAXIS;
    const one = (key) => [{ key, handle: h, o }];
    switch (r.type) {
      case 'LINE': Object.assign(o, { p1: r.pt(10), p2: r.pt(11), thickness: r.n(39), extrusion: ext }); return one('LINE');
      case 'CIRCLE': Object.assign(o, { center: r.pt(10), radius: r.n(40), thickness: r.n(39), extrusion: ext }); return one('CIRCLE');
      case 'ARC': Object.assign(o, { center: r.pt(10), radius: r.n(40), thickness: r.n(39), extrusion: ext, start: r.n(50) * D2R, end: r.n(51) * D2R }); return one('ARC');
      case 'POINT': Object.assign(o, { pt: r.pt(10), thickness: r.n(39), extrusion: ext, xAngle: r.n(50) * D2R }); return one('POINT');
      case 'ELLIPSE': Object.assign(o, { center: r.pt(10), major: r.pt(11), extrusion: ext, ratio: r.n(40, 1), start: r.n(41), end: r.n(42, Math.PI * 2) }); return one('ELLIPSE');
      case 'SOLID': case 'TRACE': {
        const c1 = r.pt(10); const c3 = r.pt(12);
        Object.assign(o, { thickness: r.n(39), elevation: c1.z, c1, c2: r.pt(11), c3, c4: r.has(13) ? r.pt(13) : c3, extrusion: ext });
        return one(r.type);
      }
      case '3DFACE': { const c3 = r.pt(12); Object.assign(o, { c1: r.pt(10), c2: r.pt(11), c3, c4: r.has(13) ? r.pt(13) : c3, invis: r.i(70) & 15 }); return one('3DFACE'); }
      case 'XLINE': case 'RAY': Object.assign(o, { pt: r.pt(10), vec: r.pt(11) }); return one(r.type);
      case 'TEXT': this.textFields(r, o, r.i(73)); return one('TEXT');
      case 'ATTDEF': {
        const a = r.after('AcDbAttributeDefinition');
        this.textFields(r, o, a.i(74)); Object.assign(o, { tag: a.s(2, r.s(2, '')), fieldLength: a.i(73), flags: a.i(70, r.i(70)), prompt: a.s(3, r.s(3, '')) });
        return one('ATTDEF');
      }
      case 'MTEXT': {
        let text = r.all(3).join('') + r.s(1, '');
        const xdir = r.has(11) ? r.pt(11) : { x: Math.cos(r.n(50) * D2R), y: Math.sin(r.n(50) * D2R), z: 0 };
        if (text.length > 0x7FF0) { text = text.slice(0, 0x7FF0); this.note(N_('Çok uzun MTEXT metni kısaltıldı')); }
        Object.assign(o, { ins: r.pt(10), extrusion: ext, xdir, rectWidth: r.n(41), height: r.n(40, 2.5), attach: r.i(71, 1), drawDir: r.i(72, 1),
          extHeight: r.n(43), extWidth: r.n(42), text, lsStyle: r.i(73, 1), lsFactor: r.n(44, 1), unknownBit: 0, style: this.styleH(r.s(7)) });
        return one('MTEXT');
      }
      case 'LWPOLYLINE': {
        const pts = []; let cur = null;
        for (const [c, v] of r.body) {
          if (c === 10) { cur = { p: { x: Number(v) || 0, y: 0 }, bulge: 0, sw: 0, ew: 0 }; pts.push(cur); } else if (!cur) continue;
          else if (c === 20) cur.p.y = Number(v) || 0; else if (c === 42) cur.bulge = Number(v) || 0; else if (c === 40) cur.sw = Number(v) || 0; else if (c === 41) cur.ew = Number(v) || 0;
        }
        const f70 = r.i(70);
        let flag = ((f70 & 1) ? 512 : 0) | ((f70 & 128) ? 256 : 0);
        if (r.has(43) && r.n(43)) flag |= 4;
        if (r.n(38)) flag |= 8;
        if (r.n(39)) flag |= 2;
        if (ext.x || ext.y || ext.z !== 1) flag |= 1; // varsayılan dışı ekstrüzyon (bit 1; DXF'teki 'kapalı' biti değil — kapalı = 512)
        if (pts.some((p) => p.bulge)) flag |= 16;
        if (pts.some((p) => p.sw || p.ew)) flag |= 32;
        Object.assign(o, { flag, constWidth: r.n(43), elevation: r.n(38), thickness: r.n(39), extrusion: ext, pts });
        return one('LWPOLYLINE');
      }
      case 'POLYLINE': return this.convertPolyline(r, o, ext);
      case 'INSERT': return this.convertInsert(r, o, ext);
      case 'DIMENSION': case 'ARC_DIMENSION': case 'LARGE_RADIAL_DIMENSION': {
        // R2000 yazıcısında ölçü, anonim blok geometrisinin (patlatılmış ölçü) eklemesi olarak yazılır
        const bn = up(r.s(2));
        if (!bn || !this.brs.has(bn)) { this.skip(r.type, N_('Blok geometrisi olmayan ölçüler atlandı')); return []; }
        Object.assign(o, { block: this.brs.get(bn).h, ins: { x: 0, y: 0, z: 0 }, scale: { x: 1, y: 1, z: 1 }, rotation: 0, extrusion: ZAXIS, hasAttribs: 0 });
        const acad = this.appids.get('ACAD')?.h; // DSTYLE (ölçü stili farkları) eklemede anlamsız
        if (acad) o.eed = o.eed.filter((x) => x.app !== acad);
        this.note(N_('DIMENSION nesneleri blok eklemesi (parçalanmış ölçü) olarak yazıldı'));
        this.dimAsInsert = (this.dimAsInsert || 0) + 1;
        return [{ key: 'INSERT', handle: h, o, srcType: r.type }];
      }
      case 'VIEWPORT': {
        const frozen = r.all(331).map((v) => this.ref(v)).filter(Boolean).map((h2) => ({ h: h2 }));
        Object.assign(o, { center: r.pt(10), width: r.n(40), height: r.n(41), target: r.pt(17), dir: r.has(16) ? r.pt(16) : ZAXIS, twist: r.n(51) * D2R,
          viewHeight: r.n(45, r.n(41)), lens: r.n(42, 50), frontClip: r.n(43), backClip: r.n(44), snapAngle: r.n(50) * D2R, viewCenter: { x: r.n(12), y: r.n(22) },
          snapBase: { x: r.n(13), y: r.n(23) }, snapSpacing: { x: r.n(14, 10), y: r.n(24, 10) }, gridSpacing: { x: r.n(15, 10), y: r.n(25, 10) }, circleZoom: r.i(72, 1000),
          frozen, status: r.i(90), styleSheet: r.s(1, ''), renderMode: r.i(281), ucsAtOrigin: r.i(74), ucsPerVp: r.i(71, 1), ucsOrigin: r.pt(110),
          ucsX: r.has(111) ? r.pt(111) : { x: 1, y: 0, z: 0 }, ucsY: r.has(112) ? r.pt(112) : { x: 0, y: 1, z: 0 }, ucsElevation: r.n(146), ucsOrtho: r.i(79),
          clip: this.ref(r.s(340)), vpEntHeader: 0, namedUcs: this.ref(r.s(345)), baseUcs: this.ref(r.s(346)) });
        return one('VIEWPORT');
      }
      case 'HATCH': return this.convertHatch(r, o, ext);
      case 'SPLINE': return this.convertSpline(r, o);
      case 'LEADER': {
        const pts = []; let cur = null;
        for (const [c, v] of r.body) { if (c === 10) { cur = { p: { x: Number(v) || 0, y: 0, z: 0 } }; pts.push(cur); } else if (cur && c === 20) cur.p.y = Number(v) || 0; else if (cur && c === 30) { cur.p.z = Number(v) || 0; cur = null; } }
        if (pts.length < 2) { this.skip('LEADER'); return []; }
        Object.assign(o, { unknownBit: 0, annotType: r.i(73, 3), pathType: r.i(72), numPts: pts.length, pts, origin: pts[0].p, extrusion: ext,
          xdir: r.has(211) ? r.pt(211) : { x: 1, y: 0, z: 0 }, blockOffset: r.pt(212), annotOffset: r.pt(213), boxHeight: r.n(40), boxWidth: r.n(41),
          hookOnX: r.i(74), arrowOn: r.i(71, 1), unknownShort: 0, unknownBit2: 0, unknownBit3: 0, annotation: this.ref(r.s(340)), dimstyle: (this.dimstyles.get(up(r.s(3))) || this.dimstyles.get('STANDARD')).h });
        return one('LEADER');
      }
      case 'IMAGE': case 'WIPEOUT': { // Ü2.4
        const verts = [];
        for (const [c, v] of r.body) { if (c === 14) verts.push({ p: { x: Number(v) || 0, y: 0 } }); else if (c === 24 && verts.length) verts[verts.length - 1].p.y = Number(v) || 0; }
        const clipType = r.i(71, 1) === 1 && verts.length === 2 ? 1 : 2;
        Object.assign(o, { classVersion: 0, ins: r.pt(10), u: r.pt(11), v: r.pt(12), size: { x: r.n(13), y: r.n(23) }, props: r.i(70), clipping: r.i(280), brightness: r.i(281, 50), contrast: r.i(282, 50), fade: r.i(283),
          clipType, numVerts: verts.length, verts, def: this.ref(r.s(340)), reactor: this.ref(r.s(360)) });
        return one(r.type);
      }
      default:
        this.skip(r.type, dwgMsg(N_('{type} nesneleri R2000 biçiminde yazılamıyor (atlandı)'), { type: r.type }));
        return [];
    }
  }
  textFields(r, o, valign) {
    const ins = r.pt(10); const halign = r.i(72);
    const hasAlign = r.has(11) && (halign || valign);
    const align = hasAlign ? r.pt(11) : null;
    const elevation = ins.z || 0;
    Object.assign(o, {
      ins: { x: ins.x, y: ins.y }, align: align ? { x: align.x, y: align.y } : null, elevation, extrusion: r.has(210) ? r.pt(210) : ZAXIS, thickness: r.n(39),
      oblique: r.n(51) * D2R, rotation: r.n(50) * D2R, height: r.n(40, 2.5), widthFactor: r.n(41, 1), text: r.s(1, ''), generation: r.i(71), halign, valign,
      style: this.styleH(r.s(7)),
    });
    let df = 0;
    if (!elevation) df |= 1; if (!align) df |= 2; if (!o.oblique) df |= 4; if (!o.rotation) df |= 8; if (o.widthFactor === 1) df |= 16;
    if (!o.generation) df |= 32; if (!halign) df |= 64; if (!valign) df |= 128;
    o.df = df;
  }
  subCommon(parentH, c) { const o = this.entCommon(c, c._h); o.entmode = 0; o.owner = parentH; return o; }
  linkChain(list) {
    for (let i = 0; i < list.length; i++) { list[i].o.prev = i ? list[i - 1].handle : 0; list[i].o.next = i + 1 < list.length ? list[i + 1].handle : 0; }
  }
  convertPolyline(r, o, ext) {
    const f = r.i(70); const h = r._h;
    const vs = r.children || [];
    let key, vkey;
    if (f & 64) { key = 'POLYLINE_PFACE'; } else if (f & 16) { key = 'POLYLINE_MESH'; vkey = 'VERTEX_MESH'; } else if (f & 8) { key = 'POLYLINE_3D'; vkey = 'VERTEX_3D'; } else { key = 'POLYLINE_2D'; vkey = 'VERTEX_2D'; }
    const subs = [];
    for (const v of vs) {
      const vo = this.subCommon(h, v); const vf = v.i(70);
      let k = vkey;
      if (key === 'POLYLINE_PFACE') {
        k = (vf & 64) ? 'VERTEX_PFACE' : 'VERTEX_PFACE_FACE';
        if (k === 'VERTEX_PFACE_FACE') Object.assign(vo, { v1: v.i(71), v2: v.i(72), v3: v.i(73), v4: v.i(74) });
        else Object.assign(vo, { flags: vf & 0xFF, pt: v.pt(10) });
      } else if (k === 'VERTEX_2D') Object.assign(vo, { flags: vf & 0xFF, pt: v.pt(10), startWidth: v.n(40), endWidth: v.n(41), bulge: v.n(42), tangent: v.n(50) * D2R });
      else Object.assign(vo, { flags: vf & 0xFF, pt: v.pt(10) });
      subs.push({ key: k, handle: v._h, o: vo });
    }
    this.linkChain(subs);
    const seH = r.seqend ? r.seqend._h : this.alloc();
    const so = r.seqend ? this.subCommon(h, r.seqend) : { ...this.entCommon(r, seH), entmode: 0, owner: h, eed: [], xdic: 0 };
    if (key === 'POLYLINE_PFACE') {
      const nv = subs.filter((s) => s.key === 'VERTEX_PFACE').length;
      Object.assign(o, { numVerts: r.i(71, nv), numFaces: r.i(72, subs.length - nv) });
    } else if (key === 'POLYLINE_MESH') Object.assign(o, { flags: f, curveType: r.i(75), mCount: r.i(71), nCount: r.i(72), mDensity: r.i(73), nDensity: r.i(74) });
    else if (key === 'POLYLINE_3D') Object.assign(o, { curveFlags: r.i(75) & 0xFF, flags: f & 0xFF });
    else Object.assign(o, { flags: f, curveType: r.i(75), startWidth: r.n(40), endWidth: r.n(41), thickness: r.n(39), elevation: r.pt(10).z, extrusion: ext });
    Object.assign(o, { firstVertex: subs[0]?.handle || 0, lastVertex: subs[subs.length - 1]?.handle || 0, seqend: seH });
    return [{ key, handle: h, o }, ...subs, { key: 'SEQEND', handle: seH, o: so }];
  }
  convertInsert(r, o, ext) {
    const bn = up(r.s(2)); const br = this.brs.get(bn);
    if (!br) { this.skip('INSERT', N_('Tanımı olmayan blok eklemeleri atlandı')); return []; }
    const h = r._h;
    const cols = r.i(70, 1), rows = r.i(71, 1);
    const minsert = cols > 1 || rows > 1;
    Object.assign(o, { block: br.h, ins: r.pt(10), scale: { x: r.n(41, 1), y: r.n(42, 1), z: r.n(43, 1) }, rotation: r.n(50) * D2R, extrusion: ext,
      cols, rows, colSpacing: r.n(44), rowSpacing: r.n(45) });
    const subs = [];
    for (const a of r.children || []) {
      const ao = this.subCommon(h, a); const at = a.after('AcDbAttribute');
      this.textFields(a, ao, at.i(74));
      Object.assign(ao, { tag: at.s(2, a.s(2, '')), fieldLength: at.i(73), flags: at.i(70, a.i(70)) });
      subs.push({ key: 'ATTRIB', handle: a._h, o: ao });
    }
    this.linkChain(subs);
    o.hasAttribs = subs.length ? 1 : 0;
    (this.insertsOf.get(br.h) || this.insertsOf.set(br.h, []).get(br.h)).push(h);
    const out = [{ key: minsert ? 'MINSERT' : 'INSERT', handle: h, o }];
    if (subs.length) {
      const seH = r.seqend ? r.seqend._h : this.alloc();
      const so = r.seqend ? this.subCommon(h, r.seqend) : { ...this.entCommon(r, seH), entmode: 0, owner: h, eed: [], xdic: 0 };
      Object.assign(o, { firstAttrib: subs[0].handle, lastAttrib: subs[subs.length - 1].handle, seqend: seH });
      out.push(...subs, { key: 'SEQEND', handle: seH, o: so });
    }
    return out;
  }
  convertHatch(r, o, ext) {
    const body = r.body; let i = 0;
    const N = (c) => { const p = body[i]; if (p && p[0] === c) { i++; return Number(p[1]) || 0; } return null; };
    // ilk 91'e kadar ilerle
    const name = r.s(2, 'SOLID'); const solid = r.i(70); const assoc = r.i(71);
    while (i < body.length && body[i][0] !== 91) i++;
    const numPaths = N(91) | 0;
    const paths = [];
    const skipTo = (codes) => { while (i < body.length && !codes.includes(body[i][0])) i++; };
    for (let k = 0; k < numPaths; k++) {
      skipTo([92]); if (i >= body.length) break;
      const flag = N(92) | 0; const p = { flag: flag & ~4, boundary: [] };
      if (flag & 2) {
        p.bulges = N(72) | 0; p.closed = N(73) ?? 1; const nv = N(93) | 0; p.verts = [];
        for (let v = 0; v < nv; v++) { skipTo([10]); const x = N(10), y = N(20); const vert = { p: { x, y } }; if (p.bulges && body[i]?.[0] === 42) vert.bulge = N(42); p.verts.push(vert); }
        p.bulges = p.bulges ? 1 : 0;
      } else {
        const ns = N(93) | 0; p.segs = [];
        for (let s = 0; s < ns; s++) {
          skipTo([72]); const t = N(72) | 0; const seg = { t };
          if (t === 1) { seg.p1 = { x: N(10), y: N(20) }; seg.p2 = { x: N(11), y: N(21) }; } else if (t === 2) { seg.c = { x: N(10), y: N(20) }; seg.r = N(40); seg.a0 = N(50) * D2R; seg.a1 = N(51) * D2R; seg.ccw = N(73) ?? 1; } else if (t === 3) { seg.c = { x: N(10), y: N(20) }; seg.major = { x: N(11), y: N(21) }; seg.ratio = N(40); seg.a0 = N(50) * D2R; seg.a1 = N(51) * D2R; seg.ccw = N(73) ?? 1; } else if (t === 4) {
            seg.degree = N(94) | 0; seg.rational = N(73) | 0; seg.periodic = N(74) | 0; const nk = N(95) | 0, nc = N(96) | 0;
            seg.knots = []; for (let q = 0; q < nk; q++) { skipTo([40]); seg.knots.push({ v: N(40) }); }
            seg.ctrl = []; for (let q = 0; q < nc; q++) { skipTo([10]); const c = { p: { x: N(10), y: N(20) } }; if (body[i]?.[0] === 42) c.w = N(42); seg.ctrl.push(c); }
            while (i < body.length && [97, 11, 21, 12, 22, 13, 23].includes(body[i][0])) i++; // uydurma noktaları (R2010+) atlanır
          }
          p.segs.push(seg);
        }
      }
      skipTo([97]); const nb = N(97) | 0;
      for (let q = 0; q < nb; q++) { if (body[i]?.[0] === 330) { const hh = this.ref(body[i][1]); i++; if (hh) p.boundary.push({ h: hh }); } }
      paths.push(p);
    }
    skipTo([75]);
    const style = N(75) | 0; const patType = N(76) ?? 1;
    const lines = []; let angle = 0, scale = 1, dbl = 0;
    if (!solid) {
      angle = (N(52) || 0) * D2R; scale = N(41) ?? 1; dbl = N(77) | 0; const nl = N(78) | 0;
      for (let q = 0; q < nl; q++) {
        skipTo([53]); const L = { angle: N(53) * D2R, base: { x: N(43), y: N(44) }, offset: { x: N(45), y: N(46) }, dashes: [] };
        const nd = N(79) | 0; for (let d = 0; d < nd; d++) L.dashes.push({ v: N(49) });
        lines.push(L);
      }
    }
    const seeds = [];
    while (i < body.length && body[i][0] !== 98) i++;
    const ns = N(98) | 0; for (let q = 0; q < ns; q++) { skipTo([10]); seeds.push({ p: { x: N(10), y: N(20) } }); }
    if (r.has(450) && r.i(450)) this.note(N_('Gradyan taramalar R2000\'de desteklenmez (desen/dolgu olarak yazıldı)'));
    Object.assign(o, { elevation: r.n(30), extrusion: ext, name, solid: solid ? 1 : 0, assoc: assoc ? 1 : 0, paths, style, patType, angle, scale, double: dbl, lines, seeds, pixelSize: 0 });
    if (!paths.length) { this.skip('HATCH', N_('Sınırı çözülemeyen taramalar atlandı')); return []; }
    return [{ key: 'HATCH', handle: r._h, o }];
  }
  convertSpline(r, o) {
    const f = r.i(70); const deg = r.i(71, 3);
    const knots = r.all(40).map((v) => ({ v: Number(v) || 0 }));
    const weights = r.all(41).map(Number);
    const ctrl = []; const fit = [];
    let cur = null, which = null;
    for (const [c, v] of r.body) {
      if (c === 10 || c === 11) { cur = { p: { x: Number(v) || 0, y: 0, z: 0 } }; which = c; (c === 10 ? ctrl : fit).push(cur); } else if (cur && (c === 20 || c === 21) && c - 10 === which) cur.p.y = Number(v) || 0;
      else if (cur && (c === 30 || c === 31) && c - 20 === which) { cur.p.z = Number(v) || 0; cur = null; }
    }
    if (ctrl.length >= 2) {
      const weighted = (f & 4) && weights.length === ctrl.length ? 1 : 0;
      if (weighted) ctrl.forEach((c, k) => { c.w = weights[k]; });
      Object.assign(o, { scenario: 1, degree: deg, rational: (f & 4) ? 1 : 0, closed: (f & 1) ? 1 : 0, periodic: (f & 2) ? 1 : 0, knotTol: r.n(42, 1e-10), ctrlTol: r.n(43, 1e-10),
        numKnots: knots.length, numCtrl: ctrl.length, weighted, knots, ctrl });
    } else if (fit.length >= 2) {
      Object.assign(o, { scenario: 2, degree: deg, fitTol: r.n(44, 1e-10), begTan: r.pt(12), endTan: r.pt(13), numFit: fit.length, fit });
    } else { this.skip('SPLINE', N_('Noktası olmayan eğriler atlandı')); return []; }
    return [{ key: 'SPLINE', handle: r._h, o }];
  }

  buildBlocksAndEntities() {
    const { dxf } = this;
    this.insertsOf = new Map();
    // varlıkları sahip blok kaydına göre grupla
    const msH = this.brs.get('*MODEL_SPACE').h, psH = this.brs.get('*PAPER_SPACE').h;
    const byBr = new Map();
    const push = (brh, e) => { (byBr.get(brh) || byBr.set(brh, []).get(brh)).push(e); };
    for (const e of dxf.entities) {
      const own = this.ref(e.owner);
      const brh = [...this.brs.values()].some((b) => b.h === own) ? own : (e.i(67) === 1 ? psH : msH);
      push(brh, e);
    }
    for (const [name, B] of this.blockDefs) {
      const br = this.brs.get(name); if (!B.def) continue;
      for (const e of B.def.ents) push(br.h, e);
    }
    // blok başlıkları + BLOCK/ENDBLK + varlıklar
    for (const [name, br] of this.brs) {
      const B = this.blockDefs.get(name);
      const isMs = br.h === msH, isPs = br.h === psH;
      const entmode = isMs ? 2 : isPs ? 1 : 0;
      const tops = [];
      const all = [];
      for (const e of byBr.get(br.h) || []) {
        const list = this.convertEnt(e);
        if (!list.length) continue;
        list[0].o.entmode = entmode; list[0].o.owner = entmode === 0 ? br.h : 0;
        tops.push(list[0]); all.push(...list);
      }
      this.linkChain(tops);
      br.tops = tops; br.all = all; br.blockH = B.blockH; br.endH = B.endH; br.def = B.def; br.entmode = entmode;
    }
    for (const [name, br] of this.brs) {
      const r = br.rec; const bdef = br.def?.block;
      const flags = bdef ? bdef.i(70) : r ? r.i(70) : 0;
      const nm = r ? r.s(2) : bdef ? bdef.s(2) : name === '*MODEL_SPACE' ? '*Model_Space' : '*Paper_Space';
      const o = this.tableEntry(r, 'BLOCK_CONTROL', nm);
      Object.assign(o, {
        anon: (flags & 1) ? 1 : 0, hasAttribs: (flags & 2) || (br.def?.ents || []).some((e) => e.type === 'ATTDEF') ? 1 : 0, isXref: (flags & 4) ? 1 : 0, overlaid: (flags & 8) ? 1 : 0, loaded: 0,
        base: bdef ? bdef.pt(10) : { x: 0, y: 0, z: 0 }, xrefPath: bdef ? bdef.s(1, '') : '', inserts: (this.insertsOf.get(br.h) || []).map((h) => ({ h })), desc: bdef ? bdef.s(4, '') : '', previewSize: 0,
        blockEnt: br.blockH, firstEnt: br.tops[0]?.handle || 0, lastEnt: br.tops[br.tops.length - 1]?.handle || 0, endblkEnt: br.endH, layout: this.ref(r?.s(340)),
      });
      this.add('BLOCK_HEADER', br.h, o);
      if (br.h !== this.brs.get('*MODEL_SPACE').h && br.h !== this.brs.get('*PAPER_SPACE').h) this.ctl.BLOCK_CONTROL.entries.push(br.h);
      // BLOCK varlığı
      const bo = this.entCommon(bdef || new Rec('BLOCK'), br.blockH);
      Object.assign(bo, { entmode: br.entmode, owner: br.entmode === 0 ? br.h : 0, name: nm });
      this.add('BLOCK', br.blockH, bo);
      for (const x of br.all) this.add(x.key, x.handle, x.o);
      const ed = br.def?.endblk;
      const eo = ed ? this.entCommon(ed, br.endH) : { ...bo, eed: [], xdic: 0 };
      Object.assign(eo, { entmode: br.entmode, owner: br.entmode === 0 ? br.h : 0 });
      delete eo.name;
      this.add('ENDBLK', br.endH, eo);
    }
  }

  // ------------------------------------------------------------ nesneler (OBJECTS)
  objCommon(r) {
    const body = r.body; const own = body.find((p) => p[0] === 330);
    return { owner: own ? this.ref(own[1]) : 0, numReactors: 0, reactors: [], xdic: this.ref(r.xdic), eed: this.eedOf(r) };
  }
  buildObjects() {
    const encoded = new Set(this.objRecs.map((r) => r._h));
    const isLive = (hex) => { const h = this.ref(hex); return h && (encoded.has(h) || this.isEncodedHandle(h)) ? h : 0; };
    for (const r of this.objRecs) {
      const o = this.objCommon(r);
      if (r === this.root) o.owner = 0;
      switch (r.type) {
        case 'DICTIONARY': case 'ACDBDICTIONARYWDFLT': {
          const items = []; let name = null;
          for (const [c, v] of r.body) {
            if (c === 3) name = v;
            else if ((c === 350 || c === 360) && name != null) { const h = isLive(v); if (h) items.push({ name, h, hard: c === 360 }); name = null; }
          }
          Object.assign(o, { items, cloning: r.i(281, 1), hardOwner: r.i(280) });
          if (r.type === 'ACDBDICTIONARYWDFLT') o.default = isLive(r.s(340));
          this.add(r.type === 'DICTIONARY' ? 'DICTIONARY' : 'ACDBDICTIONARYWDFLT', r._h, o);
          break;
        }
        case 'ACDBPLACEHOLDER': this.add('ACDBPLACEHOLDER', r._h, o); break;
        case 'IMAGEDEF': // Ü2.4
          Object.assign(o, { classVersion: 0, size: { x: r.n(10), y: r.n(20) }, path: r.s(1, ''), loaded: r.i(280), units: r.i(281), pixel: { x: r.n(11), y: r.n(21) } });
          o.reactors = r.reactors.map((x) => ({ h: this.ref(x) })).filter((x) => x.h); o.numReactors = o.reactors.length; // sözlük + IMAGEDEF_REACTOR'lar
          this.add('IMAGEDEF', r._h, o); break;
        case 'IMAGEDEF_REACTOR': Object.assign(o, { classVersion: 2 }); this.add('IMAGEDEF_REACTOR', r._h, o); break;
        case 'RASTERVARIABLES': Object.assign(o, { classVersion: 0, frame: r.i(70), quality: r.i(71), units: r.i(72) }); this.add('RASTERVARIABLES', r._h, o); break;
        case 'WIPEOUTVARIABLES': Object.assign(o, { frame: r.i(70) }); this.add('WIPEOUTVARIABLES', r._h, o); break;
        case 'DICTIONARYVAR': Object.assign(o, { schema: r.i(280), value: r.s(1, '') }); this.add('DICTIONARYVAR', r._h, o); break;
        case 'XRECORD': {
          const { data, objids } = this.xrecordData(r);
          Object.assign(o, { numBytes: data.length, data, cloning: r.i(280, 1), objids });
          this.add('XRECORD', r._h, o); break;
        }
        case 'SORTENTSTABLE': { // u2-10a: çizim sırası
          const b = r.after('AcDbSortentsTable'); const sorts = [], ents = []; let e = 0;
          for (const [c, v] of b.pairs) { if (c === 331) e = isLive(v); else if (c === 5 && e) { const h = this.ref(v) || this.hexNum(v); if (h) { ents.push({ h: e }); sorts.push({ h }); } e = 0; } }
          Object.assign(o, { num: ents.length, sorts, ents, blockOwner: this.ref(b.s(330)) });
          this.add('SORTENTSTABLE', r._h, o); break;
        }
        case 'LAYOUT': case 'PLOTSETTINGS': {
          const p = r.after('AcDbPlotSettings'); const l = r.after('AcDbLayout');
          Object.assign(o, {
            pageName: p.s(1, ''), printer: p.s(2, ''), plotFlags: p.i(70), mLeft: p.n(40), mBottom: p.n(41), mRight: p.n(42), mTop: p.n(43), paperW: p.n(44), paperH: p.n(45),
            paperSize: p.s(4, ''), plotOrigin: { x: p.n(46), y: p.n(47) }, paperUnits: p.i(72), plotRotation: p.i(73), plotType: p.i(74),
            winMin: { x: p.n(48), y: p.n(49) }, winMax: { x: p.n(140), y: p.n(141) }, plotView: p.s(6, ''), realUnits: p.n(142, 1), drawUnits: p.n(143, 1),
            styleSheet: p.s(7, ''), scaleType: p.i(75), scaleFactor: p.n(147, 1), paperImageOrigin: { x: p.n(148), y: p.n(149) },
            name: l.s(1, 'Layout'), tab: l.i(71), flags: l.i(70), ucsOrigin: l.pt(13), limMin: { x: l.n(10), y: l.n(20) }, limMax: { x: l.n(11), y: l.n(21) },
            insBase: l.pt(12), ucsX: l.has(16) ? l.pt(16) : { x: 1, y: 0, z: 0 }, ucsY: l.has(17) ? l.pt(17) : { x: 0, y: 1, z: 0 }, elevation: l.n(146), orthoType: l.i(76),
            extMin: l.pt(14), extMax: l.pt(15),
            blockRecord: this.ref(l.s(330)), viewport: 0, baseUcs: 0, namedUcs: 0,
          });
          this.add(r.type, r._h, o); break;
        }
        default: break;
      }
    }
    if (!this.root) this.add('DICTIONARY', this.rootH, { owner: 0, numReactors: 0, reactors: [], xdic: 0, eed: [], items: [], cloning: 1, hardOwner: 0 });
  }
  isEncodedHandle(h) { return this.objs.some((x) => x.handle === h); }
  /** XRECORD verisi (R2000): RS grup kodu + türüne göre değer */
  xrecordData(r) {
    const d = []; const objids = [];
    const rs = (n) => d.push(n & 0xFF, (n >> 8) & 0xFF);
    const rd = (v) => { const f = new Float64Array([Number(v) || 0]); for (const b of new Uint8Array(f.buffer)) d.push(b); };
    let started = false;
    for (const [c, v] of r.body) {
      if (!started) { if (c === 100 && v === 'AcDbXrecord') { started = true; } continue; }
      if (c === 280 && !d.length) continue; // kopyalama bayrağı (ayrı alan)
      const vt = valueType(c);
      if (vt === 'skip') continue;
      rs(c);
      if (vt === 'str') { const b = encodeTv(v).slice(0, 0xFFFF); rs(b.length); d.push(this.codepage & 0xFF); for (const x of b) d.push(x); } else if (vt === 'real') rd(v);
      else if (vt === 'pt') { rd(v); } // 10/20/30 ayrı kodlar olarak gelir: her biri tek RD (LibreDWG her biri için 3RD bekler) → aşağıda düzeltilir
      else if (vt === 'i16') rs(Number(v) | 0);
      else if (vt === 'i32') { const n = Number(v) | 0; d.push(n & 0xFF, (n >> 8) & 0xFF, (n >> 16) & 0xFF, (n >>> 24) & 0xFF); } else if (vt === 'i8') d.push((Number(v) | 0) & 0xFF);
      else if (vt === 'bin') { const hx = String(v).trim(); const b = []; for (let k = 0; k + 1 < hx.length && b.length < 255; k += 2) b.push(parseInt(hx.slice(k, k + 2), 16) & 0xFF); d.push(b.length, ...b); } else if (vt === 'handle') { let h = this.ref(v); if (h) objids.push(h); for (let k = 0; k < 8; k++) { d.push(h % 256); h = Math.floor(h / 256); } } else if (vt === 'i64') { let n = Number(v) || 0; for (let k = 0; k < 8; k++) { d.push(n & 0xFF); n = Math.floor(n / 256); } }
    }
    void objids;
    return { data: fixPoints(d), objids: [] };
  }

  buildControls() {
    const c = this.ctl;
    const mk = (key, extra = {}) => { const C = c[key]; this.add(key, C.handle, { owner: 0, numReactors: 0, reactors: [], xdic: 0, eed: [], num: C.entries.length, entries: C.entries.map((h) => ({ h })), numMore: 0, more: [], ...extra }); };
    mk('BLOCK_CONTROL', { modelSpace: this.brs.get('*MODEL_SPACE').h, paperSpace: this.brs.get('*PAPER_SPACE').h });
    mk('LAYER_CONTROL'); mk('STYLE_CONTROL');
    mk('LTYPE_CONTROL', { byblock: this.ltypes.get('BYBLOCK').h, bylayer: this.ltypes.get('BYLAYER').h });
    mk('VIEW_CONTROL'); mk('UCS_CONTROL'); mk('VPORT_CONTROL'); mk('APPID_CONTROL'); mk('DIMSTYLE_CONTROL'); mk('VX_CONTROL');
  }

  rootItem(name) { const d = this.objs.find((x) => x.handle === this.rootH)?.o; const it = d?.items?.find((i) => up(i.name) === name); return it ? it.h : 0; }
  buildHeader() {
    const hd = this.dxf.header; const vals = {};
    for (const [t, name] of HEADER_R2000) {
      if (name.startsWith('_') || name.startsWith('h:') || name === 'HANDSEED') continue;
      const dn = name === 'MENUNAME' ? 'MENU' : name;
      if (!hd.has(dn)) continue;
      if (t === 'BD3' || t === 'RD2') vals[name] = hdrPt(hd, dn);
      else if (t === 'TV') { const v = hdrVal(hd, dn); vals[name] = v == null ? '' : String(v); } else { const v = Number(hdrVal(hd, dn)); if (Number.isFinite(v)) vals[name] = t === 'B' ? (v ? 1 : 0) : v; }
    }
    if (vals.ANGBASE) vals.ANGBASE *= Math.PI / 180; // DXF derece, DWG radyan
    const jd = (n) => { const v = Number(hdrVal(hd, n)); if (!Number.isFinite(v)) return null; const d = Math.floor(v); return [d, Math.round((v - d) * 86400000)]; };
    for (const [n, k] of [['TDCREATE', 'TDCREATE'], ['TDUPDATE', 'TDUPDATE'], ['TDINDWG', 'TDINDWG'], ['TDUSRTIMER', 'TDUSRTIMER']]) { const j = jd(n); if (j) { vals[k + '_D'] = j[0]; vals[k + '_MS'] = j[1]; } }
    const celw = hd.has('CELWEIGHT') ? lwIndex(hdrVal(hd, 'CELWEIGHT')) : 29;
    const flag = (n, def) => { const v = hdrVal(hd, n); return v == null ? def : Number(v); };
    vals._FLAGS = (celw & 0x1F) | ((flag('ENDCAPS', 0) & 3) << 5) | ((flag('JOINSTYLE', 0) & 3) << 7) | (flag('LWDISPLAY', 0) ? 0 : 0x200) | (flag('XEDIT', 1) ? 0 : 0x400)
      | (flag('EXTNAMES', 1) ? 0x800 : 0) | (flag('PSTYLEMODE', 1) ? 0x2000 : 0) | (flag('OLESTARTUP', 0) ? 0x4000 : 0);
    const cl = hdrVal(hd, 'CLAYER'); const ts = hdrVal(hd, 'TEXTSTYLE'); const ct = hdrVal(hd, 'CELTYPE');
    const blockH = (n) => { const v = hdrVal(hd, n); const b = v ? this.brs.get(up(v)) : null; return b ? b.h : 0; };
    const handles = {
      CLAYER: this.layerH(cl), TEXTSTYLE: this.styleH(ts), CELTYPE: this.ltypes.get(up(ct || 'BYLAYER'))?.h || this.ltypes.get('BYLAYER').h, DIMSTYLE: (this.dimstyles.get(up(hdrVal(hd, 'DIMSTYLE'))) || this.dimstyles.get('STANDARD')).h, CMLSTYLE: 0,
      DIMTXSTY: this.styleH(hdrVal(hd, 'DIMTXSTY')), DIMLDRBLK: blockH('DIMLDRBLK'), DIMBLK: blockH('DIMBLK'), DIMBLK1: blockH('DIMBLK1'), DIMBLK2: blockH('DIMBLK2'),
      BLOCK_CONTROL: this.ctl.BLOCK_CONTROL.handle, LAYER_CONTROL: this.ctl.LAYER_CONTROL.handle, STYLE_CONTROL: this.ctl.STYLE_CONTROL.handle, LTYPE_CONTROL: this.ctl.LTYPE_CONTROL.handle,
      VIEW_CONTROL: this.ctl.VIEW_CONTROL.handle, UCS_CONTROL: this.ctl.UCS_CONTROL.handle, VPORT_CONTROL: this.ctl.VPORT_CONTROL.handle, APPID_CONTROL: this.ctl.APPID_CONTROL.handle,
      DIMSTYLE_CONTROL: this.ctl.DIMSTYLE_CONTROL.handle, VX_CONTROL: this.ctl.VX_CONTROL.handle,
      DICT_GROUP: this.rootItem('ACAD_GROUP'), DICT_MLINESTYLE: this.rootItem('ACAD_MLINESTYLE'), DICT_NAMED: this.rootH,
      DICT_LAYOUT: this.rootItem('ACAD_LAYOUT'), DICT_PLOTSETTINGS: this.rootItem('ACAD_PLOTSETTINGS'), DICT_PLOTSTYLENAME: this.rootItem('ACAD_PLOTSTYLENAME'),
      PAPER_SPACE: this.brs.get('*PAPER_SPACE').h, MODEL_SPACE: this.brs.get('*MODEL_SPACE').h,
      LTYPE_BYLAYER: this.ltypes.get('BYLAYER').h, LTYPE_BYBLOCK: this.ltypes.get('BYBLOCK').h, LTYPE_CONTINUOUS: this.ltypes.get('CONTINUOUS').h,
    };
    this.headerVals = vals; this.headerHandles = handles;
  }

  // ------------------------------------------------------------ dosya birleştirme
  assemble() {
    const maxUsed = this.objs.reduce((m, x) => Math.max(m, x.handle), 0);
    this.headerHandles.HANDSEED = Math.max(maxUsed, this.maxH) + 1;
    // sınıflar
    const classNames = [];
    for (const x of this.objs) if (typeof x.key === 'string' && T[x.key] == null && !classNames.includes(x.key)) classNames.push(x.key);
    const classNum = new Map(classNames.map((n, i) => [n, 500 + i]));
    // başlık bölümü
    const hw = new BitWriter(4096); writeHeaderVars(hw, this.headerVals, this.headerHandles);
    const headerSec = section(SENTINELS.HEADER_BEGIN, hw.toBytes(), SENTINELS.HEADER_END);
    const cw = new BitWriter(512);
    for (const n of classNames) { const d = CLASS_DEFS[n]; cw.BS(classNum.get(n)); cw.BS(0); cw.TV(d.app || 'ObjectDBX Classes'); cw.TV(d.cpp); cw.TV(n); cw.B(0); cw.BS(d.entity ? 0x1F2 : 0x1F3); }
    const classSec = section(SENTINELS.CLASSES_BEGIN, cw.toBytes(), SENTINELS.CLASSES_END);
    // nesneler
    const NREC = 5;
    const fileHeaderLen = 0x19 + NREC * 9 + 2 + 16;
    const chunks = [];
    let pos = fileHeaderLen;
    const headerAt = pos; chunks.push(headerSec); pos += headerSec.length;
    const classAt = pos; chunks.push(classSec); pos += classSec.length;
    const locs = [];
    for (const x of this.objs) {
      const typeNum = typeof x.key === 'number' ? x.key : T[x.key] != null ? T[x.key] : classNum.get(x.key);
      const bytes = encodeObject(typeNum, x.key, x.handle, x.o);
      locs.push([x.handle, pos]); chunks.push(bytes); pos += bytes.length;
    }
    // nesne haritası
    locs.sort((a, b) => a[0] - b[0]);
    const mapAt = pos; const mapBytes = objectMap(locs); chunks.push(mapBytes); pos += mapBytes.length;
    const measAt = pos; const meas = new Uint8Array([0, 0, Number(hdrVal(this.dxf.header, 'MEASUREMENT') ?? 1) ? 1 : 0, 0]); chunks.push(meas); pos += meas.length;
    // dosya başlığı
    const fh = new Uint8Array(fileHeaderLen);
    const ver = 'AC1015'; for (let i = 0; i < 6; i++) fh[i] = ver.charCodeAt(i);
    fh[0x0B] = 0x0F; fh[0x0C] = 0x01; // bakım sürümü, sabit
    // 0x0D: önizleme konumu (yok = 0); 0x11–0x12 belgelenmemiş
    fh[0x11] = 0x21; fh[0x12] = 0x1D;
    fh[0x13] = this.codepage & 0xFF; fh[0x14] = this.codepage >> 8;
    const dv = new DataView(fh.buffer);
    dv.setUint32(0x15, NREC, true);
    const rec = [[0, headerAt, headerSec.length], [1, classAt, classSec.length], [2, mapAt, mapBytes.length], [3, 0, 0], [4, measAt, meas.length]];
    rec.forEach(([n, at, len], i) => { const o = 0x19 + i * 9; fh[o] = n; dv.setUint32(o + 1, at, true); dv.setUint32(o + 5, len, true); });
    const crcAt = 0x19 + NREC * 9;
    const crc = crc16(fh, 0, 0, crcAt) ^ LOCATOR_XOR[NREC];
    dv.setUint16(crcAt, crc, true);
    fh.set(SENTINELS.FILE_HEADER_END, crcAt + 2);
    // birleştir
    const out = new Uint8Array(pos); out.set(fh, 0); let at = fileHeaderLen;
    for (const c of chunks) { out.set(c, at); at += c.length; }
    this.size = pos;
    return out;
  }

  report() {
    return { written: this.written, skipped: this.skipped, notes: [...this.notes], handles: this.objs.length, remapped: this.remapped, dimAsInsert: this.dimAsInsert || 0, bytes: this.size };
  }
}

/** sentinel + RL boyut + veri + RS CRC (boyut+veri üzerinden, tohum C0C1) + bitiş sentinel */
function section(begin, data, end) {
  const out = new Uint8Array(16 + 4 + data.length + 2 + 16);
  out.set(begin, 0);
  new DataView(out.buffer).setUint32(16, data.length, true);
  out.set(data, 20);
  const crc = crc16(out, 0xC0C1, 16, 20 + data.length);
  out[20 + data.length] = crc & 0xFF; out[21 + data.length] = crc >> 8;
  out.set(end, 22 + data.length);
  return out;
}

/** Tek nesneyi kodla: MS boyut + veri (tür, bit boyu, tutamaç, ortak, özel, tutamaç akışı) + CRC */
export function encodeObject(typeNum, key, handle, o) {
  const spec = SPECS[typeof key === 'string' && T[key] != null ? T[key] : key];
  const io = new Enc(); const w = io.w;
  w.BS(typeNum);
  const rlPos = w.pos; w.RL(0);
  w.H(0, handle);
  if (spec.kind === 'entity') entityCommon(io, o); else objectCommon(io, o);
  spec.data(io, o);
  const dataBits = w.pos;
  if (spec.kind === 'entity') entityHandles(io, o);
  spec.handles(io, o);
  const save = w.pos; w.pos = rlPos; w.RL(dataBits); w.pos = save;
  // tutamaç akışını ekle
  const hb = io.hw.buf, hn = io.hw.pos;
  for (let i = 0; i < hn; i++) w.bits((hb[i >>> 3] >>> (7 - (i & 7))) & 1, 1);
  w.align();
  const body = w.toBytes();
  const ms = modularShort(body.length);
  const out = new Uint8Array(ms.length + body.length + 2);
  out.set(ms, 0); out.set(body, ms.length);
  const crc = crc16(out, 0xC0C1, 0, ms.length + body.length);
  out[ms.length + body.length] = crc & 0xFF; out[ms.length + body.length + 1] = crc >> 8;
  return out;
}

/** Nesne haritası: ≤2032 baytlık bölümler, büyük uçlu RS boyut, (UMC tutamaç farkı, MC konum farkı) çiftleri, büyük uçlu CRC */
export function objectMap(locs) {
  const parts = [];
  let i = 0;
  while (i < locs.length) {
    const sec = [0, 0]; let lastH = 0, lastL = 0;
    while (i < locs.length) {
      const [h, l] = locs[i];
      const pair = [...modularCharU(h - lastH), ...modularChar(l - lastL)];
      if (sec.length + pair.length > 2032) break;
      sec.push(...pair); lastH = h; lastL = l; i++;
    }
    sec[0] = (sec.length >> 8) & 0xFF; sec[1] = sec.length & 0xFF;
    const b = new Uint8Array(sec.length + 2); b.set(sec);
    const crc = crc16(b, 0xC0C1, 0, sec.length); b[sec.length] = crc >> 8; b[sec.length + 1] = crc & 0xFF;
    parts.push(b);
  }
  const last = new Uint8Array([0, 2, 0, 0]); const crc = crc16(last, 0xC0C1, 0, 2); last[2] = crc >> 8; last[3] = crc & 0xFF; parts.push(last);
  const n = parts.reduce((s, p) => s + p.length, 0); const out = new Uint8Array(n); let at = 0; for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

/** XRECORD kaydının DWG veri baytları (src/dwg/forkfix.js; tutamaçlar DXF'tekilerle aynı) */
export const encodeXrecord = (rec, codepage = 30) => Ctx.prototype.xrecordData.call({ ref: (v) => parseInt(v, 16) || 0, codepage }, rec).data;

/** XRECORD / XDATA grup kodunun değer türü (DXF grup kodu aralıkları, DXF Başvurusu "Group code value types") */
export function valueType(c) {
  if ((c >= 0 && c <= 9) || c === 100 || c === 102 || (c >= 300 && c <= 309) || (c >= 410 && c <= 419) || (c >= 430 && c <= 439) || (c >= 470 && c <= 479) || c === 999 || (c >= 1000 && c <= 1009)) return 'str';
  if (c >= 10 && c <= 39) return 'pt';
  if ((c >= 40 && c <= 59) || (c >= 110 && c <= 149) || (c >= 210 && c <= 239) || (c >= 460 && c <= 469) || (c >= 1010 && c <= 1059)) return 'real';
  if ((c >= 60 && c <= 79) || (c >= 170 && c <= 179) || (c >= 270 && c <= 279) || (c >= 370 && c <= 389) || (c >= 400 && c <= 409) || (c >= 1060 && c <= 1070)) return 'i16';
  if ((c >= 90 && c <= 99) || (c >= 420 && c <= 429) || (c >= 440 && c <= 449) || c === 1071) return 'i32';
  if (c >= 160 && c <= 169) return 'i64';
  if ((c >= 280 && c <= 289) || (c >= 290 && c <= 299)) return 'i8';
  if (c >= 310 && c <= 319) return 'bin';
  if ((c >= 320 && c <= 369) || (c >= 390 && c <= 399) || (c >= 480 && c <= 481)) return 'handle';
  return 'skip';
}

/** XRECORD nokta kodları: DXF'te 10/20/30 ayrı satırdır; DWG'de tek kod (10) + 3RD. Ardışık (c, c+10, c+20) üçlüsü birleştirilir. */
function fixPoints(d) {
  // d: [RS kod][değer]... — yeniden ayrıştırıp nokta üçlülerini birleştir
  const out = []; let i = 0;
  const items = [];
  while (i + 1 < d.length) {
    const c = d[i] | (d[i + 1] << 8); const vt = valueType(c); const start = i; i += 2;
    let len = 0;
    if (vt === 'str') len = 2 + 1 + (d[i] | (d[i + 1] << 8)); else if (vt === 'real' || vt === 'pt' || vt === 'handle' || vt === 'i64') len = 8; else if (vt === 'i16') len = 2; else if (vt === 'i32') len = 4; else if (vt === 'i8') len = 1; else if (vt === 'bin') len = 1 + d[i];
    items.push({ c, vt, bytes: d.slice(i, i + len), start }); i += len;
  }
  for (let k = 0; k < items.length; k++) {
    const it = items[k];
    if (it.vt === 'pt' && it.c >= 10 && it.c <= 19) {
      const y = items[k + 1]?.c === it.c + 10 ? items[++k].bytes : new Array(8).fill(0);
      const z = items[k + 1]?.c === it.c + 20 ? items[++k].bytes : new Array(8).fill(0);
      out.push(it.c & 0xFF, it.c >> 8, ...it.bytes, ...y, ...z);
    } else if (it.vt === 'pt') { out.push(40 & 0xFF, 0, ...it.bytes); } // tek başına 20–39: gerçek sayı olarak
    else out.push(it.c & 0xFF, it.c >> 8, ...it.bytes);
  }
  return out;
}
