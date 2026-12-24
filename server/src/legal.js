// Yasal kabul kanıtının SUNUCUDA doğrulanması (Ü6.8 metinleri; hesap açma ve ödeme). İstemcinin bildirdiği özetlere güvenilmez:
// sürüm ve özet, sunucunun kendi metin kümesiyle (src/legal/texts.generated.js — istemciyle aynı dosya) karşılaştırılır;
// siparişe özel metinlerde sunucunun KENDİ sipariş kaydı şablona yerleştirilip SHA-256'sı yeniden hesaplanır (filledHash). Böylece
// kullanıcının onayladığı fiyat, dönem ve taraf bilgisi ile tahsil edilecek olan aynıdır. Ayrıntı: docs/features/legal.md
//
// Metinler TASLAKTIR (avukat onayı bekliyor). readiness() boş değilse canlı satış ve canlı kayıt açılmaz (server/src/main.js).
import { LEGAL_DOCS } from '../../src/legal/texts.generated.js';
import { fillOrder, orderFields, missingOrder, liveReadiness, needsReaccept, WAIVER_DOC, WAIVER_TEXT } from '../../src/legal/model.js';
import { renderMarkdown } from '../../src/legal/markdown.js';
import { sha256Hex } from './util.js';

export const PROOF_FORMAT = 'voltcad-legal-proof';
const HEX = /^[0-9a-f]{64}$/;

/** Kanıt geçersiz. code: 'legal_required' (eksik belge) | 'legal_mismatch' (sürüm / özet / sipariş uyuşmuyor); ids: belgeler */
export class LegalError extends Error {
  constructor(code, ids, message) { super(message); this.name = 'LegalError'; this.code = code; this.ids = ids; }
}
const iso = (v) => (typeof v === 'string' && v.length <= 40 && Number.isFinite(Date.parse(v)) ? new Date(v).toISOString() : null);

export function createLegal({ docs = LEGAL_DOCS, now = () => Date.now() } = {}) {
  const find = (id, lang) => docs.find((d) => d.id === id && d.lang === lang) || null;
  const flow = (context) => docs.filter((d) => d.lang === 'tr' && d.requires.includes(context)).sort((a, b) => a.order - b.order);
  const actionOf = (d) => (d.kind === 'notice' ? 'ack' : 'accept');

  /**
   * Kanıtı doğrula. context: 'signup' | 'checkout'; order: sunucunun sipariş alanları (ödemede zorunlu); ids: yalnız bu belgeler
   * (hesapta metin değişince eksik kalanlar; ödemede daraltılamaz). Geçersizse LegalError. Dönüş: saklanacak kayıt — yalnız
   * doğrulanan alanlar (istemcinin gönderdiği başka hiçbir şey alınmaz).
   */
  function verify(context, proof, { order = null, ids = null } = {}) {
    const checkout = context === 'checkout';
    const need = flow(context).filter((d) => checkout || !ids || ids.includes(d.id));
    const given = proof && typeof proof === 'object' && proof.format === PROOF_FORMAT && proof.v === 1 && Array.isArray(proof.docs) ? proof.docs.slice(0, 50) : [];
    const by = new Map(given.filter((r) => r && typeof r === 'object').map((r) => [r.id, r]));
    const absent = need.filter((d) => !by.has(d.id)).map((d) => d.id);
    if (absent.length) throw new LegalError('legal_required', absent, 'Yasal metin onayı eksik');
    if (checkout) {
      const miss = missingOrder(need, order);
      if (miss.length) throw new Error('sipariş alanı eksik: ' + miss.join(', ')); // sunucu kusuru: müşteri onayıyla ilgisi yok
    }
    const bad = [], out = [];
    for (const tr of need) {
      const r = by.get(tr.id);
      const lang = r.lang === undefined ? 'tr' : r.lang;
      const shown = typeof lang === 'string' ? find(tr.id, lang) : null;
      const at = iso(r.at);
      const ordered = checkout && orderFields(tr.body).length > 0;
      const ok = shown && at && r.version === shown.version && r.hash === shown.hash && r.action === actionOf(tr)
        && (lang === 'tr' || r.trHash === tr.hash)
        && (!checkout || r.context === 'checkout')
        && (!ordered || (r.order === String(order.no) && r.filledHash === sha256Hex(fillOrder(shown.body, order))
          && (lang === 'tr' || r.trFilledHash === sha256Hex(fillOrder(tr.body, order)))));
      if (!ok) { bad.push(tr.id); continue; }
      out.push({ id: tr.id, lang, version: tr.version, hash: shown.hash, action: actionOf(tr), at, ...(lang === 'tr' ? {} : { trHash: tr.hash }),
        ...(ordered ? { order: String(order.no), filledHash: r.filledHash, ...(lang === 'tr' ? {} : { trFilledHash: r.trFilledHash }) } : {}) });
    }
    let waiver = null;
    if (checkout) {
      // cayma istisnası (Mesafeli Sözleşmeler Yön. md. 15): bağlayıcı Türkçe ifadenin özeti ve sipariş no
      const w = proof.withdrawalWaiver, d = find(WAIVER_DOC, 'tr'), want = sha256Hex(WAIVER_TEXT);
      if (!w || typeof w !== 'object') throw new LegalError('legal_required', ['cayma-istisnasi'], 'Cayma hakkı istisnası onayı eksik');
      const at = iso(w.at);
      const textOk = w.textHash === want || (w.trTextHash === want && HEX.test(String(w.textHash)));
      if (!d || !at || w.doc !== d.id || w.version !== d.version || w.order !== String(order.no) || !textOk) bad.push('cayma-istisnasi');
      else waiver = { doc: d.id, version: d.version, order: w.order, at, textHash: w.textHash, ...(w.textHash === want ? {} : { trTextHash: want }) };
    }
    if (bad.length) throw new LegalError('legal_mismatch', bad, 'Onaylanan metin güncel metin ya da siparişle uyuşmuyor; yeniden onaylayın');
    // at: istemci saati; receivedAt: sunucu saati (ispatta esas alınan)
    return { context, receivedAt: new Date(now()).toISOString(), docs: out, ...(waiver ? { withdrawalWaiver: waiver } : {}) };
  }

  /** Kayıtlı kabullere göre akışta yeniden onay isteyen belgeler (büyük / küçük sürüm değişikliği; yama değil) */
  function pending(context, records) {
    const last = new Map();
    for (const rec of records || []) for (const d of rec.docs || []) last.set(d.id, d.version);
    return flow(context).filter((d) => needsReaccept(last.get(d.id), d.version)).map((d) => d.id);
  }

  /** Kayıt sayfası (JavaScript yok): kutunun değeri "sürüm:özet". Form alanları → kanıt; işaretlenmeyen belge kanıta girmez. */
  function proofFromForm(context, body) {
    const at = new Date(now()).toISOString();
    return { format: PROOF_FORMAT, v: 1, docs: flow(context).filter((d) => body[`legal_${d.id}`]).map((d) => {
      const [version, hash] = String(body[`legal_${d.id}`]).split(':');
      return { id: d.id, lang: 'tr', version, hash, action: actionOf(d), context, at };
    }) };
  }

  /** Belgenin güvenli HTML gövdesi (kaçışlı) ya da null */
  function html(id, lang = 'tr') {
    const d = find(id, lang);
    return d ? { doc: d, html: renderMarkdown(fillOrder(d.body), { linkMode: 'static' }) } : null;
  }

  return {
    flow, verify, pending, proofFromForm, html,
    /** Siparişin doldurulmuş Türkçe metinleri (kalıcı veri saklayıcısıyla teslim için) */
    filled: (context, order) => flow(context).map((d) => ({ id: d.id, title: d.title, version: d.version, body: fillOrder(d.body, order) })),
    /** Canlıya hazır olmayan noktalar (taslak, boş şirket bilgisi, açık avukat kararı) */
    issues: () => liveReadiness([...new Set([...flow('signup'), ...flow('checkout')])], docs).issues,
  };
}
