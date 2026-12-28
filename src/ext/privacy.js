// Gizlilik ve veri çıkışı (egress-gate) — arayüz. Ayrıntı: docs/features/privacy.md
// Saf mantık: src/privacy/egress.js (kapı, köken eşleme, azaltma), src/privacy/auditlog.js (denetim kaydı)
// Masaüstü: electron/ipc/egress.cjs (izin listesi, webRequest süzgeci, ana süreçten istek)
//
// Komutlar (adlar çevrilmez):
//   GIZLILIK (GİZLİLİK, PRIVACY, EGRESS)    hedefler ve rızalar, denetim kaydı, saklama süresi, kaydı silme
// Sekme: "Gizlilik" (aynı görünüm).
//
// Bu modül kapı örneğini kurar (setEgressGate): rıza diyaloğu, gönderim önizlemesi, denetim kaydı, masaüstü izin listesi
// eşitlemesi. Rıza ve kayıt bu cihazda (localStorage) tutulur; çizime yazılmaz.
import { registerCommand, registerAction, registerMenuItem, registerTab, registerInit, getHost, setEgressGate } from '../ext-api.js';
import { t, tn, numLocale, tc } from '../i18n.js';
import { createEgressGate, createConsentStore, previewText, previewHeaders, isLoopbackUrl, createAllowSync, createDesktopTransport, fileParamDecision, cspAllows, recCovers } from '../privacy/egress.js';
import { createAuditLog, MIN_RETENTION_DAYS, MAX_RETENTION_DAYS } from '../privacy/auditlog.js';

const HAS_DOM = typeof window !== 'undefined' && typeof document !== 'undefined';
const KEY_CONSENT = 'voltcad.privacy.consent', KEY_AUDIT = 'voltcad.privacy.audit';
const H = () => getHost();
const toast = (m, err = false) => H()?.toast?.(m, err);

function jsonStore(key) {
  return {
    get() { try { return JSON.parse(localStorage.getItem(key) || 'null'); } catch { return null; } },
    set(v) { try { localStorage.setItem(key, JSON.stringify(v)); } catch { /* depolama kapalı / dolu */ } },
  };
}
const desktop = () => (HAS_DOM && window.desktop && typeof window.desktop.call === 'function' ? window.desktop : null);

// ---------------------------------------------------------------- yanıt sarmalayıcı (masaüstü: ana süreçten gelen {status, headers, body})
export function wrapResponse(r) {
  const body = r?.body instanceof Uint8Array ? r.body : new Uint8Array(r?.body || 0);
  const headers = Object.fromEntries(Object.entries(r?.headers || {}).map(([k, v]) => [String(k).toLowerCase(), String(v)]));
  return {
    ok: !!r?.ok, status: Number(r?.status) || 0, url: String(r?.url || ''),
    headers: { get: (k) => headers[String(k).toLowerCase()] ?? null },
    arrayBuffer: async () => body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength),
    text: async () => new TextDecoder().decode(body),
    json: async () => JSON.parse(new TextDecoder().decode(body)),
  };
}

// masaüstü izin listesi eşitlemesi (rıza / hedef değişince; ana süreç webRequest süzgeci ve istek yolu bunu kullanır).
// Taşıma katmanı her istekten önce flush() bekler: kayıt / rıza ile gönderim aynı tikte olsa bile liste günceldir.
const allowSync = createAllowSync({
  call: (patterns) => { const D = desktop(); return D ? D.call('egress', 'setAllow', { patterns }) : undefined; },
  patterns: () => gate.allowPatterns(),
  onError: (err) => console.warn('Çıkış izin listesi', err),
});

/** Taşıma katmanı: masaüstünde ana süreç (CSP'den bağımsız, izin listesiyle), web'de fetch (CSP ile) */
export async function transport(req) {
  const D = desktop();
  if (D) return wrapResponse(await createDesktopTransport({ call: (...a) => D.call(...a), flush: () => allowSync.flush() })(req));
  const { url, method, headers, body, redirect } = req;
  return fetch(url, { method, headers, body: body && body.length ? body : undefined, credentials: 'omit', redirect, referrerPolicy: 'no-referrer', cache: 'no-store', mode: 'cors' });
}

// ---------------------------------------------------------------- diyalog sırası (#dlg tek; başka diyalog açıkken beklenir)
// Diyalogdan başlatılan gönderimde ÖNCE o diyalog kapatılmalıdır: açık kaldığı sürece rıza / önizleme gösterilemez.
let dlgChain = Promise.resolve();
export function queuedDlg(build) {
  const run = async () => {
    const dlg = HAS_DOM ? document.getElementById('dlg') : null;
    for (let i = 0; dlg?.open && i < 2000; i++) await new Promise((r) => setTimeout(r, 150));
    // önceki diyaloğun 'close' olayı görev kuyruğunda bekliyor olabilir: hemen açılırsa yeni diyaloğun onclose'u onu
    // yakalar ve yeni diyalog null ile çözülür (rıza → önizleme geçişinde gönderim kendiliğinden iptal olurdu)
    await new Promise((r) => setTimeout(r, 40));
    if (!H()?.openDlg) return null;
    let watch = null;
    return H().openDlg((f, resolve, close) => {
      build(f, resolve, close);
      // başka bir pencere bunun yerine açılırsa (onclose değişir) vaat hiç çözülmez ve sıra KALICI tıkanırdı: iptal sayılır
      if (dlg) watch = setInterval(() => { if (!dlg.open || f.isConnected === false) { clearInterval(watch); resolve(null); } }, 200);
      watch?.unref?.(); // yalnız Node (testler)
    }).finally(() => clearInterval(watch));
  };
  const p = dlgChain.then(run, run);
  dlgChain = p.catch(() => null);
  return p;
}
const fmtSize = (n) => (n < 1024 ? tn('{n} bayt', '{n} bayt', n) : t('{v} KB', { v: (n / 1024).toLocaleString(numLocale(), { maximumFractionDigits: 1 }) }));
const fmtTime = (ms) => { try { return new Date(ms).toLocaleString(numLocale()); } catch { return String(ms); } };

function kv(h, rows) {
  return h('table', { style: 'border-collapse:collapse;font-size:12px;width:100%;margin:6px 0' },
    h('tbody', {}, ...rows.map(([k, v]) => h('tr', {},
      h('th', { style: 'text-align:left;padding:2px 8px 2px 0;vertical-align:top;white-space:nowrap' }, k),
      h('td', { style: 'padding:2px 0;word-break:break-all' }, v)))));
}

/** Rıza diyaloğu: hedef ilk kez veri göndermek istediğinde */
export function askConsent(target, info) {
  return queuedDlg((f, resolve, close) => {
    const { h } = H();
    f.append(
      h('h2', {}, t('Veri gönderme izni')),
      h('p', {}, t('"{target}" makinenizin dışına veri göndermek istiyor.', { target: target.label })),
      kv(h, [
        [t('Amaç'), target.purpose || '—'],
        [t('İzinli adresler'), target.origins.join('  ')],
        ...(info.size != null ? [[t('İlk gönderim'), `${info.method} ${info.origin} · ${fmtSize(info.size)}`]] : []),
        ...(target.scope === 'project' ? [[t('Kapsam'), t('Yalnız bu proje: {scope}', { scope: info.scope || '—' })]] : []),
      ]),
      h('p', { class: 'muted' }, t('Bu izin varsayılan olarak kapalıdır. İzin verseniz de her gönderimden önce neyin gideceği gösterilir ve onayınız istenir. İzni Gizlilik sekmesinden (GIZLILIK komutu) istediğiniz an geri alabilirsiniz.')),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', autofocus: true, onclick: () => { resolve(false); close(); } }, t('İzin verilmesin')),
        h('button', { class: 'btn primary', type: 'button', onclick: () => { resolve(true); close(); } }, t('İzin ver'))));
  }).then((v) => v === true);
}

/** Gönderim önizlemesi: her gönderimde hedef, adres, boyut, SHA-256 ve içeriğin başı gösterilir */
export function previewSend(info) {
  return queuedDlg((f, resolve, close) => {
    const { h } = H();
    const txt = previewText(info.bytes, 4000);
    f.append(
      h('h2', {}, t('Gönderim önizlemesi')),
      kv(h, [
        [t('Hedef'), info.target.label],
        [t('Adres'), `${info.method} ${info.url}`],
        [t('Boyut'), fmtSize(info.size)],
        ['SHA-256', info.sha256],
        ...(info.summary ? [[t('Açıklama'), info.summary]] : []),
        ...previewHeaders(info).map((x) => [t('Başlık: {name}', { name: x.name }), x.value ?? t('(uygulamanın anahtarı; gösterilmez)')]),
        ...(isLoopbackUrl(info.url) ? [[t('Not'), t('Adres bu bilgisayar (yerel sunucu); veri makineden çıkmaz.')]] : []),
      ]),
      txt ? h('pre', { style: 'max-height:260px;overflow:auto;font-size:11px;white-space:pre-wrap;word-break:break-all;border:1px solid var(--line);padding:6px;margin:6px 0' }, txt)
        : h('p', { class: 'muted' }, Object.keys(info.headers || {}).length ? t('Gövde yok: yalnız adres ve yukarıdaki başlıklar gönderilir.') : t('Gövde yok: yalnız adres gönderilir.')),
      h('p', { class: 'muted' }, t('Gönderim yerel denetim kaydına yazılır (zaman, hedef, boyut, özet; içerik saklanmaz).')),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', autofocus: true, onclick: () => { resolve(false); close(); } }, t('Vazgeç')),
        h('button', { class: 'btn primary', type: 'button', onclick: () => { resolve(true); close(); } }, t('Gönder'))));
  }).then((v) => v === true);
}

// ---------------------------------------------------------------- kapı örneği
export const audit = createAuditLog({ storage: HAS_DOM ? jsonStore(KEY_AUDIT) : null });
export const consent = createConsentStore(HAS_DOM ? jsonStore(KEY_CONSENT) : null);
export const gate = createEgressGate({
  consent, audit, transport,
  ui: { askConsent, preview: previewSend },
  env: desktop() ? 'desktop' : 'web',
  selfOrigin: HAS_DOM ? location.origin : null,
});
setEgressGate(gate);

function syncAllow() { if (desktop()) allowSync.schedule(); }
gate.onChange(() => { syncAllow(); repaint(); });
audit.onChange(() => repaint());

// ---------------------------------------------------------------- Gizlilik görünümü (sekme + diyalog)
const RESULT_LABEL = () => ({ sent: t('Gönderildi'), denied: t('Rıza yok'), cancelled: t('İptal'), blocked: t('Engellendi'), error: t('Hata') });

function downloadCsv() {
  const csv = audit.toCsv();
  const name = `voltcad-cikis-kaydi-${new Date().toISOString().slice(0, 10)}.csv`;
  const D = HAS_DOM && window.desktop;
  if (D?.saveFile) { D.saveFile({ defaultName: name, data: csv, filters: [{ name: 'CSV', extensions: ['csv'] }] }).catch((err) => toast(err.message, true)); return; }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

function privacyView() {
  const { h } = H();
  const targets = gate.targets();
  const granted = consent.list();
  const cell = 'border-bottom:1px solid var(--line);padding:2px 6px 2px 0;vertical-align:top';
  const stateOf = (tg) => {
    if (tg.consent === 'none') return t('Rıza gerekmez (yalnız bu bilgisayar)');
    const g = granted.filter((c) => c.id === tg.id);
    if (!g.length) return tc('ayar', 'Kapalı');
    return g.map((c) => (!recCovers(c, tg.origins) ? t('Adresler değişti: bir sonraki gönderimde yeniden sorulur')
      : c.scope ? t('Açık: {scope}', { scope: c.scope }) : t('Açık'))).join(', ');
  };
  const tRows = targets.map((tg) => h('tr', {},
    h('td', { style: cell }, h('b', {}, tg.label), h('div', { class: 'muted' }, tg.purpose || '')),
    h('td', { style: cell + ';word-break:break-all' }, tg.origins.join(' ')),
    h('td', { style: cell }, stateOf(tg)),
    h('td', { style: cell }, consent.list().some((c) => c.id === tg.id)
      ? h('button', { class: 'btn small', type: 'button', onclick: () => { consent.revoke(tg.id); toast(t('"{target}" izni geri alındı', { target: tg.label })); } }, t('İzni geri al')) : '')));
  // kayıtlı olmayan ama rızası duran hedefler (ör. kaldırılmış eklenti)
  const orphan = granted.filter((c) => !targets.some((tg) => tg.id === c.id));
  for (const c of orphan) tRows.push(h('tr', {}, h('td', { style: cell }, c.id), h('td', { style: cell }, '—'), h('td', { style: cell }, t('Açık')),
    h('td', { style: cell }, h('button', { class: 'btn small', type: 'button', onclick: () => consent.revoke(c.id) }, t('İzni geri al')))));

  const entries = audit.list().slice(-200).reverse();
  const RL = RESULT_LABEL();
  const ret = h('input', { type: 'number', min: String(MIN_RETENTION_DAYS), max: String(MAX_RETENTION_DAYS), step: '1', style: 'width:6em' });
  ret.value = String(audit.retentionDays());
  ret.addEventListener('change', () => { const d = audit.setRetentionDays(ret.value); ret.value = String(d); toast(t('Denetim kaydı saklama süresi: {n} gün', { n: d })); });
  const clearBtn = h('button', { class: 'btn small', type: 'button', onclick: async () => {
    const ok = H().confirm ? await H().confirm(t('Denetim kaydını sil'), t('Bütün çıkış denetim kaydı bu cihazdan silinecek. Bu işlem geri alınamaz.'), t('Sil')) : false;
    if (ok) { audit.clear(); toast(t('Denetim kaydı silindi')); }
  } }, t('Denetim kaydını sil'));

  return h('div', {},
    h('p', {}, t('Çizimleriniz ve proje verileriniz bu bilgisayarda kalır. Bir özellik veri göndermek isterse önce izniniz sorulur ve her gönderimden önce önizleme gösterilir. Telemetri ve hata raporu gönderilmez.')),
    h('div', { class: 'section-title' }, t('Çıkış hedefleri')),
    targets.length || orphan.length
      ? h('div', { style: 'max-height:260px;overflow:auto' }, h('table', { style: 'border-collapse:collapse;font-size:12px;width:100%' },
        h('thead', {}, h('tr', {}, ...[t('Hedef'), t('Adresler'), t('İzin'), ''].map((c) => h('th', { style: 'text-align:left;' + cell }, c)))), h('tbody', {}, ...tRows)))
      : h('p', { class: 'muted' }, t('Veri gönderebilecek kayıtlı bir özellik yok.')),
    granted.length ? h('div', { class: 'row' }, h('button', { class: 'btn small', type: 'button', onclick: () => { consent.revokeAll(); toast(t('Bütün izinler geri alındı')); } }, t('Bütün izinleri geri al'))) : null,
    h('div', { class: 'section-title' }, t('Denetim kaydı')),
    h('div', { class: 'row', style: 'flex-wrap:wrap;align-items:center;gap:6px' },
      h('label', {}, t('Saklama süresi (gün)'), ret), clearBtn,
      h('button', { class: 'btn small', type: 'button', onclick: downloadCsv }, t('CSV olarak dışa aktar'))),
    h('p', { class: 'muted' }, tn('{n} kayıt · içerik saklanmaz, yalnız zaman, hedef, köken, boyut ve SHA-256 özeti', '{n} kayıt · içerik saklanmaz, yalnız zaman, hedef, köken, boyut ve SHA-256 özeti', audit.list().length)),
    entries.length
      ? h('div', { style: 'max-height:300px;overflow:auto' }, h('table', { style: 'border-collapse:collapse;font-size:11px;width:100%' },
        h('thead', {}, h('tr', {}, ...[t('Zaman'), t('Hedef'), t('Köken'), t('Boyut'), 'SHA-256', t('Sonuç')].map((c) => h('th', { style: 'text-align:left;' + cell }, c)))),
        h('tbody', {}, ...entries.map((e) => h('tr', {},
          h('td', { style: cell + ';white-space:nowrap' }, fmtTime(e.at)), h('td', { style: cell }, e.target), h('td', { style: cell + ';word-break:break-all' }, e.origin),
          h('td', { style: cell + ';white-space:nowrap' }, fmtSize(e.size)), h('td', { style: cell, title: e.sha256 }, e.sha256 ? e.sha256.slice(0, 12) + '…' : '—'),
          h('td', { style: cell }, (RL[e.result] || e.result) + (e.status != null ? ` (${e.status})` : '')))))))
      : h('p', { class: 'muted' }, t('Kayıt yok.')));
}

let tabEl = null;
function repaint() {
  if (!HAS_DOM || !tabEl || !H()) return;
  if (tabEl.classList.contains('hidden')) return;
  try { tabEl.replaceChildren(privacyView()); } catch (err) { console.warn('Gizlilik sekmesi', err); }
}

export function openPrivacyDialog() {
  if (!H()?.openDlg) return null;
  return H().openDlg((f, resolve, close) => {
    const { h } = H();
    const body = h('div', {}, privacyView());
    let off1 = null, off2 = null;
    const upd = () => { if (!body.isConnected) { off1?.(); off2?.(); return; } body.replaceChildren(privacyView()); };
    off1 = audit.onChange(upd); off2 = gate.onChange(upd);
    const done = () => { off1(); off2(); resolve(null); close(); };
    f.append(h('h2', {}, t('Gizlilik ve veri çıkışı')), body, h('div', { class: 'actions' }, h('button', { class: 'btn primary', type: 'button', autofocus: true, onclick: done }, t('Kapat'))));
  });
}

/**
 * Azaltma seçenekleri denetimleri (sonraki birimlerin dışa aktarma / gönderim diyalogları için ortak).
 * Dönüş {el, values() → redactDrawing / redactGltf seçenekleri}. init: {stripLayerNames, stripText, stripMeta, toOrigin, selectionOnly}
 */
export function redactionControls(h, init = {}) {
  const items = [
    ['stripLayerNames', t('Katman ve blok adlarını kaldır')],
    ['stripText', t('Metinleri kaldır')],
    ['stripMeta', t('Üst veriyi ve yazar adlarını kaldır')],
    ['toOrigin', t('Koordinatları orijine taşı')],
    ['selectionOnly', t('Yalnız seçili nesneler')],
  ];
  const boxes = new Map();
  const el = h('div', {}, ...items.map(([k, label]) => {
    const cb = h('input', { type: 'checkbox' });
    cb.checked = init[k] !== undefined ? !!init[k] : k !== 'selectionOnly';
    boxes.set(k, cb);
    return h('label', { style: 'display:flex;gap:6px' }, cb, label);
  }));
  return { el, values: () => Object.fromEntries([...boxes].map(([k, cb]) => [k, cb.checked])) };
}

// ---------------------------------------------------------------- kayıtlar
registerCommand(['GIZLILIK', 'GİZLİLİK', 'PRIVACY', 'EGRESS'], 'privacy');
registerAction('privacy', () => { openPrivacyDialog(); });
registerMenuItem({ label: t('Gizlilik ve veri çıkışı…'), kbd: 'GIZLILIK', run: () => openPrivacyDialog() });
registerTab({ key: 'privacy', label: t('Gizlilik'), render: (el) => { tabEl = el; el.replaceChildren(privacyView()); } });

// ---------------------------------------------------------------- ?file= başka kökenden çizim (K-P2: aynı köken ya da onay)
// Bu modül main.js gövdesinden ÖNCE değerlendirilir (import.meta.glob eager). Başka kökenli ?file= burada adres çubuğundan
// kaldırılır; main.js onu hiç görmez ve kendiliğinden indirmez. Kullanıcıya sorulur; onaylarsa buradan indirilip açılır.
let pendingFile = null;
if (HAS_DOM) {
  try {
    const d = fileParamDecision(location.search, location.origin);
    if (d.action === 'ask') {
      pendingFile = d;
      const sp = new URLSearchParams(location.search);
      sp.delete('file');
      const qs = sp.toString();
      history.replaceState(history.state, '', location.pathname + (qs ? '?' + qs : '') + location.hash);
    }
  } catch { /* geçersiz adres / history yok */ }
}

async function askRemoteFile(d) {
  const entry = { target: 'url-file', origin: d.origin, method: 'GET', size: 0 };
  const ok = H()?.confirm ? await H().confirm(t('Başka siteden çizim aç'),
    t('Adres çubuğundaki bağlantı {origin} sitesinden bir çizim açmak istiyor. İzin verirseniz bu siteye istek gönderilir (IP adresiniz görünür); çiziminiz gönderilmez. Açılsın mı?', { origin: d.origin }), t('Aç')) : false;
  if (!ok) { audit.append({ ...entry, result: 'denied', reason: 'consent' }); return; }
  if (!desktop() && !cspAllows(d.url, { selfOrigin: location.origin })) {
    audit.append({ ...entry, result: 'blocked', reason: 'csp' });
    toast(t('{origin} kökeni web sürümünün güvenlik ilkesinde (CSP) yok. Dosyayı indirip açın.', { origin: d.origin }), true);
    return;
  }
  let status = null;
  try {
    const r = await fetch(d.url, { credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store', mode: 'cors' });
    status = r.status;
    audit.append({ ...entry, result: 'sent', status });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const buf = await r.arrayBuffer();
    const name = decodeURIComponent(new URL(d.url).pathname.split('/').pop() || 'cizim.dxf');
    await window.voltcad?.openBuffer?.(name, buf);
  } catch (err) {
    if (status == null) audit.append({ ...entry, result: 'error', reason: String(err?.message || err).slice(0, 200) });
    toast(t('Uzak dosya açılamadı: {msg}', { msg: err?.message || String(err) }), true);
  }
}

registerInit(() => {
  if (!HAS_DOM) return;
  const D = desktop();
  if (D) {
    syncAllow();
    // ana süreç süzgecinin kestiği istekler denetim kaydına düşer
    try { D.on?.('egress', 'blocked', (d) => audit.append({ target: 'webRequest', origin: d?.origin || '', method: '', size: 0, result: 'blocked', reason: 'webRequest', at: d?.at })); } catch { /* eski kabuk */ }
  }
  if (pendingFile) { const d = pendingFile; pendingFile = null; setTimeout(() => { askRemoteFile(d); }, 300); }
});
