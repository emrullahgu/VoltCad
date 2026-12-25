// Dosya uyumu: LibreDWG'nin DXF okuyucusu tanımadığı bir varlık türüne (AutoCAD Architecture/MEP/Civil duvarı, kamera, eklenti nesnesi…)
// rastlayınca o bölümün KALANINI okumadan bırakıyordu: dosyanın geri kalanı hata verilmeden kaybolurdu. Bu türler taramada
// (src/dxfpass.js) ham olarak zaten saklandığından LibreDWG'ye verilen kopyadan çıkarılır; kaynak metin olduğu gibi kalır.
// Saf modül, işçide çalışır; bayt düzeyindedir (kod sayfası önemsiz).

/** LibreDWG'nin okuyup geçebildiği ham türler; bunların dışındaki ham türler kopyadan çıkarılır.
 * ACAD_PROXY_ENTITY ve LIGHT de çıkarılır: R2010+ grup kodlu (161), R2018 (71 / 97) proxy ve ışık LibreDWG'de OBJECTS bölümünü okunmaz yapıyor, bütün
 * paftalar yitip içerikleri model uzayına düşüyordu; varlık ham gövdesinden kurulur.
 * SECTIONOBJECT: dönüştürücü adını SECTION yapıyor, kayıtta "0 SECTION" dosyanın bölüm yapısını bozuyordu. */
const READABLE = new Set(['3DSOLID', 'REGION', 'BODY', 'SURFACE', 'EXTRUDEDSURFACE', 'LOFTEDSURFACE', 'REVOLVEDSURFACE', 'SWEPTSURFACE', 'PLANESURFACE', 'NURBSURFACE',
  'MESH', 'HELIX', 'OLE2FRAME', 'TOLERANCE', 'SHAPE', 'PDFUNDERLAY', 'DGNUNDERLAY', 'DWFUNDERLAY', 'RTEXT', 'ARCALIGNEDTEXT', 'MPOLYGON']);
/**
 * DWG R2000'e (çatal LibreDWG) gerçekten yazılan ham türler; ötekiler DWG'de yoktur ve yazımdan önce çıkarılır (yazıcıyı da durduruyordu).
 * LIGHT (R2007 sınıfı) yazılmaz: ardındaki varlık bağı okunamıyor, ışıktan sonra eklenen nesne olunca çizim onlarca kez yineleniyordu.
 */
export const DWG_RAW = new Set(['3DSOLID', 'REGION', 'BODY', 'SURFACE', 'EXTRUDEDSURFACE', 'LOFTEDSURFACE', 'REVOLVEDSURFACE', 'SWEPTSURFACE', 'PLANESURFACE', 'NURBSURFACE',
  'ACAD_PROXY_ENTITY', 'OLE2FRAME', 'TOLERANCE', 'SHAPE']);
const EMB = /^\s*Embedded Object\s*$/i;
const SUB = new Set(['VERTEX', 'SEQEND', 'ATTRIB']);
const PLAIN = new Set(['LINE', 'CIRCLE', 'ARC', 'LWPOLYLINE', 'TEXT', 'MTEXT', 'INSERT', 'POINT']);

/** Taramada toplanır: çıkarılacak türler, bütün ham türler ve sade varlık sayısı (okumanın yarıda kalıp kalmadığı buradan anlaşılır) */
export class RawTypes {
  constructor() { this.raw = new Set(); this.unk = new Set(); this.plain = 0; this.emb = false; }
  step(t, raw) {
    if (raw && t !== 'POLYLINE') { this.raw.add(t); if (!READABLE.has(t)) this.unk.add(t); } else if (PLAIN.has(t)) this.plain++;
  }
  /** Gömülü nesnesi olan kayıt mı (R2018+: 101 "Embedded Object") */
  embedded(r) { if (!this.emb && r.some((p) => p[0] === 101 && EMB.test(p[1]))) this.emb = true; }
  finish() { return { emb: this.emb, raw: [...this.raw], unk: [...this.unk], plain: this.plain }; }
}

/**
 * BLOCKS ve ENTITIES bölümlerinden verilen türlerin kayıtlarını (köşe / öznitelikleriyle) çıkarır; değişiklik yoksa aynı dizi.
 * emb: R2018+ MTEXT / ATTRIB / ATTDEF kaydının sonundaki gömülü nesne (101 … bir sonraki 0 ya da XDATA) da çıkarılır: LibreDWG onun
 * 10 (yazı yönü), 40 (genişlik), 41 (yükseklik) gruplarını yazının kendi konumu, yazı boyu ve genişliği sanıyordu.
 */
export function stripTypes(u8, types, emb = false) {
  const want = new Set(types);
  if (!want.size && !emb) return u8;
  const cuts = [];
  let pos = u8[0] === 0xef && u8[1] === 0xbb ? 3 : 0, sec = '', prev = '', from = -1, inner = -1;
  const end = () => { const e = u8.indexOf(10, pos); return e < 0 ? u8.length : e; };
  const word = (a, e) => { let s = ''; for (let i = a; i < e && i - a < 80; i++) s += String.fromCharCode(u8[i]); return s.trim(); };
  while (pos < u8.length) {
    const at = pos, e = end(), zero = e - pos < 8 && word(pos, e), a = e + 1;
    if (a > u8.length) break;
    pos = a;
    const e2 = end();
    pos = e2 + 1;
    if (inner >= 0 && (zero === '0' || zero >= 1000)) { cuts.push([inner, at]); inner = -1; }
    if (emb && zero === '101' && inner < 0 && from < 0 && (sec === 'ENTITIES' || sec === 'BLOCKS') && EMB.test(word(a, e2))) inner = at;
    if (zero === '0') {
      const v = word(a, e2).toUpperCase();
      if (from >= 0 && !SUB.has(v)) { cuts.push([from, at]); from = -1; }
      if (v === 'ENDSEC') sec = '';
      else if ((sec === 'ENTITIES' || sec === 'BLOCKS') && from < 0 && want.has(v)) from = at;
      prev = v;
    } else if (prev === 'SECTION' && zero === '2') { sec = word(a, e2).toUpperCase(); prev = ''; }
  }
  if (from >= 0 || inner >= 0) cuts.push([Math.max(from, inner), u8.length]);
  if (!cuts.length) return u8;
  const out = new Uint8Array(u8.length - cuts.reduce((s, c) => s + c[1] - c[0], 0));
  let o = 0, p = 0;
  for (const [s, e] of cuts) { out.set(u8.subarray(p, s), o); o += s - p; p = e; }
  out.set(u8.subarray(p), o);
  return out;
}

/** Dönüştürücü çıktısında eksik olan sade varlık sayısı (0: hepsi okundu). plain: RawTypes.finish().plain */
export function missingPlain(db, plain) {
  const seen = new Set();
  const see = (l) => { for (const e of l || []) if (PLAIN.has(e?.type)) seen.add(e); };
  see(db.entities);
  for (const b of db.tables?.BLOCK_RECORD?.entries || []) see(b.entities);
  return Math.max(0, plain - seen.size);
}
