// Parça çiftleri: kesişebilecek her çift tam bir kez (ızgara kovaları) — boundary.js ve boundtools.js ortak. DOM yok.
//
// Hücre boyu yalnız sıradan parçaların kapsamından çıkar. XLINE / RAY'in arama bölgesine kırpılmışı (`art` işaretli)
// ızgaraya girmez, bütün parçalarla ayrıca sınanır: girseydi tek bir yapım doğrusu kapsamı onlarca kat büyütür, bütün
// çizim birkaç hücreye düşer ve sınama N²'ye çıkardı.

/** Sıradan (kırpma ucu olmayan) parçaların kapsamı; hiç yoksa tümünün kapsamı → {x0, y0, diag} */
export function gridFrame(segs) {
  let x0, y0, x1, y1;
  for (const all of [false, true]) {
    x0 = y0 = Infinity; x1 = y1 = -Infinity;
    for (const s of segs) {
      if (s.art && !all) continue;
      x0 = Math.min(x0, s[0], s[2]); y0 = Math.min(y0, s[1], s[3]); x1 = Math.max(x1, s[0], s[2]); y1 = Math.max(y1, s[1], s[3]);
    }
    if (x1 >= x0) break;
  }
  return { x0, y0, diag: Math.hypot(x1 - x0, y1 - y0) || 1 };
}

/** Ortak hücresi olan (ya da biri çok hücreli / kırpılmış sonsuz doğru olan) her i ≠ j çifti için fn(i, j), çift başına bir kez; fn true döndürürse sınama durur */
export function forSegPairs(segs, fn) {
  const N = segs.length;
  if (N < 2) return;
  const { x0, y0, diag } = gridFrame(segs), cell = diag / Math.max(8, Math.sqrt(N));
  const grid = new Map(), big = [], small = [];
  const ci = new Int32Array(N), cj = new Int32Array(N); // parçanın ilk hücresi
  segs.forEach((s, i) => {
    if (s.art) { big.push(i); return; }
    const i0 = Math.floor((Math.min(s[0], s[2]) - x0) / cell), i1 = Math.floor((Math.max(s[0], s[2]) - x0) / cell);
    const j0 = Math.floor((Math.min(s[1], s[3]) - y0) / cell), j1 = Math.floor((Math.max(s[1], s[3]) - y0) / cell);
    if ((i1 - i0 + 1) * (j1 - j0 + 1) > 4096) { big.push(i); return; }
    small.push(i); ci[i] = i0; cj[i] = j0;
    for (let a = i0; a <= i1; a++) for (let b = j0; b <= j1; b++) { const k = a * 1e6 + b; (grid.get(k) || grid.set(k, []).get(k)).push(i); }
  });
  for (const [k, list] of grid) {
    for (let x = 0; x < list.length; x++) for (let y = x + 1; y < list.length; y++) {
      const i = list[x], j = list[y];
      // birden çok ortak hücrede yalnız ilki: sınanan çiftleri ayrıca tutmak gerekmez
      if (Math.max(ci[i], ci[j]) * 1e6 + Math.max(cj[i], cj[j]) === k && fn(i, j) === true) return;
    }
  }
  for (let x = 0; x < big.length; x++) {
    for (const i of small) if (fn(i, big[x]) === true) return;
    for (let y = x + 1; y < big.length; y++) if (fn(big[x], big[y]) === true) return;
  }
}
