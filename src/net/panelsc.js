// Pano cetveli için ağ modelinin kısa devre zarfı — saf mantık, DOM yok.
// PANO'nun kendi zinciri (sc60909.js projectShortCircuit) yalnız proje kaynağını tanır. Ağ modelinde ikinci trafo, jeneratör ya da kuplaj
// varsa en büyük akım paralel çalışmada büyür, en küçük akım jeneratörde küçülür; pano sonucu o zaman KISADEVRE'nin zarfıyla verilir.
import { buildNetModel } from './model.js';
import { scAnalyze, normalizeSc } from './shortcircuit.js';
import { CMIN } from '../ampacity.js';

const memo = { key: null, value: null };

/**
 * @param {{list, source}} project @param {object|null} net doc.net @param {object|null} sc2 KISADEVRE ayarları
 * @returns {Map<string, {Ik3: number|null, mode: string, motors: boolean, Zs: number|null}>|null} pano adı → Ik3 [A] ve belirleyici mod, faz-PE döngüsü Zs [Ω]; ek kaynak ve kuplaj yoksa null
 */
export function panelNetSc(project, net, sc2 = null) {
  if (!net?.sources?.length && !net?.couplings?.length) return null;
  const key = JSON.stringify([project?.list, project?.source, net, sc2]);
  if (memo.key === key) return memo.value;
  const settings = normalizeSc(sc2), R = scAnalyze(buildNetModel({ project, net }), { settings });
  const names = new Map(R.modes.map((m) => [m.id, m.name])), U1 = new Map((project.list || []).map((p) => [p.name, +p.U1 > 0 ? +p.U1 : 230]));
  const out = new Map();
  for (const b of R.buses) {
    if (!U1.has(b.name) || b.noSource || b.mvOnly) continue; // kaynak verisi eksik: akımlar yalnız sınırdır (BOYUTLANDIR ile aynı kural)
    out.set(b.name, { Ik3: b.Ik3max > 0 ? b.Ik3max : null, mode: names.get(b.Ik3maxMode) || '', motors: settings.motors !== 'off', Zs: b.Ik1min > 0 ? (CMIN * U1.get(b.name)) / b.Ik1min : null });
  }
  memo.key = key; memo.value = out;
  return out;
}
