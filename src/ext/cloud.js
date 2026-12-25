// Bulut proje deposu (Ü6.9) — arayüz. Saf mantık: src/cloud/{format,crypto,client,session,sync}.js · sunucu: server/storage
// Ayrıntı: docs/features/cloud.md
//
// Komutlar:
//   BULUTDEPO (CLOUDSTORE, BULUTAC, CLOUDOPEN)     bulut depo penceresi: klasörler, projeler, aç, sürümler, paylaş, sil
//   BULUTKAYDET (CLOUDSAVE)            açık çizimi buluta kaydet (bağlıysa yeni sürüm; değilse klasör seçilir)
//   BULUTFARKLIKAYDET (CLOUDSAVEAS)    açık çizimi yeni bir bulut projesi olarak kaydet
//   BULUTESITLE (CLOUDSYNC)            bağlı çizimi bulutla karşılaştır: gönder / al / çakışmada ikisini de sakla
//   BULUTSURUM (CLOUDVERSIONS)         bağlı projenin sürüm geçmişi (aç, geri yükle)
//   BULUTPAYLAS (CLOUDSHARE)           bağlı projeye süreli / parolalı paylaşım bağlantısı
//   BULUTBAGLANTI (CLOUDLINK)          paylaşım bağlantısını aç (hesap gerekmez)
//   BULUTAYAR (CLOUDCONFIG)            depo sunucusu adresi ve paylaşım bağlantısı tabanı
//   BULUTKILITLE (CLOUDLOCK)           kasayı kilitle: anahtarlar bellekten silinir
//   BULUTPAROLA (CLOUDPASSWORD)        kasa parolasını değiştir
//   BULUTVERISIL (CLOUDERASE)         depodaki bütün verimi sil (KVKK md. 7, 11); kasa parolası gerekmez
//   BULUTBELIRTEC (CLOUDTOKEN)         (geliştirme / hesap modülü yokken) yetki belirtecini bu oturum için gir
//
// Gizlilik (KVKK): bütün istekler çıkış kapısından geçer (hedef 'voltcad-cloud', rıza varsayılan KAPALI, her gönderimde
// önizleme ve denetim kaydı). Çizim, adı ve anahtarları cihazda şifrelenir; sunucuya düz hâlleri gitmez. Parola,
// anahtar ve belirteç yalnız bellekte tutulur; diske yazılmaz. Diske yalnız ekip üyelerinin doğrulanmış açık anahtar
// parmak izleri yazılır (gizli değildir; sunucunun anahtar değiştirmesini yakalar).
import { registerCommand, registerAction, registerMenuItem, registerExportItem, registerNativeHook, registerLoadHook, registerEgressTarget, egressSend, getHost, cloudToken, registry } from '../ext-api.js';
import { encodeVcad } from '../vcadfile.js';
import { createCloudClient } from '../cloud/client.js';
import { createCloudSession, openShareLink } from '../cloud/session.js';
import { parseShareLink, sizeParts } from '../cloud/format.js';
import { planSave, planSync, conflictCopyName, normalizeLink, projectNameFromFile } from '../cloud/sync.js';
import { t, numLocale } from '../i18n.js';

const TARGET = 'voltcad-cloud';
const CFG_KEY = 'voltcad.cloud.cfg';
const PIN_KEY = 'voltcad.cloud.pins';
const DESKTOP_MAX = 32 * 1048576; // electron/ipc/egress.cjs MAX_BODY: masaüstünde tek istek / yanıt gövdesi sınırı
const HAS_DOM = typeof document !== 'undefined';
const H = () => getHost();

// ---------------------------------------------------------------- yapılandırma (gizli değer içermez)
function readCfg() {
  try { const o = JSON.parse(localStorage.getItem(CFG_KEY) || 'null'); return { server: String(o?.server || ''), shareBase: String(o?.shareBase || '') }; } catch { return { server: '', shareBase: '' }; }
}
function writeCfg(c) { try { localStorage.setItem(CFG_KEY, JSON.stringify(c)); } catch { /* depolama kapalı */ } }
const transferCap = () => (HAS_DOM && typeof window !== 'undefined' && typeof window.desktop?.call === 'function' ? DESKTOP_MAX : Infinity);
/** Doğrulanmış parmak izleri (src/cloud/session.js memoryPins biçimi), depo adresi + hesap başına localStorage'da */
export function localPins(scope, store = globalThis.localStorage) {
  const mem = {}; // depolama kapalıysa bu oturumda geçerli
  const read = () => { try { const o = JSON.parse(store.getItem(PIN_KEY) || '{}'); return o && typeof o === 'object' ? o : {}; } catch { return {}; } };
  const mine = () => {
    const out = {}, o = { ...read()[scope()] };
    for (const [uid, v] of [...Object.entries(o), ...Object.entries(mem)]) if (Array.isArray(v)) out[uid] = [...new Set([...(out[uid] || []), ...v.filter((x) => typeof x === 'string')])];
    return out;
  };
  return {
    all: mine,
    add(uid, fp) { mem[uid] = [...(mem[uid] || []), fp]; try { const o = read(); o[scope()] = mine(); store.setItem(PIN_KEY, JSON.stringify(o)); } catch { /* depolama kapalı */ } },
  };
}
/** Sunucu adresi doğrulama: https (yerel geliştirme için http://127.0.0.1 / localhost) */
export function normalizeServer(s) {
  let u;
  try { u = new URL(String(s || '').trim()); } catch { return null; }
  const local = ['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname);
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && local)) return null;
  if (u.username || u.password) return null;
  return u.origin;
}

const S = { cfg: HAS_DOM ? readCfg() : { server: '', shareBase: '' }, session: null, client: null, offTarget: null, targetOrigin: '', manualToken: null, lastFolder: null };
const LINKS = new WeakMap(); // belge → bulut bağı (bellekte; .vcad docExt.cloud ile kalıcı)

function ensureTarget(origin) {
  if (S.targetOrigin === origin && S.offTarget) return;
  try { S.offTarget?.(); } catch { /* yok say */ }
  S.offTarget = registerEgressTarget({
    id: TARGET, label: t('VoltCAD Bulut Depo'), origins: [origin], kind: 'cloud', scope: 'global', consent: 'required',
    purpose: t('Şifreli proje dosyalarını saklama, sürümleme ve paylaşım. Çizim cihazınızda şifrelenir: içerik, proje adları ve anahtarlar sunucuya düz metin olarak gitmez. Sunucu hesap kimliğinizi, dosya boyutlarını, kayıt zamanlarını ve klasör üyeliklerini görür.'),
  });
  S.targetOrigin = origin;
}
function clientFor(origin) {
  ensureTarget(origin);
  return createCloudClient({ baseUrl: origin, send: (req) => egressSend(req), token: async ({ refresh = false } = {}) => (await cloudToken({ refresh, strict: true })) || S.manualToken, target: TARGET });
}

// ---------------------------------------------------------------- belge ↔ bulut bağı
/**
 * Çizimde buluta gönderilmemiş değişiklik var mı. doc.dirty yetmez: yerel kayıt (.vcad, DXF, DWG) onu temizler. _dirtyGen:
 * src/savedrawing.js watchDirty sayacı, her değişiklikte artar. .vcad içinde link.local olarak saklanır.
 */
const GEN = new WeakMap(); // belge → bağ kurulduğu andaki sayaç
const genOf = (d) => d._dirtyGen ?? watch(d).edits;
const putLink = (d, l) => { watch(d); LINKS.set(d, l); GEN.set(d, genOf(d)); };
const ahead = (d) => { const l = LINKS.get(d); return !!l && (!!d.dirty || l.local === true || genOf(d) !== GEN.get(d)); };
registerNativeHook({
  key: 'cloud',
  save: (doc) => { const l = LINKS.get(doc); return l ? { server: l.server, projectId: l.projectId, folderId: l.folderId, baseRev: l.baseRev, name: l.name, ...(ahead(doc) ? { local: true } : {}) } : undefined; },
  load: (doc, data) => { const n = normalizeLink(data); if (n) putLink(doc, n); else LINKS.delete(doc); },
});
registerLoadHook((db, doc) => { LINKS.delete(doc); }); // DXF / DWG / yeni çizim: bağ yok
function currentLink() {
  const d = H()?.modelDoc;
  const l = d ? LINKS.get(d) : null;
  return l && l.server === normalizeServer(S.cfg.server) ? l : null;
}
/** Belgeye yükleme sayacı: belge tek ve yeniden kullanılan bir nesnedir; "hâlâ aynı çizim mi" sorusu dosya adıyla değil bununla yanıtlanır. */
const WATCH = new WeakMap();
function watch(d) {
  let w = WATCH.get(d);
  if (!w) {
    w = { loads: 0, edits: 0 }; WATCH.set(d, w);
    d.on?.((kind) => {
      if (kind === 'load') { w.loads++; if (LINKS.has(d)) GEN.set(d, genOf(d)); } // yüklerken geri konan değişkenler değişiklik sayılmaz
      else if (kind === 'change' && d.dirty) w.edits++;
    });
  }
  return w;
}
function setLink(l) { const d = H()?.modelDoc; if (d) { if (l) putLink(d, l); else LINKS.delete(d); } }

/** İşlem hangi çizim için başladıysa onun için sürer: ağ / pencere beklerken başka çizime geçildiyse durur (Ü5.9) */
function sameDrawing(d = H()?.modelDoc) {
  const n = d ? watch(d).loads : 0;
  return () => { if (H()?.modelDoc === d && (!d || watch(d).loads === n)) return true; toast(t('Başka çizime geçildi; bulut işlemi durduruldu.'), true); return false; };
}

// ---------------------------------------------------------------- diyalog yardımcıları
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/**
 * #dlg kapanana kadar bekle (çıkış kapısının önizlemesi vb.), sonra aç. Başka diyalog formumuzu değiştirirse null.
 * #dlg tek öğedir ve 'close' olayı gecikmeli gelir: önceki diyaloğun geç gelen olayı yenisini "vazgeçildi" sayabilir.
 * Bu yüzden (1) form hâlâ ekrandayken gelen null yok sayılır, (2) sonuç, kendi 'close' olayımız geldikten sonra döner.
 */
async function dlg(build) {
  const el = HAS_DOM ? document.getElementById('dlg') : null;
  for (let i = 0; el?.open && i < 2000; i++) await sleep(150);
  await sleep(40);
  return new Promise((done) => {
    let form = null, picked = false, timer = null;
    const finish = (v) => { clearInterval(timer); done(v); };
    const onScreen = () => !!el?.open && form?.isConnected === true;
    const pick = (resolve) => (v) => {
      if (picked) return;
      picked = true;
      resolve(v);
      if (!el) { finish(v); return; }
      el.addEventListener('close', () => finish(v), { once: true });
      setTimeout(() => finish(v), 1000); // olay hiç gelmezse
    };
    Promise.resolve(H().openDlg((f, resolve, close) => {
      form = f;
      const append = f.append.bind(f); // DOM append(null) ekrana "null" yazar: koşullu satırlar için ele
      f.append = (...kids) => append(...kids.filter((k) => k != null && k !== false));
      build(f, pick(resolve), close);
    })).then((v) => { if (!picked && !onScreen()) finish(v); }, () => finish(null));
    timer = setInterval(() => { if (form && !picked && !onScreen()) finish(null); }, 250);
  });
}
const fmtSize = (n) => { const p = sizeParts(n || 0); return `${p.v.toLocaleString(numLocale())} ${p.u}`; };
const fmtTime = (ms) => { try { return new Date(ms).toLocaleString(numLocale()); } catch { return String(ms); } };
const toast = (m) => H()?.toast?.(m);
function btn(h, label, onclick, { primary = false, disabled = false, autofocus = false } = {}) {
  return h('button', { class: 'btn' + (primary ? ' primary' : ''), type: 'button', onclick, disabled, autofocus });
}
const label = (el, text) => { el.textContent = text; return el; };
const ROLE = () => ({ owner: t('Sahip'), admin: t('Yönetici'), editor: t('Düzenleyici'), viewer: t('İzleyici') });

/** Hata iletisi (kullanıcıya sade dil) */
export function errorText(e) {
  const c = e?.code, st = e?.status;
  if (c === 'NO_TOKEN') return t('Bulut depo için hesabınızla giriş yapın. (Geliştirme: BULUTBELIRTEC komutuyla belirteç girilebilir.)');
  if (c === 'TOKEN_SERVICE') return t('Bulut izni alınamadı: {reason}', { reason: e.message });
  if (c === 'NO_CONSENT' || c === 'CANCELLED') return t('Gönderim iptal edildi; buluta bir şey gönderilmedi.');
  if (c === 'NO_GATE') return t('Gizlilik çıkış kapısı kurulmamış; bulut depo kullanılamıyor.');
  if (c === 'CSP') return t('Bu depo adresi web sürümünün güvenlik ilkesinde yok; masaüstü sürümünü kullanın ya da yöneticinize bildirin.');
  if (c === 'ORIGIN') return t('İstek, izin verilen depo adresinin dışına gidiyordu; durduruldu.');
  if (c === 'NET') return t('Depo sunucusuna ulaşılamadı. İnternet bağlantısını ve BULUTAYAR adresini denetleyin.');
  if (c === 'TOO_LARGE_FOR_CLIENT') return t('Dosya çok büyük: şifreli boyut {size}, bu sürümün aktarabildiği en büyük dosya {limit}. Gömülü resimleri küçültün ya da ayrı dosyaya alın.', { size: fmtSize(e.extra?.size), limit: fmtSize(e.extra?.limit) });
  if (c === 'TEAM_REQUIRED') return t('Ekip klasörüne kaydetmek için etkin bir ekip aboneliği gerekli. Projeleri okumaya ve indirmeye devam edebilirsiniz.');
  if (c === 'PUB_MISMATCH' || c === 'GRANT_UNTRUSTED') return t('Güvenlik uyarısı: depo sunucusundaki anahtar size ait değil. İşlem durduruldu; yöneticinize bildirin.');
  if (c === 'KEY_UNVERIFIED') return t('Bu kişinin anahtarı henüz doğrulanmadı. BULUTDEPO penceresinde parmak izini karşılaştırıp onaylayın.');
  if (c === 'KEY_CHANGED') return t('Güvenlik uyarısı: bu kişinin anahtarı daha önce doğruladığınızdan farklı. Kişiyle görüşmeden devam etmeyin.');
  if (c === 'BAD_PASSPHRASE') return t('Kasa parolası yanlış.');
  if (c === 'WEAK') return t('Parola en az 10 karakter olmalı.');
  if (c === 'LOCKED') return t('Bulut kasası kilitli.');
  if (c === 'PASSWORD') return t('Bu bağlantı parola istiyor.');
  if (c === 'BAD_PASSWORD') return t('Parola yanlış ya da bağlantı geçersiz.');
  if (c === 'BAD_LINK') return t('Paylaşım bağlantısı tanınmadı. Bağlantıyı # işaretinden sonrasıyla birlikte eksiksiz yapıştırın.');
  if (c === 'DECRYPT' || c === 'FORMAT') return t('Şifre çözülemedi: veri bozulmuş ya da bu kasaya ait değil.');
  if (c === 'INTEGRITY') return t('İndirilen veri doğrulanamadı (bozuk aktarım). Yeniden deneyin.');
  if (st === 401) return t('Oturumunuzun süresi dolmuş ya da yetki belirteci geçersiz. Yeniden giriş yapın.');
  if (st === 402) return t('Buluta kaydetmek için abonelik ya da deneme gerekli. Projelerinizi okumaya ve indirmeye devam edebilirsiniz.');
  if (st === 403) return t('Bu işlem için yetkiniz yok.');
  if (st === 404 || c === 'SHARE_UNAVAILABLE') return t('Bulunamadı: silinmiş, süresi dolmuş ya da erişiminiz kaldırılmış olabilir.');
  if (c === 'SHARE_EXPIRED') return t('Bağlantının süresi dolmuş.');
  if (c === 'SHARE_EXHAUSTED') return t('Bağlantının indirme sınırı dolmuş.');
  if (st === 409) return t('Bulutta bu arada daha yeni bir sürüm oluşmuş. Yenileyip yeniden deneyin.');
  if (st === 413) return t('Dosya bulut deposu için çok büyük.');
  if (st === 429) return t('Çok fazla istek; biraz sonra yeniden deneyin.');
  if (st === 507) return t('Depolama kotanız doldu. Eski projeleri silin ya da planınızı yükseltin.');
  return t('Bulut depo hatası: {message}', { message: String(e?.message || e) });
}
function report(e) { console.warn('[bulut]', e); toast(errorText(e)); }

// ---------------------------------------------------------------- hazırlık: adres, oturum, kasa
async function configFlow() {
  const cur = S.cfg;
  const r = await dlg((f, resolve, close) => {
    const { h } = H();
    const srv = h('input', { type: 'url', value: cur.server, placeholder: 'https://depo.ornek.com.tr', autofocus: true, style: 'width:100%' });
    const sb = h('input', { type: 'url', value: cur.shareBase, placeholder: t('(boş: depo adresi)'), style: 'width:100%' });
    const err = h('p', { class: 'muted', style: 'color:var(--danger,#c33)' });
    f.append(h('h2', {}, t('Bulut depo ayarları')),
      h('label', {}, t('Depo sunucusu adresi'), srv),
      h('label', {}, t('Paylaşım bağlantısı tabanı (web görüntüleyici)'), sb),
      h('p', { class: 'muted' }, t('Adres https ile başlamalı (yerel geliştirme için http://127.0.0.1:8787). Adres değişince veri gönderme izni yeniden sorulur.')),
      err,
      h('div', { class: 'actions' }, label(btn(h, '', () => { resolve(null); close(); }), t('Vazgeç')),
        label(btn(h, '', () => {
          const s = normalizeServer(srv.value);
          const b = sb.value.trim() ? normalizeServer(sb.value) : '';
          if (!s || b === null) { err.textContent = t('Geçersiz adres: https://… biçiminde girin.'); return; }
          resolve({ server: s, shareBase: b || '' }); close();
        }, { primary: true }), t('Kaydet'))));
  });
  if (!r) return false;
  if (r.server !== normalizeServer(S.cfg.server)) { S.session?.lock(); S.session = null; S.client = null; }
  S.cfg = r;
  writeCfg(r);
  toast(t('Bulut depo adresi: {url}', { url: r.server }));
  return true;
}

async function askPassphrase({ create = false } = {}) {
  return dlg((f, resolve, close) => {
    const { h } = H();
    const p1 = h('input', { type: 'password', autocomplete: create ? 'new-password' : 'current-password', autofocus: true, style: 'width:100%' });
    const p2 = h('input', { type: 'password', autocomplete: 'new-password', style: 'width:100%' });
    const err = h('p', { class: 'muted', style: 'color:var(--danger,#c33)' });
    const ok = () => {
      if (create && p1.value.length < 10) { err.textContent = t('Parola en az 10 karakter olmalı.'); return; }
      if (create && p1.value !== p2.value) { err.textContent = t('Parolalar aynı değil.'); return; }
      if (!p1.value) return;
      resolve(p1.value); close();
    };
    p1.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !create) { e.preventDefault(); ok(); } });
    f.append(h('h2', {}, create ? t('Bulut kasası oluştur') : t('Bulut kasasını aç')),
      create ? h('p', {}, t('Projeleriniz bu cihazda, bu parolayla şifrelenir. Parola sunucuya gönderilmez.')) : h('p', { class: 'muted' }, t('Kasa parolanızı girin (hesap parolanızdan farklıdır).')),
      create ? h('p', { style: 'font-weight:600' }, t('Parolayı unutursanız projeleriniz KURTARILAMAZ: VoltCAD dahil kimse açamaz. Güvenli bir yerde saklayın.')) : '',
      h('label', {}, t('Kasa parolası'), p1),
      create ? h('label', {}, t('Parola (yeniden)'), p2) : '',
      err,
      h('div', { class: 'actions' }, label(btn(h, '', () => { resolve(null); close(); }), t('Vazgeç')), label(btn(h, '', ok, { primary: true }), create ? t('Oluştur') : t('Aç'))));
  });
}

/** Adres + oturum + kasa hazır mı? (gerekirse sorar). Ağ çağrıları çıkış kapısı önizlemesinden geçer. */
async function ready({ unlock = true } = {}) {
  let origin = normalizeServer(S.cfg.server);
  if (!origin) { if (!(await configFlow())) return false; origin = normalizeServer(S.cfg.server); }
  if (!S.session) { S.client = clientFor(origin); S.session = createCloudSession({ client: S.client, maxTransferBytes: transferCap(), pins: localPins(() => `${origin}|${S.session?.userId ?? ''}`) }); }
  else ensureTarget(origin);
  if (!S.session.boot) await S.session.refresh();
  if (!unlock) return true;
  if (S.session.needsSetup) {
    const pass = await askPassphrase({ create: true });
    if (!pass) return false;
    const r = await S.session.setup(pass, { folderName: t('Projelerim') });
    toast(r.folderError ? t('Bulut kasası oluşturuldu; kişisel klasör açılamadı, ilk kayıtta yeniden denenecek.') : t('Bulut kasası oluşturuldu.'));
    return true;
  }
  const wasLocked = !S.session.unlocked;
  for (let i = 0; !S.session.unlocked && i < 5; i++) {
    const pass = await askPassphrase();
    if (!pass) return false;
    try { await S.session.unlock(pass); } catch (e) { if (e.code !== 'BAD_PASSPHRASE') throw e; toast(errorText(e)); }
  }
  // ücretsizken kurulan ya da kurulumu yarım kalan kasada kişisel klasör yoktur; açılamaması okumayı engellemez
  if (wasLocked && S.session.unlocked) { try { await S.session.ensurePersonalFolder(t('Projelerim')); } catch (e) { report(e); } }
  return S.session.unlocked;
}
const guarded = (fn) => async (...a) => { try { await fn(...a); } catch (e) { report(e); } };
/** Aynı anda tek kayıt: ikinci BULUTKAYDET, süren kaydın sürümünü "çakışma" sanmasın */
let saving = false;
const exclusive = (fn) => async (...a) => {
  if (registry.saveBlocked?.()) return; // inceleme modu
  if (saving) { toast(t('Buluta kayıt sürüyor; bitmesini bekleyin.')); return; }
  saving = true;
  try { return await fn(...a); } finally { saving = false; }
};

// ---------------------------------------------------------------- yerel çizim
/** İçerik imzası: kayıt sırasında çizim değişti mi (kayıt zamanı, görünüm, geçerli özellikler, bulut bağı ve saatle ilerleyen TIME sayacı hariç) */
const contentSig = (data) => { const { cloud, time, ...docExt } = data.docExt || {}; return JSON.stringify({ ...data, saved: null, view: null, current: null, docExt }); }; // çıkarılır, null yapılmaz: bağ kurulunca anahtar sırası değişirdi
/** Gönderilecek anlık görüntü. Yükleme sürerken kullanıcı çizmeye devam edebilir ya da başka çizim açabilir. */
function takeSnapshot() {
  const d = H().modelDoc, data = H().vcadData();
  const pack = encodeVcad(data);
  return { doc: d, loads: watch(d).loads, sig: contentSig(data), bytes: typeof pack.data === 'string' ? new TextEncoder().encode(pack.data) : new Uint8Array(pack.data) };
}
/**
 * Yükleme bitti → 'clean' (bağ kuruldu, kaydedildi) | 'changed' (bağ kuruldu; kayıt sırasında yapılan değişiklikler
 * kaydedilmemiş kalır) | 'back' (çizim arka plandaki sekmede: bağı güncellenir, değişiklik işareti kalır) | 'other' (başka
 * çizim açılmış: ona dokunulmaz)
 */
function finishSave(snap, link) {
  const d = H()?.modelDoc;
  if (watch(snap.doc).loads !== snap.loads) return 'other';
  if (d !== snap.doc) { putLink(snap.doc, { ...link, local: true }); return 'back'; }
  const same = contentSig(H().vcadData()) === snap.sig;
  setLink({ ...link, local: !same });
  if (!same) return 'changed';
  d.dirty = false;
  try { d.emit?.('change'); } catch { /* yok say */ } // main.js başlık + masaüstü kapanış koruması
  return 'clean';
}
function savedToast(how, name, rev) {
  const base = t('Buluta kaydedildi: {name} (sürüm {rev})', { name: name || '?', rev });
  toast(how === 'changed' ? base + ' · ' + t('Kayıt sırasında yaptığınız değişiklikler henüz bulutta değil.') : how === 'back' ? base + ' · ' + t('Çizim şu an arka plandaki sekmede; kaydedilmedi işareti kalır.') : how === 'other' ? base + ' · ' + t('Şu an açık olan çizim başka; buluta bağlanmadı.') : base);
}
const toBuffer = (u8) => u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength);
const vcadName = (name) => `${String(name || t('Bulut projesi')).replace(/[\\/:*?"<>|]+/g, '_')}.vcad`;
/** .vcad baytlarını aç → gerçekten yüklendi mi. Kullanıcı kaydedilmemiş değişiklikleri bırakmazsa ya da dosya açılamazsa false
 *  (dosya adı karşılaştırması yetmez: aynı proje yeniden açılırken adlar zaten eşittir). */
async function loadDrawing(name, bytes) {
  const d = H().modelDoc, w = watch(d), n = w.loads, undo = d.undoStack;
  await H().openVcad(name, toBuffer(bytes), null);
  if (H().modelDoc !== d) return true; // Ü5.9: yeni çizim sekmesinde açıldı
  if (w.loads !== n) return true;
  if (d.undoStack !== undo) setLink(null); // yükleme yarıda kaldı: eldeki içerik artık bağlı proje değil
  return false;
}

async function openProject(projectId, { rev = 'head', asCopy = false } = {}) {
  const p = S.session.boot.projects.find((x) => x.id === projectId);
  const prev = H().modelDoc, was = LINKS.get(prev);
  const r = await S.session.download(projectId, rev);
  const name = asCopy ? vcadName(t('{name} (sürüm {rev})', { name: r.name || t('Bulut projesi'), rev: r.rev })) : vcadName(r.name);
  if (!(await loadDrawing(name, r.bytes))) return false;
  setLink(asCopy ? null : { server: S.client.baseUrl, projectId, folderId: p.folderId, baseRev: r.rev, name: r.name || '' });
  // Ü5.9: projenin eski sürümünü gösteren değişmemiş sekme açık kalmasın (iki sekme aynı projeye bağlı olmasın)
  if (!asCopy && H().modelDoc !== prev && was?.projectId === projectId && !prev.dirty) { const T = registry.fileTabs, old = T?.tabs.find((x) => x.doc === prev); if (old) await T.closeTab(old); }
  toast(asCopy ? t('Bulut sürümü kopya olarak açıldı (sürüm {rev}); buluta bağlı değil.', { rev: r.rev }) : t('Buluttan açıldı: {name} (sürüm {rev})', { name: r.name || '?', rev: r.rev }));
  return true;
}

async function chooseFolderAndName(L, { title, name, folderId }) {
  const writable = L.folders.filter((f) => f.writable);
  if (!writable.length) { toast(t('Kaydedilebilecek bulut klasörü yok.')); return null; }
  return dlg((f, resolve, close) => {
    const { h } = H();
    const nm = h('input', { type: 'text', value: name, autofocus: true, style: 'width:100%', maxlength: '200' });
    const sel = h('select', { style: 'width:100%' }, ...writable.map((x) => h('option', { value: x.id, selected: x.id === folderId }, `${x.name}${x.kind === 'team' ? ' · ' + t('ekip') : ''}`)));
    const ok = () => { if (!nm.value.trim()) return; resolve({ name: nm.value.trim(), folderId: sel.value }); close(); };
    nm.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); ok(); } });
    f.append(h('h2', {}, title), h('label', {}, t('Proje adı'), nm), h('label', {}, t('Klasör'), sel),
      h('p', { class: 'muted' }, t('Çizim ve adı bu cihazda şifrelenip gönderilir.')),
      h('div', { class: 'actions' }, label(btn(h, '', () => { resolve(null); close(); }), t('Vazgeç')), label(btn(h, '', ok, { primary: true }), t('Buluta kaydet'))));
  });
}

async function saveNewFlow({ folderId = null, name = null, still = sameDrawing() } = {}) {
  if (!S.session.boot.user.canWrite) await S.session.refresh(); // plan bu arada yükseltilmiş olabilir
  if (!S.session.boot.user.canWrite) { toast(errorText({ status: 402 })); return; }
  await S.session.ensurePersonalFolder(t('Projelerim'));
  const L = await S.session.listing();
  const pick = await chooseFolderAndName(L, { title: t('Buluta kaydet'), name: name || projectNameFromFile(H().app?.fileName), folderId: folderId || S.lastFolder || L.folders.find((f) => f.kind === 'personal')?.id });
  if (!pick || !still()) return;
  S.lastFolder = pick.folderId;
  const snap = takeSnapshot();
  const r = await S.session.saveNew({ folderId: pick.folderId, name: pick.name, bytes: snap.bytes });
  savedToast(finishSave(snap, { server: S.client.baseUrl, projectId: r.projectId, folderId: r.folderId, baseRev: r.rev, name: pick.name }), pick.name, r.rev);
}

/** Çakışma: bulutta daha yeni sürüm var ve yerelde de değişiklik var → ikisini de sakla */
async function conflictFlow(link, head, still = sameDrawing()) {
  const p = S.session.boot.projects.find((x) => x.id === link.projectId);
  const k = await dlg((f, resolve, close) => {
    const { h } = H();
    f.append(h('h2', {}, t('Bulutta daha yeni bir sürüm var')),
      h('p', {}, t('"{name}" siz çalışırken başka bir yerden kaydedilmiş (bulut: sürüm {head}, sizinki sürüm {base} üzerine).', { name: link.name || '?', head, base: link.baseRev })),
      p?.updatedBy ? h('p', { class: 'muted' }, t('Son kaydeden: {user} · {time}', { user: p.updatedBy, time: fmtTime(p.updatedAt) })) : '',
      h('p', { class: 'muted' }, t('Hiçbir kopya ezilmez: sizin çiziminiz aynı klasöre "çakışan kopya" olarak yeni proje olur, bulut sürümü olduğu gibi kalır.')),
      h('div', { class: 'actions' }, label(btn(h, '', () => { resolve(null); close(); }), t('Vazgeç')),
        label(btn(h, '', () => { resolve('both'); close(); }, { primary: true, autofocus: true }), t('İkisini de sakla'))));
  });
  if (k !== 'both' || !still()) return;
  const name = conflictCopyName(link.name || projectNameFromFile(H().app?.fileName));
  const snap = takeSnapshot();
  const r = await S.session.saveNew({ folderId: link.folderId, name, bytes: snap.bytes });
  const how = finishSave(snap, { server: S.client.baseUrl, projectId: r.projectId, folderId: r.folderId, baseRev: r.rev, name });
  if (how !== 'clean') { savedToast(how, name, r.rev); return; }
  toast(t('Çiziminiz "{name}" adıyla ayrı proje olarak kaydedildi.', { name }));
  if (await H().confirm(t('Bulut sürümünü aç'), t('Bulut sürümü (sürüm {head}) şimdi açılsın mı? Çiziminiz kopya olarak kaydedildi.', { head }), t('Aç'))) await openProject(link.projectId);
}

async function cloudSave() {
  const still = sameDrawing();
  if (!(await ready()) || !still()) return;
  let link = currentLink();
  const cached = () => (link && S.session.boot.projects.find((x) => x.id === link.projectId)) || null;
  // önbellek kasanın açıldığı andan kalma olabilir: proje sonradan oluşturulmuşsa "artık yok" demeden bir kez yenile
  if (link && !cached()) await S.session.refresh();
  if (!still()) return;
  const proj = cached();
  const plan = planSave(link, proj ? proj.head : null);
  if (plan === 'create' || plan === 'gone') {
    if (plan === 'gone') toast(t('Bağlı bulut projesi artık yok ya da erişiminiz kaldırılmış; yeni proje olarak kaydedin.'));
    return saveNewFlow({ folderId: link?.folderId, still });
  }
  link = { ...link, name: (await S.session.projectName(link.projectId)) ?? link.name }; // proje bu arada yeniden adlandırılmış olabilir
  if (plan === 'conflict') return conflictFlow(link, proj.head, still);
  if (!still()) return;
  const snap = takeSnapshot();
  let r;
  try { r = await S.session.push({ projectId: link.projectId, baseRev: link.baseRev, bytes: snap.bytes, label: link.name }); } catch (e) {
    if (e?.status === 409) { await S.session.refresh(); return conflictFlow(link, e.extra?.head ?? link.baseRev + 1, still); }
    throw e;
  }
  savedToast(finishSave(snap, { ...link, baseRev: r.rev }), link.name, r.rev);
}

async function cloudSync() {
  const link0 = currentLink();
  if (!link0) { toast(t('Açık çizim buluta bağlı değil. Önce BULUTKAYDET ya da BULUTDEPO penceresinden açın.')); return; }
  const still = sameDrawing();
  if (!(await ready())) return;
  await S.session.refresh();
  if (!still()) return;
  const link = currentLink();
  if (!link) return;
  const proj = S.session.boot.projects.find((x) => x.id === link.projectId);
  const plan = planSync(link, proj ? proj.head : null, ahead(H().modelDoc));
  if (plan === 'up-to-date') toast(t('Çizim bulutla eşit (sürüm {rev}).', { rev: link.baseRev }));
  else if (plan === 'gone') toast(t('Bağlı bulut projesi artık yok ya da erişiminiz kaldırılmış.'));
  else if (plan === 'pull') await openProject(link.projectId);
  else if (plan === 'push') { if (await H().confirm(t('Buluta gönder'), t('Yerel değişiklikler buluta yeni sürüm olarak gönderilsin mi?'), t('Gönder'))) await cloudSave(); }
  else if (plan === 'conflict') await conflictFlow(link, proj.head, still);
}

// ---------------------------------------------------------------- sürümler
async function versionsFlow(projectId) {
  const v = await S.session.versions(projectId);
  const p = (await S.session.listing()).projects.find((x) => x.id === projectId);
  const act = await dlg((f, resolve, close) => {
    const { h } = H();
    let pick = v.head;
    const rows = v.versions.slice().reverse().map((x) => h('tr', {},
      h('td', {}, h('input', { type: 'radio', name: 'cv', checked: x.rev === v.head, onchange: () => { pick = x.rev; } })),
      h('td', {}, String(x.rev) + (x.rev === v.head ? ' ' + t('(son)') : '')), h('td', {}, fmtTime(x.createdAt)), h('td', {}, x.by || ''), h('td', {}, fmtSize(x.size))));
    f.append(h('h2', {}, t('Sürüm geçmişi — {name}', { name: p?.name || '?' })),
      h('table', { class: 'tbl', style: 'width:100%;font-size:12px' }, h('thead', {}, h('tr', {}, h('th', {}, ''), h('th', {}, t('Sürüm')), h('th', {}, t('Tarih')), h('th', {}, t('Kaydeden')), h('th', {}, t('Boyut')))), h('tbody', {}, ...rows)),
      h('p', { class: 'muted' }, t('Son {n} sürüm saklanır; paylaşılan sürümler silinmez.', { n: S.session.boot.limits?.maxVersions ?? 50 })),
      h('div', { class: 'actions' }, label(btn(h, '', () => { resolve(null); close(); }), t('Kapat')),
        label(btn(h, '', () => { resolve({ type: 'restore', rev: pick }); close(); }), t('Geri yükle')),
        label(btn(h, '', () => { resolve({ type: 'open', rev: pick }); close(); }, { primary: true }), t('Kopya olarak aç'))));
  });
  if (!act) return;
  if (act.type === 'open') await openProject(projectId, { rev: act.rev, asCopy: act.rev !== v.head });
  else if (act.type === 'restore') {
    if (act.rev === v.head) { toast(t('Bu zaten son sürüm.')); return; }
    if (!(await H().confirm(t('Sürümü geri yükle'), t('Sürüm {rev} yeni son sürüm olarak kaydedilsin mi? Geçmiş silinmez.', { rev: act.rev }), t('Geri yükle')))) return;
    const r = await S.session.restore(projectId, act.rev, { baseRev: v.head });
    toast(t('Sürüm {rev} geri yüklendi (yeni sürüm {now}).', { rev: act.rev, now: r.rev }));
  }
}

// ---------------------------------------------------------------- paylaşım
/** İndirme sınırı kutusu → sayı | null (boş: sınırsız) | undefined (geçersiz). Okunamayan girdide .value boştur: sınırsız SAYILMAZ */
export function downloadLimit(el) {
  if (el.validity?.badInput) return undefined;
  const s = String(el.value ?? '').trim();
  if (!s) return null;
  const n = Number(s);
  return Number.isInteger(n) && n >= 1 && n <= 100000 ? n : undefined;
}
async function shareFlow(projectId) {
  const p = (await S.session.listing()).projects.find((x) => x.id === projectId);
  const maxDays = S.session.boot.limits?.maxShareDays ?? 90;
  const opts = await dlg((f, resolve, close) => {
    const { h } = H();
    const days = h('select', {}, ...[1, 7, 30, maxDays].filter((d, i, a) => d <= maxDays && a.indexOf(d) === i).map((d) => h('option', { value: String(d), selected: d === 7 }, t('{n} gün', { n: d }))));
    const pw = h('input', { type: 'password', autocomplete: 'new-password', placeholder: t('(isteğe bağlı)') });
    const pin = h('input', { type: 'checkbox' });
    const lim = h('input', { type: 'number', min: '1', max: '100000', placeholder: t('(sınırsız)'), style: 'width:8em' });
    const err = h('p', { class: 'muted', style: 'color:var(--danger,#c33)' });
    f.append(h('h2', {}, t('Paylaşım bağlantısı — {name}', { name: p?.name || '?' })),
      h('label', {}, t('Geçerlilik süresi'), days),
      h('label', {}, t('Parola'), pw),
      h('label', {}, pin, ' ', t('Yalnız şu anki sürümü paylaş (sürüm {rev})', { rev: p?.head })),
      h('label', {}, t('En çok indirme'), lim),
      h('p', { class: 'muted' }, t('Bağlantıdaki anahtar (# işaretinden sonrası) sunucuya gönderilmez; bağlantıyı alan herkes projeyi açabilir. Parola ayrı bir kanaldan iletilmelidir.')), err,
      h('div', { class: 'actions' }, label(btn(h, '', () => { resolve(null); close(); }), t('Vazgeç')),
        label(btn(h, '', () => { resolve({ type: 'list' }); close(); }), t('Mevcut bağlantılar…')),
        label(btn(h, '', () => {
          const maxDownloads = downloadLimit(lim);
          if (maxDownloads === undefined) { err.textContent = t('En çok indirme 1 ile 100000 arasında tam sayı olmalı; sınırsız için boş bırakın.'); return; }
          resolve({ type: 'create', days: Number(days.value), password: pw.value, rev: pin.checked ? p.head : null, maxDownloads }); close();
        }, { primary: true }), t('Bağlantı oluştur'))));
  });
  if (!opts) return;
  if (opts.type === 'list') return sharesListFlow(projectId);
  const r = await S.session.createShare({ projectId, rev: opts.rev, days: opts.days, password: opts.password, maxDownloads: opts.maxDownloads, base: normalizeServer(S.cfg.shareBase) || S.client.baseUrl });
  await dlg((f, resolve, close) => {
    const { h } = H();
    const out = h('input', { type: 'text', readonly: true, value: r.link, style: 'width:100%;font-family:monospace;font-size:11px' });
    f.append(h('h2', {}, t('Bağlantı hazır')), out,
      h('p', { class: 'muted' }, t('Son geçerlilik: {time}', { time: fmtTime(r.expiresAt) }) + (opts.password ? ' · ' + t('parolalı') : '')),
      h('div', { class: 'actions' },
        label(btn(h, '', async () => { try { await navigator.clipboard.writeText(r.link); toast(t('Bağlantı panoya kopyalandı.')); } catch { out.select(); } }), t('Kopyala')),
        label(btn(h, '', () => { resolve(true); close(); }, { primary: true, autofocus: true }), t('Tamam'))));
    setTimeout(() => out.select(), 50);
  });
}

async function sharesListFlow(projectId) {
  for (;;) {
    const list = (await S.session.shares(projectId)).shares;
    const act = await dlg((f, resolve, close) => {
      const { h } = H();
      f.append(h('h2', {}, t('Paylaşım bağlantıları')),
        list.length ? h('table', { class: 'tbl', style: 'width:100%;font-size:12px' },
          h('thead', {}, h('tr', {}, h('th', {}, t('Oluşturma')), h('th', {}, t('Son geçerlilik')), h('th', {}, t('Sürüm')), h('th', {}, t('İndirme')), h('th', {}, ''))),
          h('tbody', {}, ...list.map((s) => h('tr', { style: s.expired ? 'opacity:max(.55, var(--dim-min))' : '' },
            h('td', {}, fmtTime(s.createdAt)), h('td', {}, fmtTime(s.expiresAt) + (s.expired ? ' ' + t('(doldu)') : '')), h('td', {}, s.rev == null ? t('son') : String(s.rev)),
            h('td', {}, `${s.downloads}${s.maxDownloads ? ' / ' + s.maxDownloads : ''}${s.password ? ' · ' + t('parolalı') : ''}`),
            h('td', {}, label(btn(h, '', () => { resolve({ type: 'revoke', id: s.id }); close(); }), t('Kaldır')))))))
          : h('p', { class: 'muted' }, t('Bu proje için bağlantı yok.')),
        h('p', { class: 'muted' }, t('Bağlantının kendisi yeniden gösterilemez (anahtarı yalnız oluşturulurken sizde bulunur).')),
        h('div', { class: 'actions' }, label(btn(h, '', () => { resolve(null); close(); }, { primary: true }), t('Kapat'))));
    });
    if (!act) return;
    if (act.type === 'revoke') { await S.session.deleteShare(act.id); toast(t('Bağlantı kaldırıldı.')); }
  }
}

async function cloudOpenLink() {
  const r = await dlg((f, resolve, close) => {
    const { h } = H();
    const inp = h('input', { type: 'text', autofocus: true, placeholder: 'https://…/s/…#v1.…', style: 'width:100%;font-family:monospace;font-size:11px' });
    const pw = h('input', { type: 'password', autocomplete: 'off', placeholder: t('(parolalı bağlantıysa)') });
    f.append(h('h2', {}, t('Paylaşım bağlantısını aç')), h('label', {}, t('Bağlantı'), inp), h('label', {}, t('Parola'), pw),
      h('p', { class: 'muted' }, t('Proje bu cihazda çözülür; hesap gerekmez.')),
      h('div', { class: 'actions' }, label(btn(h, '', () => { resolve(null); close(); }), t('Vazgeç')), label(btn(h, '', () => { resolve({ link: inp.value, password: pw.value }); close(); }, { primary: true }), t('Aç'))));
  });
  if (!r) return;
  const L = parseShareLink(r.link);
  if (!L) { toast(errorText({ code: 'BAD_LINK' })); return; }
  // API adresi: ayarlı depo; ayar yoksa bağlantının kökeni (rıza yine sorulur)
  const origin = normalizeServer(S.cfg.server) || normalizeServer(L.origin);
  if (!origin) { toast(errorText({ code: 'BAD_LINK' })); return; }
  const client = S.client && S.client.baseUrl === origin ? S.client : clientFor(origin);
  const got = await openShareLink(client, L, { password: r.password, maxTransferBytes: transferCap() });
  const name = vcadName(got.name || t('Paylaşılan proje'));
  if (await loadDrawing(name, got.bytes)) { setLink(null); toast(t('Paylaşılan proje açıldı: {name} (sürüm {rev}). Buluta bağlı değil; kaydetmek için BULUTKAYDET.', { name: got.name || '?', rev: got.rev })); }
}

// ---------------------------------------------------------------- anahtar doğrulama
/** Parmak izini kişiyle karşılaştırt. k: {userId, fp, known, state}. Onaylanırsa kaydeder → true */
async function verifyKey(k) {
  if (k.state === 'ok') return true;
  const user = k.userId || '?';
  const ok = await dlg((f, resolve, close) => {
    const { h } = H();
    f.append(h('h2', {}, t('Anahtar doğrulama — {user}', { user })),
      k.state === 'changed' ? h('p', { style: 'color:var(--danger,#c33);font-weight:600' }, t('DİKKAT: Bu kişinin anahtarı daha önce doğruladığınızdan farklı. Kişi bulut verisini silip kasasını yeniden kurmuş olabilir ya da sunucu araya başka bir anahtar koymuştur.')) : '',
      h('p', {}, t('Aşağıdaki parmak izini {user} ile depo sunucusundan bağımsız bir yoldan (telefon, yüz yüze) karşılaştırın. Karşınızdaki kişi kendi parmak izini BULUTDEPO penceresinde görür.', { user })),
      h('p', { style: 'font-family:monospace;font-size:14px;user-select:text;text-align:center' }, k.fp),
      k.known ? h('p', { class: 'muted', style: 'font-family:monospace;font-size:11px' }, t('Önceki: {fp}', { fp: k.known })) : '',
      h('p', { class: 'muted' }, t('Aynı değilse onaylamayın: onayladığınız anahtarın sahibi klasördeki projeleri açabilir.')),
      h('div', { class: 'actions' }, label(btn(h, '', () => { resolve(false); close(); }, { autofocus: true }), t('Vazgeç')), label(btn(h, '', () => { resolve(true); close(); }, { primary: true }), t('Aynı, onayla'))));
  });
  if (!ok) return false;
  S.session.trustKey(k.userId || k.fp, k.fp);
  return true;
}

// ---------------------------------------------------------------- ekip klasörü üyeleri
async function membersFlow(folderId) {
  for (;;) {
    const L = await S.session.listing();
    const fo = L.folders.find((x) => x.id === folderId);
    if (!fo) return;
    const canAdmin = ['owner', 'admin'].includes(fo.role);
    const inFolder = new Set(fo.members.map((m) => m.userId));
    const candidates = L.teamMembers.filter((m) => !inFolder.has(m.userId));
    const act = await dlg((f, resolve, close) => {
      const { h } = H();
      const R = ROLE();
      const who = h('select', {}, ...candidates.map((m) => h('option', { value: m.userId }, m.userId)));
      const role = h('select', {}, ...['viewer', 'editor', ...(fo.role === 'owner' ? ['admin'] : [])].map((r) => h('option', { value: r, selected: r === 'editor' }, R[r])));
      f.append(h('h2', {}, t('Üyeler — {name}', { name: fo.name || '?' })),
        h('table', { class: 'tbl', style: 'width:100%;font-size:12px' }, h('tbody', {}, ...fo.members.map((m) => h('tr', {},
          h('td', {}, m.userId + (m.userId === L.user.id ? ' ' + t('(siz)') : '')), h('td', {}, R[m.role] || m.role),
          h('td', {}, (canAdmin && m.role !== 'owner' && !(m.role === 'admin' && fo.role !== 'owner')) || (m.userId === L.user.id && m.role !== 'owner')
            ? label(btn(h, '', () => { resolve({ type: 'remove', userId: m.userId }); close(); }), m.userId === L.user.id ? t('Ayrıl') : t('Çıkar')) : ''))))),
        fo.keyEpoch ? h('p', { class: 'muted' }, t('Not: çıkarılan üyeler, çıkarılmadan önce indirdikleri kopyaları saklayabilir. Gizli bir proje için yeni klasör açıp projeleri taşıyın.')) : '',
        canAdmin ? (candidates.length ? h('div', { style: 'display:flex;gap:6px;align-items:center;margin:8px 0' }, t('Ekipten ekle:'), who, role,
          label(btn(h, '', () => { resolve({ type: 'add', userId: who.value, role: role.value }); close(); }), t('Ekle')))
          : h('p', { class: 'muted' }, t('Eklenebilecek ekip üyesi yok (üyenin bulut kasasını bir kez açmış olması gerekir).'))) : '',
        h('div', { class: 'actions' }, label(btn(h, '', () => { resolve(null); close(); }, { primary: true }), t('Kapat'))));
    });
    if (!act) return;
    if (act.type === 'add') {
      const m = L.teamMembers.find((x) => x.userId === act.userId);
      if (m && (await verifyKey(await S.session.memberKey(m.userId)))) { await S.session.addMember(folderId, { userId: m.userId, pub: m.pub, role: act.role }); toast(t('{user} klasöre eklendi.', { user: m.userId })); }
    } else if (act.type === 'remove') {
      if (!(await H().confirm(t('Üyeyi çıkar'), t('{user} bu klasöre erişemeyecek; bu klasörde oluşturduğu paylaşım bağlantıları da kapanacak. Devam edilsin mi?', { user: act.userId }), t('Çıkar')))) continue;
      const rm = await S.session.removeMember(folderId, act.userId);
      if (rm.sharesRemoved) toast(t('Kapatılan paylaşım bağlantısı: {n}', { n: rm.sharesRemoved }));
      if (act.userId === L.user.id) return;
    }
  }
}

async function askText(title, value, okLabel) {
  return dlg((f, resolve, close) => {
    const { h } = H();
    const inp = h('input', { type: 'text', value: value || '', autofocus: true, maxlength: '200', style: 'width:100%' });
    const ok = () => { if (inp.value.trim()) { resolve(inp.value.trim()); close(); } };
    inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); ok(); } });
    f.append(h('h2', {}, title), inp, h('div', { class: 'actions' }, label(btn(h, '', () => { resolve(null); close(); }), t('Vazgeç')), label(btn(h, '', ok, { primary: true }), okLabel)));
  });
}

// ---------------------------------------------------------------- ana pencere
function panelDialog(L, folderId, myFp) {
  return dlg((f, resolve, close) => {
    const { h } = H();
    const folders = L.folders;
    let fid = folders.some((x) => x.id === folderId) ? folderId : folders[0]?.id;
    let pid = null;
    const link = currentLink();
    const u = L.user;
    const tbody = h('tbody');
    const sel = h('select', { style: 'min-width:16em' }, ...folders.map((x) => h('option', { value: x.id, selected: x.id === fid }, (x.name || (x.key ? t('(anahtar doğrulanmadı)') : t('(çözülemedi)'))) + (x.kind === 'team' ? ' · ' + t('ekip') : ''))));
    const pbtns = [];
    const proj = (type) => () => { if (pid) { resolve({ type, projectId: pid, folderId: fid }); close(); } };
    const mk = (text, fn, o) => { const b = label(btn(h, '', fn, o), text); return b; };
    const bOpen = mk(t('Aç'), proj('open'), { primary: true }), bVer = mk(t('Sürümler'), proj('versions')), bShare = mk(t('Paylaş'), proj('share'));
    const bRen = mk(t('Yeniden adlandır'), proj('rename')), bDel = mk(t('Sil'), proj('delete'));
    pbtns.push(bOpen, bVer, bShare, bRen, bDel);
    const bMembers = mk(t('Üyeler…'), () => { resolve({ type: 'members', folderId: fid }); close(); });
    const bVerify = mk(t('Anahtarı doğrula…'), () => { resolve({ type: 'verify', folderId: fid }); close(); });
    const bDelFolder = mk(t('Klasörü sil…'), () => { resolve({ type: 'deleteFolder', folderId: fid }); close(); });
    const sync = () => {
      const fo = folders.find((x) => x.id === fid);
      const write = !!fo?.writable;
      for (const b of pbtns) b.disabled = !pid;
      bShare.disabled = !pid || !write; bRen.disabled = !pid || !write;
      bDel.disabled = !pid || !(fo && (['owner', 'admin'].includes(fo.role) || L.projects.find((p) => p.id === pid)?.createdBy === u.id));
      bMembers.style.display = fo?.kind === 'team' && !fo.error ? '' : 'none';
      bVerify.style.display = fo?.key ? '' : 'none';
      bDelFolder.style.display = fo?.role === 'owner' ? '' : 'none';
      bSaveHere.disabled = !write;
    };
    const fill = () => {
      pid = null;
      const rows = L.projects.filter((p) => p.folderId === fid).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
      tbody.replaceChildren(...(rows.length ? rows.map((p) => h('tr', { style: link?.projectId === p.id ? 'font-weight:600' : '' },
        h('td', {}, h('input', { type: 'radio', name: 'cp', onchange: () => { pid = p.id; sync(); }, ondblclick: () => { pid = p.id; proj('open')(); } })),
        h('td', {}, p.name || t('(çözülemedi)')), h('td', {}, String(p.head)), h('td', {}, fmtSize(p.size)), h('td', {}, fmtTime(p.updatedAt)), h('td', {}, p.updatedBy || '')))
        : [h('tr', {}, h('td', { colspan: '6', class: 'muted' }, t('Bu klasörde proje yok.')))]));
      sync();
    };
    sel.addEventListener('change', () => { fid = sel.value; fill(); });
    const bSaveHere = mk(t('Açık çizimi bu klasöre kaydet'), () => { resolve({ type: 'saveHere', folderId: fid }); close(); });
    const quota = t('Kullanım: {used} / {quota}', { used: fmtSize(u.used), quota: fmtSize(u.quota) }) + (u.teamId ? ' · ' + t('Ekip: {used} / {quota}', { used: fmtSize(u.teamUsed), quota: fmtSize(u.teamQuota) }) : '');
    f.append(h('h2', {}, t('Bulut Depo')),
      h('p', { class: 'muted' }, `${u.id} · ${u.plan}${u.canWrite ? '' : ' · ' + t('salt okunur (abonelik gerekli)')} · ${quota}`),
      h('p', { class: 'muted' }, link ? t('Açık çizim buluta bağlı: {name} (sürüm {rev})', { name: link.name || '?', rev: link.baseRev }) : t('Açık çizim buluta bağlı değil.')),
      h('div', { style: 'display:flex;gap:6px;align-items:center;margin:6px 0;flex-wrap:wrap' }, t('Klasör:'), sel, bVerify, bMembers, bDelFolder,
        u.canWrite ? mk(t('Yeni klasör…'), () => { resolve({ type: 'newPersonal' }); close(); }) : null,
        u.teamId && u.canWrite ? mk(t('Yeni ekip klasörü…'), () => { resolve({ type: 'newTeam' }); close(); }) : null),
      h('div', { style: 'max-height:320px;overflow:auto' }, h('table', { class: 'tbl', style: 'width:100%;font-size:12px' },
        h('thead', {}, h('tr', {}, h('th', {}, ''), h('th', {}, t('Ad')), h('th', {}, t('Sürüm')), h('th', {}, t('Boyut')), h('th', {}, t('Güncelleme')), h('th', {}, t('Kaydeden')))), tbody)),
      h('div', { class: 'actions', style: 'flex-wrap:wrap' }, ...pbtns),
      h('p', { class: 'muted', style: 'font-size:11px;user-select:text' }, t('Anahtar parmak iziniz: {fp}', { fp: myFp })),
      h('div', { class: 'actions', style: 'flex-wrap:wrap' }, bSaveHere,
        mk(t('Yenile'), () => { resolve({ type: 'refresh', folderId: fid }); close(); }),
        mk(t('Kilitle'), () => { resolve({ type: 'lock' }); close(); }),
        mk(t('Kapat'), () => { resolve(null); close(); })));
    fill();
  });
}

async function cloudPanel() {
  if (!(await ready())) return;
  let folderId = S.lastFolder;
  for (;;) {
    const L = await S.session.listing();
    const act = await panelDialog(L, folderId, await S.session.myFingerprint());
    if (!act) return;
    if (act.folderId) { folderId = act.folderId; S.lastFolder = folderId; }
    try {
      if (act.type === 'open') { await openProject(act.projectId); return; }
      if (act.type === 'saveHere') { await exclusive(saveNewFlow)({ folderId }); return; }
      if (act.type === 'lock') { cloudLock(); return; }
      if (act.type === 'versions') await versionsFlow(act.projectId);
      else if (act.type === 'share') await shareFlow(act.projectId);
      else if (act.type === 'members') await membersFlow(folderId);
      else if (act.type === 'refresh') await S.session.refresh();
      else if (act.type === 'rename') {
        const p = L.projects.find((x) => x.id === act.projectId);
        const n = await askText(t('Projeyi yeniden adlandır'), p?.name, t('Kaydet'));
        if (n) {
          await S.session.rename(act.projectId, n);
          const l = currentLink();
          if (l?.projectId === act.projectId) l.name = n; // setLink değil: gönderilmemiş değişiklik bilgisi kalır
        }
      } else if (act.type === 'delete') {
        const p = L.projects.find((x) => x.id === act.projectId);
        if (await H().confirm(t('Projeyi sil'), t('"{name}" bütün sürümleri ve paylaşım bağlantılarıyla kalıcı olarak silinsin mi? Bu geri alınamaz.', { name: p?.name || '?' }), t('Sil'))) {
          await S.session.deleteProject(act.projectId);
          if (currentLink()?.projectId === act.projectId) setLink(null);
          toast(t('Proje silindi.'));
        }
      } else if (act.type === 'verify') {
        const fo = L.folders.find((x) => x.id === folderId);
        if (fo?.key) await verifyKey(fo.key);
      } else if (act.type === 'deleteFolder') {
        const fo = L.folders.find((x) => x.id === folderId), n = L.projects.filter((x) => x.folderId === folderId).length;
        if (await H().confirm(t('Klasörü sil'), t('"{name}" klasörü, içindeki projeler ({n}), bütün sürümleri ve paylaşım bağlantılarıyla kalıcı olarak silinsin mi? Bu geri alınamaz.', { name: fo?.name || '?', n }), t('Sil'))) {
          await S.session.deleteFolder(folderId, { withProjects: true });
          if (currentLink()?.folderId === folderId) setLink(null);
          toast(t('Klasör silindi.'));
        }
      } else if (act.type === 'newPersonal') {
        const n = await askText(t('Yeni klasör'), '', t('Oluştur'));
        if (n) { folderId = await S.session.createFolder({ kind: 'personal', name: n }); S.lastFolder = folderId; }
      } else if (act.type === 'newTeam') {
        const n = await askText(t('Yeni ekip klasörü'), '', t('Oluştur'));
        if (n) { folderId = await S.session.createFolder({ kind: 'team', name: n }); S.lastFolder = folderId; }
      }
    } catch (e) { report(e); }
  }
}

/** Bağlı proje önbellekte mi; değilse (başka bilgisayarda oluşturulmuş olabilir) bir kez yenilenir. Yoksa bildirir → false */
async function linkedProject(link) {
  const has = () => S.session.boot.projects.some((x) => x.id === link.projectId);
  if (!has()) await S.session.refresh();
  if (has()) return true;
  toast(t('Bağlı bulut projesi artık yok ya da erişiminiz kaldırılmış.'));
  return false;
}
async function cloudVersions() {
  const link = currentLink();
  if (!link) { toast(t('Açık çizim buluta bağlı değil.')); return; }
  if (!(await ready()) || !(await linkedProject(link))) return;
  await versionsFlow(link.projectId);
}
async function cloudShare() {
  const link = currentLink();
  if (!link) { toast(t('Açık çizim buluta bağlı değil. Önce BULUTKAYDET.')); return; }
  if (!(await ready()) || !(await linkedProject(link))) return;
  await shareFlow(link.projectId);
}
function cloudLock() {
  if (S.session) { S.session.lock(); toast(t('Bulut kasası kilitlendi; anahtarlar bellekten silindi.')); } else toast(t('Bulut kasası zaten kilitli.'));
}
async function cloudPassphrase() {
  if (!(await ready({ unlock: false }))) return;
  if (S.session.needsSetup) { toast(t('Önce bulut kasasını oluşturun (BULUTDEPO).')); return; }
  const r = await dlg((f, resolve, close) => {
    const { h } = H();
    const o = h('input', { type: 'password', autocomplete: 'current-password', autofocus: true }), n1 = h('input', { type: 'password', autocomplete: 'new-password' }), n2 = h('input', { type: 'password', autocomplete: 'new-password' });
    const err = h('p', { class: 'muted', style: 'color:var(--danger,#c33)' });
    f.append(h('h2', {}, t('Kasa parolasını değiştir')), h('label', {}, t('Eski parola'), o), h('label', {}, t('Yeni parola'), n1), h('label', {}, t('Yeni parola (yeniden)'), n2), err,
      h('div', { class: 'actions' }, label(btn(h, '', () => { resolve(null); close(); }), t('Vazgeç')), label(btn(h, '', () => {
        if (n1.value.length < 10) { err.textContent = t('Parola en az 10 karakter olmalı.'); return; }
        if (n1.value !== n2.value) { err.textContent = t('Parolalar aynı değil.'); return; }
        resolve({ old: o.value, neu: n1.value }); close();
      }, { primary: true }), t('Değiştir'))));
  });
  if (!r) return;
  await S.session.changePassphrase(r.old, r.neu);
  toast(t('Kasa parolası değiştirildi.'));
}
/** KVKK md. 7 / 11: depodaki bütün verimi sil. Kasa parolası istenmez (parolasını unutan da silebilmeli). */
async function cloudErase() {
  if (!(await ready({ unlock: false }))) return;
  const word = t('SİL');
  const ok = await dlg((f, resolve, close) => {
    const { h } = H();
    const inp = h('input', { type: 'text', autocomplete: 'off', autofocus: true });
    const err = h('p', { class: 'muted', style: 'color:var(--danger,#c33)' });
    f.append(h('h2', {}, t('Bulut verilerimi sil')),
      h('p', {}, t('Kişisel klasörleriniz, projeleriniz (bütün sürümler), kasa anahtarınız ve oluşturduğunuz paylaşım bağlantıları depo sunucusundan kalıcı olarak silinir. Bu geri alınamaz.')),
      h('p', {}, t('Ekip klasörlerindeki projeler ekibe aittir ve kalır; sizin üyeliğiniz kalkar, sahibi olduğunuz klasör başka bir üyeye geçer, kayıtlardaki kimliğiniz silinir. Başka üyesi olmayan ekip klasörü silinir.')),
      h('p', { class: 'muted' }, t('Bilgisayarınızdaki dosyalar ve VoltCAD hesabınız etkilenmez. Devam etmek için {word} yazın.', { word })), inp, err,
      h('div', { class: 'actions' }, label(btn(h, '', () => { resolve(false); close(); }), t('Vazgeç')), label(btn(h, '', () => {
        if (inp.value.trim() !== word) { err.textContent = t('Onay sözcüğü eşleşmiyor.'); return; }
        resolve(true); close();
      }), t('Kalıcı olarak sil'))));
  });
  if (!ok) return;
  const r = await S.session.deleteAccount();
  if (currentLink()) setLink(null);
  S.session = null; S.client = null; S.lastFolder = null;
  toast(t('Bulut verileriniz silindi (silinen proje: {n}).', { n: r.projectsDeleted ?? 0 }));
}
async function cloudTokenCmd() {
  const r = await dlg((f, resolve, close) => {
    const { h } = H();
    const inp = h('input', { type: 'password', autocomplete: 'off', autofocus: true, style: 'width:100%' });
    f.append(h('h2', {}, t('Bulut yetki belirteci')),
      h('p', { class: 'muted' }, t('Hesap girişi bu sürümde yoksa (geliştirme), hesap servisinin verdiği belirteci yapıştırın. Belirteç yalnız bu oturumda bellekte tutulur, diske yazılmaz.')),
      inp, h('div', { class: 'actions' }, label(btn(h, '', () => { resolve(''); close(); }), t('Belirteci sil')), label(btn(h, '', () => { resolve(inp.value.trim()); close(); }, { primary: true }), t('Kullan'))));
  });
  if (r == null) return;
  S.manualToken = r || null;
  if (S.session) { S.session.lock(); S.session = null; S.client = null; }
  toast(r ? t('Belirteç bu oturum için ayarlandı.') : t('Belirteç silindi.'));
}

// ---------------------------------------------------------------- kayıt
registerCommand(['BULUTDEPO', 'CLOUDSTORE', 'BULUTAC', 'CLOUDOPEN'], 'cloudPanel'); // BULUT / REVCLOUD çekirdekte revizyon bulutudur
registerCommand(['BULUTKAYDET', 'CLOUDSAVE'], 'cloudSave');
registerCommand(['BULUTFARKLIKAYDET', 'CLOUDSAVEAS'], 'cloudSaveAs');
registerCommand(['BULUTESITLE', 'CLOUDSYNC'], 'cloudSync');
registerCommand(['BULUTSURUM', 'CLOUDVERSIONS'], 'cloudVersions');
registerCommand(['BULUTPAYLAS', 'CLOUDSHARE'], 'cloudShare');
registerCommand(['BULUTBAGLANTI', 'CLOUDLINK'], 'cloudOpenLink');
registerCommand(['BULUTAYAR', 'CLOUDCONFIG'], 'cloudConfig');
registerCommand(['BULUTKILITLE', 'CLOUDLOCK'], 'cloudLock');
registerCommand(['BULUTPAROLA', 'CLOUDPASSWORD'], 'cloudPassphrase');
registerCommand(['BULUTVERISIL', 'CLOUDERASE'], 'cloudErase');
registerCommand(['BULUTBELIRTEC', 'CLOUDTOKEN'], 'cloudToken');

registerAction('cloudPanel', guarded(cloudPanel));
registerAction('cloudSave', guarded(exclusive(cloudSave)));
registerAction('cloudSaveAs', guarded(exclusive(async () => { if (await ready()) await saveNewFlow({ folderId: currentLink()?.folderId }); })));
registerAction('cloudSync', guarded(exclusive(cloudSync)));
registerAction('cloudVersions', guarded(cloudVersions));
registerAction('cloudShare', guarded(cloudShare));
registerAction('cloudOpenLink', guarded(cloudOpenLink));
registerAction('cloudConfig', guarded(configFlow));
registerAction('cloudLock', () => cloudLock());
registerAction('cloudPassphrase', guarded(cloudPassphrase));
registerAction('cloudErase', guarded(cloudErase));
registerAction('cloudToken', guarded(cloudTokenCmd));

registerMenuItem({ label: t('Bulut depo…'), kbd: 'BULUTDEPO', run: () => H().editor.run('BULUTDEPO') });
registerMenuItem({ label: t('Bulut: paylaşım bağlantısını aç…'), kbd: 'BULUTBAGLANTI', run: () => H().editor.run('BULUTBAGLANTI') });
registerExportItem({ label: t('Buluta kaydet (şifreli)…'), kbd: 'BULUTKAYDET', run: () => H().editor.run('BULUTKAYDET') });

// testler için
export const _test = { S, currentLink, setLink, LINKS, openProject, saveNewFlow, cloudSave: exclusive(cloudSave) };
