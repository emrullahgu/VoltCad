// Kural paketi "earthlp": topraklama yöntem profili (EN 50522 / TR) ve IEC 62305-2 yıldırım risk analizi bulguları — saf mantık, DOM yok.
// Proje verisinden okur (ext.earthing yöntem seçimi, ext.earthgrid IEEE 80 ağı, ext.lightning.risk YILDIRIMRISK girdileri, ext.lightning.cls);
// proje değişmez. Paket src/ext/earthlp.js tarafından kaydedilir (registerEarthLpPack). Belge: docs/features/earthlp.md
import { findingId, registerPack, getPack } from '../rules.js';
import { ieee80 } from '../earthgrid.js';
import { withEarthMethod, verifyFinding } from '../earthing/method.js';
import { protectionSelection, fmtE } from '../lightning/risk.js';
import { t, numLocale } from '../i18n.js';

export const EARTHLP_CODES = {
  'TOPRAK.VERI': { severity: 'warning', title: t('UTp(tf) eğrisi kullanıcı tarafından doğrulanmadı ya da tanımsız'), clause: t('EN 50522:2010 Ek B / TR Topraklamalar Yönetmeliği UTp(tf) eğrisi'), fix: t('TOPRAKYONTEM: eğri noktalarını lisanslı standart / Resmî Gazete metniyle karşılaştırıp "doğruladım" işaretleyin ya da elle UTp girin') },
  'TOPRAK.UTP': { severity: 'error', title: t('Dokunma (ağ) gerilimi izin verilen UTp değerini aşıyor'), clause: t('EN 50522:2010 6.2 (UE ≤ UTp ya da UT ≤ UTp) / TR Topraklamalar Yönetmeliği'), fix: t('Ağ aralığını küçültün, çubuk ekleyin, yüzey tabakası kullanın ya da arıza süresini kısaltın (TOPRAKAG)') },
  'TOPRAK.INPUT': { severity: 'unchecked', title: t('Topraklama ağı hesabı yapılamadı'), clause: '', fix: t('TOPRAKAG penceresinde eksik ya da hatalı girdileri düzeltin') },
  'LPR.RISK': { severity: 'error', title: t('Yıldırım riski R1 kabul edilebilir sınırın üstünde'), clause: t('IEC 62305-2:2010 Madde 5–6 (R1 ≤ RT, RT = 10⁻⁵/yıl)'), fix: t('YILDIRIMRISK önerisindeki YKS sınıfını ve eş potansiyel bağlama SPD\'sini uygulayın') },
  'LPR.CLASS': { severity: 'warning', title: t('Seçilen YKS sınıfı risk analizinin gerektirdiğinden zayıf'), clause: t('IEC 62305-2:2010 (önlem seçimi) / IEC 62305-3 Tablo 2'), fix: t('YK penceresinde LPS sınıfını risk analizindeki sınıfa yükseltin (YILDIRIMRISK → Sınıfı uygula)') },
  'LPR.INPUT': { severity: 'unchecked', title: t('Yıldırım risk analizi yapılamadı'), clause: '', fix: t('YILDIRIMRISK penceresinde eksik girdileri tamamlayın') },
};

/** YKS sınıf gücü (I en güçlü) */
const CLASS_RANK = { 'I+': 0, metal: 0, I: 1, II: 2, III: 3, IV: 4 };
const fmt = (v, d = 1) => (v == null || v === '' || !Number.isFinite(+v) ? '—' : (+(+v).toFixed(d)).toLocaleString(numLocale(), { maximumFractionDigits: d }));
const clone = (o) => { try { return structuredClone(o); } catch { return JSON.parse(JSON.stringify(o)); } };

/** Ham bulgular (proje) */
export function earthLpFindings(project) {
  const out = [];
  const eg = project?.ext?.earthgrid;
  if (eg && typeof eg === 'object') {
    let r;
    try { r = ieee80(withEarthMethod(clone(eg), project)); } catch { r = null; }
    if (!r?.ok) out.push({ code: 'TOPRAK.INPUT', severity: 'unchecked', key: 'earthgrid|input', message: t('Topraklama ağı: hesap yapılamadı — {v}', { v: (r?.errors || []).join('; ') }) });
    else {
      const v = verifyFinding(r.utp, t('Topraklama ağı'));
      if (v) out.push(v);
      if (r.UTp != null && r.checks.etty === false && r.checks.ue !== true) {
        out.push({ code: 'TOPRAK.UTP', severity: 'error', key: 'earthgrid|utp',
          message: t('Topraklama ağı: Em = {Em} V > UTp = {UTp} V ({v1}); UE = {UE} V', { Em: fmt(r.Em), UTp: fmt(r.UTp), v1: r.utp.source === 'curve' ? `${r.utp.profile?.ad || r.utp.method}, tf = ${fmt(r.tUTp, 3)} s` : 'elle girilen', UE: fmt(r.UE, 0) }) });
      }
    }
  }
  const lt = project?.ext?.lightning;
  const risk = lt?.risk;
  // işaretli KURGUSAL örnek (input.sample, YILDIRIMRISK başlangıç verisi) proje verisi değildir → bulgu üretmez
  if (risk && typeof risk === 'object' && risk.input && typeof risk.input === 'object' && !risk.input.sample) {
    let sel;
    try { sel = protectionSelection(clone(risk.input)); } catch (err) { sel = { ok: false, errors: [String(err?.message || err)] }; }
    if (!sel.ok) out.push({ code: 'LPR.INPUT', severity: 'unchecked', key: 'risk|input', message: t('Yıldırım risk analizi: {v1}', { v1: (sel.errors || []).join('; ') }) });
    else {
      if (!sel.base.tolerable) {
        out.push({ code: 'LPR.RISK', severity: 'error', key: 'risk|r1',
          message: t('Yıldırım risk analizi: mevcut önlemlerle R1 = {v1} > RT = {v2} — {text}', { v1: fmtE(sel.base.R1), v2: fmtE(sel.base.RT), text: sel.text }) });
      }
      const cur = lt.cls;
      if (sel.required && sel.cls && cur && CLASS_RANK[cur] != null && CLASS_RANK[sel.cls] != null && CLASS_RANK[cur] > CLASS_RANK[sel.cls]) {
        out.push({ code: 'LPR.CLASS', severity: 'warning', key: 'risk|class', message: t('YK penceresindeki LPS sınıfı {cur}, risk analizi en az sınıf {cls} gerektiriyor', { cur, cls: sel.cls }) });
      }
    }
  }
  return out;
}

function ctxFindings(ctx) {
  if (ctx._elpF) return ctx._elpF;
  ctx._elpF = earthLpFindings(ctx?.project).map((x) => ({ ...x, clause: x.clause || EARTHLP_CODES[x.code]?.clause || '', id: findingId(x.code, {}, x.key), refs: { uids: [], panel: null, circuit: null, ents: [] } }));
  return ctx._elpF;
}

export const EARTHLP_PACK = {
  id: 'earthlp', name: t('Topraklama yöntemi ve yıldırım riski'), version: '1', source: 'lps',
  desc: t('TOPRAK.VERI (doğrulanmamış UTp(tf) eğrisi), TOPRAK.UTP (Em > UTp), LPR.RISK (IEC 62305-2 R1 > RT), LPR.CLASS (YKS sınıfı yetersiz)'),
  rules: Object.entries(EARTHLP_CODES).map(([code, x]) => ({
    code, scope: 'project', severity: x.severity, clause: x.clause, fix: x.fix, title: x.title,
    check: (t, ctx) => ctxFindings(ctx).filter((f) => f.code === code),
  })),
};

/** Paketi yerleşik olarak kaydeder (yinelenen çağrı zararsız) */
export function registerEarthLpPack() {
  const cur = getPack(EARTHLP_PACK.id);
  if (!(cur && cur.builtin && cur.rules === EARTHLP_PACK.rules)) registerPack({ ...EARTHLP_PACK, builtin: true });
  return EARTHLP_PACK.id;
}
