// Büyük çizimde DXF kaydı: kaynak yamasında (patchwriter.js) değişmeyen varlık kaynaktan AYNEN yazılır, yazıcının ürettiği
// kayıt atılır. Bu yüzden değişmediği bilinen yalın varlık için yalnız kaydın başlığı (tür, tutamaç, sahip) üretilir;
// tutamaç planı, grup üyeliği ve yama eşlemesi tam yazımla aynı kalır. Saf mantık, DOM yok.
// Güvence: yama yazıcısı başlığın içeriğine ihtiyaç duyarsa (beklenmeyen durum) ya da yama yolu bırakılırsa çizim
// başlıksız, baştan yazılır (dxf2004.js) — sonuç hiçbir koşulda eksik kayıt içermez. Ayrıntı: docs/features/perf.md

const TYPES = new Set(['LINE', 'CIRCLE', 'ARC', 'ELLIPSE', 'LWPOLYLINE', 'SPLINE', 'POINT', 'SOLID', 'TRACE', '3DFACE', 'TEXT', 'MTEXT', 'HATCH', 'INSERT']);
/** Bu sayının altında kazanç yok: hep tam yazım */
export const STUB_MIN = 2000;
export const stubOptions = { enabled: true, min: STUB_MIN };
/** Testler: süre yerine iş sayılır */
export const stubStats = { stub: 0, full: 0, redo: 0 };

/** Eklenti verisi (_pass, _field, _xclip, _anno…) taşımayan yalın varlık mı: yan etkisi (nesne, stil, blok) olmayan kayıt */
export function stubbable(e, blocks) {
  if (!TYPES.has(e.type)) return false;
  for (const k in e) if (k.charCodeAt(0) === 95 && !(k === '_seq' && e.type === 'INSERT' && !e._seq?._pass)) return false; // '_' (_seq: SEQEND'in özgün tutamacı)
  if (e.type !== 'INSERT') return true;
  if (!blocks.has(e.name)) return false;
  for (const a of e.attribs || []) {
    if (a?.type !== 'ATTRIB') return false;
    for (const k in a) if (k.charCodeAt(0) === 95) return false;
  }
  return true;
}

/** Kayıt başlıkları: çekirdeğin yazdığı sırayla aynı kayıtlar ve aynı tutamaç istekleri. handle(e): HP.handleFor */
export function writeStub(a, e, owner, handle) {
  const head = (type, x, own) => { const h = handle(x); a.push([0, type], [5, h], [330, own]); return h; };
  const h = head(e.type, e, owner);
  if (e.type === 'INSERT' && e.attribs?.length) { for (const x of e.attribs) head('ATTRIB', x, h); head('SEQEND', Object.assign(Object.create(e), { handle: e._seq?.handle }), h); }
}

/** Yama yazıcısı başlığın gövdesine ihtiyaç duydu */
export class StubNeeded extends Error {}
