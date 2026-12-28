// Ağ dışa aktarıcı çekirdeği (Dalga 2e-3): TEK ara model "vcnet" — saf mantık, DOM yok.
// Biçimler: dss.js (OpenDSS betiği), pandapower.js (Python betiği + gömülü vcnet JSON), matpower.js (case .m).
// Hepsi aynı vcnet'ten üretilir; vcnet de yük akışı çözücü girdisinden (src/net/loadflow.js buildLfNetwork(...).net) kurulur,
// yani dışa aktarılan ağ VoltCAD'in çözdüğü ağın ta kendisidir (aynı işletme modu, aynı dal empedansları, aynı yükler).
// Belge: docs/features/netsolver.md · Doğrulama koşumu: tools/validate/
//
// vcnet (sürüm 1; birimler: kV hat, Ω, kW, kvar, m):
//   {format: 'vcnet', version, name, f, mode, generator,
//    buses:   [{key, id, name, kV, kind: 'source'|'bus'|'load', energized}]
//    sources: [{key, id, name, bus, kind, kV, Epu, angle (°, L1), ideal, R, X, Sr (kVA) | null, connected}]
//    lines:   [{key, id, name, from, to, kind, R, X, Rn, Xn, zero, L, S, mat, n, cable}]        (yalnız KAPALI dallar)
//    loads:   [{key, id, name, bus, conn: 'L1'|'L2'|'L3'|'3F', P, Q, model: 'P'|'I'|'Z', kV (eleman uç gerilimi), fixed}]
//    results: {solver, converged, buses: {key: {V: [[|V|, ∠°]×3], Vn: [|V|, ∠°]}}, sources: {key: {P, Q, Pemf, Qemf}}} | null
//    notes:   [metin]}
//   key: hedef araçlara uygun ad ([A-Za-z0-9_], Türkçe harfler sadeleştirilir, büyük/küçük harf duyarsız benzersiz).
import * as X from '../../net/cmatrix.js';
import { t, tOut } from '../../i18n.js'; // notlar dosyaya (vcnet / betik yorumları) yazılır: çıktı dili

export const VCNET_VERSION = 1;
const SQ3 = Math.sqrt(3);
const TR_MAP = { ç: 'c', Ç: 'C', ğ: 'g', Ğ: 'G', ı: 'i', İ: 'I', ö: 'o', Ö: 'O', ş: 's', Ş: 'S', ü: 'u', Ü: 'U', '→': '_', '↔': '_' };

/** Araç uyumlu ad: Türkçe harfler sadeleşir, diğer karakterler '_' olur; rakamla başlarsa 'b_' öneki */
export function safeName(s, fallback = 'x') {
  let t = String(s ?? '').replace(/[çÇğĞıİöÖşŞüÜ→↔]/g, (ch) => TR_MAP[ch]).normalize('NFKD').replace(/[̀-ͯ]/g, '');
  t = t.replace(/[^A-Za-z0-9_]+/g, '_').replace(/_+/g, '_').replace(/^_|_$/g, '');
  if (!t) t = fallback;
  if (/^[0-9]/.test(t)) t = 'b_' + t;
  return t.slice(0, 60);
}
/** Benzersiz ad üreteci (büyük/küçük harf duyarsız: OpenDSS adları duyarsızdır) */
export function namer() {
  const used = new Set();
  return (s, fb) => {
    const base = safeName(s, fb);
    let k = base, i = 2;
    while (used.has(k.toLowerCase())) k = `${base}_${i++}`;
    used.add(k.toLowerCase());
    return k;
  };
}

const cz = (z) => ({ re: +z?.re || 0, im: +z?.im || 0 });
const isZero = (z) => !z || (!(+z.re) && !(+z.im));
const r6 = (v) => (Number.isFinite(v) ? +v.toPrecision(10) : v);

/** Düğümün 1'den farklı eşzamanlılık katsayısı var mı (0 geçerlidir: talep profilinde o anda yük yok) */
export const hasKs = (n) => n.ks != null && n.ks !== '' && +n.ks >= 0 && +n.ks < Infinity && +n.ks !== 1;

/**
 * Yük akışı girdisinden (ve isteğe bağlı sonucundan) vcnet kurar.
 * @param {{net: {nodes, sources, branches, loads}, R?: object, S?: object, name?: string, f?: number, mode?: string}} o
 *   R: solveLoadFlow çıktısı (sonuçlar doğrulama için gömülür) · S: summarize(R) (verilmezse R'den okunur)
 */
export function buildVcnet({ net, R = null, S = null, name = 'voltcad', f = 50, mode = null } = {}) {
  if (!net || !Array.isArray(net.nodes)) throw new Error(t('vcnet: yük akışı ağı (net) gerekli'));
  const key = namer();
  const notes = [];
  const srcIds = new Set((net.sources || []).map((s) => s.id));
  const nodeIds = new Set(net.nodes.map((n) => n.id));
  // enerjili düğümler: kaynaklardan kapalı dallar boyunca
  const adj = new Map(net.nodes.map((n) => [n.id, []]));
  for (const b of net.branches || []) if (adj.has(b.a) && adj.has(b.b) && b.a !== b.b) { adj.get(b.a).push(b.b); adj.get(b.b).push(b.a); }
  const live = new Set([...srcIds].filter((s) => nodeIds.has(s)));
  const q = [...live];
  for (let i = 0; i < q.length; i++) for (const o of adj.get(q[i]) || []) if (!live.has(o)) { live.add(o); q.push(o); }

  const kOf = new Map();
  const buses = net.nodes.map((n) => {
    const k = key(n.id, 'bara'); // kimlik (P:ADP-A → P_ADP_A) — ad değil: adlar benzersiz olmayabilir
    kOf.set(n.id, k);
    const kind = srcIds.has(n.id) ? 'source' : String(n.id).startsWith('C:') ? 'load' : 'bus';
    return { key: k, id: n.id, name: n.name || n.id, kV: r6((+n.Un > 0 ? +n.Un : 400) / 1000), kind, energized: live.has(n.id) };
  });
  const kv = new Map(buses.map((b) => [b.id, b.kV]));
  const sources = (net.sources || []).filter((s) => nodeIds.has(s.id)).map((s) => {
    const E = Array.isArray(s.E) ? cz(s.E[0]) : { re: +s.E || 0, im: 0 };
    const Z = cz(s.Z), kV = kv.get(s.id);
    const ideal = isZero(Z);
    return {
      key: key(`V_${s.id}`, 'kaynak'), id: s.id, name: s.name || s.id, bus: kOf.get(s.id), kind: s.meta?.kind || '', kV,
      Epu: r6(Math.hypot(E.re, E.im) / ((kV * 1000) / SQ3)), angle: r6((Math.atan2(E.im, E.re) * 180) / Math.PI), ideal, R: r6(Z.re), X: r6(Z.im), Sr: s.Sr ?? null,
    };
  });
  const lines = (net.branches || []).filter((b) => nodeIds.has(b.a) && nodeIds.has(b.b) && b.a !== b.b).map((b) => {
    const Z = cz(b.Z), Zn = b.Zn ? cz(b.Zn) : Z, m = b.meta || {};
    return {
      key: key(`L_${b.id}`, 'dal'), id: b.id, name: b.name || b.id, from: kOf.get(b.a), to: kOf.get(b.b), kind: b.kind || '',
      R: r6(Z.re), X: r6(Z.im), Rn: r6(Zn.re), Xn: r6(Zn.im), zero: isZero(Z) && isZero(Zn),
      L: m.L ?? null, S: m.S ?? null, mat: m.mat || '', n: m.n ?? 1, cable: m.cable || '',
    };
  });
  const wired = new Set(lines.flatMap((l) => [l.from, l.to]));
  for (const s of sources) s.connected = wired.has(s.bus);
  if (sources.some((s) => s.ideal && s.connected)) notes.push(tOut('İç empedansı sıfır (ideal, gerilim ayarlı) kaynaklar hedef araçta çok küçük bir empedansla temsil edilir.'));
  if (sources.some((s) => !s.connected)) notes.push(tOut('Hiçbir dala bağlı olmayan (bu işletme modunda devre dışı) kaynaklar yazılmadı: {list}.', { list: sources.filter((s) => !s.connected).map((s) => s.key).join(', ') }));
  if (lines.some((l) => l.zero)) notes.push(tOut('Sıfır empedanslı dallar (kuplaj, kablo verisi olmayan dal) hedef araçta anahtar / çok küçük empedans olarak yazılır.'));
  const loads = (net.loads || []).filter((l) => nodeIds.has(l.node)).map((l) => {
    const conn = l.conn === '3F' ? '3F' : ['L1', 'L2', 'L3'].includes(l.conn) ? l.conn : 'L1';
    const U = +l.Unom > 0 ? +l.Unom : conn === '3F' ? (kv.get(l.node) || 0.4) * 1000 : ((kv.get(l.node) || 0.4) * 1000) / SQ3;
    return {
      key: key(`Y_${l.id}`, 'yuk'), id: l.id, name: l.meta?.name ? `${l.meta.name}${l.meta.desc ? ' ' + l.meta.desc : ''}` : l.id, bus: kOf.get(l.node), conn,
      P: r6(+l.P || 0), Q: r6(+l.Q || 0), model: ['P', 'I', 'Z'].includes(l.model) ? l.model : 'P', kV: r6(U / 1000), fixed: !!l.fixed,
    };
  });
  // Pano eşzamanlılık katsayısı ks (loadflow.js: baranın giriş dalı akımını ölçekler) hedef araçlarda bir ağ elemanı
  // değildir: yükler anma değerleriyle yazılır. Gömülü sonuç ks'li çözümse dış araç sonucu ondan farklıdır (not + bayrak);
  // vcnetFromModel (index.js) bu durumda aynı ağı ks'siz yeniden çözüp o sonucu gömer.
  const ksNodes = net.nodes.filter(hasKs);
  const ksApplied = !!(R && R.diversity && ksNodes.length);
  if (ksNodes.length) notes.push(tOut('Pano eşzamanlılık katsayıları (ks; {n} bara) hedef araçta karşılığı olmadığından yazılmadı: yükler anma değerleriyle yazıldı.', { n: ksNodes.length }));
  if (ksApplied) notes.push(tOut("UYARI: gömülü VoltCAD sonuçları ks uygulanmış çözümdür — dış araç (ks'siz) sonuçlarıyla karşılaştırılamaz."));
  const out = { format: 'vcnet', version: VCNET_VERSION, name: safeName(name, 'voltcad'), title: String(name ?? ''), f: +f || 50, mode: mode ?? null, generator: 'VoltCAD', buses, sources, lines, loads, results: null, notes };
  if (R) { out.results = vcnetResults(R, S, kOf, sources); out.results.diversity = ksApplied; }
  return out;
}

const pol = (z) => [r6(X.abs(z)), r6(X.argDeg(z))];
/** Çözüm sonuçlarını vcnet anahtarlarıyla (doğrulama koşumu karşılaştırır) */
function vcnetResults(R, S, kOf, sources) {
  const res = { solver: R.solver || 'sweep', converged: !!R.converged, iterations: R.iterations ?? null, buses: {}, sources: {} };
  for (const [id, v] of R.V || []) {
    const k = kOf.get(id);
    if (!k) continue;
    res.buses[k] = { V: [0, 1, 2].map((c) => pol(X.sub(v[c], v[3]))), Vph: [0, 1, 2].map((c) => pol(v[c])), Vn: pol(v[3]) };
  }
  const ss = S?.sources;
  for (const s of sources) {
    const I = R.Iout?.get(s.id), V = R.V?.get(s.id), src = R.sources?.get(s.id);
    if (!I || !V || !src) continue;
    let St = X.C(), Se = X.C();
    for (let c = 0; c < 4; c++) St = X.add(St, X.mul(V[c], X.conj(I[c])));
    for (let c = 0; c < 3; c++) Se = X.add(Se, X.mul(src.Ev[c], X.conj(I[c])));
    const sm = ss?.get(s.id);
    res.sources[s.key] = { P: r6((sm?.P ?? St.re / 1e3)), Q: r6((sm?.Q ?? St.im / 1e3)), Pemf: r6(Se.re / 1e3), Qemf: r6(Se.im / 1e3) };
  }
  return res;
}

/** Tek satırlık yorum metni: satır sonu / denetim karakterleri boşluk olur (.dss '!', .m '%', .py yorum satırları) */
export const oneLine = (s) => String(s ?? '').replace(/[\u0000-\u001f\u007f\u0085\u2028\u2029]+/g, ' ');

/** Sayı biçimi (yerelden bağımsız, '.' ondalık; tamsayı kısa) */
export function fnum(v, p = 10) {
  if (v == null || !Number.isFinite(+v)) return '0';
  const x = +v;
  if (x === 0) return '0';
  if (Number.isInteger(x) && Math.abs(x) < 1e15) return String(x);
  return String(+x.toPrecision(p));
}

/** vcnet özeti (arayüz) */
export function vcnetSummary(V) {
  return {
    buses: V.buses.length, energized: V.buses.filter((b) => b.energized).length, sources: V.sources.length, lines: V.lines.length,
    zero: V.lines.filter((l) => l.zero).length, loads: V.loads.length, P: V.loads.reduce((s, l) => s + l.P, 0), Q: V.loads.reduce((s, l) => s + l.Q, 0),
    kV: [...new Set(V.buses.map((b) => b.kV))].sort((a, b) => a - b),
  };
}

/** vcnet JSON metni */
export const vcnetJson = (V) => JSON.stringify(V, null, 1);
