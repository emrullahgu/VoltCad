// Dış referans dosyasındaki PDF altlıkları (r6). Ana çizimde altlığı src/dxfpass.js kurar; dış referans içeriği ise doğrudan ayrıştırıcı
// çıktısından (db) alınır ve orada PDFUNDERLAY yalnız ham kayıttır: referanstaki altlık hiç görünmüyordu. Çağıran: src/ext/xref.js. Saf modül.
import { entityFromRaw, xdataTagsFromLibredwg } from '../dxfpass.js';
import { sourceDefs, underlayFromRaw } from './pdfunder.js';
import { restorePdfFrames } from './pdfdwg.js';
import { isSpaceBlock } from './image.js';

const normH = (h) => String(h ?? '').trim().toUpperCase().replace(/^0+/, '');

/** db.entities ve db.blocks'a altlıkları ekler, R2000 çerçevelerini altlığa çevirir (yerinde). Dönüş: kurulan altlık sayısı */
export function adoptXrefUnderlays(db) {
  const pass = db?.pass?.ents ? db.pass : null, nat = pass?.nat || db?.nat || null, lists = [db?.entities, ...(db?.blocks || []).map((b) => b?.entities)].filter(Array.isArray);
  const by = new Map();
  for (const l of lists) for (const e of l) { const h = normH(e?.handle); if (h && !by.has(h)) by.set(h, e); }
  let n = 0;
  // R2000 DWG'ye çerçeve olarak yazılmış altlıklar
  const frames = [];
  const frame = (e, xd) => { if (e?.type !== 'LWPOLYLINE' || !xd?.length || e._pass) return; e._pass = { xd }; frames.push(e); };
  if (pass) for (const [h, x] of Object.entries(pass.ents)) frame(by.get(normH(h)), x?.xd);
  else for (const e of by.values()) if (e?.type === 'LWPOLYLINE' && e.xdata?.length) frame(e, xdataTagsFromLibredwg(e.xdata));
  n += restorePdfFrames(frames);
  for (const e of frames) delete e._pass;
  // gerçek PDFUNDERLAY kayıtları
  const src = pass ? pass.ents : nat?.ents || {}, raws = Object.entries(src).filter(([h, x]) => x?.t === 'PDFUNDERLAY' && x.raw && !by.has(normH(h)));
  if (!raws.length) return n;
  const defs = sourceDefs(pass ? { _passNod: { keys: Object.fromEntries(Object.entries(pass.nod || {}).map(([k, h]) => [k, normH(h)])), objs: pass.objs || {} } } : { _pdfDefs: nat.pdf || [] });
  const ms = pass?.ms || normH((db.blocks || []).find((b) => /^\*model_space$/i.test(b?.name))?.handle);
  for (const [h, x] of raws) {
    const g = underlayFromRaw(x.raw, defs, x.xd || xdataTagsFromLibredwg(x.common?.xdata));
    if (!g) continue;
    const e = Object.assign(entityFromRaw(x.t, h, x.raw), x.common, { handle: h }, g);
    delete e.xdata;
    const sym = nat?.syms?.[x.own], blk = pass ? x.blk : sym?.[0] === 'BLOCK_RECORD' ? sym[1] : null;
    if (blk && !isSpaceBlock(blk)) { const b = (db.blocks || []).find((q) => q?.name === blk); if (!b) continue; (b.entities ||= []).push(e); }
    else if (pass ? (!x.own || normH(x.own) === normH(ms)) && !x.ps && !/^\*paper_space/i.test(blk || '') : x.mode === 2 || /^\*model_space$/i.test(blk || '')) (db.entities ||= []).push(e);
    else continue; // kâğıt uzayı dış referansta gösterilmez
    n++;
  }
  return n;
}
