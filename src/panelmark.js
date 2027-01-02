// Çizime yerleştirilen tek hat + pano cetveli ve kolon şeması, yerleştirildiği andaki sonucu taşır ("Uygun", ana şalter, adlar) ve
// kendiliğinden yenilenmez. Başlık yazısındaki _panoCiz işareti (tür|özet|pano adı) cetvel sonradan değişince bunu bildirmeyi sağlar.
// Özet dilden bağımsızdır: belge dilini değiştirmek çizimi eski yapmaz. KORUMA grafiği de aynı işareti taşır.
// Çizimin her nesnesinde _cizim üyelik işareti (anahtar|sıra/toplam|x|y|katman; x, y yazı boyu biriminde ekleme noktasından) vardır: SEMAGUNCELLE
// yalnız programın çizdiği nesneleri yeniler, elle eklenenlere ve çizimden elle kopyalanan parçalara dokunmaz. Saf mantık, DOM yok. Kurallar ve komut: src/ext/placed.js, src/ext/cabinet.js PANO.CIZIMESKI
import { cableShown } from './cabletext.js';
import { NORMAL_MODE } from './net/opmodes.js';

export const PLACED_FLAG = '_panoCiz', MEMBER_FLAG = '_cizim';
export const hash = (s) => { let a = 0x811c9dc5, b = 5381; for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); a = Math.imul(a ^ c, 0x01000193) >>> 0; b = (Math.imul(b, 33) + c) >>> 0; } return a.toString(36) + b.toString(36); };
const r2 = (v) => (v == null || v === '' || !Number.isFinite(+v) ? null : Math.round(+v * 100) / 100 + 0); // çizimde en çok iki hane yazılır
const r1 = (v) => (Number.isFinite(+v) ? Math.round(+v * 10) / 10 : null); // akım bir haneyle yazılır
const cable = (o) => [cableShown(o, (s) => s) ?? '', +o?.n || 1];
/** Elle seçilen kompakt şalter (125 A'e kadar): şemada adı ve ani açma notu değişir. Seçilmemişse işaret eskisiyle aynı kalır */
const forced = (kind, In) => (kind === 'MCCB' && !(In > 125) ? ['MCCB'] : []);
const rowSig = (c) => [String(c.no), c.virtual ? '' : c.desc || '', c.phase, r2(c.P), r2(c.cos), r2(c.I), c.InUsed ?? c.In ?? null, c.curve || '', r2(c.Ii), c.rcd ? [c.rcdIdn, c.rcdType] : 0, cable(c), r2(c.L), r2(c.pct), r2(c.IzC), c.okIz ?? null, ...forced(c.devKind, c.InUsed), ...(c.IrUsed ? ['Ir', r1(c.IrUsed)] : []), ...(c.loadMode ? ['mod', r1(c.Imax)] : [])]; // tali pano çıkışında yazılan akım işletme modundan gelebilir
const boxSig = (p, r) => [p.name, p.parent || '', r2(r?.Pk), r2(r?.Pt), r?.main ?? null, r2(r?.feed?.pct), r2(r?.cumFeed), cable(p.feeder), r2(p.feeder?.L), ...(r?.mainIr ? ['Ir', r1(r.mainIr)] : [])];

/** Cetveli çizimle uyumsuz devreler (autocircuit.js driftFor çıktısı), işaret için dilden bağımsız */
export const driftKeys = (drift) => [...new Set((drift || []).map((d) => `${d.pano}/${d.no}`))].sort();
/** Çizimdeki "en büyük giriş akımı" satırı (mainModeNote): akım ve modun adı; satır yazılmıyorsa işaret eskisiyle aynı kalır. Programın verdiği ad dile göre değişir, kimliğiyle girer */
const modeSig = (q) => (q?.over ? ['mod', r1(q.I), q.modeId === NORMAL_MODE.id ? q.modeId : q.mode] : []);
/** Sonuç satırındaki kapsam notları (withstandNote, loadFlowNote): dayanımı kanıtlanamayan devreler ve nedeni. Eski sürümün düz "UYGUN" yazısı eski sayılır; not yoksa işaret değişmez */
const scopeSig = (r) => { const w = r.rows.filter((c) => c.wst?.status === 'unchecked').map((c) => [String(c.no), c.wst.why]), l = (r.lfMiss || []).map((x) => x.k); return w.length || l.length ? ['kapsam', w, l] : []; };
/** Tek hat + cetvel işareti. st: panelStatus(pn, res). drift: driftKeys; doluyken çizilen sonuç "uygun" değildir, boşken işaret eskisiyle aynı kalır. text: çizilen özet satırları (panel.js panelMarkOf); boşken rc.8 öncesinin işaretidir */
export const panelMark = (pn, res, st, drift = [], text = '') => `tek|${hash(JSON.stringify([boxSig(pn, res), res.rows.map(rowSig), r2(res.ks), r2(res.demand?.k), r2(res.It), r2(res.Imax), [pn.mainRcd || 0, pn.mainRcdType || ''], st.status, st.bad, st.unk, st.level.map((q) => q.code), ...scopeSig(res), ...forced(pn.mainKind, res.main), ...modeSig(res.netLoad), ...(drift.length ? ['uyumsuz', drift] : [])]))}${text && hash(text).slice(0, 6)}|${pn.name}`;
/** Özeti işarete girmeyen eski sürümün çizimi: yazıları bugünkü şebeke sistemini ve faz yüklerini taşıyor mu. Cetveli silinmiş çizimde karşılaştırılacak yazı yoktur */
export function oldTextSame(texts, res, nf) {
  const s = texts.join(' ').replace(/\s+/g, ' '), dig = (v) => String(v).replace(/[^0-9]/g, '');
  const ph = /L1=([^=]*?) kW L2=([^=]*?) kW L3=([^=]*?) kW/.exec(s);
  if (!ph) return !/L1=/.test(s) && texts.length > 0;
  const sys = [...s.slice(ph.index).matchAll(/: (TN-C-S|TN-C|TN-S|TT|IT)(?![A-Za-z0-9-])( \()?/g)];
  return ['L1', 'L2', 'L3'].every((k, i) => dig(ph[i + 1]) === dig(nf(res.phases[k]))) && (res.sys ? sys.some((m) => m[1] === res.sys && !!m[2] === !!res.sysAssumed) : !sys.length);
}
/** Kolon şeması işareti (bütün panolar) */
export const riserMark = (list, res) => `kolon|${hash(JSON.stringify(list.map((p) => [...boxSig(p, res.get(p.name)), r2(res.get(p.name)?.Ik3), ...(res.get(p.name)?.cumUnk ? ['?'] : [])])))}|`; // bilinmeyen düşüm "?" yazılır; bilinende eski sürümün işareti aynı kalır
export const parsePlaced = (v) => { const m = /^(tek|kolon|koruma|tcc|ges|gorunus|metraj)\|([0-9a-z]{2,20})\|([^]*)$/.exec(typeof v === 'string' ? v : ''); return m ? { kind: m[1], sig: m[2], name: m[3] } : null; };

/** KORUMA grafiği işareti. m: chartModel sonucu; hatalı modelde null */
export const chartMark = (m, st) => {
  if (!m || m.error) return null;
  const n = (v) => (Number.isFinite(+v) ? +(+v).toPrecision(5) : null), devs = (st?.devices || []).map((d) => [d.name || '', d.kind, ...['U', 'U1', 'U2', 'Sr', 'uk', 'In', 'Ii'].map((k) => n(d[k])), d.conn || '', d.type || '', d.curve || '']);
  return `koruma|${hash(JSON.stringify([st?.title || '', devs, n(m.Ub), n(m.I0), n(m.I1), n(m.T0), n(m.T1), m.curves.map((c) => c.pts.map((q) => q.map(n))), m.vlines.map((v) => [n(v.I), v.dev || '']), m.marks.map((k) => [n(k.I), n(k.t), k.shape])]))}|`;
};

/** TCC grafiği işareti. m: runStudy().chart; yazılar dile göre değiştiğinden cihazlar adlarıyla, eğriler sayılarıyla girer */
export const tccMark = (m, st) => {
  const n = (v) => (Number.isFinite(+v) ? +(+v).toPrecision(5) : null), P = (l) => l.map((q) => q.map(n));
  return `tcc|${hash(JSON.stringify([m.title, (st?.devices || []).map((d) => d.name || ''), n(m.Ub), n(m.I0), n(m.I1), n(m.T0), n(m.T1), m.curves.map((c) => P(c.pts)), (m.bands || []).map((b) => [P(b.lo), P(b.hi)]), m.vlines.map((v) => n(v.I)), m.marks.map((k) => [n(k.I), n(k.t), k.shape])]))}|`;
};

/**
 * Yerleştirilen çizim türleri: {whole: silinen bölüm de geri çizilir (eksik şema eski sayılır), k: işaretli yazının boyu / h, now(ctx, ad) → güncel işaret | null, draw(ctx, ad, [x, y], h) → nesneler}.
 * Kaydeden: src/ext/cabinet.js, mvprot.js, tccview.js, pvelec.js, placed.js. ctx: kural bağlamı (src/rules.js createContext)
 */
export const PLACED = {};
/**
 * Pano ön görünüşü (PANOGORUNUS) bloktur: işaret bloktaki başlık yazısındadır. sig: çizilen içeriğin özeti (dilden bağımsız), n: bloğun nesne
 * sayısı (blok elle değiştirildiyse yerinde yenilenmez). Kaydeden: src/ext/cabinet.js {stale(ctx) → görünüşler, renew(ctx, görünüşler) → {done, left, hooks}}
 */
export const frontMark = (name, content, n) => `gorunus|${hash(content)}|${n}:${name}`;
export const parseFront = (v) => { const m = parsePlaced(v), q = m?.kind === 'gorunus' && /^(\d+):/.exec(m.name); return q ? { mark: v, n: +q[1] } : null; };
/** Bloğun işareti; dosyadan açılan çizimde INSERT'in (ins) XDATA'sından gelir */
export const frontMarkOf = (b, ins = null) => { for (const e of b?.entities || []) { const m = e?.[PLACED_FLAG] && parseFront(e[PLACED_FLAG]); if (m) return m; } return parseFront(ins?._cabCiz); };
export const FRONT = { stale: () => [], renew: null };
const refPoint = (e) => (e.type === 'TEXT' && (e.halign || e.valign) && e.endPoint) || e.startPoint || e.insertionPoint || e.vertices?.[0];
/** Çizimin nesnelerine üyelik işareti koyar. at, h: çizimi üreten işlevin ekleme noktası ve boyu; mark: anchor yazısının işareti */
export function tagDrawing(ents, [x, y], h, mark, anchor = ents.find((e) => e.type === 'TEXT')) {
  const m = parsePlaced(mark), key = m && hash(`${m.kind}|${m.name}`), r = (v) => Math.round(v * 1e5) / 1e5 + 0;
  if (!m || !anchor) return ents;
  for (const [i, e] of ents.entries()) { const p = refPoint(e); e[MEMBER_FLAG] = `${key}|${i}/${ents.length}|${r((p.x - x) / h)}|${r((p.y - y) / h)}|${e.layer}`; }
  anchor[PLACED_FLAG] = mark;
  return ents;
}
export const parseMember = (v) => { const m = /^([0-9a-z]{2,20})\|(\d+)\/(\d+)\|(-?[\d.]+(?:e-?\d+)?)\|(-?[\d.]+(?:e-?\d+)?)\|([^]+)$/.exec(typeof v === 'string' ? v : ''); return m ? { key: m[1], i: +m[2], n: +m[3], x: +m[4], y: +m[5], layer: m[6] } : null; };

/** İşaretli yazıdan çizimin bugünkü yeri: {at, h, rot, to(x, y)}; üyelik işareti yoksa null */
function frameOf(e) {
  const m = parsePlaced(e[PLACED_FLAG]), g = parseMember(e[MEMBER_FLAG]), k = PLACED[m?.kind]?.k, p = refPoint(e);
  if (!g || !k || !(e.textHeight > 0)) return null;
  const h = e.textHeight / k, rot = e.rotation || 0, c = Math.cos(rot) * h, s = Math.sin(rot) * h, at = [p.x - g.x * c + g.y * s, p.y - g.x * s - g.y * c];
  return { key: g.key, at, h, rot, to: (x, y) => [at[0] + x * c - y * s, at[1] + x * s + y * c] };
}

/**
 * Üyeleri çizimlerine dağıtır. Kopyalanmış çizimlerin üyeleri aynı anahtarı taşır: nesne, beklenen yerine en yakın olduğu çizimindir. Bir çizimde
 * her sıradan bir nesne vardır; fazlası elle kopyalanmış parça ya da başlığı silinmiş kopyadır (stray), hiçbir çizimin sayılmaz.
 */
function membersOf(doc) {
  const frames = new Map(), own = new Map(), stray = [];
  for (const id of doc?.order || []) { const e = doc.items.get(id)?.e; if (e?.[PLACED_FLAG]) { const f = frameOf(e); if (f) { frames.set(id, f); own.set(id, new Map()); } } }
  for (const id of doc?.order || []) {
    const e = doc.items.get(id)?.e, g = e?.[MEMBER_FLAG] ? parseMember(e[MEMBER_FLAG]) : null, p = g && refPoint(e);
    if (!p) continue;
    let best = null, d = Infinity;
    for (const [a, f] of frames) if (f.key === g.key) { const [x, y] = f.to(g.x, g.y), q = Math.hypot(p.x - x, p.y - y) / f.h; if (q < d) { d = q; best = a; } }
    const m = { id, e, g, d }, l = own.get(best), was = l?.get(g.i);
    if (!l || (was && was.d <= d)) stray.push(m); else { if (was) stray.push(was); l.set(g.i, m); }
  }
  return { frames, own, stray };
}

/**
 * Eski çizimleri yerinde yeniden üretir (gone: silinecekler, ents: yeni nesneler; çizime çağıran yazar): aynı köşe, boy, dönüklük ve katman.
 * @param {{kind, name, id}[]} list stalePlaced çıktısı @param {(e, rot, at) => void} rotate nesneyi yerinde döndürür
 * @returns {{gone: object[], ents: object[], done: object[], left: (object & {why: 'gone'|'old'|'locked'|'moved'|'error', msg?: string})[]}}
 */
export function redrawPlaced(doc, list, ctx, rotate) {
  const { frames, own } = membersOf(doc), out = { gone: [], ents: [], done: [], left: [] };
  for (const x of list) {
    const f = frames.get(x.id), mine = [...(own.get(x.id)?.values() || [])], w = PLACED[x.kind], leave = (why, msg) => out.left.push({ ...x, why, msg });
    if (x.gone) { leave('gone'); continue; }
    if (!f) { leave('old'); continue; }
    if (mine.some((m) => doc.isLocked({ e: m.e }))) { leave('locked'); continue; }
    const far = (l) => l.filter((m) => m.d / w.k >= 0.5).length, apart = [...new Set(mine.map((m) => m.g.layer))].some((L) => { const l = mine.filter((m) => m.g.layer === L), n = far(l); return n > 2 && n * 2 > l.length; });
    if (apart || far(mine) * 2 > mine.length) { leave('moved'); continue; } // aynalanmış ya da bir bölümü (cetvel gibi) ayrı taşınmış
    const all = mine[0]?.g.n || 0, kept = new Set(mine.map((m) => m.g.layer));
    if (mine.length * 10 < all) { leave('moved'); continue; } // yalnız başlığı kopyalanmış ya da çoğu silinmiş
    let ents;
    try { ents = w.draw(ctx, x.name, f.at, f.h); if (mine.length < all && !w.whole) ents = ents.filter((e) => kept.has(e.layer)); } // bütünüyle silinmiş bölüm (cetvel gibi) geri gelmez
    catch (err) { leave('error', err.message); continue; }
    const now = new Map(); // üretilen katman → nesnelerin çoğunun şimdiki katmanı
    for (const m of mine) { const c = now.get(m.g.layer) || now.set(m.g.layer, new Map()).get(m.g.layer); c.set(m.e.layer, (c.get(m.e.layer) || 0) + 1); }
    for (const e of ents) { const c = now.get(e.layer); if (c) e.layer = [...c].sort((a, b) => b[1] - a[1])[0][0]; if (f.rot) rotate(e, f.rot, f.at); }
    out.gone.push(...mine.map((m) => ({ id: m.id, before: structuredClone(m.e), after: null }))); out.ents.push(...ents);
    out.done.push(x);
  }
  return out;
}

/**
 * Cetvelle artık aynı olmayan yerleştirilmiş çizimler.
 * @param {(m: {kind, name}, old: {mark, texts: () => string[]}) => string|null} now güncel işaret; pano projede yoksa null. old: çizimdeki işaret ve çizimin yazıları
 * @returns {{kind: string, name: string, id, uid: string, gone: boolean}[]}
 */
export function stalePlaced(doc, now, kinds = ['tek', 'kolon']) {
  const out = []; let own = null;
  const texts = (id) => { own ||= membersOf(doc).own; return [...(own.get(id)?.values() || [])].sort((a, b) => a.g.i - b.g.i).filter((x) => x.e.type === 'TEXT').map((x) => String(x.e.text ?? '')); };
  for (const id of doc?.order || []) {
    const e = doc.items.get(id)?.e, m = e?.[PLACED_FLAG] ? parsePlaced(e[PLACED_FLAG]) : null;
    if (!m || !kinds.includes(m.kind)) continue;
    const cur = now(m, { mark: e[PLACED_FLAG], texts: () => texts(id) });
    if (cur !== e[PLACED_FLAG]) out.push({ kind: m.kind, name: m.name, id, uid: e.uid || '', gone: cur == null });
  }
  return out;
}

const BY_LAYER = { 'E-KOLON': 'kolon', 'E-KORUMA-TCC': 'koruma', 'E-TCC': 'tcc', 'E-METRAJ': 'metraj' };
/** İşareti olmayan (eski sürümde yerleştirilmiş ya da başlığı silinmiş) çizimler: güncelliği bilinemez. [{kind, text, uid, name?}]; name: FV şemasının tasarımı, güncelliği yazılarından bilinir (sldDrift) */
export function unmarkedPlaced(doc) {
  const out = [], seen = { 'E-KOLON': null, 'E-KORUMA-TCC': null, 'E-TCC': null, 'E-METRAJ': null }, ges = new Map(); let fv = null; // fv: tasarım kimliği yazılmamış (rc.5 ve öncesi) FV şeması
  for (const id of doc?.order || []) {
    const e = doc.items.get(id)?.e;
    if (e?.type !== 'TEXT') continue;
    if (e.pvSld) { const g = ges.get(e.pvSld) || ges.set(e.pvSld, { ok: false, name: e.pvSld, uid: e.uid || '' }).get(e.pvSld); g.ok ||= !!e[PLACED_FLAG]; } else if (e.layer === 'FV-TEKHAT-YAZI') fv ??= e.uid || '';
    if (e.layer === 'E-TEK-HAT') { if (e.colorIndex === 2 && !e[PLACED_FLAG]) out.push({ kind: 'tek', text: String(e.text || ''), uid: e.uid || '' }); } else if (e.layer in seen) { if (e[PLACED_FLAG]) seen[e.layer] = false; else seen[e.layer] ??= e.uid || ''; }
  }
  for (const [layer, uid] of Object.entries(seen)) if (uid || uid === '') out.push({ kind: BY_LAYER[layer], text: '', uid });
  for (const x of ges.values()) if (!x.ok) out.push({ kind: 'ges', name: x.name, text: '', uid: x.uid });
  if (fv != null && !ges.size) out.push({ kind: 'ges', text: '', uid: fv });
  const lost = new Map(), told = new Set(out.map((x) => x.uid)); // başlığı silinmiş kopya: çizimin en az yarısı sahipsiz
  for (const m of membersOf(doc).stray) lost.set(m.g.key, [...(lost.get(m.g.key) || []), m]);
  for (const l of lost.values()) {
    const L = l[0].g.layer, kind = BY_LAYER[L] || (L.startsWith('FV-') ? 'ges' : 'tek');
    if (new Set(l.map((m) => m.g.i)).size * 2 >= l[0].g.n && !l.some((m) => told.has(m.e.uid || ''))) out.push({ kind, text: '', uid: l[0].e.uid || '' });
  }
  return out;
}
