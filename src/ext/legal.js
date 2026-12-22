// Yasal metinler ve çerez paneli — arayüz (Ü6.8). Ayrıntı: docs/features/legal.md
// Saf mantık: src/legal/model.js · Güvenli Markdown: src/legal/markdown.js · Metinler: docs/legal/ (TASLAK — avukat onayı gerekli)
// Üretilmiş metin modülü (src/legal/texts.generated.js) ilk kullanımda tembel yüklenir: açılış paketini büyütmez.
//
// Komutlar (adlar çevrilmez):
//   YASAL (LEGAL, KUNYE, KÜNYE, KVKK)   yasal metinler merkezi: sürüm, durum, kayıtlarınız, açık rıza maddeleri, dışa aktarma
//   CEREZ (ÇEREZ, COOKIES)              çerez paneli (kategori başına rıza; zorunlu dışı varsayılan kapalı)
// Web'de (masaüstünde değil) çerez tercihi verilmemişse ekranın altında engellemeyen bir şerit çıkar.
//
// Diğer birimler için dışa açılanlar (Ü6.1 hesap, Ü6.3 ödeme, Ü6.6 web görüntüleyici):
//   requireAcceptance(context, {order, live, ids})  'signup' | 'checkout' akışında bekleyen metinleri gösterir, onay alır,
//                                                   kaydeder → {ok, waiver, proof}. proof sunucuya egressSend ile gönderilir.
//   legalProof(ids)                                 kabul kanıtı (sürüm + özet + zaman; metin ve kişisel veri yok)
//   cookieAllowed(category)                         'necessary' | 'preferences' | 'analytics' | 'marketing'
//   openLegalDoc(id), openLegalCenter(), openCookiePanel()
// Kayıtlar yalnız bu cihazdadır (localStorage); çizime yazılmaz, ağa gönderilmez.
import { registerCommand, registerAction, registerMenuItem, registerInit, getHost } from '../ext-api.js';
import { t, getLang, numLocale } from '../i18n.js';
import { renderMarkdown, escapeHtml } from '../legal/markdown.js';
import {
  createAcceptanceStore, createCookieStore, pickDocs, consentItems, pendingFor, readiness, acceptanceProof, fillOrder,
  COOKIE_CATEGORIES, KEY_ACCEPT, KEY_COOKIES, STATUS_DRAFT, ORDER_PLACEHOLDER,
} from '../legal/model.js';

const HAS_DOM = typeof window !== 'undefined' && typeof document !== 'undefined';
const H = () => getHost();
const toast = (m, err = false) => H()?.toast?.(m, err);
const desktop = () => (HAS_DOM && window.desktop && typeof window.desktop.call === 'function' ? window.desktop : null);

function jsonStore(key) {
  return {
    get() { try { return JSON.parse(localStorage.getItem(key) || 'null'); } catch { return null; } },
    set(v) { try { if (v == null) localStorage.removeItem(key); else localStorage.setItem(key, JSON.stringify(v)); } catch { /* depolama kapalı / dolu */ } },
  };
}

// ---------------------------------------------------------------- metinler (tembel)
let allDocs = null;
/** Bütün belgeler (her dil); ilk çağrıda üretilmiş modül yüklenir */
export async function loadLegalDocs() {
  if (!allDocs) allDocs = (await import('../legal/texts.generated.js')).LEGAL_DOCS;
  return allDocs;
}
/** Arayüz dili Türkçe değilse İngilizce çeviri (bağlayıcı metin Türkçedir) */
export const docLang = (lang = getLang()) => (lang === 'tr' ? 'tr' : 'en');
async function docs(lang = docLang()) { return pickDocs(await loadLegalDocs(), lang); }
async function docById(id, lang = docLang()) { return (await docs(lang)).find((d) => d.id === id) || null; }

// ---------------------------------------------------------------- depolar
export const acceptance = createAcceptanceStore(HAS_DOM ? jsonStore(KEY_ACCEPT) : null);
let cookies = createCookieStore(HAS_DOM ? jsonStore(KEY_COOKIES) : null);
async function cookieStore() {
  const pol = await docById('cerez-politikasi', 'tr');
  if (pol && cookies.policyVersion !== pol.version) { cookies = createCookieStore(HAS_DOM ? jsonStore(KEY_COOKIES) : null, { policyVersion: pol.version }); cookies.policyVersion = pol.version; }
  return cookies;
}
/** Kategori izinli mi (politika yüklenmeden önce yalnız 'necessary' true) */
export function cookieAllowed(cat) { return cookies.policyVersion ? cookies.allowed(cat) : cat === 'necessary'; }

// ---------------------------------------------------------------- yardımcılar
const fmtTime = (iso) => { try { return new Date(iso).toLocaleString(numLocale()); } catch { return String(iso); } };
const STYLE_ID = 'voltcad-legal-style';
function ensureStyle() {
  if (!HAS_DOM || document.getElementById(STYLE_ID)) return;
  const s = document.createElement('style');
  s.id = STYLE_ID;
  s.textContent = '.legal-doc{max-height:min(60vh,560px);overflow:auto;border:1px solid var(--line);border-radius:8px;padding:8px 12px;font-size:13px;line-height:1.5}'
    + '.legal-doc h3,.legal-doc h4{margin:10px 0 4px}.legal-doc td:first-child{white-space:normal;color:inherit;font-family:inherit}'
    + '.legal-doc th,.legal-doc td{border:1px solid var(--line);padding:3px 6px;text-align:left}.legal-doc blockquote{margin:6px 0;padding:4px 10px;border-left:3px solid #e0b100}'
    + '.legal-ext{font-family:var(--font-mono);font-size:12px;word-break:break-all}.legal-draft{background:#5a4500;color:#fff;padding:6px 10px;border-radius:6px;font-weight:600}'
    + '.legal-list td:first-child{white-space:normal;color:inherit;font-family:inherit}'
    + '#voltcad-cookie-bar{position:fixed;left:8px;right:8px;bottom:8px;z-index:9999;background:var(--bg2,#222);color:var(--fg,#eee);border:1px solid var(--line,#555);border-radius:10px;padding:10px 12px;display:flex;flex-wrap:wrap;gap:8px;align-items:center;box-shadow:0 8px 30px rgba(0,0,0,.5);font-size:13px}'
    + '#voltcad-cookie-bar p{margin:0;flex:1 1 320px}';
  document.head.append(s);
}
function docHtmlNode(h, md) {
  const el = h('div', { class: 'legal-doc' });
  el.innerHTML = renderMarkdown(md, { linkMode: 'app', headingOffset: 2 }); // renderMarkdown çıktısı kaçışlanmış, güvenli HTML'dir
  return el;
}
const statusLabel = (d) => (d.status === STATUS_DRAFT ? t('Taslak (avukat onayı gerekli)') : t('Yürürlükte'));
function recordLabel(d) {
  const r = acceptance.record(d.id);
  const st = acceptance.status(d);
  if (st === 'none') return d.requires.length ? t('Henüz onaylanmadı') : '—';
  const what = r.action === 'ack' ? t('Okundu: {ver}, {at}', { ver: r.version, at: fmtTime(r.at) }) : t('Kabul edildi: {ver}, {at}', { ver: r.version, at: fmtTime(r.at) });
  if (st === 'outdated') return what + ' · ' + t('Metin değişti, yeniden onay gerekir');
  if (st === 'updated') return what + ' · ' + t('Metinde küçük düzeltme var');
  return what;
}

function saveCopy(d, body) {
  const html = `<!DOCTYPE html><html lang="${escapeHtml(d.lang)}"><head><meta charset="utf-8"><title>${escapeHtml(d.title)}</title></head><body>`
    + `<p><small>VoltCAD · ${escapeHtml(d.title)} · ${escapeHtml(t('Sürüm'))} ${escapeHtml(d.version)} · SHA-256 ${escapeHtml(d.hash)}${d.status === STATUS_DRAFT ? ' · ' + escapeHtml(t('TASLAK — avukat onayı gerekli')) : ''}</small></p>`
    + renderMarkdown(body, { linkMode: 'static' }) + '</body></html>\n';
  const name = `voltcad-${d.id}-${d.version}.html`;
  const D = HAS_DOM && window.desktop;
  if (D?.saveFile) { D.saveFile({ defaultName: name, data: html, filters: [{ name: 'HTML', extensions: ['html'] }] }).catch((err) => toast(err.message, true)); return; }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([html], { type: 'text/html;charset=utf-8' }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
function downloadJson(name, text) {
  const D = HAS_DOM && window.desktop;
  if (D?.saveFile) { D.saveFile({ defaultName: name, data: text, filters: [{ name: 'JSON', extensions: ['json'] }] }).catch((err) => toast(err.message, true)); return; }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

// form.append / replaceChildren null'u "null" metni olarak ekler: koşullu öğeler süzülür
const kids = (a) => a.filter((x) => x != null && x !== false);
const appendAll = (el, ...a) => el.append(...kids(a));
const replaceAll = (el, ...a) => el.replaceChildren(...kids(a));

/**
 * Önceki diyaloğun 'close' olayı görev kuyruğunda bekliyor olabilir: hemen açılan yeni diyaloğun onclose'u onu yakalar ve
 * yeni diyalog null ile çözülür (src/ext/privacy.js queuedDlg ile aynı önlem). Açmadan önce kısa bekleme.
 */
const settle = () => new Promise((r) => setTimeout(r, HAS_DOM ? 40 : 0));

/** Diyalog açıkken #dlg'yi geniş yapar; kapanınca eski hâline döner */
function widen(form) {
  const dlg = form.closest?.('dialog') || (HAS_DOM ? document.getElementById('dlg') : null);
  if (!dlg || dlg.classList.contains('wide')) return;
  dlg.classList.add('wide');
  dlg.addEventListener('close', () => dlg.classList.remove('wide'), { once: true });
}

// ---------------------------------------------------------------- yasal metinler merkezi
/** Merkez diyaloğu; startId verilirse doğrudan o belge açılır */
export async function openLegalCenter(startId = null) {
  if (!H()?.openDlg) return null;
  ensureStyle();
  const all = await loadLegalDocs();
  let lang = docLang();
  await settle();
  return H().openDlg((f, resolve, close) => {
    const { h } = H();
    const list = () => pickDocs(all, lang);
    const done = () => { off(); resolve(null); close(); };
    const off = acceptance.onChange(() => { if (f.isConnected && !viewing) showList(); });
    let viewing = null;

    const showDoc = (id) => {
      const d = list().find((x) => x.id === id);
      if (!d) return;
      viewing = id;
      const body = fillOrder(d.body, null, { placeholder: t(ORDER_PLACEHOLDER) });
      const docEl = docHtmlNode(h, body);
      docEl.addEventListener('click', (e) => { const a = e.target.closest?.('[data-legal]'); if (a) { e.preventDefault(); showDoc(a.getAttribute('data-legal')); } });
      const other = lang === 'tr' ? 'en' : 'tr';
      const hasOther = all.some((x) => x.id === id && x.lang === other);
      replaceAll(f, 
        h('h2', {}, d.title),
        d.status === STATUS_DRAFT ? h('div', { class: 'legal-draft' }, t('TASLAK — avukat onayı gerekli. Bu metin yürürlükte değildir.')) : null,
        d.lang !== 'tr' ? h('p', { class: 'muted' }, t('Çeviri bilgi amaçlıdır; bağlayıcı metin Türkçedir.')) : null,
        h('p', { class: 'muted' }, t('Sürüm {ver} · yürürlük: {eff} · içerik özeti (SHA-256) {hash}', { ver: d.version, eff: d.effective || '—', hash: d.hash.slice(0, 16) })),
        h('p', { class: 'muted' }, recordLabel(d)),
        docEl,
        h('div', { class: 'actions' },
          hasOther ? h('button', { class: 'btn', type: 'button', onclick: () => { lang = other; showDoc(id); } }, other === 'tr' ? t('Türkçe aslı') : t('İngilizce çeviri')) : null,
          h('button', { class: 'btn', type: 'button', onclick: () => saveCopy(d, body) }, t('Kopyasını kaydet (HTML)')),
          h('button', { class: 'btn', type: 'button', onclick: () => { viewing = null; showList(); } }, t('Listeye dön')),
          h('button', { class: 'btn primary', type: 'button', autofocus: true, onclick: done }, t('Kapat'))));
      docEl.scrollTop = 0;
    };

    const showList = () => {
      viewing = null;
      const ds = list();
      const ready = readiness(ds);
      const cell = 'padding:3px 6px 3px 0;border-bottom:1px solid var(--line);vertical-align:top';
      const consentRows = [];
      for (const d of ds) for (const it of consentItems(d)) {
        const cb = h('input', { type: 'checkbox' });
        cb.checked = acceptance.consentGranted(d, it.id);
        const rec = acceptance.consent(d.id, it.id);
        cb.addEventListener('change', () => {
          acceptance.setConsent(d, it.id, cb.checked, { context: 'settings', lang: d.lang });
          toast(cb.checked ? t('İzin verildi: {item}', { item: it.title }) : t('İzin geri alındı: {item}', { item: it.title }));
        });
        consentRows.push(h('label', { style: 'display:flex;gap:6px;align-items:flex-start' }, cb,
          h('span', {}, h('b', {}, it.title), ' ', h('span', { class: 'muted' }, rec ? (rec.granted ? t('(verildi {at})', { at: fmtTime(rec.at) }) : t('(geri alındı {at})', { at: fmtTime(rec.at) })) : t('(kapalı)')))));
      }
      replaceAll(f, 
        h('h2', {}, t('Yasal metinler')),
        ready.issues.some((i) => i.kind === 'draft') ? h('div', { class: 'legal-draft' }, t('Bu metinler TASLAKTIR ve avukat onayı bekler; yürürlükte değildir.')) : null,
        h('table', { class: 'legal-list', style: 'border-collapse:collapse;font-size:12.5px;width:100%' },
          h('thead', {}, h('tr', {}, ...[t('Metin'), t('Sürüm'), t('Durum'), t('Kaydınız'), ''].map((c) => h('th', { style: 'text-align:left;' + cell }, c)))),
          h('tbody', {}, ...ds.map((d) => h('tr', {},
            h('td', { style: cell }, d.title), h('td', { style: cell }, d.version), h('td', { style: cell }, statusLabel(d)),
            h('td', { style: cell }, recordLabel(d)),
            h('td', { style: cell }, h('button', { class: 'btn small', type: 'button', onclick: () => showDoc(d.id) }, t('Aç'))))))),
        consentRows.length ? h('div', { class: 'section-title' }, t('Açık rıza (isteğe bağlı, her an geri alınabilir)')) : null,
        ...consentRows,
        h('p', { class: 'muted' }, t('Kayıtlar yalnız bu cihazda tutulur: metin sürümü, içerik özeti ve zaman. Çizime yazılmaz, sunucuya gönderilmez.')),
        h('div', { class: 'actions', style: 'flex-wrap:wrap' },
          h('button', { class: 'btn', type: 'button', onclick: () => { done(); openCookiePanel(); } }, t('Çerez tercihleri…')),
          h('button', { class: 'btn', type: 'button', onclick: () => downloadJson(`voltcad-yasal-kayitlar-${new Date().toISOString().slice(0, 10)}.json`, acceptance.exportJson()) }, t('Kayıtlarımı dışa aktar (JSON)')),
          h('button', { class: 'btn', type: 'button', onclick: async () => {
            done();
            const ok = H().confirm ? await H().confirm(t('Yasal kayıtları sil'), t('Bu cihazdaki bütün kabul, okuma ve rıza kayıtları silinecek. Satın alma ya da hesap açarken metinler yeniden sorulur. Bu işlem geri alınamaz.'), t('Sil')) : false;
            if (ok) { acceptance.clear(); toast(t('Yasal kayıtlar silindi')); }
          } }, t('Kayıtları sil')),
          h('button', { class: 'btn primary', type: 'button', autofocus: true, onclick: done }, t('Kapat'))));
    };
    widen(f);
    if (startId) showDoc(startId); else showList();
  });
}
export function openLegalDoc(id) { return openLegalCenter(id); }

// ---------------------------------------------------------------- akış içinde onay (Ü6.1 hesap açma, Ü6.3 ödeme)
/**
 * context: 'signup' | 'checkout'. opts: {order: sipariş alanları (ön bilgilendirme / mesafeli satış doldurulur),
 * live: canlı ödeme mi (taslak metinle reddedilir), ids: yalnız bu belgeler (varsayılan: akışın bekleyenleri)}.
 * Dönüş Promise<{ok, waiver, proof}>. Hiçbir kutu önceden işaretli değildir; sözleşme kabulü, aydınlatmanın okunması,
 * cayma hakkı istisnası ve isteğe bağlı rızalar AYRI kutulardır.
 */
export async function requireAcceptance(context, { order = null, live = false, ids = null } = {}) {
  const all = await loadLegalDocs();
  const ds = pickDocs(all, docLang());
  const flow = ds.filter((d) => d.requires.includes(context));
  if (live) {
    const r = readiness(flow);
    if (!r.ok) { toast(t('Yasal metinler taslak ya da eksik: canlı satış yapılamaz (node tools/build-legal.mjs --release).'), true); return { ok: false, waiver: false, proof: null, notReady: r.issues }; }
  }
  // ödeme: sipariş alanlı metinler her siparişte yeniden gösterilir (içerik siparişe özeldir)
  const need = ids ? ds.filter((d) => ids.includes(d.id)) : (context === 'checkout' ? flow : pendingFor(context, ds, acceptance));
  const optional = context === 'signup' ? ds.flatMap((d) => consentItems(d).filter((it) => !acceptance.consentGranted(d, it.id)).map((it) => ({ d, it }))) : [];
  if (!need.length && context !== 'checkout' && !optional.length) return { ok: true, waiver: false, proof: acceptanceProof(acceptance, ds) };
  if (!H()?.openDlg) return { ok: false, waiver: false, proof: null };
  ensureStyle();
  await settle();
  const res = await H().openDlg((f, resolve, close) => {
    const { h } = H();
    const req = [];
    const okBtn = h('button', { class: 'btn primary', type: 'button', disabled: true }, context === 'checkout' ? t('Onayla ve ödemeye geç') : t('Onayla ve devam et'));
    const upd = () => { okBtn.disabled = !req.every((x) => x.cb.checked); };
    const box = (label) => { const cb = h('input', { type: 'checkbox' }); cb.addEventListener('change', upd); return { cb, el: h('label', { style: 'display:flex;gap:6px;align-items:flex-start;font-weight:600' }, cb, h('span', {}, label)) }; };
    const sections = need.map((d) => {
      const body = fillOrder(d.body, order, { placeholder: t(ORDER_PLACEHOLDER) });
      const b = box(d.kind === 'notice' ? t('Okudum: {title}', { title: d.title }) : t('Okudum ve kabul ediyorum: {title}', { title: d.title }));
      req.push({ d, cb: b.cb, body });
      const det = h('details', {}, h('summary', {}, `${d.title} · ${t('Sürüm')} ${d.version}${d.status === STATUS_DRAFT ? ' · ' + t('TASLAK') : ''}`), docHtmlNode(h, body));
      return h('div', { style: 'display:flex;flex-direction:column;gap:4px;margin-bottom:6px' }, det, b.el);
    });
    let waiver = null;
    if (context === 'checkout') {
      waiver = box(t('Hizmetin hemen ifa edilmesini istiyorum. Anında ifa edilen dijital hizmette cayma hakkımın bulunmadığını biliyorum (Mesafeli Sözleşmeler Yönetmeliği md. 15).'));
      req.push({ d: null, cb: waiver.cb });
    }
    const opt = optional.map(({ d, it }) => { const cb = h('input', { type: 'checkbox' }); return { d, it, cb, el: h('label', { style: 'display:flex;gap:6px;align-items:flex-start' }, cb, h('span', {}, it.title, ' ', h('span', { class: 'muted' }, t('(isteğe bağlı)')))) }; });
    okBtn.addEventListener('click', () => {
      if (!req.every((x) => x.cb.checked)) return;
      for (const x of req) if (x.d) (x.d.kind === 'notice' ? acceptance.acknowledge : acceptance.accept)(x.d, { context, lang: x.d.lang });
      for (const o of opt) if (o.cb.checked) acceptance.setConsent(o.d, o.it.id, true, { context, lang: o.d.lang });
      resolve({ ok: true, waiver: !!waiver?.cb.checked, waiverAt: waiver ? new Date().toISOString() : null });
      close();
    });
    widen(f);
    appendAll(f, 
      h('h2', {}, context === 'checkout' ? t('Satın almadan önce') : t('Hesap açmadan önce')),
      need.some((d) => d.status === STATUS_DRAFT) ? h('div', { class: 'legal-draft' }, t('Bu metinler TASLAKTIR ve avukat onayı bekler; yürürlükte değildir.')) : null,
      ...sections,
      waiver ? waiver.el : null,
      opt.length ? h('div', { class: 'section-title' }, t('İsteğe bağlı izinler (vermeseniz de devam edebilirsiniz)')) : null,
      ...opt.map((o) => o.el),
      h('p', { class: 'muted' }, t('Onayınız metin sürümü, içerik özeti ve zamanla bu cihazda kaydedilir.')),
      h('div', { class: 'actions' }, h('button', { class: 'btn', type: 'button', autofocus: true, onclick: () => { resolve(null); close(); } }, t('Vazgeç')), okBtn));
  });
  if (!res?.ok) return { ok: false, waiver: false, proof: null };
  const proof = acceptanceProof(acceptance, ds, { ids: ids || flow.map((d) => d.id).concat(ds.filter((d) => d.kind === 'consent').map((d) => d.id)) });
  if (res.waiver) proof.withdrawalWaiver = { at: res.waiverAt, doc: 'mesafeli-satis' };
  return { ok: true, waiver: res.waiver, proof };
}

/** Kabul kanıtı (Ü6.1 / Ü6.3 sunucuya egressSend ile gönderir) */
export async function legalProof(ids = null) { return acceptanceProof(acceptance, pickDocs(await loadLegalDocs(), docLang()), { ids }); }

// ---------------------------------------------------------------- çerez paneli ve şerit
export async function openCookiePanel() {
  if (!H()?.openDlg) return null;
  ensureStyle();
  const store = await cookieStore();
  const cur = store.get();
  await settle();
  return H().openDlg((f, resolve, close) => {
    const { h } = H();
    const boxes = new Map();
    const rows = COOKIE_CATEGORIES.map((c) => {
      const cb = h('input', { type: 'checkbox' });
      cb.checked = c.required || store.allowed(c.id);
      if (c.required) cb.disabled = true;
      boxes.set(c.id, cb);
      return h('label', { style: 'display:flex;gap:8px;align-items:flex-start' }, cb, h('span', {}, h('b', {}, t(c.label)), h('div', { class: 'muted' }, t(c.desc))));
    });
    const finish = (fn, msg) => { fn(); removeCookieBar(); toast(msg); resolve(true); close(); };
    appendAll(f, 
      h('h2', {}, t('Çerez tercihleri')),
      h('p', {}, t('Zorunlu kayıtlar dışındaki her kategori siz izin vermedikçe kapalıdır. Seçiminizi istediğiniz an değiştirebilirsiniz (CEREZ komutu).')),
      ...rows,
      cur ? h('p', { class: 'muted' }, t('Son seçim: {at} (politika sürümü {ver})', { at: fmtTime(cur.at), ver: cur.v })) : null,
      h('div', { class: 'actions', style: 'flex-wrap:wrap' },
        h('button', { class: 'btn', type: 'button', onclick: () => { close(); openLegalDoc('cerez-politikasi'); } }, t('Çerez politikası')),
        h('button', { class: 'btn', type: 'button', onclick: () => finish(() => store.rejectAll(), t('Yalnız zorunlu kayıtlar kullanılacak')) }, t('Yalnız zorunlu')),
        h('button', { class: 'btn', type: 'button', onclick: () => finish(() => store.acceptAll(), t('Bütün kategorilere izin verildi')) }, t('Tümünü kabul et')),
        h('button', { class: 'btn primary', type: 'button', autofocus: true, onclick: () => finish(() => store.set(Object.fromEntries([...boxes].map(([k, cb]) => [k, cb.checked]))), t('Çerez tercihiniz kaydedildi')) }, t('Seçimi kaydet'))));
  });
}

function removeCookieBar() { if (HAS_DOM) document.getElementById('voltcad-cookie-bar')?.remove(); }
/** Web'de, tercih verilmemişse engellemeyen şerit. "Yalnız zorunlu" ve "Tümünü kabul et" eşit görünümdedir. */
export async function showCookieBarIfNeeded({ force = false } = {}) {
  if (!HAS_DOM || (desktop() && !force)) return false;
  const store = await cookieStore();
  if (store.decided() && !force) return false;
  if (document.getElementById('voltcad-cookie-bar')) return true;
  ensureStyle();
  const btn = (label, fn) => { const b = document.createElement('button'); b.type = 'button'; b.className = 'btn'; b.textContent = label; b.addEventListener('click', fn); return b; };
  const bar = document.createElement('div');
  bar.id = 'voltcad-cookie-bar';
  bar.setAttribute('role', 'region');
  bar.setAttribute('aria-label', t('Çerez tercihleri'));
  const p = document.createElement('p');
  p.textContent = t('VoltCAD yalnız çalışması için zorunlu kayıtları (dil, ayarlar, çevrimdışı önbellek) bu cihazda tutar. Analitik ve pazarlama kaydı yoktur; isteğe bağlı kategoriler siz izin vermedikçe kapalıdır.');
  bar.append(p,
    btn(t('Çerez politikası'), () => openLegalDoc('cerez-politikasi')),
    btn(t('Tercihler'), () => openCookiePanel()),
    btn(t('Yalnız zorunlu'), () => { store.rejectAll(); removeCookieBar(); }),
    btn(t('Tümünü kabul et'), () => { store.acceptAll(); removeCookieBar(); }));
  document.body.append(bar);
  return true;
}

// ---------------------------------------------------------------- kayıtlar
registerCommand(['YASAL', 'LEGAL', 'KUNYE', 'KÜNYE', 'KVKK'], 'legal');
registerCommand(['CEREZ', 'ÇEREZ', 'COOKIES'], 'cookies');
registerAction('legal', () => { openLegalCenter().catch((err) => toast(err.message, true)); });
registerAction('cookies', () => { openCookiePanel().catch((err) => toast(err.message, true)); });
registerMenuItem({ label: t('Yasal metinler (KVKK, sözleşmeler, künye)…'), kbd: 'YASAL', run: () => openLegalCenter() });
registerMenuItem({ label: t('Çerez tercihleri…'), kbd: 'CEREZ', run: () => openCookiePanel() });

registerInit(() => {
  if (!HAS_DOM) return;
  // açılışı geciktirmez: metin modülü boşta yüklenir, şerit gerekirse sonra çıkar
  setTimeout(() => { showCookieBarIfNeeded().catch((err) => console.warn('Çerez şeridi', err)); }, 1200);
});
