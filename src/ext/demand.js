// Talep katsayısı kural motoru + yük özeti arayüzü (TALEP). Dalga 2e-11.
// Saf mantık: src/demand.js · Veri: data/demand/*.json · Belge: docs/features/demand.md
//   TALEP, TALEPKATSAYISI, YUKOZETI, YÜKÖZETİ, DEMAND, DEMANDFACTOR, LOADSUMMARY   "Talep" sekmesini açar
//   TALEPCSV, YUKOZETICSV, LOADSUMMARYCSV                                         yük özetini CSV olarak dışa aktarır
//   TALEPPROFIL, DEMANDPROFILE                                                     kullanıcı profili (JSON) içe aktarır
// Kalıcılık: proje seçimi ve kullanıcı profilleri project.ext.demand (.vcad "panels" + tarayıcı proje kaydı); pano başına seçim
// pn.demand = {profile, cls, units, useKs}; devre başına sınıf/adet c.loadClass, c.units (pano verisiyle birlikte saklanır).
// DXF'e yazılmaz (çizim nesnesi üretmez). Profil seçilmemişse panel.js eski yolu (Pt = Pk · ks) aynen çalışır.
import {
  registerCommand, registerAction, registerMenuItem, registerTab, registerReportSection, registerExportItem,
  registerDemandSummarySource, registerLispInstaller, extData, getHost,
} from '../ext-api.js';
import { computeProject, setPanelDemand } from '../panel.js';
import {
  LOAD_CLASSES, METHODS, BUILTIN_PROFILES, findProfile, validateProfile, makePanelDemandHook, hookOptions, loadSummary,
  transformerForDemand, summaryCsv, classify, parseSteps, formatSteps, PROFILE_FORMAT, REFS,
} from '../demand.js';

const KEY = 'demand';
export const DEFAULTS = { profile: '', useKs: false, buildingFactor: 1, reserve: 20, maxLoading: 100, n: 1, redundant: false, report: false, userProfiles: [] };

/** Durumu varsayılanlarla tamamlar (geçersiz kullanıcı profilleri atılır); nesne yerinde güncellenir */
export function normalizeState(st) {
  const o = st && typeof st === 'object' ? st : {};
  for (const [k, v] of Object.entries(DEFAULTS)) if (!(k in o) || o[k] == null) o[k] = Array.isArray(v) ? [] : v;
  if (typeof o.profile !== 'string') o.profile = '';
  o.useKs = !!o.useKs; o.report = !!o.report; o.redundant = !!o.redundant;
  for (const k of ['buildingFactor', 'reserve', 'maxLoading', 'n']) if (!Number.isFinite(+o[k])) o[k] = DEFAULTS[k]; else o[k] = +o[k];
  if (!(o.buildingFactor > 0)) o.buildingFactor = 1;
  if (!Array.isArray(o.userProfiles)) o.userProfiles = [];
  // profil nesneleri aynen korunur (sekmedeki düzenleme başvuruları kopmasın). Doğrulamadan geçmeyenler de SİLİNMEZ:
  // hesapta kullanılmaz (readView süzer), sekmede uyarı ile gösterilir; kullanıcı düzeltip yeniden içe aktarabilir ya da silebilir.
  o.userProfiles = o.userProfiles.filter((p) => p && typeof p === 'object' && !Array.isArray(p));
  return o;
}
/** Ham durumdan değiştirmeden normalize okuma görünümü (profiller doğrulanmış kopyalardır; geçersizler invalidProfiles'ta) */
export function readView(raw) {
  const v = normalizeState({ ...(raw && typeof raw === 'object' ? raw : {}), userProfiles: Array.isArray(raw?.userProfiles) ? [...raw.userProfiles] : [] });
  const checked = v.userProfiles.map((p) => ({ p, r: validateProfile(p) }));
  v.userProfiles = checked.filter((x) => x.r.ok).map((x) => x.r.profile);
  v.invalidProfiles = checked.filter((x) => !x.r.ok).map((x) => ({ id: String(x.p.id ?? ''), name: String(x.p.name ?? ''), errors: x.r.errors }));
  return v;
}
let fallback = null;
/** Salt okunur durum: proje eklenti verisini OLUŞTURMAZ ve değiştirmez (kanca, rapor, sağlayıcı kullanır) */
export function demandRead() {
  const P = getHost()?.project?.();
  if (!P) return (fallback ||= normalizeState({}));
  return readView(P.ext?.[KEY]);
}
/** Proje kapsamlı durum (yoksa oluşturur — kullanıcı TALEP'te bir şey değiştirince) */
export function demandState() {
  const H = getHost();
  if (!H?.project?.()) return (fallback ||= normalizeState({}));
  return normalizeState(extData(KEY, {}));
}
let saveTimer = null;
const persist = () => { clearTimeout(saveTimer); saveTimer = setTimeout(() => { try { getHost()?.saveProject?.(); } catch { /* yok say */ } }, 250); };

/**
 * Kullanıcıya gösterilecek profil uyarıları: kayıtlı ama doğrulamadan geçmeyen profiller ve
 * proje/pano seçiminde bulunamayan profil kimlikleri (bu panolar sessizce Pt = Pk · ks yoluna düşer).
 * @param {object} st demandRead() görünümü · @param {object[]} list pano listesi
 */
export function profileWarnings(st = demandRead(), list = []) {
  const out = [];
  for (const ip of st.invalidProfiles || []) out.push(`Kayıtlı profil "${ip.name || ip.id || '?'}" geçersiz ve hesapta KULLANILMIYOR: ${ip.errors.join('; ')} — düzeltilmiş JSON'u yeniden içe aktarın ya da silin.`);
  const known = (id) => !id || id === 'yok' || !!findProfile(id, st.userProfiles);
  const missing = [];
  if (!known(st.profile)) missing.push(`proje varsayılanı "${st.profile}"`);
  for (const pn of list) if (pn?.demand?.profile && !known(pn.demand.profile)) missing.push(`${pn.name}: "${pn.demand.profile}"`);
  if (missing.length) out.push(`Seçili talep profili bulunamadı/geçersiz — ilgili panolar pano ks ile hesaplanıyor (Pt = Pk · ks): ${missing.join(', ')}`);
  return out;
}

/** Profil listesi: hazırlar + kullanıcı */
export function allProfiles(st = demandRead()) { return [...BUILTIN_PROFILES, ...(st.userProfiles || [])]; }

// ---------------- panel.js kancası ----------------
/** Geçerli proje durumuyla pano talebi (panel.js computePanel çağırır); profil yoksa null → eski yol */
export function panelHook(pn, rows) {
  const P = getHost()?.project?.();
  if (!P) return null;
  const st = P.ext?.[KEY] ? demandRead() : null;
  if (!st?.profile && !(P.list || []).some((p) => p?.demand?.profile && p.demand.profile !== 'yok')) return null;
  return makePanelDemandHook(hookOptions(st || normalizeState({}), P.list || []))(pn, rows);
}
setPanelDemand(panelHook);

// ---------------- hesap ----------------
/**
 * Yük özeti + trafo önerisi (test edilebilir).
 * @param {{list?, source?, res?, st?}} ctx
 */
export function computeDemand(ctx = {}) {
  const P = getHost()?.project?.() || { list: [], source: null };
  const list = ctx.list || P.list || [];
  const source = ctx.source !== undefined ? ctx.source : P.source;
  const st = ctx.st || demandRead();
  let res = ctx.res || null, error = null;
  if (!res) { try { res = computeProject(list, source); } catch (err) { error = err.message; res = new Map(); } }
  const sum = loadSummary(list, res, { buildingFactor: st.buildingFactor });
  const trafo = transformerForDemand(sum, st);
  return { list, res, st, sum, trafo, error };
}

registerDemandSummarySource((ctx = {}) => {
  if (!getHost()?.project?.() && !ctx.list) return null;
  return computeDemand(ctx).sum;
});

/** KAYIPRAPOR trafo seçimine bina talebini (kVA) elle yük olarak aktarır */
export function sendToTransformerSelection() {
  const H = getHost();
  const { sum } = computeDemand();
  const S = sum.building.Sd;
  if (!(S > 0)) { H?.toast?.('Bina talebi sıfır — aktarılacak yük yok', true); return null; }
  const ls = extData('losses', {});
  ls.sel = ls.sel && typeof ls.sel === 'object' ? ls.sel : {};
  ls.sel.load = 'manual';
  ls.sel.loadKVA = +S.toFixed(1);
  ls.sel.diversity = 1;
  persist();
  H?.toast?.(`KAYIPRAPOR trafo seçimi: yük ${ls.sel.loadKVA} kVA (elle, eşzamanlılık 1) olarak ayarlandı`);
  return ls.sel.loadKVA;
}

export async function exportCsv() {
  const H = getHost();
  const { sum } = computeDemand();
  const name = String(H.app?.fileName || 'proje').replace(/\.[^.]+$/, '');
  await H.saveBlob(`${name}_yukozeti.csv`, summaryCsv(sum), 'text/csv', [{ name: 'CSV (Excel)', extensions: ['csv'] }]);
}

/** Kullanıcı profili ekler/günceller (JSON metni ya da nesne). Hazır profil kimliğiyle çakışırsa "-kullanici" eklenir. */
export function importProfile(input) {
  let raw = input;
  if (typeof input === 'string') { try { raw = JSON.parse(input.replace(/^﻿/, '')); } catch (err) { return { ok: false, errors: [`JSON okunamadı: ${err.message}`], warnings: [] }; } }
  const v = validateProfile(raw);
  if (!v.ok) return v;
  const st = demandState();
  const p = { ...v.profile };
  if (BUILTIN_PROFILES.some((b) => b.id === p.id)) { p.id = `${p.id}-kullanici`; v.warnings.push(`Hazır profil kimliğiyle çakıştı — "${p.id}" olarak eklendi`); }
  const i = st.userProfiles.findIndex((x) => x.id === p.id);
  if (i >= 0) st.userProfiles[i] = p; else st.userProfiles.push(p);
  persist();
  return { ...v, profile: p };
}
/** Profili kullanıcı kümesine kopyalar (düzenlemek için) */
export function copyProfile(id) {
  const src = findProfile(id, demandRead().userProfiles);
  if (!src) return null;
  const st = demandState();
  let nid = `${src.id}-kopya`, k = 2;
  while (allProfiles(st).some((p) => p.id === nid)) nid = `${src.id}-kopya${k++}`;
  const { builtin, ...rest } = src; void builtin;
  const p = JSON.parse(JSON.stringify({ ...rest, id: nid, name: `${src.name} (kopya)`, status: 'kullanici', verify: true }));
  st.userProfiles.push(p);
  persist();
  return p;
}
export function deleteProfile(id) {
  const st = demandState();
  const i = st.userProfiles.findIndex((p) => String(p.id ?? '') === String(id ?? ''));
  if (i < 0) return false;
  st.userProfiles.splice(i, 1);
  if (st.profile === id) st.profile = '';
  for (const pn of getHost()?.project?.()?.list || []) if (pn.demand?.profile === id) delete pn.demand.profile;
  persist();
  return true;
}
/** Profil JSON metni (dışa aktarma) */
export const profileJson = (p) => { const { builtin, ...rest } = p || {}; void builtin; return JSON.stringify({ ...rest, format: PROFILE_FORMAT, version: 1 }, null, 2); };

// ---------------- dosya seçme ----------------
async function pickText(accept, filters) {
  const desk = typeof window !== 'undefined' ? window.desktop : null;
  if (desk?.openFile) { const f = await desk.openFile(filters); return f ? new TextDecoder().decode(f.data) : null; }
  if (typeof document === 'undefined') return null;
  return new Promise((res) => {
    const i = document.createElement('input');
    i.type = 'file'; i.accept = accept;
    i.onchange = async () => { const f = i.files?.[0]; res(f ? await f.text() : null); };
    i.click();
  });
}
export async function importProfileFlow(text = null) {
  const H = getHost();
  const t = text ?? await pickText('.json', [{ name: 'Talep profili (JSON)', extensions: ['json'] }]);
  if (t == null) return null;
  const r = importProfile(t);
  if (!r.ok) H?.toast?.(`Talep profili geçersiz: ${r.errors.join('; ')}`, true);
  else H?.toast?.(`Talep profili eklendi: ${r.profile.name}${r.warnings.length ? ` (${r.warnings.length} uyarı: ${r.warnings.join('; ')})` : ''}`);
  if (panelEl) render(panelEl);
  return r;
}

// ---------------- sekme ----------------
let panelEl = null;
let viewId = null;
const WARN = 'color:#c98a00';
const NOTE = 'Talep gücü = Σ (sınıf kurulu gücü × sınıf kuralı); kurallar: sabit katsayı, adede göre, yük kademeli (ilk X kW/kVA × k1, kalan × k2), '
  + 'en büyük motor (en büyük × kE + diğerleri × k). Görünür güç panel.js kabulüyle aritmetik toplanır (S = Σ P/cosφ). Tali pano besleme satırları '
  + '"Tali pano beslemesi" sınıfıdır (alt panonun talep gücüyle; adet = alt panonun "Adet" alanı). Profil seçilmemiş panoda Pt = Pk · ks (eski davranış). '
  + 'Etkin katsayı k = Pt/Pk yük akışında (YUKAKISI) bara girişine ve kayıp raporunda pano besleme akımına uygulanır. '
  + 'Katsayılar mühendislik varsayımıdır; nihai değerleri yetkili mühendis ve EDAŞ belirler. ' + REFS.tr + '.';

function showTab() {
  const b = typeof document !== 'undefined' && document.querySelector?.(`.tab[data-tab="x-${KEY}"]`);
  if (b) b.click(); else if (panelEl) render(panelEl);
}

export function render(el) {
  const H = getHost();
  if (!H?.h || !el) return;
  const { h, fmt } = H;
  const P = H.project?.() || { list: [] };
  const st = demandRead();
  const f = (v, d = 2) => (v == null || !Number.isFinite(+v) ? '—' : fmt(v, d));
  const rerender = () => { persist(); render(el); };
  const S = () => demandState(); // yazma: ext verisini oluşturur
  const profs = allProfiles(st);
  const profOpts = (cur, extra) => [...extra, ...profs.map((p) => [p.id, `${p.name}${p.builtin ? '' : ' [kullanıcı]'}`])].map(([v, l]) => h('option', { value: v, selected: String(cur ?? '') === String(v) }, l));
  const title = (t) => h('div', { class: 'section-title', style: 'margin:10px 0 4px;font-weight:700' }, t);

  const A = computeDemand({ st });
  const { sum, trafo } = A;
  // ---- ayarlar ----
  const g = h('div', { class: 'prop-grid', style: 'grid-template-columns:minmax(110px,45%) 1fr' });
  const add = (l, e, tip = null) => g.append(h('label', { title: tip }, l), e);
  add('Proje talep profili', h('select', { 'data-k': 'profile', onchange: (e) => { S().profile = e.target.value; rerender(); } }, ...profOpts(st.profile, [['', 'Yok — pano ks (eski davranış)']])), 'Panolarda "Proje varsayılanı" seçiliyse bu profil kullanılır');
  add('ks ek çarpan', h('label', { class: 'chk' }, h('input', { type: 'checkbox', 'data-k': 'useKs', checked: st.useKs, onchange: (e) => { S().useKs = e.target.checked; rerender(); } }), 'Profil talebini ayrıca pano ks ile çarp'), 'Kapalı (önerilen): profil etkin panoda ks yok sayılır');
  add('Kök panolar arası eşzamanlılık', h('input', { type: 'number', step: '0.05', min: '0', max: '1', 'data-k': 'buildingFactor', value: String(st.buildingFactor), style: 'width:80px', onchange: (e) => { S().buildingFactor = +e.target.value > 0 ? +e.target.value : 1; rerender(); } }), 'Bina talebi = Σ kök pano talebi × bu katsayı (yalnız yük özeti ve trafo önerisi)');
  add('Rapor', h('label', { class: 'chk' }, h('input', { type: 'checkbox', 'data-k': 'report', checked: st.report, onchange: (e) => { S().report = e.target.checked; rerender(); } }), 'Elektrik hesap raporuna ekle'));

  const out = [h('h3', { style: 'margin:4px 0' }, 'Talep katsayıları ve yük özeti'), g];
  const usedVerify = sum.panels.filter((p) => p.method === 'profil' && p.verify);
  if (usedVerify.length) out.push(h('div', { style: `${WARN};font-size:12px;margin:6px 0` }, `⚠ Kullanılan profil(ler) "kullanıcı doğrulamalı": ${[...new Set(usedVerify.map((p) => p.profileName))].join(', ')} — katsayıları yürürlükteki yönetmelik/şartname ve EDAŞ koşullarıyla doğrulayın.`));
  if (A.error) out.push(h('div', { class: 'bad' }, `Pano hesabı yapılamadı: ${A.error}`));
  for (const w of profileWarnings(st, P.list || [])) out.push(h('div', { style: `${WARN};font-size:12px;margin:6px 0`, 'data-demand': 'warn' }, '⚠ ' + w));
  for (const ip of st.invalidProfiles || []) {
    out.push(h('div', { style: 'font-size:11px;margin:2px 0 6px' },
      h('button', { class: 'btn small', type: 'button', 'data-act': 'delete-invalid', onclick: () => { deleteProfile(ip.id); render(el); } }, `Geçersiz profili sil (${ip.id || 'kimliksiz'})`)));
  }

  // ---- panolar ----
  out.push(title('Panolar'));
  if (!P.list?.length) out.push(h('p', { class: 'muted' }, 'Projede pano yok (Pano cetveli ile ekleyin).'));
  else {
    const byName = new Map(P.list.map((p) => [p.name, p]));
    const tb = h('tbody', {}, ...sum.panels.map((r) => {
      const pn = byName.get(r.name);
      const d = () => (pn.demand && typeof pn.demand === 'object' ? pn.demand : (pn.demand = {}));
      const setD = (k, v) => { const o = d(); if (v === '' || v == null) delete o[k]; else o[k] = v; if (!Object.keys(o).length) delete pn.demand; rerender(); };
      return h('tr', { 'data-panel': r.name },
        h('td', {}, `${'· '.repeat(r.depth)}${r.name}`),
        h('td', {}, h('select', { 'data-k': 'pprofile', style: 'max-width:150px', onchange: (e) => setD('profile', e.target.value) }, ...profOpts(pn.demand?.profile ?? '', [['', 'Proje varsayılanı'], ['yok', 'Yok (ks)']]))),
        h('td', {}, h('select', { 'data-k': 'pcls', onchange: (e) => setD('cls', e.target.value) }, ...[['', 'otomatik'], ...Object.entries(LOAD_CLASSES).filter(([k]) => k !== 'tali')].map(([v, l]) => h('option', { value: v, selected: (pn.demand?.cls ?? '') === v }, l)))),
        h('td', {}, h('input', { type: 'number', min: '1', step: '1', 'data-k': 'punits', style: 'width:52px', value: pn.demand?.units ?? '', placeholder: '1', title: 'Bu pano üst panoda kaç birim sayılır (ör. daire adedi) — "adede göre" tali kuralı için', onchange: (e) => setD('units', +e.target.value > 0 ? Math.round(+e.target.value) : '') })),
        h('td', { style: 'text-align:right' }, f(r.installed)),
        h('td', { style: 'text-align:right' }, f(r.Pk)),
        h('td', { style: 'text-align:right', title: r.method === 'profil' ? r.profileName : 'pano ks' }, `${f(r.k, 3)}${r.method === 'ks' ? ' (ks)' : ''}`),
        h('td', { style: 'text-align:right;font-weight:600' }, f(r.Pt)),
        h('td', { style: 'text-align:right' }, f(r.S)),
        h('td', { style: 'text-align:right' }, f(r.I, 1)));
    }));
    out.push(h('div', { style: 'overflow:auto' }, h('table', { class: 'count-table', style: 'font-size:11px', 'data-demand': 'panels' },
      h('thead', {}, h('tr', {}, ...['Pano', 'Profil', 'Pano sınıfı', 'Adet', 'Kurulu kW', 'Pk kW', 'k', 'Talep kW', 'kVA', 'I A'].map((t) => h('th', {}, t)))), tb)));
  }
  // ---- bina ----
  const b = sum.building;
  out.push(title('Bina (kök panolar)'));
  out.push(h('div', { 'data-demand': 'building', style: 'font-size:12px' },
    `Kurulu ${f(b.installed)} kW → talep ${f(b.Pd)} kW, ${f(b.Sd)} kVA, cos φ ${f(b.cos, 3)}, I = ${f(b.I, 1)} A (${f(b.U, 0)} V)${b.buildingFactor !== 1 ? `, kök panolar arası eşzamanlılık ${f(b.buildingFactor, 3)}` : ''}; genel katsayı ${f(b.k, 3)}.`));
  if (sum.byClass.length) out.push(h('div', { style: 'font-size:11px;opacity:.85' }, 'Kurulu güç sınıflara göre: ' + sum.byClass.map((c) => `${c.label} ${f(c.installed)} kW`).join(' · ')));
  const tg = h('div', { class: 'prop-grid', style: 'grid-template-columns:minmax(110px,45%) 1fr;margin-top:6px' });
  const numS = (k, l, tip) => { tg.append(h('label', { title: tip }, l), h('input', { type: 'number', step: 'any', 'data-k': k, value: String(st[k]), style: 'width:80px', onchange: (e) => { S()[k] = +e.target.value; rerender(); } })); };
  numS('reserve', 'Trafo yedek payı [%]', 'Sgerek = S · (1 + yedek) / βmax');
  numS('maxLoading', 'En büyük yükleme βmax [%]');
  numS('n', 'Trafo sayısı');
  out.push(tg);
  if (trafo?.ok) out.push(h('div', { 'data-demand': 'trafo', style: `font-size:12px;font-weight:600;${trafo.Sr ? '' : WARN}` },
    `Trafo önerisi: Sgerek = ${f(trafo.load, 1)} kVA × (1 + ${f(trafo.reserve, 2)}) / ${f(trafo.bmax, 2)} = ${f(trafo.SperUnit * trafo.nEff, 1)} kVA → ${trafo.n > 1 ? trafo.n + ' × ' : ''}${trafo.Sr ? f(trafo.Sr, 0) + ' kVA' : 'uygun anma yok'}${trafo.beta != null ? ` (β = %${f(trafo.beta * 100, 0)})` : ''}`),
  ...(trafo.warnings || []).map((w) => h('div', { style: `${WARN};font-size:11px` }, w)));
  out.push(h('div', { style: 'display:flex;gap:6px;flex-wrap:wrap;margin:6px 0' },
    h('button', { class: 'btn small', type: 'button', 'data-act': 'sendTrafo', onclick: () => { sendToTransformerSelection(); render(el); } }, 'KAYIPRAPOR trafo seçimine aktar'),
    h('button', { class: 'btn small', type: 'button', 'data-act': 'csv', onclick: () => exportCsv().catch((err) => H.toast(`Yük özeti CSV: ${err.message}`, true)) }, 'Yük özeti CSV')));

  // ---- sınıf açılımı + devre sınıfları ----
  const withCls = sum.panels.filter((p) => p.classes);
  if (withCls.length) out.push(title('Sınıf açılımı (profil etkin panolar)'));
  const byName2 = new Map((P.list || []).map((p) => [p.name, p]));
  for (const p of withCls) {
    const pn = byName2.get(p.name);
    const res = A.res.get(p.name);
    const det = h('details', { 'data-demand-panel': p.name, style: 'margin:4px 0' }, h('summary', {}, `${p.name} — ${p.profileName}: ${f(p.Pk)} kW → ${f(p.Pt)} kW (k = ${f(p.k, 3)})`));
    det.append(h('table', { class: 'count-table', style: 'font-size:11px' },
      h('thead', {}, h('tr', {}, ...['Sınıf', 'Adet', 'Kurulu kW', 'Yöntem', 'k', 'Talep kW', 'Açılım'].map((t) => h('th', {}, t)))),
      h('tbody', {}, ...p.classes.map((c) => h('tr', {}, h('td', {}, c.label), h('td', { style: 'text-align:right' }, f(c.n, 0)), h('td', { style: 'text-align:right' }, f(c.P)),
        h('td', { title: c.rule?.note || '' }, `${METHODS[c.method] || c.method}${c.ruleFrom === 'varsayılan' ? ' (vars.)' : ''}`), h('td', { style: 'text-align:right' }, f(c.f, 3)), h('td', { style: 'text-align:right' }, f(c.Pd)), h('td', {}, c.text))))));
    if (pn?.circuits?.length) {
      const rowsBy = new Map((res?.rows || []).filter((x) => !x.virtual).map((x) => [x.no, x]));
      det.append(h('div', { style: 'font-size:11px;margin-top:4px' }, 'Devre sınıfları (otomatik: açıklama ve devre türünden):'),
        h('table', { class: 'count-table', style: 'font-size:11px' },
          h('thead', {}, h('tr', {}, ...['No', 'Açıklama', 'kW', 'Sınıf', 'Adet'].map((t) => h('th', {}, t)))),
          h('tbody', {}, ...pn.circuits.map((c) => {
            const auto = classify({ ...c, loadClass: undefined }, { panelClass: pn.demand?.cls });
            return h('tr', {}, h('td', {}, c.no), h('td', {}, c.desc || ''), h('td', { style: 'text-align:right' }, f(rowsBy.get(c.no)?.Pel ?? c.P)),
              h('td', {}, h('select', { 'data-k': 'ccls', onchange: (e) => { if (e.target.value) c.loadClass = e.target.value; else delete c.loadClass; rerender(); } },
                ...[['', `otomatik (${LOAD_CLASSES[auto]})`], ...Object.entries(LOAD_CLASSES).filter(([k]) => k !== 'tali')].map(([v, l]) => h('option', { value: v, selected: (c.loadClass ?? '') === v }, l)))),
              h('td', {}, h('input', { type: 'number', min: '1', step: '1', style: 'width:48px', placeholder: '1', value: c.units ?? '', 'data-k': 'cunits', title: 'Bu devredeki aynı yük adedi (adede göre kurallar)', onchange: (e) => { if (+e.target.value > 0) c.units = Math.round(+e.target.value); else delete c.units; rerender(); } })));
          }))));
    }
    out.push(det);
  }

  // ---- profiller ----
  out.push(title('Profiller'));
  if (!viewId || !profs.some((p) => p.id === viewId)) viewId = st.profile || profs[0]?.id;
  const vp = profs.find((p) => p.id === viewId);
  out.push(h('div', { style: 'display:flex;gap:6px;flex-wrap:wrap;align-items:center' },
    h('select', { 'data-k': 'view', onchange: (e) => { viewId = e.target.value; render(el); } }, ...profOpts(viewId, [])),
    h('button', { class: 'btn small', type: 'button', 'data-act': 'copy', onclick: () => { const p = copyProfile(viewId); if (p) viewId = p.id; render(el); } }, 'Kopyala (düzenlemek için)'),
    h('button', { class: 'btn small', type: 'button', 'data-act': 'import', onclick: () => { importProfileFlow().catch((err) => H.toast(err.message, true)); } }, 'JSON içe aktar…'),
    h('button', { class: 'btn small', type: 'button', 'data-act': 'export', onclick: () => { if (vp) H.saveBlob(`${vp.id}.json`, profileJson(vp), 'application/json', [{ name: 'Talep profili (JSON)', extensions: ['json'] }]); } }, 'JSON dışa aktar'),
    vp && !vp.builtin ? h('button', { class: 'btn small', type: 'button', 'data-act': 'delete', onclick: () => { deleteProfile(vp.id); viewId = null; render(el); } }, 'Sil') : ''));
  if (vp) {
    out.push(h('div', { style: 'font-size:11px;margin:4px 0' }, `${vp.status === 'kurgusal' ? 'KURGUSAL örnek' : vp.verify ? 'Kullanıcı doğrulamalı' : 'Doğrulandı (kullanıcı beyanı)'} · ${vp.source || 'kaynak belirtilmedi'}${vp.date ? ` · ${vp.date}` : ''}`),
      ...(vp.notes || []).map((n) => h('div', { style: 'font-size:11px;opacity:.8' }, '• ' + n)));
    const editable = !vp.builtin;
    const live = editable ? demandState().userProfiles.find((x) => x.id === vp.id) : null;
    const setRule = (cls, patch) => {
      // değişiklik önce kopya üzerinde doğrulanır; geçersizse canlı profil DEĞİŞMEZ (aksi halde profil hesaptan düşerdi)
      const old = live.rules[cls] || { method: 'constant', factor: 1 };
      const r = { ...old, ...patch };
      if (patch.method && patch.method !== old.method) delete r.note; // eski yöntemin notu geçersiz
      if (r.method === 'constant') { r.factor = r.factor ?? 1; delete r.steps; delete r.basis; delete r.largest; }
      else if (r.method === 'byCount' || r.method === 'byLoad') { r.steps = Array.isArray(r.steps) && r.steps.length ? r.steps : [{ upTo: null, factor: r.factor ?? 1 }]; delete r.largest; if (r.method === 'byCount') delete r.basis; else r.basis = r.basis || 'kW'; delete r.factor; }
      else if (r.method === 'largestMotor') { r.largest = r.largest ?? 1.25; r.factor = r.factor ?? 1; delete r.steps; delete r.basis; }
      const v = validateProfile({ ...live, rules: { ...live.rules, [cls]: r } });
      if (!v.ok) { H.toast(`Kural geçersiz, değişiklik uygulanmadı: ${v.errors.join('; ')}`, true); render(el); return; }
      live.rules[cls] = r;
      rerender();
    };
    const ruleCell = (cls, r) => {
      if (!editable) return h('td', {}, r.method === 'constant' ? `k = ${f(r.factor, 3)}` : r.method === 'largestMotor' ? `en büyük × ${f(r.largest, 2)}, diğer × ${f(r.factor, 2)}` : `${formatSteps(r.steps)}${r.basis ? ` (${r.basis})` : ''}`);
      if (r.method === 'constant' || r.method === 'largestMotor') {
        return h('td', {}, r.method === 'largestMotor' ? h('input', { type: 'number', step: '0.05', style: 'width:56px', value: String(r.largest), title: 'En büyük motor katsayısı', onchange: (e) => setRule(cls, { largest: +e.target.value }) }) : '',
          h('input', { type: 'number', step: '0.05', style: 'width:56px', value: String(r.factor), title: r.method === 'largestMotor' ? 'Diğer motorlar katsayısı' : 'Katsayı', onchange: (e) => setRule(cls, { factor: +e.target.value }) }));
      }
      return h('td', {}, h('input', { value: formatSteps(r.steps), style: 'width:150px', title: 'sınır:katsayı; … (ör. 8:0,6; *:0,4)', onchange: (e) => { try { setRule(cls, { steps: parseSteps(e.target.value) }); } catch (err) { H.toast(err.message, true); } } }),
        r.method === 'byLoad' ? h('select', { onchange: (e) => setRule(cls, { basis: e.target.value }) }, ...['kW', 'kVA'].map((x) => h('option', { value: x, selected: r.basis === x }, x))) : '');
    };
    out.push(h('table', { class: 'count-table', style: 'font-size:11px', 'data-demand': 'rules' },
      h('thead', {}, h('tr', {}, ...['Sınıf', 'Yöntem', 'Değer', 'Not'].map((t) => h('th', {}, t)))),
      h('tbody', {}, ...Object.keys(LOAD_CLASSES).map((cls) => {
        const r = vp.rules[cls] || vp.default;
        const from = vp.rules[cls] ? '' : ' (varsayılan)';
        return h('tr', {}, h('td', {}, LOAD_CLASSES[cls] + from),
          h('td', {}, editable ? h('select', { onchange: (e) => setRule(cls, { method: e.target.value }) }, ...Object.entries(METHODS).map(([k, l]) => h('option', { value: k, selected: r.method === k }, l))) : METHODS[r.method] || r.method),
          ruleCell(cls, r), h('td', {}, r.note || ''));
      }))));
    if (editable) {
      out.push(h('div', { class: 'prop-grid', style: 'grid-template-columns:minmax(110px,45%) 1fr;margin-top:4px' },
        h('label', {}, 'Profil adı'), h('input', { value: live.name, onchange: (e) => { if (e.target.value.trim()) { live.name = e.target.value.trim(); rerender(); } } }),
        h('label', {}, 'Kaynak'), h('input', { value: live.source || '', onchange: (e) => { live.source = e.target.value; rerender(); } }),
        h('label', {}, 'Doğrulandı'), h('label', { class: 'chk' }, h('input', { type: 'checkbox', checked: !live.verify, onchange: (e) => { live.verify = !e.target.checked; rerender(); } }), 'Değerleri birincil kaynaktan doğruladım')));
    }
  }
  out.push(h('p', { class: 'note' }, NOTE));
  el.replaceChildren(...out.filter(Boolean));
}

// ---------------- rapor ----------------
/** Elektrik hesap raporu bölümü (rapor seçeneği açıksa) */
export function reportSection(D, ctx = {}) {
  const raw = getHost()?.project?.()?.ext?.[KEY];
  if (!raw?.report) return;
  const f = ctx.f || ((v, d = 2) => (v == null || !isFinite(v) ? '—' : (+v).toLocaleString('tr-TR', { maximumFractionDigits: d })));
  const A = computeDemand({ list: ctx.list, res: ctx.res, source: ctx.src !== undefined ? ctx.src : undefined, st: readView(raw) });
  const { sum, trafo } = A;
  D.heading('Talep katsayıları ve yük özeti', 2);
  D.table([{ t: 'Pano', w: 22 }, { t: 'Kurulu kW', w: 14, align: 'right' }, { t: 'Pk kW', w: 12, align: 'right' }, { t: 'Yöntem', w: 34 }, { t: 'k', w: 10, align: 'right' }, { t: 'Talep kW', w: 14, align: 'right' }, { t: 'kVA', w: 12, align: 'right' }, { t: 'I A', w: 12, align: 'right' }],
    sum.panels.map((p) => [`${'· '.repeat(p.depth)}${p.name}`, f(p.installed), f(p.Pk), p.method === 'profil' ? p.profileName : 'pano ks', f(p.k, 3), f(p.Pt), f(p.S), f(p.I, 1)]), { pt: 7.4 });
  for (const p of sum.panels.filter((x) => x.classes)) {
    D.para(`${p.name}: ` + p.classes.map((c) => `${c.label} ${f(c.P)} kW → ${f(c.Pd)} kW (${c.text})`).join('; ') + '.', 7.6);
  }
  const b = sum.building;
  D.para(`Bina: kurulu ${f(b.installed)} kW, talep ${f(b.Pd)} kW / ${f(b.Sd)} kVA, cos φ ${f(b.cos, 3)}, I = ${f(b.I, 1)} A${b.buildingFactor !== 1 ? ` (kök panolar arası eşzamanlılık ${f(b.buildingFactor, 3)})` : ''}.`, 8.5, { bold: true });
  if (trafo?.ok && trafo.Sr) D.para(`Trafo önerisi: ${f(trafo.load, 1)} kVA × (1 + ${f(trafo.reserve, 2)}) / ${f(trafo.bmax, 2)} → ${trafo.n > 1 ? trafo.n + ' × ' : ''}${f(trafo.Sr, 0)} kVA.`, 8.5);
  const ver = [...new Set(sum.panels.filter((p) => p.method === 'profil' && p.verify).map((p) => p.profileName))];
  if (ver.length) { D.para(`Uyarı: ${ver.join(', ')} kullanıcı doğrulamalı profildir; katsayılar yürürlükteki mevzuat ve EDAŞ koşullarıyla doğrulanmalıdır.`, 7.8, { color: '0.55 0.4 0.05' }); ctx.issues?.push?.(`Talep profili doğrulanmalı: ${ver.join(', ')}`); }
  D.para(NOTE, 7.2, { color: '0.3 0.3 0.35' });
}
registerReportSection(reportSection);

// ---------------- kayıtlar ----------------
registerCommand(['TALEP', 'TALEPKATSAYISI', 'TALEPKATSAYI', 'YUKOZETI', 'YÜKÖZETİ', 'YUKOZET', 'DEMAND', 'DEMANDFACTOR', 'LOADSUMMARY'], 'demand');
registerCommand(['TALEPCSV', 'YUKOZETICSV', 'YÜKÖZETİCSV', 'LOADSUMMARYCSV'], 'demandcsv');
registerCommand(['TALEPPROFIL', 'TALEPPROFİL', 'DEMANDPROFILE'], 'demandprofile');
registerAction('demand', () => showTab());
registerAction('demandcsv', () => { exportCsv().catch((err) => getHost()?.toast?.(`Yük özeti CSV: ${err.message}`, true)); });
registerAction('demandprofile', () => { importProfileFlow().catch((err) => getHost()?.toast?.(err.message, true)); });
registerMenuItem({ label: 'Talep katsayıları ve yük özeti — TALEP', kbd: 'TALEP', run: () => getHost().editor.run('demand') });
registerExportItem({ label: 'Yük özeti (CSV)…', kbd: 'TALEPCSV', run: () => getHost().editor.run('demandcsv') });
registerTab({ key: KEY, label: 'Talep', render: (el) => { panelEl = el; try { render(el); } catch (err) { console.warn('Talep sekmesi', err); } } });
// LISP: (vc:demand "TP-1") → talep kW · (vc:demand) → bina talebi kW
registerLispInstaller((lisp) => {
  if (typeof lisp?.def !== 'function') return;
  lisp.def('VC:DEMAND', ([name]) => {
    const { sum } = computeDemand();
    if (name == null) return +sum.building.Pd.toFixed(3);
    const p = sum.panels.find((x) => x.name === String(name));
    return p ? +p.Pt.toFixed(3) : null;
  });
});

export const _internal = { KEY, NOTE, pickText };
