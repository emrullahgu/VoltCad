// OCCT çalışma zamanı hataları: kod + Türkçe ileti anahtarı (N_ ile işaretli; arayüz t() ile çevirir). Saf, DOM yok.
// Belge: docs/features/brep-runtime.md
import { N_ } from '../i18n.js';

export const BREP_ERR = Object.freeze({
  NO_CONSENT: 'NO_CONSENT', // indirme onayı yok / reddedildi
  EGRESS_BLOCKED: 'EGRESS_BLOCKED', // çıkış kapısı kaynağa izin vermedi
  OFFLINE: 'OFFLINE', // ağ yok ve önbellek boş
  DOWNLOAD_FAILED: 'DOWNLOAD_FAILED', // bütün kaynaklar başarısız
  INTEGRITY: 'INTEGRITY', // SHA-256 / sha512 uyuşmadı
  SIGNATURE: 'SIGNATURE', // imza kancası reddetti
  UNSUPPORTED: 'UNSUPPORTED', // SIMD / tail-call / EH yok ya da ikili bu motorda doğrulanmadı
  LOAD_FAILED: 'LOAD_FAILED', // yapıştırıcı ya da örnekleme başarısız
  WORKER_CRASH: 'WORKER_CRASH',
  TERMINATED: 'TERMINATED',
  STALE_HANDLE: 'STALE_HANDLE', // çekirdek değişti (işçi çöktü / terminate / yeniden yükleme): eski tutamaçlar geçersiz
  TIMEOUT: 'TIMEOUT',
  BAD_METHOD: 'BAD_METHOD',
  BAD_FILE: 'BAD_FILE',
  OCCT: 'OCCT', // çekirdek içi hata (OcctError; occtCode alanında ayrıntı)
});

const MESSAGES = {
  NO_CONSENT: N_('B-rep modülü (OCCT) yüklü değil. İndirmek için OCCT komutunu kullanın; o zamana kadar katı işlemleri ağ (mesh) çekirdeğiyle yapılır.'),
  EGRESS_BLOCKED: N_('B-rep modülü indirilemedi: gizlilik ayarları bu adrese çıkışa izin vermiyor ({host}).'),
  OFFLINE: N_('B-rep modülü indirilemedi: ağ bağlantısı yok. Katı işlemleri ağ (mesh) çekirdeğiyle sürüyor.'),
  DOWNLOAD_FAILED: N_('B-rep modülü indirilemedi ({detail}). Katı işlemleri ağ (mesh) çekirdeğiyle sürüyor.'),
  INTEGRITY: N_('B-rep modülünün bütünlük denetimi başarısız (SHA-256 uyuşmuyor); dosya kullanılmadı.'),
  SIGNATURE: N_('B-rep modülünün imzası doğrulanamadı; dosya kullanılmadı.'),
  UNSUPPORTED: N_('Bu ortam B-rep modülünün gerektirdiği WebAssembly özelliklerini desteklemiyor ({missing}). Katı işlemleri ağ (mesh) çekirdeğiyle sürüyor.'),
  LOAD_FAILED: N_('B-rep modülü başlatılamadı ({detail}). Katı işlemleri ağ (mesh) çekirdeğiyle sürüyor.'),
  WORKER_CRASH: N_('B-rep arka plan işlemi durdu; işlemler ana işlemde sürüyor.'),
  TERMINATED: N_('B-rep işlemi durduruldu.'),
  STALE_HANDLE: N_('B-rep çekirdeği yeniden başlatıldı; önceki şekil kimlikleri geçersiz. İşlem kayıtlı B-rep/STEP verisinden yeniden kurulmalı.'),
  TIMEOUT: N_('B-rep işlemi zaman aşımına uğradı ({ms} ms).'),
  BAD_METHOD: N_('Bilinmeyen B-rep işlemi: {method}'),
  BAD_FILE: N_('Dosyada B-rep modülü (occt-wasm.wasm) bulunamadı.'),
  OCCT: N_('B-rep çekirdek hatası: {detail}'),
};

/** Kod → Türkçe ileti anahtarı (çevrilmemiş) */
export function messageKey(code) { return MESSAGES[code] || MESSAGES.LOAD_FAILED; }

export class BrepRuntimeError extends Error {
  /**
   * @param {string} code BREP_ERR değeri
   * @param {object} [params] ileti yer tutucuları ({host}, {detail}, {missing}, {ms}, {method})
   * @param {object} [extra] {occtCode, operation, faultyEdges, cause}
   */
  constructor(code, params = {}, extra = {}) {
    super(fill(messageKey(code), params));
    this.name = 'BrepRuntimeError';
    this.code = code;
    this.params = params;
    Object.assign(this, extra);
  }
  /** Arayüz dilinde ileti: describe(t) */
  describe(tr) { return describeError(this, tr); }
}

function fill(s, params) { return String(s).replace(/\{(\w+)\}/g, (m, k) => (params && params[k] != null ? String(params[k]) : m)); }

/** Herhangi bir hatayı arayüz diline çevir (t verilmezse Türkçe) */
export function describeError(err, tr = null) {
  if (err instanceof BrepRuntimeError || (err && err.name === 'BrepRuntimeError' && err.code)) {
    const key = messageKey(err.code);
    return tr ? tr(key, err.params || {}) : fill(key, err.params || {});
  }
  return String(err?.message || err);
}

/** İşçiden gelen düz hata nesnesini yeniden kur ({name, message, code?, occtCode?, operation?, faultyEdges?}) */
export function fromWire(e) {
  if (!e) return new BrepRuntimeError(BREP_ERR.LOAD_FAILED, { detail: '?' });
  if (e.name === 'BrepRuntimeError' && e.code) return new BrepRuntimeError(e.code, e.params || {});
  if (e.name === 'OcctError' || e.occtCode) {
    return new BrepRuntimeError(BREP_ERR.OCCT, { detail: e.message }, { occtCode: e.occtCode || null, operation: e.operation || null, faultyEdges: e.faultyEdges });
  }
  return new BrepRuntimeError(BREP_ERR.OCCT, { detail: e.message || String(e) });
}
// Karşı yön (hata → düz nesne) işçide de çalıştığı için i18n bağımsız src/brep/host.js toWire içindedir.
