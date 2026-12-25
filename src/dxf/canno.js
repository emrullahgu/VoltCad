// CANNOSCALE'in (geçerli ek açıklama ölçeği) DXF'e yazılması: kök sözlük → AcDbVariableDictionary → CANNOSCALE (DICTIONARYVAR).
// Düzen AutoCAD dosyalarından doğrulanmıştır (samples/example_2000.dxf): 100 DictionaryVariables, 280 0, 1 <ölçek adı>.
// Ad, dosyanın ACAD_SCALELIST sözlüğündeki bir SCALE kaydının adı olmalıdır; kaydı yazılamayan ad yazılmaz.
// Kullanan: src/dxf/nativerec.js (tam yazım), src/dxf/patchwriter.js (kaynak yaması). DWG R2000 hattında yazılmaz (SCALE nesnesi yok).
import { cfgOf, curN, nOfName } from '../annoscale.js';
import { scaleListOf, resolveScale, scaleN } from '../scalelist.js';

const near = (a, b) => Math.abs(a - b) <= 1e-6 * Math.max(1, Math.abs(a), Math.abs(b));
const up = (s) => String(s ?? '').trim().toUpperCase();

/**
 * Yazılacak ölçek {name, paper, drawing, same} ya da null (çizimde ek açıklama ayarı yok).
 * same: kaynak dosyanın CANNOSCALE'i zaten bu ölçek (kaynağın adı kullanılır)
 */
export function cannoOut(doc) {
  if (!doc?.annoscale || doc.isPaper) return null;
  const N = curN(doc), nat = doc._nat;
  if (!(N > 0)) return null;
  const kept = !!nat && near(nat.cannoN ?? NaN, N); // ölçek yüklemedekiyle aynı: kaynağın kaydı (yoksa yokluğu) korunur
  if (kept && !nat.canno) return null;
  const own = scaleListOf(doc), has = (nm) => own.some((s) => up(s.name) === up(nm)); // geçerli ölçek SCALELISTEDIT ile yeniden adlandırıldı: yeni ad yazılır
  const renamed = !!nat?.canno && up(cfgOf(doc).cur) !== up(nat.canno) && !has(nat.canno) && has(cfgOf(doc).cur);
  const list = [...(nat?.scales || []), ...scaleListOf(doc)].filter((s) => s.paper > 0 && s.drawing > 0);
  const old = nat?.canno && list.find((s) => up(s.name) === up(nat.canno));
  if (nat?.canno && !renamed && (kept || near(old ? scaleN(old) : nOfName(doc, nat.canno), N))) return { ...(old || resolveScale([], nat.canno)), name: nat.canno, same: true };
  const name = cfgOf(doc).cur, r = list.find((s) => up(s.name) === up(name)) || resolveScale(scaleListOf(doc), name);
  if (r && near(scaleN(r), N)) return { name: r.name, paper: r.paper, drawing: r.drawing, same: false };
  const eq = list.find((s) => near(scaleN(s), N)); // ad kaynakta başka orana ait: eş orandaki kayıt
  return eq ? { name: eq.name, paper: eq.paper, drawing: eq.drawing, same: false } : null;
}

/** Tam yazım (bütün sonlandırıcılardan sonra). d: {nodDict, addToDict, scaleHandles} (nativerec.js) */
export function writeCanno(w, { nodDict, addToDict, scaleHandles }) {
  const c = cannoOut(w.doc);
  if (!c || !scaleHandles(w).has(up(c.name))) return false;
  const { P } = w, KEY = 'ACDBVARIABLEDICTIONARY';
  if (!nodDict(w, KEY)) {
    const os = w.find((p, i) => p[0] === 0 && p[1] === 'SECTION' && P[i + 1]?.[1] === 'OBJECTS');
    const ri = os < 0 ? -1 : w.find((p) => p[0] === 0 && p[1] === 'DICTIONARY', os);
    if (ri < 0) return false;
    let e = ri + 1; while (e < P.length && P[e][0] !== 0) e++;
    const root = P.slice(ri, e).find((p) => p[0] === 5)?.[1], h = w.H();
    if (!root || P.slice(ri, e).some((p) => p[0] === 3 && up(p[1]) === KEY)) return false;
    P.splice(e, 0, [3, 'AcDbVariableDictionary'], [350, h]);
    P.splice(w.find((p) => p[0] === 0 && p[1] === 'ENDSEC', os), 0, [0, 'DICTIONARY'], [5, h], [102, '{ACAD_REACTORS'], [330, root], [102, '}'], [330, root], [100, 'AcDbDictionary'], [281, '1']);
  }
  const d = nodDict(w, KEY);
  if (!d) return false;
  let vh = null;
  for (let i = d.s + 1; i < d.e; i++) if (P[i][0] === 3 && up(P[i][1]) === 'CANNOSCALE') vh = P[i + 1]?.[1];
  if (!vh) return addToDict(w, KEY, 'CANNOSCALE', 'DICTIONARYVAR', [[100, 'DictionaryVariables'], [280, '0'], [1, w.enc(c.name)]], w.H());
  const at = w.find((p, i) => p[0] === 0 && p[1] === 'DICTIONARYVAR' && P[i + 1]?.[1] === vh);
  if (at < 0) return false;
  for (let i = at + 1; i < P.length && P[i][0] !== 0; i++) if (P[i][0] === 1) { P[i] = [1, w.enc(c.name)]; return true; }
  return false;
}

/** Kaynak yaması: kaynaktaki CANNOSCALE kaydının değeri. entries: patchwriter dictEntries. Kayıt yoksa taze yazımdan sözlük girdisi olarak alınır */
export function patchCanno(S, nod, pe, doc, entries) {
  const c = cannoOut(doc);
  if (!c || c.same || nod < 0) return false;
  const rec = (i, key) => { const h = i == null ? null : entries(S, S.recs[i]).find((e) => up(e.key) === key)?.h; return h ? S.byHandle.get(h) : null; };
  const i = rec(rec(nod, 'ACDBVARIABLEDICTIONARY'), 'CANNOSCALE'), r = i == null ? null : S.recs[i];
  if (r?.type !== 'DICTIONARYVAR') return false;
  for (let k = r.s + 1; k < r.e; k++) if (S.code[k] === 1) { pe.set(k, { to: k + 1, pairs: [[S.cl[k], c.name]] }); return true; }
  return false;
}
