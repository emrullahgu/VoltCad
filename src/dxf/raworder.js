// Dosya uyumu: dönüştürücünün okumadığı, ham kayıttan kurulan varlıklar (OLE, proxy, ağ…) listenin SONUNA ekleniyordu; dosyada önce gelen
// OLE resmi ya da proxy açılışta ve tam yazımda çizgilerin üstüne çıkıyordu. Tarama her ham kayda önceki varlığın tutamacını ve sıra
// numarasını yazar (OrderScan), yükleme bitince varlıklar dosyadaki yerine alınır (placeRaw). Saf mantık.

export class OrderScan {
  constructor() { this.last = new Map(); this.n = 0; }
  /** key: kapsayıcı (blok adı / sahip tutamacı / kâğıt alanı); info: ham kayıt bilgisi ya da null */
  step(key, h, info) {
    this.n++;
    if (info) { info.n = this.n; const p = this.last.get(key); if (p) info.prev = p; }
    if (h) this.last.set(key, h);
  }
}

/**
 * list: kapsayıcının öğeleri; made: Map(öğe → {n, prev}) bu yüklemede kurulanlar; handleOf: öğe → büyük harf tutamaç.
 * Önceki varlığı listede bulunmayan öğe sonda kalır. Dönüş: yeni dizi (değişiklik yoksa aynı dizi).
 */
export function placeRaw(list, made, handleOf) {
  if (!made.size) return list;
  const after = new Map(), have = new Set(list.map(handleOf)), tail = [];
  for (const x of list.filter((y) => made.has(y)).sort((a, b) => (made.get(a).n || 0) - (made.get(b).n || 0))) {
    const p = made.get(x).prev || '';
    if (p && !have.has(p)) { tail.push(x); continue; }
    if (after.has(p)) after.get(p).push(x); else after.set(p, [x]);
  }
  const out = [], seen = new Set();
  const emit = (h) => {
    const st = [...(after.get(h) || [])].reverse();
    after.delete(h);
    while (st.length) {
      const x = st.pop(), k = handleOf(x);
      if (seen.has(x)) continue;
      seen.add(x); out.push(x);
      const nx = after.get(k);
      if (nx) { after.delete(k); for (let i = nx.length - 1; i >= 0; i--) st.push(nx[i]); }
    }
  };
  emit('');
  for (const x of list) if (!made.has(x)) { out.push(x); emit(handleOf(x)); }
  for (const x of tail) if (!seen.has(x)) { seen.add(x); out.push(x); emit(handleOf(x)); }
  for (const x of list) if (made.has(x) && !seen.has(x)) out.push(x); // hiçbir öğe düşmez
  return out;
}
