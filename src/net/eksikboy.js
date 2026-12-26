// Uzunluğu / kesiti girilmemiş kablo dalları (ve reaktansı girilmemiş bara kanalları) — saf mantık.
//
// Böyle bir dalın empedansı çözümde sıfır alınır; sonuçlar yalnız bir yöndeki sınırdır: gerilim düşümü olduğundan küçük,
// kısa devre akımı olduğundan büyük çıkar. Bu dallara bağlı düğümlerde "sınır aşıldı" kesindir, "uygun" denemez.
const num = (v) => (v === '' || v == null || !Number.isFinite(+v) ? null : +v);

/** Dalın empedansı bilinmiyor mu? Açıkça yazılmış 0 m (kablosuz bağlantı) bilinen bir değerdir. */
export function cableUnknown(c) {
  const L = num(c?.L);
  if (L == null || L < 0) return true;
  if (L === 0) return false;
  return c.busway ? !(num(c.busway.R20) > 0) : !(num(c.S) > 0);
}

/** Bara kanalının boyu ve R′20'si var, X′ değeri yok mu? (Empedans yalnız alt sınır; açıkça yazılmış 0 bilinen değerdir.) */
export const buswayXUnknown = (c) => !!c?.busway && num(c.L ?? c.busway.L) > 0 && !(num(c.busway.X) >= 0 && num(c.busway.X) != null);

/** Kaynak empedansı bilinmiyor mu: hiç yok ya da trafonun Sr / uk'si girilmediği için yalnız OG şebekesinin (küçük) empedansı var */
export const sourceZUnknown = (n, Z) => !!n?.mvOnly || (/trafo$/.test(n?.srcKind || '') && !(num(n.params?.Sr) > 0 && num(n.params?.uk) > 0)) || !(Math.hypot(Z?.re || 0, Z?.im || 0) > 0);

/**
 * İç empedansı bilinmeyen kaynağın (Sr / uk ya da S"kQ girilmemiş; evirici: akım sınırı modellenmez) beslediği düğümler. Çözümde kaynak ideal
 * alınır: gerilim çökmesi ve dengesizlik olduğundan küçük çıkar. known: empedansı başka yoldan verilen kaynaklar (jeneratör x′d).
 * @returns {{names: string[], nodes: Set<string>}}
 */
export function idealSourceNodes(M, net, known = new Map()) {
  const src = net.sources.filter((s) => !known.has(s.id) && sourceZUnknown(M.nodes.get(s.id), s.Z));
  return { names: src.map((s) => s.name), nodes: src.length ? connectedNodes(src.map((s) => s.id), net.branches) : new Set() };
}

/** Verilen düğümlerle aynı adada (dallarla bağlı) olan bütün düğümler */
export function connectedNodes(from, edges) {
  const adj = new Map();
  for (const e of edges) for (const [p, q] of [[e.a, e.b], [e.b, e.a]]) { if (!adj.has(p)) adj.set(p, []); adj.get(p).push(q); }
  const seen = new Set(from), st = [...from];
  while (st.length) for (const q of adj.get(st.pop()) || []) if (!seen.has(q)) { seen.add(q); st.push(q); }
  return seen;
}

/**
 * Bilinmeyen dallardan etkilenen düğümler. Dal çıkarılınca kaynaksız kalan taraf etkilenir; iki yanı da kaynaklıysa ya da
 * dal bir göz üzerindeyse o parçanın bütünü etkilenmiş sayılır (güvenli taraf).
 * @param {{id, a, b, label}[]} unknown @param {{id, a, b}[]} edges enerjili bütün dallar @param {string[]} sources
 * @returns {Map<string, string[]>} düğüm → eksik dalların adları
 */
export function affectedNodes(unknown, edges, sources) {
  const out = new Map();
  if (!unknown.length) return out;
  const mark = (n, label) => { const a = out.get(n); if (!a) out.set(n, [label]); else if (!a.includes(label)) a.push(label); };
  const adj = new Map();
  for (const e of edges) for (const [p, q] of [[e.a, e.b], [e.b, e.a]]) { if (!adj.has(p)) adj.set(p, []); adj.get(p).push({ id: e.id, to: q }); }
  const src = new Set(sources);
  const reach = (from, without) => {
    const seen = new Set([from]), st = [from];
    while (st.length) for (const { id, to } of adj.get(st.pop()) || []) if (id !== without && !seen.has(to)) { seen.add(to); st.push(to); }
    return seen;
  };
  const fed = (set) => [...src].some((s) => set.has(s));
  for (const u of unknown) {
    // yaprak (devre) dalı: hızlı yol
    const leaf = [u.b, u.a].find((n) => (adj.get(n) || []).length === 1 && !src.has(n));
    if (leaf != null) { mark(leaf, u.label); continue; }
    const A = reach(u.a, u.id);
    if (A.has(u.b)) { for (const n of A) mark(n, u.label); continue; }
    const B = reach(u.b, u.id), fa = fed(A), fb = fed(B);
    if (fa || !fb) for (const n of B) mark(n, u.label);
    if (fb || !fa) for (const n of A) mark(n, u.label);
  }
  return out;
}
