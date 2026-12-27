// Kural paketleri "harm", "prot", "lps": harmonik analizi, OG/AG koruma koordinasyonu ve yıldırımdan korunma
// hesaplarının bulgularını ortak bulgu şemasına (src/rules.js, SIMARIS/EPLAN araştırması §4.3) taşır — saf mantık, DOM yok.
// Hesaplar proje verisinden (pano projesi ext.harmonics / ext.mvprot / ext.lightning) okunur; proje değişmez (kopya üzerinde).
// Bulgu metinleri src/rules/calcfind.js bağdaştırıcılarından gelir (elektrik hesap raporu "4. Sonuç" ile aynı metinler).
// Paketler src/ext/findings.js tarafından kaydedilir (registerCalcPacks); testler doğrudan çağırabilir.
// Belge: docs/features/findings.md
import { analyze, normalizeState, DEFAULTS as HARM_DEFAULTS, LAYER as HARM_LAYER } from '../harmonics.js';
import { coordinate, LAYER as PROT_LAYER } from '../mvprot.js';
import { projectLink } from '../mvprotproj.js';
import { separationDistance, kcSimple, KM_TABLE } from '../lightning.js';
import { lpsStale } from '../lightning/fresh.js';
import { findingId, registerPack, getPack } from '../rules.js';
import { CALC_CODES, harmFindings, protFindings, lpsFindings } from './calcfind.js';
import { t } from '../i18n.js';

/** Bir bulgunun çizimde gösterilecek en çok nesne sayısı (yer imi / yakınlaşma) */
const MAX_ENTS = 2000;
const numv = (v) => (v === '' || v == null ? NaN : +String(v).replace(',', '.'));
const clone = (o) => { try { return structuredClone(o); } catch { return JSON.parse(JSON.stringify(o)); } };

/** Yıldırım ayırma mesafesi girdileri (src/ext/lightning.js ile aynı kural: km Tablo 11 ya da kullanıcı, kc Tablo 12 ya da kullanıcı) */
export function lpsSepInputs(st = {}) {
  const km = st.kmKey === 'user' ? numv(st.km) : KM_TABLE.find((k) => k.key === st.kmKey)?.km;
  const kc = st.kcMode === 'user' ? numv(st.kc) : kcSimple(st.nDown);
  return { cls: st.cls, kc, km, l: st.l, dist: st.dist };
}

/** Çizimde verilen katmanlardaki nesneler → bulgu başvuruları ({sheet, id, uid}) */
export function layerRefs(ctx, layers, max = MAX_ENTS) {
  if (!layers?.length || !ctx?.doc) return [];
  const want = new Set(layers.map((l) => String(l).toUpperCase()));
  const out = [];
  for (const it of ctx.entities()) {
    if (!want.has(String(it.e?.layer ?? '').toUpperCase())) continue;
    out.push({ sheet: it.sheet, id: it.id, uid: it.e.uid });
    if (out.length >= max) break;
  }
  return out;
}

/** Ham bulguya kararlı kimlik (kod + anahtar; çizim nesnesi kimliklerinden bağımsız → yok sayma kalıcıdır) ve başvurular */
function finish(raw, ents) {
  return { ...raw, id: findingId(raw.code, {}, raw.key || ''), refs: { uids: [], panel: null, circuit: null, ents } };
}
const projExt = (ctx, key) => {
  const x = ctx?.project?.ext?.[key];
  return x && typeof x === 'object' ? x : null;
};

/** Harmonik bulguları (bağlam başına bir kez hesaplanır) */
export function harmCtxFindings(ctx) {
  if (ctx._harmF) return ctx._harmF;
  let out = [];
  const st0 = projExt(ctx, 'harmonics');
  // girdi yoksa (yük yok ya da diyaloğun açılışta koyduğu örnek yük değişmemiş) bulgu yok;
  // kullanıcı yük girmiş ya da çalışmayı rapora eklemişse denetlenir
  const loads = Array.isArray(st0?.loads) ? st0.loads : [];
  let sample = false;
  try { sample = JSON.stringify(loads) === JSON.stringify(HARM_DEFAULTS.loads); } catch { sample = false; }
  if (st0 && (st0.report || (loads.length && !sample))) {
    let r;
    try { r = analyze(normalizeState(clone(st0))); } catch (err) { r = { ok: false, errors: [String(err?.message || err)] }; }
    const ents = layerRefs(ctx, [HARM_LAYER]);
    out = harmFindings(r).map((x) => finish(x, ents));
  }
  ctx._harmF = out;
  return out;
}

/** Koruma koordinasyonu bulguları */
export function protCtxFindings(ctx) {
  if (ctx._protF) return ctx._protF;
  let out = [];
  const st0 = projExt(ctx, 'mvprot');
  if (st0 && Array.isArray(st0.devices) && st0.devices.length) {
    let coord = null;
    try { coord = coordinate(clone(st0), ctx.project); } catch (err) { out = [{ code: 'PROT.INPUT', severity: 'unchecked', message: t('Koruma koordinasyonu hesaplanamadı: {v1}', { v1: err?.message || err }), key: 'calc' }]; }
    const ents = layerRefs(ctx, [PROT_LAYER]);
    out = (coord ? protFindings(coord, { link: projectLink(st0, ctx.project, ctx.doc?.net) }) : out).map((x) => finish(x, ents));
  }
  ctx._protF = out;
  return out;
}

/** Yıldırımdan korunma bulguları (son analiz sonuçları + ayırma mesafesi) */
export function lpsCtxFindings(ctx) {
  if (ctx._lpsF) return ctx._lpsF;
  let out = [];
  const st = projExt(ctx, 'lightning');
  if (st) {
    let sep = null;
    try { sep = separationDistance(lpsSepInputs(st)); } catch { sep = null; }
    out = lpsFindings(st, sep, { stale: lpsStale(st, ctx?.doc) }).map((x) => finish(x, layerRefs(ctx, x.data?.layers)));
  }
  ctx._lpsF = out;
  return out;
}

/** Kodlardan kural listesi: her kod ayrı kural (KURALLAR diyaloğunda tek tek kapatılabilir; madde ve öneri görünür) */
const rulesOf = (prefix, compute) => Object.entries(CALC_CODES).filter(([c]) => c.startsWith(prefix)).map(([code, d]) => ({
  code, scope: 'project', severity: d.severity, clause: d.clause, fix: d.fix, title: d.title,
  check: (t, ctx) => compute(ctx).filter((x) => x.code === code),
}));

export const HARM_PACK = {
  id: 'harm', name: t('Harmonik analizi'), version: '1', source: 'pq',
  desc: t('HARMONIK hesabının bulguları: IEEE 519-2022 TDD / THDv / bireysel sınırlar, paralel rezonans, IEEE C57.110 trafo yükü'),
  rules: rulesOf('HARM.', harmCtxFindings),
};
export const PROT_PACK = {
  id: 'prot', name: t('OG/AG koruma koordinasyonu'), version: '1', source: 'tcc',
  desc: t('KORUMA çalışmasının bulguları: CTI, trafo mıknatıslanma ve ısıl dayanım noktaları (IEC 60255-151, IEC 60076-5)'),
  rules: rulesOf('PROT.', protCtxFindings),
};
export const LPS_PACK = {
  id: 'lps', name: t('Yıldırımdan korunma'), version: '1', source: 'lps',
  desc: t('YK analizlerinin bulguları: yuvarlanan küre (plan / kesit), ağ, iniş iletkenleri, ayırma mesafesi (IEC 62305-3)'),
  rules: rulesOf('LPS.', lpsCtxFindings),
};
export const CALC_PACKS = [HARM_PACK, PROT_PACK, LPS_PACK];

/** Paketleri yerleşik olarak kaydeder (yinelenen çağrı zararsız; aynı kimlikli kullanıcı paketi varsa değiştirilir) */
export function registerCalcPacks() {
  for (const p of CALC_PACKS) {
    const cur = getPack(p.id);
    if (cur && cur.builtin && cur.rules === p.rules) continue;
    registerPack({ ...p, builtin: true });
  }
  return CALC_PACKS.map((p) => p.id);
}
