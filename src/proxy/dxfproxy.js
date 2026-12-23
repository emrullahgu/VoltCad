// Ü2.7: LibreDWG'nin DXF okurken yanlış verdiği proxy varlıkları. Gözlem (0.13 sınıfı wasm): (1) blok tanımındaki ACAD_PROXY_ENTITY
// model uzayına konur, (2) 160/161 (R2010+) kodlu proxy'nin tutamacı kaybolur ve verisiz bir kopya çıkar. İkisi de kayıtta çizimi
// bozardı. Ham tarama (scanDxfPass) doğru sahibi ve tutamacı bilir: uyuşmayan kayıt çıkarılır, applyPassthrough onu ham gövdeden
// doğru kapta yeniden kurar. Saf modül.
const norm = (h) => String(h ?? '').trim().toUpperCase().replace(/^0+(?=.)/, '');

/** out: parseDrawing çıktısı; pass: scanDxfPass. Dönüş: çıkarılan kayıt sayısı */
export function fixDxfProxies(out, pass) {
  const want = pass?.ents || {}, bad = new Set();
  const wrong = (e) => {
    if (e?.type !== 'ACAD_PROXY_ENTITY') return false;
    const i = want[norm(e.handle)];
    if (!i?.raw || i.t !== 'ACAD_PROXY_ENTITY') return true; // dosyada böyle bir proxy yok
    return !!i.own && norm(e.ownerBlockRecordSoftId) !== norm(i.own);
  };
  const clean = (list) => { if (!Array.isArray(list) || !list.some(wrong)) return list; return list.filter((e) => { const w = wrong(e); if (w) bad.add(e); return !w; }); };
  out.entities = clean(out.entities);
  for (const b of out.blocks || []) b.entities = clean(b.entities);
  return bad.size;
}
