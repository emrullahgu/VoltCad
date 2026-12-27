// Yapay zekâ ajanı sağlayıcıları — arayüz ve uygulama kurulumu. Ayrıntı: docs/features/agent-providers.md
// Saf mantık: src/agent/providers/* · Masaüstü: electron/ipc/agent.cjs · Kapı: src/privacy/egress.js, src/ext/privacy.js
//
// Komut (adlar çevrilmez):
//   AJANSAGLAYICI (AJANSAĞLAYICI, AIPROVIDER, LLMPROVIDER)   sağlayıcı ekle / düzenle, anahtar gir, modelleri listele, dene
//
// Bu modül uygulama geneli sağlayıcı yöneticisini kurar (setAgentProviders). Yapılandırmalar bu cihazda (localStorage)
// anahtarSIZ saklanır. Anahtar yalnız oturum boyunca bellekte durur: masaüstünde ana süreçte (oluşturucu tutmaz), web'de
// sayfa belleğinde. Kalıcı güvenli kasa 4C biriminde (agent-keys-privacy) gelir.
import { registerCommand, registerAction, registerMenuItem, registerEgressTarget, egressSend, getEgressGate, getHost, setAgentProviders, onActiveDoc } from '../ext-api.js';
import { t, tc } from '../i18n.js';
import { createEgressGate } from '../privacy/egress.js';
import { consent, audit, askConsent, previewSend } from './privacy.js';
import {
  createProviderManager, createMemoryKeyStore, createDesktopKeyStore, createGateTransport, createDesktopTransport, createDesktopWire,
  DEFAULT_BASE_URLS, isCloudConfig, createProjectScope,
} from '../agent/providers/index.js';

const HAS_DOM = typeof window !== 'undefined' && typeof document !== 'undefined';
const KEY_CFG = 'voltcad.agent.providers';
const H = () => getHost();
const toast = (m, err = false) => H()?.toast?.(m, err);
const desktop = () => (HAS_DOM && window.desktop && typeof window.desktop.call === 'function' && typeof window.desktop.on === 'function' ? window.desktop : null);

function jsonStore(key) {
  return {
    get() { try { return JSON.parse(localStorage.getItem(key) || 'null'); } catch { return null; } },
    set(v) { try { localStorage.setItem(key, JSON.stringify(v)); } catch { /* depolama kapalı */ } },
  };
}

function setup() {
  const D = desktop();
  let keys, bind;
  if (D) {
    const call = (...a) => D.call(...a);
    keys = createDesktopKeyStore({ call });
    bind = createDesktopTransport({
      keys,
      // tek kapı (ilk istekte kurulur): aynı rıza deposu, denetim kaydı ve diyaloglar (src/ext/privacy.js); tel ana süreçte
      makeGate: (transport) => createEgressGate({ consent, audit, transport, ui: { askConsent, preview: previewSend }, env: 'desktop' }),
      wire: createDesktopWire({ call, on: (...a) => D.on(...a) }),
      // rıza yeni verildiyse ana süreç izin listesi istekten önce güncellenir
      syncAllow: () => { const g = getEgressGate(); return g ? call('egress', 'setAllow', { patterns: g.allowPatterns() }) : undefined; },
    });
  } else {
    keys = createMemoryKeyStore();
    bind = createGateTransport({ egressSend, keys });
  }
  return createProviderManager({
    register: registerEgressTarget, bind, keys, browser: !D,
    storage: HAS_DOM ? jsonStore(KEY_CFG) : null,
    // rıza kapsamı: kayıtlı çizimde tam dosya yolu, kaydedilmemiş çizimde oturuma ve çizime özgü kimlik
    getScope: createProjectScope({
      getApp: () => H()?.app || null,
      onLoad: (cb) => { const h = H(); if (typeof (h?.modelDoc || h?.app?.doc)?.on !== 'function') return false; onActiveDoc((k) => { if (k === 'load') cb(); }, h.modelDoc ? h : { modelDoc: h.app.doc }); return true; },
    }),
  });
}

export const manager = setup();
setAgentProviders(manager);

// ---------------------------------------------------------------- arayüz
const KIND_NAME = () => ({ anthropic: 'Anthropic Claude', openai: t('OpenAI uyumlu'), ollama: t('Ollama (yerel)') });
const keyState = (id) => { const k = manager.keys; const v = k?.hasCached ? k.hasCached(id) : k?.has?.(id); return v === true; };

function row(h, label, el) { return h('label', { style: 'display:grid;grid-template-columns:11em 1fr;gap:6px;align-items:center;margin:3px 0' }, h('span', {}, label), el); }

/** Düzenleme formu. cfg: mevcut yapılandırma ya da {kind} */
function editProvider(cfg) {
  if (!H()?.openDlg) return null;
  return H().openDlg((f, resolve, close) => {
    const { h } = H();
    const kind = cfg.kind;
    const isNew = !cfg.id || !manager.get(cfg.id);
    const label = h('input', { type: 'text', value: cfg.label || KIND_NAME()[kind] || kind });
    const base = h('input', { type: 'url', value: cfg.baseUrl || DEFAULT_BASE_URLS[kind] || '', spellcheck: 'false' });
    const authSel = h('select', {}, ...(kind === 'ollama' ? [['none', t('Yok')], ['bearer', 'Bearer']] : [['bearer', 'Bearer'], ['api-key', t('api-key başlığı (Azure)')], ['none', t('Yok (yerel sunucu)')]])
      .map(([v, l]) => h('option', { value: v }, l)));
    if (cfg.auth) authSel.value = cfg.auth;
    const apiVer = h('input', { type: 'text', value: cfg.apiVersion || '', placeholder: t('isteğe bağlı') });
    const key = h('input', { type: 'password', autocomplete: 'off', placeholder: t('Değiştirmek için girin (yalnız bu oturum boyunca bellekte tutulur)') });
    const modelSel = h('select', {}, h('option', { value: '' }, t('— model seçin —')));
    const modelTxt = h('input', { type: 'text', value: cfg.model || '', placeholder: t('ya da model kimliğini yazın'), spellcheck: 'false' });
    if (cfg.model) modelSel.append(h('option', { value: cfg.model, selected: true }, cfg.model));
    modelSel.addEventListener('change', () => { if (modelSel.value) modelTxt.value = modelSel.value; });
    const msg = h('p', { class: 'muted', style: 'min-height:1.4em' }, '');
    const say = (s, err = false) => { msg.textContent = s; msg.style.color = err ? 'var(--danger, #c33)' : ''; };

    const collect = () => ({
      ...(cfg.id ? { id: cfg.id } : {}), kind, label: label.value.trim(), baseUrl: base.value.trim(), model: modelTxt.value.trim(),
      ...(kind !== 'anthropic' ? { auth: authSel.value } : {}), ...(kind === 'openai' && apiVer.value.trim() ? { apiVersion: apiVer.value.trim() } : {}),
    });
    const ensureId = (c) => {
      if (c.id) return c;
      const used = new Set(manager.list().map((x) => x.id));
      let id = kind, i = 2;
      while (used.has(id)) id = `${kind}-${i++}`;
      return { ...c, id };
    };
    // değişiklikleri uygula (anahtar dahil); model listesi / deneme için önce kaydedilir
    const commit = async () => {
      const c = manager.upsert(ensureId(collect()));
      cfg = c;
      if (key.value.trim()) { await manager.setKey(c.id, key.value.trim()); key.value = ''; }
      return c;
    };
    const fetchModels = async () => {
      try {
        const c = await commit();
        say(t('Modeller getiriliyor…'));
        const list = await manager.listModels(c.id);
        modelSel.replaceChildren(h('option', { value: '' }, t('— model seçin —')), ...list.map((m) => h('option', { value: m.id }, m.label === m.id ? m.id : `${m.label} (${m.id})`)));
        if (modelTxt.value && list.some((m) => m.id === modelTxt.value)) modelSel.value = modelTxt.value;
        say(t('{n} model bulundu', { n: list.length }));
      } catch (err) { say(err?.message || String(err), true); }
    };
    const testIt = async () => {
      try {
        const c = await commit();
        if (!c.model) { say(t('Önce bir model seçin'), true); return; }
        say(t('Deneniyor…'));
        const p = manager.provider(c.id);
        const r = await p.complete({ system: '', messages: [{ role: 'user', content: t('Bağlantı denemesi. Yalnız "tamam" yaz.') }], tools: [], maxTokens: 64 });
        const text = r.content.filter((b) => b.type === 'text').map((b) => b.text).join('').trim();
        say(t('Bağlantı çalışıyor: {text} · {in}/{out} token', { text: text.slice(0, 80) || '—', in: r.usage?.input_tokens ?? 0, out: r.usage?.output_tokens ?? 0 }));
      } catch (err) { say(err?.message || String(err), true); }
    };

    const cloudNote = isCloudConfig({ kind, baseUrl: base.value || DEFAULT_BASE_URLS[kind] })
      ? t('Bulut sağlayıcı: ilk istekte veri gönderme izni sorulur (bu proje için) ve her istekten önce gönderilecek içerik gösterilir. İzni Gizlilik sekmesinden geri alabilirsiniz.')
      : t('Yerel sunucu: veri bu bilgisayardan çıkmaz, izin sorulmaz.');
    f.append(
      h('h2', {}, isNew ? t('Sağlayıcı ekle: {kind}', { kind: KIND_NAME()[kind] || kind }) : t('Sağlayıcıyı düzenle')),
      row(h, t('Ad'), label),
      row(h, t('Adres'), base),
      ...(kind !== 'anthropic' ? [row(h, t('Kimlik doğrulama'), authSel)] : []),
      ...(kind === 'openai' ? [row(h, t('API sürümü (Azure)'), apiVer)] : []),
      row(h, t('API anahtarı'), key),
      h('p', { class: 'muted' }, keyState(cfg.id) ? t('Bu oturum için anahtar girilmiş.') : t('Anahtar girilmemiş. Anahtarınız diske yazılmaz; uygulama kapanınca silinir.')),
      row(h, t('Model'), modelSel), row(h, '', modelTxt),
      h('div', { class: 'row', style: 'gap:6px' },
        h('button', { class: 'btn small', type: 'button', onclick: fetchModels }, t('Modelleri getir')),
        h('button', { class: 'btn small', type: 'button', onclick: testIt }, t('Bağlantıyı dene'))),
      msg,
      h('p', { class: 'muted' }, cloudNote),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('Vazgeç')),
        h('button', { class: 'btn primary', type: 'button', onclick: async () => {
          try { const c = await commit(); resolve(c); close(); } catch (err) { say(err?.message || String(err), true); }
        } }, t('Kaydet'))));
  });
}

function listView(h, repaint) {
  const cell = 'border-bottom:1px solid var(--line);padding:2px 6px 2px 0;vertical-align:top';
  const gate = getEgressGate();
  const scope = manager.scope;
  const rows = manager.list().map((c) => {
    const tg = manager.target(c.id);
    const consentTxt = !c.cloud ? t('Gerekmez (yerel)') : gate?.hasConsent?.(tg.id, scope) ? t('Açık (bu proje)') : tc('ayar', 'Kapalı');
    return h('tr', {},
      h('td', { style: cell }, h('b', {}, c.label), c.id === manager.active ? h('div', { class: 'muted' }, t('etkin')) : null),
      h('td', { style: cell + ';word-break:break-all' }, c.baseUrl),
      h('td', { style: cell }, c.model || '—'),
      h('td', { style: cell }, c.auth === 'none' ? '—' : keyState(c.id) ? t('Girildi') : t('Yok')),
      h('td', { style: cell }, consentTxt),
      h('td', { style: cell + ';white-space:nowrap' },
        h('button', { class: 'btn small', type: 'button', onclick: async () => { await editProvider(manager.get(c.id)); repaint(); } }, t('Düzenle')),
        c.id !== manager.active ? h('button', { class: 'btn small', type: 'button', onclick: () => { manager.setActive(c.id); repaint(); } }, t('Etkin yap')) : null,
        h('button', { class: 'btn small', type: 'button', onclick: () => { manager.remove(c.id); repaint(); } }, t('Sil'))));
  });
  return h('div', {},
    h('p', {}, t('Ajanın kullanacağı yapay zekâ sağlayıcısı. Kendi API anahtarınızı kullanırsınız. Bulut sağlayıcılar varsayılan olarak kapalıdır: ilk istekte bu proje için izin sorulur ve her istekten önce gönderilecek içerik gösterilir. Yerel Ollama ve bu bilgisayardaki sunucular izin gerektirmez.')),
    rows.length
      ? h('table', { style: 'border-collapse:collapse;font-size:12px;width:100%' },
        h('thead', {}, h('tr', {}, ...[t('Sağlayıcı'), t('Adres'), t('Model'), tc('kayıt', 'Anahtar'), t('İzin'), ''].map((x) => h('th', { style: 'text-align:left;' + cell }, x)))),
        h('tbody', {}, ...rows))
      : h('p', { class: 'muted' }, t('Henüz sağlayıcı yok.')),
    h('div', { class: 'row', style: 'gap:6px;flex-wrap:wrap;margin-top:6px' },
      ...['anthropic', 'openai', 'ollama'].map((k) => h('button', { class: 'btn small', type: 'button', onclick: async () => { await editProvider({ kind: k }); repaint(); } }, t('+ {kind}', { kind: KIND_NAME()[k] })))),
    h('p', { class: 'muted' }, t('Model listesi sağlayıcıdan alınır; model adları uygulamaya gömülü değildir.')));
}

export function openProvidersDialog() {
  if (!H()?.openDlg) return null;
  return H().openDlg((f, resolve, close) => {
    const { h } = H();
    const body = h('div', {});
    const repaint = () => { body.replaceChildren(listView(h, repaint)); };
    repaint();
    f.append(h('h2', {}, t('Yapay zekâ sağlayıcıları')), body,
      h('div', { class: 'actions' }, h('button', { class: 'btn primary', type: 'button', autofocus: true, onclick: () => { resolve(null); close(); } }, t('Kapat'))));
  });
}

registerCommand(['AJANSAGLAYICI', 'AJANSAĞLAYICI', 'AIPROVIDER', 'LLMPROVIDER'], 'agentProviders');
registerAction('agentProviders', () => { openProvidersDialog(); });
registerMenuItem({ label: t('Yapay zekâ sağlayıcıları…'), kbd: 'AJANSAGLAYICI', run: () => openProvidersDialog() });
