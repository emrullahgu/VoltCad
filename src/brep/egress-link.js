// OCCT indirmesi için çıkış kapısı bağlantısı. İndirme bir ağ çıkışıdır (KVKK): varsayılan KAPALI, yalnız kullanıcının
// onay verdiği indirme süresince ve yalnız sabit kaynak kökenlerine açılır. Çizim/proje verisi GÖNDERİLMEZ (yalnız GET).
//
// egress-gate (Dalga 4A) sözleşmesi — src/ext-api.js "// --- Dalga 4: egress-gate ---":
//   registerEgressTarget({id, label, origins, purpose?, kind?, scope?, consent?})  → kaydı silen İŞLEV
//   egressSend({target: id, url, method, summary?})                                → Promise<{ok, status, headers.get, arrayBuffer()}>
//       ret: Error.code ∈ ORIGIN | NO_TARGET | NO_CONSENT | CANCELLED | CSP | BAD_TARGET | NET | NO_GATE
//   getEgressGate()                                                                → kapı örneği ya da null
// Kapı kuruluysa İNDİRME egressSend ile yapılır (rıza kaydı + önizleme + denetim kaydı; masaüstünde ana süreç net.request).
// egress-gate API'si var ama kapı kurulmamışsa indirme REDDEDİLİR (kapalı başarısız; kapıyı atlayan doğrudan fetch yok).
// egress-gate API'si hiç yoksa (birleşmeden önceki main) yerel kapı + doğrudan fetch kullanılır.
// Belge: docs/features/brep-runtime.md
import { N_ } from '../i18n.js';
import { BrepRuntimeError, BREP_ERR } from './errors.js';
import { OCCT_ORIGINS } from './manifest.js';

export const OCCT_EGRESS_TARGET = Object.freeze({
  id: 'occt-runtime',
  label: N_('B-rep modülü (OCCT WASM) indirme'),
  purpose: N_('Açık kaynak OCCT geometri çekirdeğinin tek seferlik indirilmesi. Çizim ve proje verisi gönderilmez (yalnız GET isteği).'),
  origins: OCCT_ORIGINS,
  kind: 'download',
  scope: 'global',
  consent: 'required',
  // bilgi alanları (egress-gate normTarget bunları yok sayar)
  methods: Object.freeze(['GET']),
  carriesDrawingData: false, // gönderilen: yalnız standart HTTP isteği (IP adresi, tarayıcı kimliği); çerez ve sayfa adresi yok
  defaultEnabled: false,
});

/** egress-gate'in kabul ettiği kayıt tanımı (etiket ve amaç arayüz dilinde) */
export function egressSpec(target = OCCT_EGRESS_TARGET, tr = (s) => s) {
  return {
    id: target.id, label: tr(target.label), purpose: tr(target.purpose), origins: [...target.origins],
    kind: target.kind || 'download', scope: 'global', consent: 'required',
  };
}

/** Yerel kapı: yalnız grant() ile revoke() arasında ve yalnız hedef kökenlerine izin verir */
export function createLocalGate(target = OCCT_EGRESS_TARGET) {
  let open = false;
  return {
    kind: 'local',
    grant() { open = true; },
    revoke() { open = false; },
    isOpen() { return open; },
    allow(origin) { return open && target.origins.includes(String(origin)); },
  };
}

const hostOf = (url) => { try { return new URL(url).host; } catch { return String(url).slice(0, 80); } };

/** egress-gate hata kodu → BrepRuntimeError */
export function mapGateError(err, url) {
  if (err?.name === 'AbortError') return err;
  const code = err?.code;
  if (code === 'NO_CONSENT' || code === 'CANCELLED') return new BrepRuntimeError(BREP_ERR.NO_CONSENT, {}, { cause: err, gateCode: code });
  if (code === 'NET') return new BrepRuntimeError(BREP_ERR.OFFLINE, {}, { cause: err, gateCode: code });
  // ORIGIN | CSP | NO_TARGET | BAD_TARGET | NO_GATE | bilinmeyen: kapı bu kaynağa çıkışa izin vermedi
  return new BrepRuntimeError(BREP_ERR.EGRESS_BLOCKED, { host: hostOf(url) }, { cause: err, gateCode: code || null });
}

/**
 * egress-gate API'sine bağlan. Her durumda yerel onay penceresi de açık olmalıdır (iki anahtar).
 * @param {object|null} api ext-api.js modül nesnesi (registerEgressTarget / egressSend / getEgressGate olabilir ya da olmayabilir)
 * @param {{target?: object, tr?: Function, summary?: Function}} [o] tr: etiket çevirisi; summary(): önizlemede gösterilecek açıklama
 */
export function connectEgressGate(api, { target = OCCT_EGRESS_TARGET, tr = (s) => s, summary = null } = {}) {
  const hasApi = !!(api && typeof api.registerEgressTarget === 'function');
  let unregister = null;
  if (hasApi) {
    try {
      const r = api.registerEgressTarget(egressSpec(target, tr));
      unregister = typeof r === 'function' ? r : null;
    } catch (err) { console.warn('registerEgressTarget', err); }
  }
  const gateReady = () => hasApi && typeof api.egressSend === 'function'
    && (typeof api.getEgressGate !== 'function' || !!api.getEgressGate());
  const local = createLocalGate(target);

  /** egressSend ile fetch benzeri işlev (downloadBytes ile uyumlu) */
  const gateFetch = async (url) => {
    try {
      return await api.egressSend({
        target: target.id, url: String(url), method: 'GET',
        summary: typeof summary === 'function' ? summary(url) : (summary || ''),
      });
    } catch (err) { throw mapGateError(err, url); }
  };

  return {
    /** 'gate': egress-gate kurulu, indirme egressSend ile · 'closed': API var ama kapı yok (indirme reddedilir) · 'local' */
    get kind() { return gateReady() ? 'gate' : hasApi ? 'closed' : 'local'; },
    target,
    grant: local.grant,
    revoke: local.revoke,
    isOpen: local.isOpen,
    unregister() { try { unregister?.(); } catch { /* yok say */ } unregister = null; },
    /** Yerel onay penceresi açık ve köken hedefte mi; egress-gate API'si var ama kapı kurulmamışsa her zaman false */
    async allow(origin) {
      if (!local.allow(origin)) return false;
      if (hasApi && !gateReady()) return false;
      return true;
    },
    /** İndirmede kullanılacak fetch: kapı kuruluysa egressSend, değilse verilen doğrudan fetch (yalnız API yokken) */
    wrapFetch(direct) {
      if (gateReady()) return gateFetch;
      if (hasApi) return async (url) => { throw new BrepRuntimeError(BREP_ERR.EGRESS_BLOCKED, { host: hostOf(url) }); };
      return direct;
    },
  };
}
