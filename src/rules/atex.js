// Kural paketi "atex": tehlikeli bölgedeki ekipmanın Ex uygunluğu — saf mantık, DOM yok.
// Çizimden okur (EX-BOLGE-n katmanındaki kapalı sınırlar + bölge içindeki INSERT'ler; src/atex-zones.js auditDrawing) ve
// projeden (ext.atex: salım kaynakları, madde verisi, ortam sıcaklığı); proje ve çizim değişmez.
// Katalog Ex verisi (rec.ex) için arama işlevi src/ext/atex.js tarafından setAtexCatalogLookup ile verilir.
// Belge: docs/features/atex.md
import { findingId, registerPack, getPack } from '../rules.js';
import { auditDrawing } from '../atex-zones.js';
import { normalizeState, sourceWarnings, ZONES, CLAUSES, EXT_KEY } from '../atex.js';
import { t, tn, decimalSep } from '../i18n.js';

export const ATEX_CODES = {
  'EX.EPL': { severity: 'error', title: t('Ekipman koruma düzeyi (EPL) bölgenin gerektirdiğinden düşük'), clause: CLAUSES['EX.EPL'], fix: t('Bölge 0/1/2 için en az Ga/Gb/Gc, Bölge 20/21/22 için en az Da/Db/Dc EPL\'li ekipman seçin (KATALOG / EXISARET)'), fixCmd: 'EXLISTE' },
  'EX.GRUP': { severity: 'error', title: t('Ekipman grubu ortamdaki maddenin grubuna uygun değil'), clause: CLAUSES['EX.GRUP'], fix: t('Madde grubuna eşit ya da daha üst gruplu ekipman seçin (IIC ⊇ IIB ⊇ IIA; IIIC ⊇ IIIB ⊇ IIIA)'), fixCmd: 'EXLISTE' },
  'EX.TSINIF': { severity: 'error', title: t('Ekipman yüzey sıcaklığı tutuşma sıcaklığı sınırını aşıyor'), clause: CLAUSES['EX.TSINIF'], fix: t('Daha düşük sıcaklık sınıflı (T4 → T5/T6) ya da daha düşük Tmax\'lı ekipman seçin'), fixCmd: 'EXLISTE' },
  'EX.VERI': { severity: 'warning', title: t('Tehlikeli bölgedeki ekipmanın Ex verisi yok'), clause: CLAUSES['EX.VERI'], fix: t('Ekipmana Ex işaretli katalog kaydı atayın (KATALOGATA) ya da Ex işaretini girin (EXISARET)'), fixCmd: 'EXISARET' },
  'EX.TA': { severity: 'error', title: t('Proje ortam sıcaklığı ekipmanın Ta aralığı dışında'), clause: CLAUSES['EX.TA'], fix: t('Geniş Ta aralıklı ekipman seçin ya da proje ortam sıcaklığını (EXBOLGE) gözden geçirin'), fixCmd: 'EXBOLGE' },
  'EX.TAVERI': { severity: 'unchecked', title: t('Proje ortam sıcaklığı girilmedi'), clause: CLAUSES['EX.TAVERI'], fix: t('EXBOLGE penceresinde proje ortam sıcaklığının en düşük ve en yüksek değerini girin'), fixCmd: 'EXBOLGE' },
  'EX.MADDE': { severity: 'unchecked', title: t('Bölgenin madde verisi (grup / tutuşma sıcaklığı) eksik'), clause: CLAUSES['EX.MADDE'], fix: t('EXBOLGE: salım kaynağının madde grubunu ve tutuşma sıcaklığını girin'), fixCmd: 'EXBOLGE' },
  'EX.TAHMIN': { severity: 'warning', title: t('Bölge yayılımı basitleştirilmiş tahminden alındı ve doğrulanmadı'), clause: CLAUSES['EX.TAHMIN'], fix: t('Yayılım mesafesini IEC 60079-10-1 değerlendirmesiyle doğrulayıp "doğruladım" işaretleyin (EXBOLGE)'), fixCmd: 'EXBOLGE' },
  'EX.KAYNAK': { severity: 'warning', title: t('Salım kaynağı tanımı tutarsız'), clause: t('IEC 60079-10-1 (bölge sınıflandırması proje girdisi)'), fix: t('EXBOLGE penceresinde kaynağın bölge yarıçaplarını ve madde verisini düzeltin'), fixCmd: 'EXBOLGE' },
};

let lookupFn = null;
/** Katalog arama işlevi (kimlik → kayıt); arayüz modülü verir. null: katalog Ex verisi okunmaz */
export function setAtexCatalogLookup(fn) { lookupFn = typeof fn === 'function' ? fn : null; }
export const atexCatalogLookup = () => lookupFn;

/** Ortam sıcaklığı kabulü (EXLISTE ve MESAJLAR aynı cümle) */
export const taAssumedText = (n) => tn('Proje ortam sıcaklığı girilmedi ya da eksik: {n} ekipman −20 … +40 °C kabulüyle değerlendirildi', n);

const clone = (o) => { try { return structuredClone(o); } catch { return JSON.parse(JSON.stringify(o)); } };
const refsOf = (ref) => ({ uids: ref?.uid ? [ref.uid] : [], panel: null, circuit: null, ents: ref ? [ref] : [] });

/**
 * Ham bulgular. entities: [{e, id, sheet}] (src/netgraph.js sheetEntities), project: pano projesi (ext.atex)
 * @returns {{code, severity, message, key, refs, data?}[]}
 */
export function atexFindings({ entities = [], project = null, lookup = lookupFn } = {}) {
  const out = [];
  const raw = project?.ext?.[EXT_KEY];
  const st = raw && typeof raw === 'object' ? normalizeState(clone(raw)) : null;
  const audit = auditDrawing({ entities, state: st, lookup, ambient: st?.ambient });
  for (const row of audit.rows) {
    for (const q of row.issues) {
      if (q.code === 'EX.MADDE') continue; // bölge başına bir kez (aşağıda)
      out.push({ code: q.code, severity: q.severity, key: `${q.code}|${q.atm || ''}|${q.key || ''}`, message: `${row.tag}${row.block && row.block !== row.tag ? ` (${row.block})` : ''}: ${q.message}`, refs: refsOf(row.ref), data: q.data });
    }
  }
  const nTa = audit.rows.filter((r) => r.taAssumed).length; // proje başına tek satır
  if (nTa) out.push({ code: 'EX.TAVERI', severity: 'warning', key: 'kabul', message: taAssumedText(nTa), refs: refsOf(null) });
  for (const z of audit.zoneNotes) {
    out.push({ code: 'EX.MADDE', severity: 'unchecked', key: `zone|${z.sid || ''}|${z.zone}`, message: t('{v1}{v2}: madde verisi eksik ({missing}) — bölgedeki ekipmanın grup / sıcaklık denetimi yapılamaz', { v1: ZONES[z.zone].label, v2: z.sid ? ` (kaynak ${z.sid})` : '', missing: z.missing.join(', ') }), refs: { uids: z.refs.map((r) => r.uid).filter(Boolean), panel: null, circuit: null, ents: z.refs.slice(0, 20) } });
  }
  for (const s of st?.sources || []) {
    for (const z of s.zones) if (z.est && !z.est.verified) {
      out.push({ code: 'EX.TAHMIN', severity: 'warning', key: `${s.id}|${z.zone}`, message: t('Kaynak {id}{v1}: {v2} yayılımı {v3} m basitleştirilmiş tahminden ({v4}) — doğrulanmadı', { id: s.id, v1: s.name ? ` ${s.name}` : '', v2: ZONES[z.zone].label, v3: String(+(+z.r_m).toFixed(2)).replace('.', decimalSep()), v4: z.est.method || 'serbest jet' }) });
    }
    for (const w of sourceWarnings(s)) out.push({ code: 'EX.KAYNAK', severity: 'warning', key: `${s.id}|${w.slice(0, 40)}`, message: t('Kaynak {id}{v1}: {w}', { id: s.id, v1: s.name ? ` ${s.name}` : '', w }) });
  }
  return out;
}

function ctxFindings(ctx) {
  if (ctx._atexF) return ctx._atexF;
  let ents = [];
  try { ents = typeof ctx.entities === 'function' ? ctx.entities() : []; } catch { ents = []; }
  ctx._atexF = atexFindings({ entities: ents, project: ctx?.project }).map((x) => ({ ...x, clause: x.clause || ATEX_CODES[x.code]?.clause || '', id: findingId(x.code, x.refs || {}, x.key) }));
  return ctx._atexF;
}

export const ATEX_PACK = {
  id: 'atex', name: t('Tehlikeli bölge (ATEX) ekipman uygunluğu'), version: '1', source: 'atex',
  desc: t('EX.EPL (EPL yetersiz), EX.GRUP (gaz/toz grubu), EX.TSINIF (sıcaklık sınıfı / Tmax), EX.VERI (Ex verisi yok), EX.TA (ortam sıcaklığı), EX.MADDE (madde verisi eksik), EX.TAHMIN (doğrulanmamış tahmin), EX.KAYNAK'),
  rules: Object.entries(ATEX_CODES).map(([code, x]) => ({
    code, scope: 'project', severity: x.severity, clause: x.clause, fix: x.fix, fixCmd: x.fixCmd, title: x.title,
    check: (t, ctx) => ctxFindings(ctx).filter((f) => f.code === code),
  })),
};

/** Paketi yerleşik olarak kaydeder (yinelenen çağrı zararsız) */
export function registerAtexPack() {
  const cur = getPack(ATEX_PACK.id);
  if (!(cur && cur.builtin && cur.rules === ATEX_PACK.rules)) registerPack({ ...ATEX_PACK, builtin: true });
  return ATEX_PACK.id;
}
