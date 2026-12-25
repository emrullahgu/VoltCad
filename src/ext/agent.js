// Yapay zekâ ajanı paneli: sohbet, akış, öneri kartı (fark + vurgu + Uygula / Reddet / Geri al), maliyet sayacı.
// Ayrıntı: docs/features/agent.md · Saf mantık: src/ui/agent-panel.js (oturum, durum makinesi, sayaç),
// src/ui/agent-proposal.js (fark ve vurgu modeli) · Çekirdek: src/agent/{loop,proposals,context,prompt-tr}.js
//
// Komut (adlar çevrilmez):
//   AJAN (AI, ASISTAN, ASİSTAN)   sağ paneldeki "Ajan" sekmesini açar
//
// Gizlilik (KVKK): sağlayıcı YALNIZ agentPrivacy().provider(id) ile alınır (agent-keys-privacy): istem, geçmiş ve
// araç sonuçları gönderilmeden önce gizlenir; bulut sağlayıcıda rıza (KVKK aydınlatma metni) ve her gönderimde
// gidecek gövdenin önizlemesi gösterilir; gönderim yerel denetim kaydına yazılır. Ham sağlayıcı
// (agentProviders().provider) burada KULLANILMAZ. Bu modül kendisi ağa çıkmaz.
//
// Öneriler çizimi ancak kullanıcı "Uygula"ya basınca, tek geri alma adımı olarak değiştirir (günlükte cmd='AGENT').
import {
  registerCommand, registerAction, registerMenuItem, registerTab, registerInit, registerCommitHook, getHost,
  agentToolRegistry, agentPrivacy, agentProviders, registry, setSysvar, getSysvar, onActiveDoc,
} from '../ext-api.js';
import { t, tn, getLang, langInfo, fmtNum, numLocale } from '../i18n.js';
import { sayi } from '../karar.js';
import { createProposalStore } from '../agent/proposals.js';
import { summarizeDrawing, makeDocView } from '../agent/context.js';
import { buildSystemPrompt, buildContextText } from '../agent/prompt-tr.js';
import { makeVarAdapter } from '../ops.js';
import { tess, newTessPass, primsBBox, I } from '../geometry.js';
import { createAgentSession, createCostMeter, normalizePricing, normCurrency, isBusy } from '../ui/agent-panel.js';
import { proposalCard, proposalDiff, previewEntities, unionBounds, formatValue } from '../ui/agent-proposal.js';
import { forView } from '../infline.js'; // XLINE / RAY

const HAS_DOM = typeof window !== 'undefined' && typeof document !== 'undefined';
const KEY = 'voltcad.agent.ui';
const H = () => getHost();
const toast = (m, err = false) => H()?.toast?.(m, err);

// ---------------------------------------------------------------- ayarlar (bu cihazda; ücret tablosu kullanıcınındır)
/**
 * K-A10 (bütçe zorunlu mu, ücret tablosunun kaynağı) kullanıcı kararı bekliyor: ücret tablosu koda gömülmez, kullanıcı
 * kendi sağlayıcı fiyatlarını girer. İstek başına token bütçesi agent-core örneğindeki değerle açık gelir; oturum
 * sınırları varsayılan kapalıdır.
 */
export const DEFAULT_SETTINGS = Object.freeze({
  pricing: [], maxRunTokens: 200000, maxSessionTokens: 0, maxTurns: 8, maxCost: { amount: 0, currency: 'USD' }, readOnly: false,
});
let memSettings = structuredClone(DEFAULT_SETTINGS);
export function uiSettings() {
  let s = memSettings;
  if (HAS_DOM) { try { s = JSON.parse(localStorage.getItem(KEY) || 'null') || {}; } catch { s = {}; } }
  const out = { ...structuredClone(DEFAULT_SETTINGS), ...s };
  out.pricing = normalizePricing(out.pricing).items;
  for (const k of ['maxRunTokens', 'maxSessionTokens', 'maxTurns']) out[k] = Math.max(0, Math.floor(Number(out[k]) || 0));
  if (!out.maxTurns) out.maxTurns = DEFAULT_SETTINGS.maxTurns;
  out.maxCost = { amount: Math.max(0, Number(out.maxCost?.amount) || 0), currency: normCurrency(out.maxCost?.currency) || 'USD' };
  out.readOnly = !!out.readOnly;
  return out;
}
export function saveUiSettings(s) {
  const v = { ...uiSettings(), ...s };
  memSettings = v;
  if (HAS_DOM) { try { localStorage.setItem(KEY, JSON.stringify(v)); } catch { /* depolama kapalı */ } }
  meter.setPricing(uiSettings().pricing);
  return v;
}

// ---------------------------------------------------------------- oturum
export const proposals = createProposalStore();
const meter = createCostMeter({ pricing: uiSettings().pricing });
const getDoc = () => H()?.doc ?? null;
const varsOf = (doc) => makeVarAdapter(doc, registry.sysvars, setSysvar);
function selectionUids(doc) {
  const sel = H()?.editor?.sel;
  if (!sel || !doc?.items) return [];
  const out = [];
  for (const id of sel) { const u = doc.items.get(id)?.e?.uid; if (u) out.push(u); }
  return out;
}
const replyLanguage = () => { const c = getLang(); return c === 'tr' ? 'Türkçe' : (langInfo(c).english || langInfo(c).name || 'English'); };
const toolFilter = () => (uiSettings().readOnly ? { kinds: ['read'] } : {});
/**
 * İnceleme modu (src/ext/review.js, VCREVIEW=1): çizim salt okunurdur ve veri dışarı gönderilmez. AJAN komutu
 * REVIEW_DENY ile kapalıdır; sekme ise açık kalabildiği için gönderim / Uygula / Geri al burada da reddedilir.
 * review.js içe aktarılmaz (yan etkili modül); durum VCREVIEW değişkeninden okunur.
 */
export function reviewBlock() {
  return Number(getSysvar('VCREVIEW', 0)) === 1 ? t('İnceleme modunda ajan kullanılamaz: çizim salt okunur ve veri dışarı gönderilmez (çıkmak için INCELE)') : '';
}

/**
 * Oturumun sağlayıcısı: GİZLEYEN + KVKK önizlemeli sağlayıcı (agentPrivacy().provider). agent-keys-privacy kurulmamışsa
 * null döner (ham sağlayıcıya düşülmez; böylece gizleme / rıza atlanamaz).
 */
export function sessionProvider() {
  const ap = agentPrivacy();
  if (!ap || typeof ap.provider !== 'function') return null;
  const id = agentProviders()?.active || undefined;
  try { return ap.provider(id) || null; } catch (err) { console.warn('Ajan sağlayıcısı', err); return null; }
}
function providerInfo() {
  const m = agentProviders();
  const id = m?.active || '';
  return { provider: id, model: m?.get?.(id)?.model || '' };
}

export const session = createAgentSession({
  getProvider: sessionProvider,
  providerInfo,
  tools: agentToolRegistry,
  proposals,
  meter,
  getDoc,
  system: () => buildSystemPrompt({ tools: agentToolRegistry.list(toolFilter()), replyLanguage: replyLanguage() }),
  context: (doc) => buildContextText(summarizeDrawing(doc, { selection: selectionUids(doc) })),
  toolFilter,
  makeView: (doc) => makeDocView(doc, { vars: varsOf(doc), selection: () => selectionUids(doc) }),
  getVars: varsOf,
  getCurrentLayer: () => H()?.editor?.currentLayer,
  maxTurns: () => uiSettings().maxTurns,
  budget: () => { const n = uiSettings().maxRunTokens; return n > 0 ? { maxTokens: n } : undefined; },
  limits: () => { const s = uiSettings(); return { maxSessionTokens: s.maxSessionTokens, maxCost: s.maxCost }; },
  blocked: reviewBlock,
});

// ---------------------------------------------------------------- vurgu kaplaması
let focusId = null;         // vurgulanan öneri
let overlayOn = true;
let cache = null;           // {id, doc, rev, prims: {added, modified, before, deleted}, bounds}
let docRev = 0;             // belge her değiştiğinde (commit / geri al / yinele / yükleme) artar: fark ve kaplama önbelleği anahtarı
const COLORS = { added: '#2fbf71', modified: '#ff9f1c', before: '#ff9f1c', deleted: '#e5484d' };

function tessAll(doc, ents) {
  const out = [], pass = newTessPass();
  for (const e of ents) {
    const prims = [];
    try { tess(e, { m: I, layer: null, color: null, blocks: doc.blocks, depth: 0, styles: doc.textStyles, pass }, prims); } catch { /* çizilemeyen nesne */ }
    for (const p of prims) out.push(p);
  }
  return out;
}
function focusProposal() {
  const p = focusId ? proposals.get(focusId) : null;
  if (p && (p.status === 'pending' || p.status === 'applied')) return p;
  const pend = session.pending();
  return pend.length ? pend[pend.length - 1] : null;
}
function overlayData() {
  const p = focusProposal();
  const doc = getDoc();
  if (!p || !doc || p.status !== 'pending') { cache = null; return null; }
  if (cache && cache.id === p.id && cache.doc === doc && cache.rev === docRev) return cache;
  const pv = previewEntities(p, doc);
  const prims = {
    added: tessAll(doc, pv.added), modified: tessAll(doc, pv.modified.map((m) => m.after)),
    before: tessAll(doc, pv.modified.map((m) => m.before)), deleted: tessAll(doc, pv.deleted),
  };
  const bounds = unionBounds([primsBBox(prims.added), primsBBox(prims.modified), primsBBox(prims.before), primsBBox(prims.deleted)]);
  cache = { id: p.id, doc, rev: docRev, prims, bounds };
  return cache;
}
function strokePrims(ctx, r, prims) {
  const path = new Path2D();
  for (const p of forView(prims, r)) {
    const rings = p.t === 'pl' ? [p.pts] : p.t === 'fill' ? p.rings : [];
    for (const g of rings) {
      if (!g || g.length < 2) continue;
      const [a, b] = r.toScreen(g[0], g[1]); path.moveTo(a, b);
      for (let i = 2; i < g.length; i += 2) { const [x, y] = r.toScreen(g[i], g[i + 1]); path.lineTo(x, y); }
      if (p.closed) path.closePath();
    }
    if (p.t === 'text') {
      const b = primsBBox([p]);
      if (b) { const [x0, y0] = r.toScreen(b[0], b[3]); const [x1, y1] = r.toScreen(b[2], b[1]); path.rect(x0, y0, x1 - x0, y1 - y0); }
    }
  }
  ctx.stroke(path);
}
function drawOverlay(ctx, r) {
  if (!overlayOn || r.layout || H()?.app?.inLayout) return;
  const d = overlayData();
  if (!d) return;
  ctx.lineJoin = 'round'; ctx.lineCap = 'round';
  const pass = (key, width, dash, alpha) => { ctx.strokeStyle = COLORS[key]; ctx.globalAlpha = alpha; ctx.lineWidth = width; ctx.setLineDash(dash); strokePrims(ctx, r, d.prims[key]); };
  pass('deleted', 2.4, [6, 4], 0.95);
  pass('before', 1.2, [4, 4], 0.5);
  pass('modified', 2.4, [], 1);
  pass('added', 2.4, [], 1);
  ctx.globalAlpha = 1; ctx.setLineDash([]);
}
function requestDraw() { try { H()?.renderer?.request?.(); } catch { /* yok */ } }
function zoomTo(id) {
  const prev = focusId;
  focusId = id; cache = null;
  const d = overlayData();
  const b = d?.bounds;
  if (!b) { focusId = prev; toast(t('Bu öneride çizimde gösterilecek nesne yok')); return; }
  const pad = Math.max(b[2] - b[0], b[3] - b[1]) * 0.15 || 1;
  try { H()?.renderer?.zoomBox?.([b[0] - pad, b[1] - pad, b[2] + pad, b[3] + pad], 0.05); } catch { /* yok */ }
  requestDraw();
}

// ---------------------------------------------------------------- panel
let tabEl = null;
let ui = null;
let paintTimer = null;
const rejectDraft = new Map(); // öneri → yazılmakta olan ret gerekçesi
const openDiffs = new Map();   // öneri → {diff, doc, rev}: açıldığı (bekleyen öneride: belgenin son değiştiği) andaki fark
/**
 * Kart farkı. Karara bağlanan öneri açılıştaki farkı gösterir; bekleyen öneri yalnız belge değişince (docRev) yeniden
 * hesaplanır — her boyamada (akış sırasında her karede) hesaplanmaz.
 */
function diffOf(p, doc) {
  const c = openDiffs.get(p.id);
  if (c && (p.status !== 'pending' || (c.doc === doc && c.rev === docRev))) return c.diff;
  const d = proposalDiff(p, doc);
  if (p.status === 'pending' || !c) openDiffs.set(p.id, { diff: d, doc, rev: docRev });
  return d;
}
const visible = () => tabEl && tabEl.isConnected && !tabEl.classList.contains('hidden');

function fmtTokens(n) { try { return Math.round(Number(n) || 0).toLocaleString(numLocale()); } catch { return String(n); } }
function meterText() {
  const tot = meter.total();
  const amounts = Object.entries(tot.amounts);
  const cost = amounts.length ? amounts.map(([c, v]) => `${fmtNum(v, 4)} ${c}`).join(' + ') : '';
  const parts = [t('Token: girdi {i} · çıktı {o}', { i: fmtTokens(tot.input_tokens), o: fmtTokens(tot.output_tokens) })];
  const unpriced = tot.unpricedTokens ? ' ' + t('(+{n} fiyatsız token)', { n: fmtTokens(tot.unpricedTokens) }) : '';
  if (cost) parts.push(t('Tutar: {cost}', { cost }) + unpriced);
  else if (meter.pricing.length) parts.push(t('Tutar: {cost}', { cost: fmtNum(0, 4) }) + unpriced);
  else parts.push(t('Tutar: ücret tablosu girilmedi'));
  return parts.join(' · ');
}
const STATUS_TEXT = () => ({
  idle: t('Hazır'), streaming: t('Yanıt bekleniyor…'), tool: t('Araç çalışıyor…'), proposal: t('Onayınızı bekleyen öneri var'), error: t('Hata'),
});

function providerRow(h) {
  const m = agentProviders();
  const list = m?.list?.() || [];
  const sel = h('select', { style: 'max-width:12em', title: t('Yapay zekâ sağlayıcısı'), disabled: session.busy, onchange: (e) => { m?.setActive?.(e.target.value); schedulePaint(); } },
    ...list.map((c) => h('option', { value: c.id, selected: c.id === m?.active }, `${c.label}${c.cloud ? ' ☁' : ''}`)));
  const cfg = m?.get?.(m?.active);
  const btn = (label, title, fn) => h('button', { class: 'btn small', type: 'button', title, onclick: fn }, label);
  return h('div', { class: 'row', style: 'flex-wrap:wrap;gap:4px;align-items:center' },
    list.length ? sel : h('span', { class: 'muted' }, t('Sağlayıcı yok')),
    cfg?.model ? h('span', { class: 'muted', style: 'font-size:11px' }, cfg.model) : null,
    btn(t('Sağlayıcılar…'), 'AJANSAGLAYICI', () => H()?.editor?.run?.('AJANSAGLAYICI')),
    btn(t('Gizlilik…'), 'AJANGIZLILIK', () => { const ap = agentPrivacy(); if (ap?.openSettings) ap.openSettings(); else H()?.editor?.run?.('AJANGIZLILIK'); }),
    btn(t('Ayarlar…'), t('Ücret tablosu ve sınırlar'), () => settingsDialog()),
    btn(t('Yeni sohbet'), t('Geçmişi ve bekleyen önerileri temizle'), () => { focusId = null; cache = null; rejectDraft.clear(); openDiffs.clear(); session.reset(); requestDraw(); }));
}

function fieldTable(h, fields, more) {
  if (!fields?.length) return null;
  const cell = 'padding:1px 6px 1px 0;vertical-align:top;font-size:11px;word-break:break-all';
  return h('table', { style: 'border-collapse:collapse;margin:2px 0 2px 12px' }, h('tbody', {},
    ...fields.map((f) => h('tr', {},
      h('td', { style: cell }, h('code', {}, f.key)),
      h('td', { style: cell + ';color:var(--danger, #e5484d)' }, formatValue(f.before)),
      h('td', { style: cell }, '→'),
      h('td', { style: cell + ';color:var(--ok)' }, formatValue(f.after)))),
    more ? h('tr', {}, h('td', { colspan: 4, class: 'muted', style: cell }, tn('… ve {n} alan daha', '… ve {n} alan daha', more))) : null));
}

const KIND_MARK = { add: '+', mod: '~', del: '−', layer: 'K', block: 'B', setvar: '$', order: '↕' };
const KIND_COLOR = { add: 'var(--ok)', mod: 'var(--warn)', del: 'var(--danger)' };

function proposalView(h, p) {
  const doc = getDoc();
  const card = proposalCard(p, doc, { canUndo: session.canUndo(p.id), diff: diffOf(p, doc) });
  const focused = focusProposal()?.id === p.id && p.status === 'pending';
  const busy = session.busy || !!session.blocked;
  const reason = h('input', { type: 'text', placeholder: t('Ret gerekçesi (isteğe bağlı; ajana iletilir)'), value: rejectDraft.get(p.id) || '', style: 'flex:1;min-width:8em', oninput: (e) => rejectDraft.set(p.id, e.target.value) });
  const doReject = () => { const r = session.reject(p.id, reason.value.trim()); if (!r.ok) toast(r.reason, true); else rejectDraft.delete(p.id); requestDraw(); };
  reason.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); doReject(); } });
  const diff = card.diff;
  return h('div', { class: 'agent-card', style: `border:1px solid ${focused ? 'rgba(77,163,255,.9)' : 'var(--line, rgba(128,128,128,.4))'};border-radius:6px;padding:6px;margin:6px 0` },
    h('div', { style: 'display:flex;gap:6px;align-items:baseline' }, h('b', {}, card.title), h('span', { class: 'muted', style: 'font-size:11px' }, `${card.id} · ${card.summary}`)),
    card.rationale ? h('div', { style: 'font-size:12px;margin:2px 0;white-space:pre-wrap' }, card.rationale) : null,
    h('div', { style: 'max-height:240px;overflow:auto;margin:4px 0' },
      ...diff.rows.map((row) => h('div', { style: 'font-size:12px' },
        h('span', { style: `display:inline-block;width:1.2em;font-weight:bold;color:${KIND_COLOR[row.kind] || 'inherit'}` }, KIND_MARK[row.kind] || '•'),
        h('span', {}, row.label), row.uid ? h('span', { class: 'muted', style: 'font-size:10px' }, ` ${row.uid.slice(0, 8)}`) : null,
        fieldTable(h, row.fields, row.moreFields))),
      diff.truncated ? h('div', { class: 'muted', style: 'font-size:11px' }, tn('… ve {n} değişiklik daha', '… ve {n} değişiklik daha', diff.truncated)) : null),
    h('div', { class: 'muted', style: 'font-size:11px' }, card.statusText),
    card.actions.apply || card.actions.reject ? h('div', { class: 'row', style: 'flex-wrap:wrap;gap:4px;margin-top:4px' },
      h('button', { class: 'btn small primary', type: 'button', disabled: busy, title: t('Tek geri alma adımı olarak uygula'), onclick: () => { const r = session.apply(p.id); if (!r.ok) toast(r.reason, true); else toast(t('Öneri uygulandı (Ctrl+Z ile geri alınabilir)')); cache = null; requestDraw(); } }, t('Uygula')),
      reason,
      h('button', { class: 'btn small', type: 'button', disabled: busy, onclick: doReject }, t('Reddet'))) : null,
    h('div', { class: 'row', style: 'flex-wrap:wrap;gap:4px;margin-top:4px' },
      card.actions.zoom && p.status === 'pending' ? h('button', { class: 'btn small', type: 'button', onclick: () => zoomTo(p.id) }, t('Çizimde göster')) : null,
      card.actions.undo ? h('button', { class: 'btn small', type: 'button', disabled: busy, onclick: () => { const r = session.undo(p.id); if (!r.ok) toast(r.reason, true); requestDraw(); } }, t('Geri al')) : null));
}

function entryView(h, e) {
  const bubble = (bg, text, extra = '') => h('div', { style: `white-space:pre-wrap;word-break:break-word;font-size:12px;padding:4px 6px;border-radius:6px;margin:4px 0;${bg}${extra}` }, text);
  switch (e.kind) {
    case 'user': return bubble('background:rgba(77,163,255,.15);margin-left:16px;', e.text);
    case 'assistant': return bubble('background:rgba(128,128,128,.12);margin-right:16px;', e.text + (e.partial ? ' …' : ''), e.partial ? 'opacity:.7;' : '');
    case 'tool': return h('div', { class: 'muted', style: 'font-size:11px;margin:2px 0' },
      `${e.status === 'running' ? '⏳' : e.status === 'error' ? '✗' : '✓'} ${t('Araç')}: ${e.name}${e.status === 'error' && e.result ? ' — ' + e.result.slice(0, 160) : ''}`);
    case 'proposal': { const p = proposals.get(e.id); return p ? proposalView(h, p) : null; }
    case 'notice': return h('div', { style: `font-size:11px;margin:4px 0;${e.level === 'error' ? 'color:var(--danger, #e5484d)' : e.level === 'warn' ? 'color:var(--warn)' : ''}` }, e.text);
    default: return null;
  }
}

function paint(force = false) {
  if (!ui || (!force && !visible())) return;
  const { h } = H();
  const st = session.status;
  const nearBottom = ui.log.scrollHeight - ui.log.scrollTop - ui.log.clientHeight < 40;
  ui.head.replaceChildren(providerRow(h));
  ui.meter.textContent = meterText();
  ui.status.textContent = session.cancelling ? t('Durduruluyor…') : STATUS_TEXT()[st] || st;
  const items = session.transcript.map((e) => entryView(h, e)).filter(Boolean);
  if (!items.length) items.push(h('p', { class: 'muted', style: 'font-size:12px' }, t('Çizim hakkında soru sorun ya da bir değişiklik isteyin. Ajan çizimi doğrudan değiştirmez: önerileri burada görür, "Uygula" derseniz tek adımda uygulanır.')));
  if (session.live) items.push(h('div', { style: 'white-space:pre-wrap;word-break:break-word;font-size:12px;padding:4px 6px;border-radius:6px;margin:4px 16px 4px 0;background:rgba(128,128,128,.12)' }, session.live + ' ▍'));
  const blk = session.blocked;
  if (blk) items.push(h('div', { style: 'font-size:11px;margin:4px 0;color:var(--danger, #e5484d)' }, blk));
  ui.log.replaceChildren(...items);
  if (nearBottom || isBusy(st)) ui.log.scrollTop = ui.log.scrollHeight;
  ui.send.disabled = session.busy || !!blk;
  ui.stop.disabled = !session.busy;
  ui.dismiss.classList.toggle('hidden', st !== 'error');
  ui.readOnly.checked = uiSettings().readOnly;
}
function schedulePaint() {
  if (!HAS_DOM || paintTimer) return;
  paintTimer = (window.requestAnimationFrame || ((f) => setTimeout(f, 16)))(() => { paintTimer = null; paint(); });
}

async function submit() {
  const text = ui.input.value;
  if (!text.trim()) return;
  const blk = session.blocked;
  if (blk) { toast(blk, true); schedulePaint(); return; }
  ui.input.value = '';
  const r = await session.send(text);
  // geçmişe girmeyen (sağlayıcı yok, bütçe, önizlemede vazgeçildi, ilerlemeden iptal / hata) ileti kutuya geri gelir
  if (!r.kept && r.status !== 'reset' && !ui.input.value) ui.input.value = text;
  requestDraw();
}

function renderPanel(el) {
  tabEl = el;
  const host = H();
  if (!host) return;
  const { h } = host;
  if (!ui || !el.contains(ui.root)) {
    const input = h('textarea', { rows: 3, style: 'width:100%;resize:vertical;font-size:12px', placeholder: t('Ajana yazın… (Enter: gönder, Shift+Enter: yeni satır)'), spellcheck: 'true' });
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); if (!session.busy) submit(); } });
    const send = h('button', { class: 'btn small primary', type: 'button', onclick: () => submit() }, t('Gönder'));
    const stop = h('button', { class: 'btn small', type: 'button', disabled: true, onclick: () => session.cancel() }, t('Durdur'));
    const dismiss = h('button', { class: 'btn small hidden', type: 'button', title: t('Hata iletisini kapat'), onclick: () => session.dismiss() }, t('Kapat'));
    const readOnly = h('input', { type: 'checkbox' });
    readOnly.addEventListener('change', () => saveUiSettings({ readOnly: readOnly.checked }));
    const hl = h('input', { type: 'checkbox', checked: overlayOn });
    hl.addEventListener('change', () => { overlayOn = hl.checked; requestDraw(); });
    const head = h('div', {});
    const meterEl = h('div', { class: 'muted', style: 'font-size:11px;margin:2px 0' });
    const status = h('span', { class: 'muted', style: 'font-size:11px' });
    const log = h('div', { style: 'overflow:auto;max-height:56vh;min-height:120px;border-top:1px solid rgba(128,128,128,.3);border-bottom:1px solid rgba(128,128,128,.3);margin:4px 0;padding:2px 0' });
    const root = h('div', { class: 'agent-panel' },
      head, meterEl, log, input,
      h('div', { class: 'row', style: 'flex-wrap:wrap;gap:6px;align-items:center;margin-top:4px' }, send, stop, dismiss, status),
      h('div', { class: 'row', style: 'flex-wrap:wrap;gap:8px;margin-top:4px' },
        h('label', { class: 'chk', title: t('Ajan yalnız okuma araçlarını kullanır; öneri üretmez') }, readOnly, t('Yalnız okuma')),
        h('label', { class: 'chk' }, hl, t('Öneriyi çizimde vurgula'))),
      h('p', { class: 'muted', style: 'font-size:11px;margin:4px 0 0' }, t('Bulut sağlayıcıya her gönderimden önce gidecek içerik gösterilir ve onayınız istenir; kişisel veri desenleri gizlenir. Yerel sağlayıcı (Ollama) bilgisayardan veri çıkarmaz.')));
    ui = { root, head, meter: meterEl, status, log, input, send, stop, dismiss, readOnly };
    el.replaceChildren(root);
  }
  paint(true); // sekme gösterilirken render, gizli sınıfı kaldırılmadan önce çağrılır
}
function openPanel() {
  if (!HAS_DOM) return;
  const blk = reviewBlock();
  if (blk) toast(blk, true); // sekme açılır (geçmiş okunabilir) ama gönderim / uygulama kapalıdır
  const b = document.querySelector('.tab[data-tab="x-agent"]');
  if (b) b.click(); else schedulePaint();
  setTimeout(() => ui?.input?.focus?.(), 30);
}

// ---------------------------------------------------------------- ayarlar diyaloğu (ücret tablosu, sınırlar)
function settingsDialog() {
  const host = H();
  if (!host?.openDlg) return null;
  return host.openDlg((f, resolve, close) => {
    const { h } = host;
    const s = uiSettings();
    const num = (v, min = 0) => h('input', { type: 'number', min, step: '1', value: String(v), style: 'width:9em;flex:none' });
    const runTok = num(s.maxRunTokens), sesTok = num(s.maxSessionTokens), turns = num(s.maxTurns, 1);
    const costAmt = h('input', { type: 'number', min: 0, step: 'any', value: String(s.maxCost.amount), style: 'width:7em;flex:none' });
    const costCur = h('input', { type: 'text', value: s.maxCost.currency, style: 'width:5em;flex:none' });
    const pricing = h('textarea', { rows: 6, style: 'width:100%;font-size:12px;font-family:monospace', spellcheck: 'false',
      placeholder: '[{"provider": "*", "model": "model-adi*", "input": 0, "output": 0, "currency": "USD"}]' });
    pricing.value = s.pricing.length ? JSON.stringify(s.pricing, null, 1) : '';
    const err = h('div', { style: 'color:var(--danger, #e5484d);font-size:12px' });
    const row = (label, el, note = '') => h('div', { class: 'row', style: 'gap:6px;align-items:center;margin:3px 0' }, h('label', { style: 'min-width:14em' }, label), el, note ? h('span', { class: 'muted', style: 'font-size:11px' }, note) : null);
    f.append(
      h('h2', {}, t('Ajan paneli ayarları')),
      row(t('İstek başına token bütçesi'), runTok, t('0: sınırsız')),
      row(t('Oturum token sınırı'), sesTok, t('0: sınırsız')),
      row(t('Tur sınırı'), turns),
      row(t('Oturum harcama sınırı'), h('span', { class: 'row', style: 'gap:4px' }, costAmt, costCur), t('0: sınırsız; yalnız ücret tablosu varsa işler')),
      h('div', { class: 'section-title' }, t('Ücret tablosu')),
      h('p', { class: 'muted', style: 'font-size:12px' }, t('VoltCAD sağlayıcı fiyatlarını içermez ve tahmin etmez. Sağlayıcınızın güncel fiyat sayfasındaki 1 milyon token fiyatlarını girin. "model" tam ad ya da * ile biten önek olabilir; "provider" sağlayıcı kimliği ya da * olabilir. Tablo yoksa yalnız token sayılır.')),
      pricing, err,
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('Vazgeç')),
        h('button', { class: 'btn primary', type: 'button', onclick: () => {
          const pr = normalizePricing(pricing.value);
          if (pr.errors.length) { err.textContent = pr.errors.join(' · '); return; }
          const cur = normCurrency(costCur.value);
          if (!cur) { err.textContent = t('Para birimi üç harfli ISO kodu (TRY, USD, EUR…) ya da ₺ $ € £ olmalı'); return; }
          const bos = [[runTok, t('İstek başına token bütçesi')], [sesTok, t('Oturum token sınırı')], [turns, t('Tur sınırı')], [costAmt, t('Oturum harcama sınırı')]].find(([el]) => sayi(el.value) == null);
          if (bos) { err.textContent = t('{alan}: değer girin (boş bırakılan sınır "sınırsız" sayılmaz)', { alan: bos[1] }); return; }
          const amt = Number(costAmt.value) || 0;
          saveUiSettings({ pricing: pr.items, maxRunTokens: Number(runTok.value) || 0, maxSessionTokens: Number(sesTok.value) || 0, maxTurns: Number(turns.value) || DEFAULT_SETTINGS.maxTurns, maxCost: { amount: amt, currency: cur } });
          if (amt > 0 && !pr.items.some((r) => r.currency === cur)) toast(t('Harcama sınırının para birimi ({cur}) ücret tablosunda yok; bu sınır işlemez.', { cur }), true);
          schedulePaint(); resolve(true); close();
        } }, t('Kaydet'))));
  });
}

// ---------------------------------------------------------------- kayıtlar
// Oturum her olayda (akıştaki her metin parçası dahil) bildirir: panel boyanır, ama çizim yalnız bekleyen öneriler
// ya da durum değişince yeniden çizilir (kaplama önbelleği öneri / belge değişince düşer, burada değil).
let drawKey = '';
session.subscribe(() => {
  schedulePaint();
  const k = `${session.status}|${session.pending().map((p) => p.id).join(',')}`;
  if (k !== drawKey) { drawKey = k; requestDraw(); }
});
proposals.onChange((p, kind) => {
  cache = null;
  if (kind === 'create') { const doc = getDoc(); if (doc) { try { openDiffs.set(p.id, { diff: proposalDiff(p, doc), doc, rev: docRev }); } catch { /* yok */ } } }
  if (openDiffs.size > 200) openDiffs.delete(openDiffs.keys().next().value);
});

registerTab({ key: 'agent', label: t('Ajan'), render: (el) => { try { renderPanel(el); } catch (err) { console.warn('Ajan paneli', err); } } });
registerCommand(['AJAN', 'AI', 'ASISTAN', 'ASİSTAN'], 'agentChat');
registerAction('agentChat', () => openPanel());
registerMenuItem({ label: t('Yapay zekâ ajanı…'), kbd: 'AJAN', run: () => openPanel() });

// belge değişince bekleyen öneriler bayatlayabilir (dokunduğu hedef değiştiyse) — gecikmeli tek tarama
let refreshTimer = null;
registerCommitHook(({ doc, kind }) => {
  if (!H() || doc !== getDoc()) return;
  docRev++;
  // Ctrl+Z / Ctrl+Y uygulanan önerinin adımını taşıdıysa kart ve modele dönecek geri bildirim güncellenir
  if (kind === 'undo' || kind === 'redo' || kind === 'commit') session.syncUndo();
  if (!session.pending().length) return;
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(() => { session.refresh(); cache = null; requestDraw(); }, 120);
});

registerInit((host) => {
  if (!HAS_DOM) return;
  const tryOverlay = (n = 0) => {
    const r = host.renderer;
    if (!r) { if (n < 400) setTimeout(() => tryOverlay(n + 1), 25); return; }
    const prev = r.overlay;
    r.overlay = (ctx, rr) => { try { ctx.save(); drawOverlay(ctx, rr); } catch (err) { console.warn('Ajan önerisi kaplaması', err); } finally { ctx.restore(); } prev?.(ctx, rr); };
  };
  tryOverlay();
  const attach = (n = 0) => {
    const d = host.modelDoc || host.doc;
    if (!d?.on) { if (n < 400) setTimeout(() => attach(n + 1), 25); return; }
    // başka çizim açılınca öneriler eski belgeye aittir: sohbet sıfırlanır (bekleyen öneriler iptal)
    onActiveDoc((k) => { if (k === 'load') { docRev++; focusId = null; cache = null; rejectDraft.clear(); openDiffs.clear(); session.reset(); } }, host.modelDoc ? host : { modelDoc: d });
  };
  attach();
  try { agentProviders()?.onChange?.(() => schedulePaint()); } catch { /* yok */ }
});

/** Testler için iç durum */
export { drawOverlay as _drawOverlay, overlayData as _overlayData, focusProposal as _focusProposal };
