// IFC içe aktarma (Dalga 3, ifcin): isteğe bağlı web-ifc (That Open Engine, MPL-2.0) geometri bağdaştırıcısı. Saf mantık.
// Belge: docs/features/ifcin.md §2.3
//
// Bu dal package.json'a dokunamaz (paralel birleştirme kuralı); web-ifc bu yüzden PAKETLENMEZ. Bağdaştırıcı, çalışma anında
// sağlanmış bir web-ifc modülüyle (ör. birleştirme sonrası tam sürümü sabitlenmiş bağımlılık ya da globalThis.WebIFC) çalışır
// ve yalnız ÜÇGEN AĞLARINI verir; anlamsal model (katlar, mahaller, miktarlar, ilişkiler) her durumda yerleşik STEP
// okuyucusundan gelir (src/ifc/model.js loadModelSteps opts.geometry). web-ifc dosyaları değiştirilmez.
//
// web-ifc API sözleşmesi (0.0.x; sürümler arasında kırılabilir, sabitlenmeli): new IfcAPI(); await Init(); OpenModel(u8) →
// modelID; StreamAllMeshes(modelID, cb(FlatMesh)); FlatMesh {expressID, geometries: Vector<PlacedGeometry>}; PlacedGeometry
// {geometryExpressID, flatTransformation: number[16] (sütun düzeni)}; GetGeometry(modelID, id) → {GetVertexData(),
// GetVertexDataSize(), GetIndexData(), GetIndexDataSize()}; GetVertexArray / GetIndexArray; köşe düzeni [x,y,z,nx,ny,nz].
// web-ifc ağları Y yukarı ve metre olarak verir (varsayılan ayarlar); burada Z yukarıya çevrilir: (x, y, z)_Z = (x, −z, y).
import { N_ } from '../i18n.js';

/**
 * web-ifc ile eleman üçgenleri.
 * @param {Uint8Array} bytes IFC dosyası
 * @param {object} mod web-ifc modülü ({IfcAPI})
 * @param {{yUp?: boolean, wasmPath?: string}} o
 * @returns {Promise<Map<number, Float64Array>>} ifade kimliği → mutlak metre üçgen çorbası (Z yukarı)
 */
export async function webIfcGeometry(bytes, mod, { yUp = true, wasmPath = null } = {}) {
  const Api = mod?.IfcAPI;
  if (typeof Api !== 'function') throw new Error(N_('web-ifc modülü geçersiz (IfcAPI yok)'));
  const api = new Api();
  if (wasmPath && typeof api.SetWasmPath === 'function') api.SetWasmPath(wasmPath);
  await api.Init();
  const id = api.OpenModel(bytes, { COORDINATE_TO_ORIGIN: false });
  const out = new Map();
  try {
    api.StreamAllMeshes(id, (mesh) => {
      const geoms = mesh.geometries;
      const n = typeof geoms.size === 'function' ? geoms.size() : geoms.length;
      const acc = out.get(mesh.expressID) || [];
      for (let i = 0; i < n; i++) {
        const pg = typeof geoms.get === 'function' ? geoms.get(i) : geoms[i];
        const g = api.GetGeometry(id, pg.geometryExpressID);
        const V = api.GetVertexArray(g.GetVertexData(), g.GetVertexDataSize());
        const I = api.GetIndexArray(g.GetIndexData(), g.GetIndexDataSize());
        const T = pg.flatTransformation;
        const tx = (k) => {
          const x = V[6 * k], y = V[6 * k + 1], z = V[6 * k + 2];
          const X = T[0] * x + T[4] * y + T[8] * z + T[12], Y = T[1] * x + T[5] * y + T[9] * z + T[13], Z = T[2] * x + T[6] * y + T[10] * z + T[14];
          return yUp ? [X, 0 - Z, Y] : [X, Y, Z]; // 0 − Z: −0 üretmez
        };
        for (let t = 0; t + 2 < I.length; t += 3) acc.push(...tx(I[t]), ...tx(I[t + 1]), ...tx(I[t + 2]));
        g.delete?.();
      }
      out.set(mesh.expressID, acc);
    });
  } finally {
    try { api.CloseModel(id); } catch { /* yok say */ }
  }
  const res = new Map();
  for (const [k, v] of out) if (v.length >= 9) res.set(k, Float64Array.from(v));
  return res;
}

/** Çalışma anında web-ifc modülünü bulur: globalThis.WebIFC ya da dinamik içe aktarma (paketlenmez; yoksa null) */
export async function findWebIfc(spec = 'web-ifc') {
  if (globalThis.WebIFC?.IfcAPI) return globalThis.WebIFC;
  try { return await import(/* @vite-ignore */ String(spec)); } catch { return null; }
}
