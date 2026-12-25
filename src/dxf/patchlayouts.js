// DXF yamasında pafta ekleme / silme / yeniden adlandırma / sıralama (src/dxf/patchwriter.js). Öncesinde pafta listesi değişince dosya
// baştan DXF 2004 olarak yazılıyor, VoltCAD'in modellemediği nesneler (görsel stil, tablo içeriği, XRECORD…) yitiyordu. Saf modül.
import { recVal, dictEntries, sectionOf } from './sourcedoc.js';

const up = (s) => String(s ?? '').trim().toUpperCase();
const SRC = '_srcLay';

/** Durum görüntüsü alınırken: paftanın kaynaktaki adı pafta nesnesinde durur (yeniden adlandırma böyle tanınır) */
export function stampLayouts(doc) {
  const names = [];
  for (const L of doc?.layouts || []) { L[SRC] = up(L.name); names.push(L[SRC]); }
  return names;
}
/** Pafta nesnesi → kaynaktaki adı ya da null (yeni). Kopyalanan pafta damgayı da taşır: yinelenen damgada adı değişmeyen önceliklidir */
function sourceNames(doc, names) {
  const was = new Set(names), out = new Map(), used = new Set(), ls = doc.layouts || [];
  const take = (L, n) => { if (!out.has(L) && was.has(n) && !used.has(n)) { used.add(n); out.set(L, n); } };
  const n = new Map(); for (const L of ls) if (L[SRC]) n.set(L[SRC], (n.get(L[SRC]) || 0) + 1);
  for (const L of ls) if (n.get(L[SRC]) === 1 || (L[SRC] && L[SRC] === up(L.name))) take(L, L[SRC]);
  for (const L of ls) take(L, L[SRC]);
  for (const L of ls) if (!L[SRC]) take(L, up(L.name)); // nesnesi yenilenen pafta (ortak çalışma): adıyla
  return out;
}
/**
 * Yazıcı ilk paftayı şablonun *Paper_Space bloğuna yazar; yama yeni paftayı ayrı blok olarak alabilsin diye ilk pafta yeniyse listenin
 * başına boş bir pafta konur (yamaya alınmaz). Dönen: gerekli mi
 */
export function firstIsNew(doc) {
  const names = doc?._srcSnap?.layNames, L = doc?.layouts?.[0];
  return !!names && !!L && !sourceNames(doc, names).has(L);
}
export const PAD_LAYOUT = 'VC_BOS_PAFTA';

/**
 * Pafta farkını kaynak üzerinde uygular. c: {S, snap, sLay, fLay, sB, fB, sTab, brName, sBlkByBr, dropRec, droppedBlocks, pe, tabDelta, stats}
 * Dönen: null (fark yok), false (yama uygulanamaz → tam yazım) ya da {ren: Map(YENİ → ESKİ), added: Set(pafta), names, moved: Set(kayıt), last}
 */
export function patchLayouts(doc, c) {
  const { S, snap, sLay, fLay, sB, fB, sTab, brName, sBlkByBr, dropRec, droppedBlocks, pe, tabDelta, stats } = c;
  const names = snap.layNames || [], src = sourceNames(doc, names), ls = doc.layouts || [];
  const was = new Set(names);
  for (const L of ls) { const n = up(L.name); if (!src.has(L) && n !== 'MODEL' && !was.has(n) && sLay.get(n)?.br) src.set(L, n); } // belgede gösterilmeyen boş kaynak paftasının adı: o pafta dolar
  // bütün paftalar silinip yenileri kondu (şablondan pafta alma): etkin (*Paper_Space) paftanın yerine geçecek kaynak paftası kalmadıysa ilk
  // yeni pafta onun kaydını alır (adı, içeriği, sayfa ayarı yenilenir); yoksa dosya baştan yazılırdı
  if (ls.length && !src.has(ls[0]) && !src.size) {
    const shown = names.filter((n) => brName.get(sLay.get(n)?.br) === '*PAPER_SPACE');
    if (shown.length && ![...sLay].some(([n, l]) => n !== 'MODEL' && !was.has(n) && l.br && sBlkByBr.has(l.br))) src.set(ls[0], shown[0]);
  }
  const same = ls.length === names.length && ls.every((L, i) => src.get(L) === names[i] && up(L.name) === names[i]);
  if (same) return null;
  const res = { ren: new Map(), added: new Set(), moved: new Set(), names: new Map() };
  const kept = new Set(src.values());
  for (const n of [...kept, ...names]) if (!sLay.get(n)?.br) return false;
  const sNodE = (() => { const sec = sectionOf(S, 'OBJECTS'); for (let i = sec.a + 1; i < sec.b; i++) if (S.recs[i].type === 'DICTIONARY') return dictEntries(S, S.recs[i]).find((e) => up(e.key) === 'ACAD_LAYOUT'); return null; })();
  const dict = sNodE?.h != null ? S.byHandle.get(sNodE.h) : null;
  if (dict == null) return false;
  const loName = (i) => { const r = S.recs[i]; let on = false; for (let k = r.s + 1; k < r.e; k++) { if (S.code[k] === 100) on = S.vl[k].trim() === 'AcDbLayout'; else if (on && S.code[k] === 1) return k; } return -1; };
  const brRec = (h) => sTab.get('BLOCK_RECORD')?.recs.find((i) => S.recs[i].h === h);
  const nameOf = (i) => { const r = S.recs[i]; for (let k = r.s + 1; k < r.e; k++) if (S.code[k] === 2) return k; return -1; };
  const set = (k, v) => pe.set(k, { to: k + 1, pairs: [[S.cl[k], v]] });

  // silinen paftalar: LAYOUT, blok kaydı, blok ve içeriği; etkin (*Paper_Space) pafta silinirse kalan ilk pafta onun yerini alır
  // (başka pafta, belgede gösterilmeyen boş bir kaynak paftasının adını aldıysa boş olan silinir)
  const now0 = new Set(ls.filter((L) => src.has(L) && src.get(L) !== up(L.name)).map((L) => up(L.name)));
  const del = [...names.filter((n) => !kept.has(n)), ...[...sLay.keys()].filter((n) => n !== 'MODEL' && !was.has(n) && !kept.has(n) && now0.has(n))];
  const activeDel = del.find((n) => brName.get(sLay.get(n).br) === '*PAPER_SPACE');
  let heir = null;
  if (activeDel) {
    heir = [...sLay].find(([n, l]) => n !== 'MODEL' && !del.includes(n) && l.br && sBlkByBr.has(l.br));
    if (!heir) return false;
  }
  for (const n of del) {
    const sl = sLay.get(n), b = sBlkByBr.get(sl.br), bri = brRec(sl.br);
    if (!b || bri == null) return false;
    dropRec(sl.rec); dropRec(bri); tabDelta.set('BLOCK_RECORD', (tabDelta.get('BLOCK_RECORD') || 0) - 1);
    for (let i = b.begin; i <= b.end; i++) dropRec(i);
    droppedBlocks.add(b);
    if (n === activeDel) { const sec = sectionOf(S, 'ENTITIES'); let on = false; for (let i = sec.a + 1; i < sec.b; i++) { const r = S.recs[i]; if (!/^(VERTEX|ATTRIB|SEQEND)$/.test(r.type)) on = r.own === sl.br; if (on) dropRec(i); } }
    sLay.delete(n);
    stats.layoutsDropped = (stats.layoutsDropped || 0) + 1;
  }
  if (heir) {
    const b = sBlkByBr.get(heir[1].br), kB = nameOf(b.begin), kR = nameOf(brRec(heir[1].br)), nm = '*Paper_Space';
    set(kR, nm); set(kB, nm);
    for (let k = kB + 1; k < S.recs[b.begin].e; k++) if (S.code[k] === 3) { set(k, nm); break; }
    for (let i = b.begin + 1; i < b.end; i++) res.moved.add(i); // etkin paftanın nesneleri ENTITIES bölümünde durur
    brName.set(heir[1].br, '*PAPER_SPACE');
  }
  // yeniden adlandırma: LAYOUT kaydı ve sözlük anahtarı
  const now = [];
  for (const L of ls) {
    const n = src.get(L), nu = up(L.name);
    if (!n) continue;
    const sl = sLay.get(n);
    now.push([nu, sl]);
    if (recVal(S, S.recs[sl.rec], 1) == null || n === nu) continue;
    const k = loName(sl.rec), e = dictEntries(S, S.recs[dict]).find((x) => x.h === S.recs[sl.rec].h);
    if (k < 0 || !e) return false;
    set(k, L.name); set(e.k, L.name);
    res.ren.set(nu, n); res.names.set(n, L.name);
    stats.layoutsRenamed = (stats.layoutsRenamed || 0) + 1;
  }
  for (const n of res.ren.values()) sLay.delete(n);
  for (const [nu, sl] of now) sLay.set(nu, sl);
  // sekme sırası (71)
  let last = 0;
  const tabs = ls.map((L) => { const n = src.get(L), sl = n && sLay.get(up(L.name)); if (!sl) return null; const r = S.recs[sl.rec]; let on = false, k71 = -1; for (let k = r.s + 1; k < r.e; k++) { if (S.code[k] === 100) on = S.vl[k].trim() === 'AcDbLayout'; else if (on && S.code[k] === 71) { k71 = k; break; } } return { k71, v: k71 >= 0 ? parseInt(S.vl[k71], 10) || 0 : 0 }; });
  const ordered = tabs.every((x, i) => (x ? x.v > (tabs.slice(0, i).filter(Boolean).at(-1)?.v ?? 0) : tabs.slice(i).every((y) => !y)));
  if (!ordered) tabs.forEach((x, i) => { if (x && x.k71 >= 0 && x.v !== i + 1) set(x.k71, String(i + 1)); });
  for (const [, l] of sLay) { const r = S.recs[l.rec]; let on = false; for (let k = r.s + 1; k < r.e; k++) { if (S.code[k] === 100) on = S.vl[k].trim() === 'AcDbLayout'; else if (on && S.code[k] === 71) last = Math.max(last, parseInt(S.vl[k], 10) || 0); } }
  // yeni paftalar: LAYOUT ve sözlük girdisi taze kayıttan gelir (matchDict), blok ayrı adla eklenir
  const bNames = new Set([...sB, ...fB].map((b) => up(b.name)));
  res.renames = new Map(); res.blocks = []; res.tabOf = new Map();
  ls.forEach((L, i) => {
    if (src.get(L)) return;
    const fl = fLay.get(up(L.name)), fb = fl && fB.find((b) => b.br === fl.br);
    if (!fb || up(fb.name) === '*PAPER_SPACE') { res.bad = true; return; }
    let n = 0; while (bNames.has(`*PAPER_SPACE${n}`)) n++;
    bNames.add(`*PAPER_SPACE${n}`); res.renames.set(fb.name, `*Paper_Space${n}`);
    res.blocks.push(fb); res.added.add(L); res.tabOf.set(fl.rec, ordered ? ++last : i + 1);
    stats.layoutsAdded = (stats.layoutsAdded || 0) + 1;
  });
  return res.bad ? false : res;
}
/** Yeni paftanın bloğundan alınmayacak kayıtlar: genel pencere dışındaki pencereler (x2Patch kendi alanları ve katman ayarlarıyla ekler) */
export function skipViewports(F, fb) {
  const out = new Set(); let n = 0;
  for (let i = fb.begin + 1; i < fb.end; i++) if (F.recs[i].type === 'VIEWPORT' && n++) out.add(i);
  return out;
}
