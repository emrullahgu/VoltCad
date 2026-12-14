// OCCT indirmesi için çıkış kapısı bağlantısı. İndirme bir ağ çıkışıdır (KVKK): varsayılan KAPALI, yalnız kullanıcının
// onay verdiği indirme süresince ve yalnız sabit kaynak kökenlerine açılır. Çizim/proje verisi GÖNDERİLMEZ (yalnız GET).
//
// Entegrasyon noktası (egress-gate, Dalga 4A paralel birim): ext-api.js'e `registerEgressTarget` eklendiğinde
// src/ext/brepruntime.js bu hedefi kaydeder ve dönen tutamacın allow(origin)/check({origin}) yöntemi (varsa) her kaynak için
// ayrıca sorulur. Electron'da egress-gate'in session.webRequest izin listesi OCCT_EGRESS_TARGET.origins'i içermelidir.
// Kapı yokken aşağıdaki yerel kapı aynı sözleşmeyi uygular. Belge: docs/features/brep-runtime.md
import { N_ } from '../i18n.js';
import { OCCT_ORIGINS } from './manifest.js';

export const OCCT_EGRESS_TARGET = Object.freeze({
  id: 'occt-runtime',
  label: N_('B-rep modülü (OCCT WASM) indirme'),
  purpose: N_('Açık kaynak OCCT geometri çekirdeğinin tek seferlik indirilmesi'),
  origins: OCCT_ORIGINS,
  methods: ['GET'],
  carriesDrawingData: false, // gönderilen: yalnız standart HTTP isteği (IP adresi, tarayıcı kimliği); çerez ve sayfa adresi yok
  defaultEnabled: false,
  consent: 'per-download',
});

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

/**
 * egress-gate API'sine bağlan (varsa). Her durumda yerel onay penceresi de açık olmalıdır (iki anahtar).
 * @param {object|null} api ext-api.js modül nesnesi (registerEgressTarget olabilir/olmayabilir)
 */
export function connectEgressGate(api, target = OCCT_EGRESS_TARGET) {
  let reg = null;
  if (api && typeof api.registerEgressTarget === 'function') {
    try { reg = api.registerEgressTarget(target) || null; } catch (err) { console.warn('registerEgressTarget', err); }
  }
  const local = createLocalGate(target);
  return {
    kind: reg ? 'gate' : 'local',
    target,
    grant: local.grant,
    revoke: local.revoke,
    isOpen: local.isOpen,
    async allow(origin) {
      if (!local.allow(origin)) return false;
      try {
        if (reg && typeof reg.allow === 'function') return !!(await reg.allow(origin));
        if (reg && typeof reg.check === 'function') return !!(await reg.check({ origin, target: target.id }));
      } catch { return false; }
      return true;
    },
  };
}
