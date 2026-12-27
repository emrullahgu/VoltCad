// LibreDWG'nin DXF okuyucusu her DIMENSION'ın çizim bloğunu (2: *D12) blok tablosunda baştan arar: 20.000 ölçülü dosyada
// okuma ölçü sayısının karesiyle uzuyordu. Çok ölçülü dosyada LibreDWG'ye verilen kopyadan bu ad çıkarılır, okunan ölçüye tutamacıyla geri
// konur; sonuç aynıdır. Yalnız tabloda bir kez ve aynı yazımla tanımlı *D adları ve benzersiz tutamaçlar ele alınır, ötekiler
// eskisi gibi LibreDWG'de çözülür. Blok eklemesi (INSERT) de adını aynı aramayla bulur: 10.000 bloklu dosyada 20.000 ekleme 6 sn fazla
// sürüyordu; blok × ekleme sayısı büyükse aynı yol uygulanır (yalnız düz ASCII adlar). Saf modül, işçide çalışır; bayt düzeyindedir.

/** Bundan az ölçüde arama süresi önemsizdir: kopya değiştirilmez */
export const MIN_DIMS = 500;
/** Ekleme × blok sayısı bundan küçükse arama 0,2 saniyenin altındadır */
export const MIN_LOOKUPS = 5e6;
const DIM_NAME = /^\*D\d{1,9}$/, INS_NAME = /^[\w*$][\w*$ .()+-]{0,62}$/, HEX = /^0*[0-9A-F]{1,8}$/; // LibreDWG tutamacı 32 bite kırpar: uzunu geri eşlenemez
const hkey = (h) => String(h).trim().toUpperCase().replace(/^0+(?=.)/, '');

/** @param {number} min en az ad sayısı @param {{dims?: boolean, inserts?: boolean}} want hangi türler
 * @returns {{bytes: Uint8Array, names: Map<string,string>|null}} names: ölçü / ekleme tutamacı → blok adı; değişiklik yoksa bytes === b */
export function takeDimBlocks(b, min = MIN_DIMS, { dims: wantDims = true, inserts = false } = {}) {
  const n = b.length, defs = new Map(), dims = [], seen = new Map();
  let at = 0, sec = '', rec = '', prev = false, dim = null;
  const str = (s, e) => { while (s < e && b[s] <= 32) s++; while (e > s && b[e - 1] <= 32) e--; let r = ''; if (e - s < 64) for (; s < e; s++) r += String.fromCharCode(b[s]); return r; };
  const see = (h) => seen.set(h, (seen.get(h) || 0) + 1);
  const close = () => { if (dim?.h && !dim.many) { see(dim.h); if (dim.name && dim.want) dims.push(dim); } dim = null; };
  while (at < n) {
    const cs = at; let ce = b.indexOf(10, at); if (ce < 0) break;
    const vs = ce + 1; let ve = b.indexOf(10, vs); if (ve < 0) ve = n;
    at = ve + 1;
    while (ce > cs && b[ce - 1] <= 32) ce--;
    let c = cs; while (c < ce && b[c] <= 32) c++;
    if (ce - c !== 1) continue; // 0, 2 ve 5 yeter
    const code = b[c];
    if (code === 48) {
      close(); rec = str(vs, ve); prev = rec === 'SECTION';
      if (rec === 'ENDSEC') sec = '';
      else if ((rec === 'DIMENSION' || rec === 'INSERT') && (sec === 'ENTITIES' || sec === 'BLOCKS')) dim = { h: '', name: '', from: 0, to: 0, many: false, re: rec === 'INSERT' ? INS_NAME : DIM_NAME, want: rec === 'INSERT' ? inserts : wantDims };
    } else if (code === 50) {
      if (prev) { sec = str(vs, ve); prev = false; } else if (dim) {
        const v = str(vs, ve); if (dim.from) dim.many = true;
        dim.from = cs; dim.to = Math.min(at, n); if (dim.re.test(v)) dim.name = v;
      } else if (rec === 'BLOCK_RECORD' && sec === 'TABLES') { const v = str(vs, ve), k = v.toUpperCase(); defs.set(k, defs.has(k) ? '' : v); }
    } else if (code === 53 && dim) { const h = hkey(str(vs, ve)); if (!HEX.test(h)) { dim.many = true; see(hkey(h.slice(-8))); see('FFFFFFFF'); } else if (dim.h) dim.many = true; else dim.h = h; } // uzun tutamaç kırpılınca kısa olanla karışmasın
  }
  close();
  const cut = dims.filter((d) => defs.get(d.name) === d.name && seen.get(d.h) === 1);
  if (!cut.length || cut.length < min) return { bytes: b, names: null };
  const out = new Uint8Array(n - cut.reduce((s, d) => s + d.to - d.from, 0)), names = new Map();
  let o = 0, p = 0;
  for (const d of cut) { out.set(b.subarray(p, d.from), o); o += d.from - p; p = d.to; names.set(d.h, d.name); }
  out.set(b.subarray(p), o);
  return { bytes: out, names };
}

/** Çıkarılan blok adlarını dönüştürücü çıktısındaki ölçü ve eklemelere geri koyar (yerinde); adı okunmuş olana dokunmaz */
export function putDimBlocks(db, names) {
  if (!names) return;
  const put = (l) => { for (const e of l || []) if ((e?.type === 'DIMENSION' || e?.type === 'INSERT') && !e.name && e.handle != null) { const v = names.get(hkey(e.handle)); if (v) e.name = v; } };
  put(db.entities);
  for (const r of db.tables?.BLOCK_RECORD?.entries || []) if (r.entities !== db.entities) put(r.entities);
}
