// Arıza simülasyonu ve seçicilik canlandırması (Dalga 3C, S10) — arayüz. Saf mantık: src/net/faultsim.js
// Kural paketi: src/rules/faultsim.js · Belge: docs/features/faultsim.md
//   ARIZASIM, FAULTSIM          pano / devre / yük sembolüne tıklayın ya da ad yazın (TP-1, TP-1/3): o noktada Ik3 / Ik1
//                               arızası; yol üzerindeki korumaların açma süreleri, ilk açan, seçicilik, zaman çizelgesi ve
//                               enerjisiz kalanlar. Enerjisiz bölge ETKI kaplamasıyla (src/ext/impact.js) çizimde gösterilir.
//                               [Tara(T)/Kapat(K)]
//   ARIZATARA, FAULTSCAN        ağ çapında tarama: her devre ucu ve bara için simülasyon; seçici olmayanlar listesi + CSV
//   ARIZATARACSV, FAULTSCANCSV  taramayı CSV olarak dışa aktarır (menüde kendi öğesi)
//   ARIZAKAPAT, FAULTCLEAR      arıza kaplamasını kaldırır (ETKIKAPAT ile aynı kaplama)
// Ayarlar (durumlar, Δt, cihaz atamaları, kural denetimi) proje verisinde saklanır: project.ext.faultsim (.vcad).
import {
  registerCommand, registerTool, registerAction, registerMenuItem, registerExportItem, registerInit, extData, getHost, drawingName, onActiveDoc,
} from '../ext-api.js';
import { buildNetGraph, nodeOfEntity, resolveTarget, simulateOpen, powerMismatches, withLargerPower } from '../netgraph.js';
import { buildNetModel, resolveBus, netLabel } from '../net/model.js';
import { modesOf, NORMAL_MODE } from '../net/opmodes.js';
import {
  FAULTSIM_KEY, FAULT_CASES, FAULT_CASE_KEYS, normalizeFaultSettings, prepareFaultSim, simulateFault, scanFaults, faultCsv, scanCsv, inOutLang,
  fmtA, fmtT, PRESET_NOTE,
} from '../net/faultsim.js';
import { registerFaultPack } from '../rules/faultsim.js';
import { followName } from '../tcc/devices.js';
import { SEVERITY_TR } from '../rules.js';
import { lookup as catLookup } from './catalog.js';
import { labelKey } from '../electrical.js';
import { t, tn, getLang, getOutLang, numLocale, localeNum } from '../i18n.js';
import { girilen } from '../karar.js';
// src/ext/impact.js tembel yüklenir (kaplama): statik içe aktarma onu bu dosyadan önce çalıştırıp menü / kanca kayıt
// sırasını değiştirirdi (main.js src/ext/*.js'i alfabetik yükler).

const FOLD = { İ: 'I', Ç: 'C', Ş: 'S', Ğ: 'G', Ü: 'U', Ö: 'O' };
const up = (s) => String(s).trim().toLocaleUpperCase('tr-TR').replace(/[İÇŞĞÜÖ]/g, (c) => FOLD[c]);
const nf = (v, d = 2) => (v == null || v === '' || !isFinite(+v) ? '—' : localeNum(+v, numLocale(), d));
const lookup = (id) => { try { return catLookup(id) || null; } catch { return null; } };

/** Oturum durumu (proje değişmez): son sonuç, seçili durum, canlandırma zamanlayıcısı, tarama önbelleği */
export const FS = { last: null, node: null, caseIdx: 0, anim: 0, scan: null, scanSig: null, modeId: null, I: null, saved: null, overlayKeys: null };

// ---------------- kayıtlar ----------------
registerCommand(['ARIZASIM', 'ARIZASİM', 'FAULTSIM', 'ARIZASIMULASYONU', 'ARIZASİMÜLASYONU', 'SECICILIKSIM', 'SEÇİCİLİKSİM'], 'faultsim');
registerCommand(['ARIZATARA', 'FAULTSCAN', 'SECICILIKTARA', 'SEÇİCİLİKTARA'], 'faultscan');
registerCommand(['ARIZATARACSV', 'FAULTSCANCSV', 'SECICILIKTARACSV', 'SEÇİCİLİKTARACSV'], 'faultscancsv');
registerCommand(['ARIZAKAPAT', 'FAULTCLEAR'], 'faultclear');
registerAction('faultsim', (ed) => {
  if (ed.sel?.size === 1) {
    const C = context();
    const node = nodeOfId(C, [...ed.sel][0]);
    if (node) { runAt(node); return; }
  }
  ed.run('faultsimpick');
});
registerTool('faultsimpick', (ed) => pickTool(ed));
registerAction('faultscan', () => guard(scanDialog));
registerAction('faultscancsv', () => guard(() => exportScan()));
registerAction('faultclear', (ed) => { stopAnim(); guard(async () => { await clearOverlay(); ed?.app?.message?.(t('Arıza kaplaması kaldırıldı')); }); });
registerMenuItem({ label: t('Arıza simülasyonu / seçicilik canlandırması — ARIZASIM'), kbd: 'ARIZASIM', run: () => getHost().editor.run('faultsim') });
registerMenuItem({ label: t('Ağ çapında arıza / seçicilik taraması — ARIZATARA'), kbd: 'ARIZATARA', run: () => getHost().editor.run('faultscan') });
registerExportItem({ label: t('Arıza / seçicilik taraması (CSV)…'), kbd: 'ARIZATARACSV', run: () => getHost().editor.run('faultscancsv') });

function guard(fn) {
  const H = getHost();
  return Promise.resolve().then(fn).catch((err) => { console.error(err); H?.toast?.(t('Arıza simülasyonu: {message}', { message: err.message }), true); });
}

// ---------------- ayarlar ----------------
let fallback = null;
let saveTimer = null;
const persist = () => { clearTimeout(saveTimer); saveTimer = setTimeout(() => { try { getHost()?.saveProject?.(); } catch { /* yok say */ } }, 250); };
/** Yazılabilir ayar nesnesi (proje varsa project.ext.faultsim) */
function stateObj() {
  const H = getHost();
  return H?.project?.() ? extData(FAULTSIM_KEY, {}) : (fallback ||= {});
}
/** Normalize ayar (salt okuma; proje verisi oluşturmaz) */
export function settings() {
  const raw = getHost()?.project?.()?.ext?.[FAULTSIM_KEY] ?? fallback;
  return normalizeFaultSettings(raw ? JSON.parse(JSON.stringify(raw)) : null);
}
/** Ayarı yazar (normalize ederek) */
function saveSettings(next) {
  const st = stateObj();
  const n = normalizeFaultSettings(next);
  for (const k of Object.keys(st)) delete st[k];
  Object.assign(st, JSON.parse(JSON.stringify(n)));
  FS.scanSig = null;
  persist();
  return n;
}

// ---------------- model ----------------
const mdoc = () => getHost()?.modelDoc || getHost()?.doc;
/** Geçerli çizim + pano projesi + ağ verisi: netgraph (G) ve ağ modeli (M) */
function context({ drawing = true } = {}) {
  const H = getHost();
  const project = H.project?.() || { list: [] };
  const G = buildNetGraph(drawing ? H.modelDoc : null, project);
  const M = buildNetModel({ project, graph: G, net: mdoc()?.net });
  return { H, project, G, M };
}
function modeOf(M, id = FS.modeId) {
  const ms = modesOf(M);
  return ms.find((m) => m.id === id) || ms.find((m) => m.id === M.net.activeMode) || ms[0] || NORMAL_MODE;
}
function simOptions(C, mode) {
  const ext = C.project?.ext || {};
  return {
    // çizimdeki güç cetveldekinden büyükse otomatik cihaz akımları da büyük güçle
    mode, project: C.project && { ...C.project, list: withLargerPower(C.project.list, powerMismatches(C.G)) }, settings: settings(), sc: mdoc()?.sc2, catalog: lookup,
    tcc: Array.isArray(ext.tcc?.devices) ? ext.tcc.devices.map(followName) : [], table: Array.isArray(ext.tcc?.table) ? ext.tcc.table : [],
  };
}

/** netgraph anahtarı → ağ modeli arıza düğümü (bara / devre ucu). Şalterden aşağı, sembol / güzergâhtan yukarı iner. */
export function nodeFromGraphKey(G, M, key) {
  let k = key;
  const isFault = (x) => { const n = M.nodes.get(x); return n && (n.kind === 'load' || n.kind === 'bus'); };
  for (let guard = 0; k != null && guard < 1e4; guard++) {
    if (isFault(k)) return k;
    const n = G.nodes.get(k);
    if (!n) return null;
    if (n.kind === 'breaker') { k = n.children.find((c) => G.nodes.get(c)?.kind !== 'load' && G.nodes.get(c)?.kind !== 'route') ?? null; continue; }
    if (n.kind === 'source' || n.kind === 'transformer') return null;
    k = n.parent;
  }
  return null;
}
/** Yazılı hedef → düğüm: model kimliği, bara adı, devre (TP-1/3), netgraph adları */
export function resolveFaultNode(G, M, text) {
  const s = String(text ?? '').trim();
  if (!s) return null;
  if (M.nodes.has(s) && M.nodes.get(s).kind !== 'source') return s;
  if (M.nodes.get(`C:${s}`)?.kind === 'load') return `C:${s}`;
  const b = resolveBus(M, s);
  if (b) return b;
  const k = resolveTarget(G, s);
  return k ? nodeFromGraphKey(G, M, k) : null;
}
const sheetOf = (H) => (!H.app?.inLayout ? 'Model' : H.modelDoc?.layouts?.[H.app.layoutIndex]?.name || H.modelDoc?.layouts?.find((L) => L._doc === H.doc)?.name || 'Model');
function nodeOfId(C, id) {
  const k = nodeOfEntity(C.G, id, sheetOf(C.H));
  if (k) return nodeFromGraphKey(C.G, C.M, k);
  const e = C.H.doc?.items?.get(id)?.e;
  if (e?.type === 'TEXT') { const k = labelKey(e.text); if (k) return resolveFaultNode(C.G, C.M, k); }
  return null;
}

// ---------------- hesap ----------------
/** Düğümde simülasyon (oturum sonucunu günceller) */
export function compute(node, { I = FS.I } = {}) {
  const C = context();
  const mode = modeOf(C.M);
  const R = simulateFault(C.M, node, { ...simOptions(C, mode), I });
  FS.last = { R, C, mode };
  FS.node = node;
  if (FS.caseIdx >= R.cases.length) FS.caseIdx = 0;
  return FS.last;
}
function runAt(node, { caseIdx = null } = {}) {
  const H = getHost();
  // ilk çalıştırma: ayarlar projeye yazılır (çalışma kurulmuş sayılır; ağ taraması kural denetimine katılır — kapatılabilir)
  if (H?.project?.() && !H.project().ext?.[FAULTSIM_KEY]) saveSettings(settings());
  if (node !== FS.node) { FS.I = null; FS.caseIdx = 0; } // elle akım yalnız aynı noktadaki yeniden hesaplar için korunur
  if (caseIdx != null) FS.caseIdx = caseIdx;
  const { R } = compute(node);
  if (!R.cases[FS.caseIdx]?.I) { // bu noktada olamayan durum (tek fazlı devrede Ik3) açılmaz; akımı olup hiçbir cihazı açtırmayan durum ise gösterilir
    const i = R.cases.findIndex((x) => x.first), j = i >= 0 ? i : R.cases.findIndex((x) => x.I);
    if (j >= 0) FS.caseIdx = j;
  }
  const c = R.cases[FS.caseIdx]; // pencere ile çizimdeki kaplama aynı durumu gösterir
  H.app?.message?.(`ARIZASIM ${R.label}: ${R.cases.map((x) => `${x.label}: ${x.I ? fmtA(x.I) : x.reason || '—'}${x.first ? ` → ${selText(x)}` : ''}`).join(' · ')}`);
  overlayOf(c);
  return guard(() => simDialog());
}

// ---------------- kaplama (ETKI kaplaması yeniden kullanılır) ----------------
/** Çizimdeki kaplama seçili durumundur: açan cihaz yoksa önceki durumun (noktanın, ayarın) kaplaması kalmaz */
const overlayOf = (c) => { if (c?.first || FS.overlayKeys?.length) guard(() => showOverlay(c?.first ? c.trips : [])); };
// Kullanıcının ETKI / SALTERAC ile kurduğu "şalteri aç" simülasyonu ilk arıza kaplamasında saklanır ve ARIZAKAPAT'ta geri
// yüklenir (FS.saved). Kullanıcı arada ETKI durumunu değiştirdiyse (açık küme son arıza kaplamasından farklı) geri yükleme yapılmaz.
const sameSet = (set, arr) => set.size === arr.length && arr.every((k) => set.has(k));
/** Açan şalterleri ETKI "şalteri aç" kaplamasına yazar: enerjisiz kalanlar kırmızı kesikli (çizim değişmez) */
export async function showOverlay(trips) {
  const I = await import('./impact.js');
  const H = getHost();
  const G = FS.last?.C?.G || buildNetGraph(H.modelDoc, H.project());
  const keys = (trips || []).filter((k) => G.nodes.has(k));
  const S = I.S;
  if (FS.saved && !sameSet(S.open, FS.overlayKeys || [])) FS.saved = null; // kullanıcı arada ETKI durumunu değiştirdi
  if (!FS.saved) FS.saved = { open: [...S.open], target: S.target, rep: S.rep };
  S.G = G; S.stale = true; S.target = null; S.rep = null;
  S.open.clear();
  for (const k of keys) S.open.add(k);
  S.sim = keys.length ? simulateOpen(G, keys) : null;
  FS.overlayKeys = keys;
  H.renderer?.request?.();
  return S.sim;
}
async function clearOverlay() {
  const I = await import('./impact.js');
  const S = I.S;
  const sv = FS.saved && sameSet(S.open, FS.overlayKeys || []) ? FS.saved : null;
  FS.saved = null; FS.overlayKeys = null;
  S.open.clear(); S.sim = null; S.rep = null; S.target = null;
  if (sv) {
    // önceki ETKI simülasyonu geri yüklenir (yeni grafikte olmayan anahtarlar atılır)
    const G = S.G;
    for (const k of sv.open) if (!G || G.nodes.has(k)) S.open.add(k);
    S.sim = S.open.size && G ? simulateOpen(G, [...S.open]) : null;
    if (sv.target && (!G || G.nodes.has(sv.target))) { S.target = sv.target; S.rep = sv.rep; }
    S.stale = true;
  }
  getHost()?.renderer?.request?.();
  return !!sv;
}
/** Seçicilik yargısı: null (çok yönlü besleme ya da eksik kablo verisi) "seçici değil" değildir */
const selText = (x) => (x.selective ? t('seçici') : x.selective === false ? t('SEÇİCİ DEĞİL') : t('seçicilik kontrol edilemedi'));
function stopAnim() { clearTimeout(FS.anim); FS.anim = 0; }
/** Zaman çizelgesini adım adım oynatır: her açmada kaplama güncellenir, komut satırına olay yazılır */
export function animate(c, { step = 900 } = {}) {
  stopAnim();
  const H = getHost();
  if (!c?.timeline?.length) { H.app?.message?.(t('Canlandırılacak olay yok (arıza akımı ya da açan cihaz yok)'), true); return; }
  const ev = c.timeline;
  const opened = [];
  let i = 0;
  const tick = () => {
    if (i >= ev.length) { FS.anim = 0; H.app?.message?.(tn('Canlandırma bitti — {v}; enerjisiz {n} devre ({kW} kW)', c.deenergized.loads.length, { v: selText(c), kW: nf(c.deenergized.kW, 3) })); return; }
    const e = ev[i++];
    if (e.kind === 'trip' && e.sw) { opened.push(e.sw); guard(() => showOverlay([...opened])); }
    H.app?.message?.(`t = ${fmtT(e.t)}: ${e.text}`);
    FS.anim = setTimeout(tick, step);
  };
  guard(() => showOverlay([]));
  tick();
}

// ---------------- komut satırı aracı ----------------
function pickTool(ed) {
  const tt = {
    picking: true,
    prompt: t('ARIZASIM — Arıza noktası: pano, devre ya da yük sembolü seçin veya ad yazın (TP-1, TP-1/3) [Tara(T)/Kapat(K)]:'),
    onPoint(p) {
      const C = context();
      let node = null;
      for (const c of ed.hitCandidates(p[0], p[1], ed.tol(8))) { node = nodeOfId(C, c.id); if (node) break; }
      if (!node) { ed.app?.message?.(t('Arıza noktası bulunamadı — pano / yük sembolü, linye güzergâhı veya etiketine tıklayın'), true); return; }
      ed.finishTool();
      runAt(node);
    },
    onValue(s) {
      const v = up(s);
      if (/^(T|TARA|SCAN)$/.test(v)) { ed.finishTool(); guard(scanDialog); return true; }
      if (/^(K|KAPAT|CLEAR)$/.test(v)) { ed.finishTool(); ed.run('faultclear'); return true; }
      const C = context();
      const node = resolveFaultNode(C.G, C.M, s);
      if (!node) {
        if (ed.inputHook?.(s)) return true;
        const p = ed.parsePoint?.(s);
        if (p) { tt.onPoint(p); return true; }
        ed.app?.message?.(t('"{s}" bulunamadı — pano adı (TP-1) ya da devre (TP-1/3) yazın', { s }), true);
        return true;
      }
      ed.finishTool();
      runAt(node);
      return true;
    },
    finish() { ed.finishTool(); },
  };
  return tt;
}

// ---------------- pencereler ----------------
function sized(H, width, build) {
  const dlg = H.$?.('#dlg');
  const prev = dlg?.style?.width;
  if (dlg?.style) dlg.style.width = width;
  return H.openDlg(build).finally(() => { if (dlg?.style) dlg.style.width = prev; });
}
const fileBase = () => String(drawingName() || 'cizim').replace(/\.[^.]+$/, '') || 'cizim';
function saveCsv(H, name, text) { return H.saveBlob(name, text, 'text/csv', [{ name: 'CSV (Excel)', extensions: ['csv'] }]); }
const STATUS_COLOR = (d) => (d.first ? 'var(--ok)' : d.trips ? 'var(--danger)' : 'inherit');

async function simDialog() {
  const H = getHost(), { h } = H;
  if (!FS.last) return null;
  const { R, C, mode } = FS.last;
  const st = settings();
  const tccDevs = Array.isArray(C.project?.ext?.tcc?.devices) ? C.project.ext.tcc.devices.map(followName) : [];
  return sized(H, 'min(980px, 97vw)', (f, resolve, close) => {
    const end = () => { resolve(null); close(); };
    const rerun = () => { end(); setTimeout(() => { const { R: r2 } = compute(FS.node); overlayOf(r2.cases[FS.caseIdx] || r2.cases[0]); guard(simDialog); }, 0); };
    const c = R.cases[FS.caseIdx] || R.cases[0];
    const td = (v, a = {}) => h('td', a, v);
    const assign = (d) => {
      if (!tccDevs.length) return d.source;
      const cur = st.devices[d.id]?.tccId || '';
      return h('select', { title: t('TCC çalışmasındaki bir cihazı bu şaltere ata (otomatik: pano verisinden)'), onchange: (e) => {
        const next = settings();
        if (e.target.value) next.devices[d.id] = { tccId: e.target.value }; else delete next.devices[d.id];
        saveSettings(next); rerun();
      } }, h('option', { value: '' }, t('otomatik ({source})', { source: d.source })), ...tccDevs.map((x) => h('option', { value: x.id, selected: x.id === cur }, x.name || x.id)));
    };
    const devRows = (c?.devices || []).map((d) => h('tr', {},
      td(d.label), td(d.devLabel || h('span', { class: 'muted' }, d.devNote || t('cihaz yok'))), td(assign(d)),
      td(d.tmin == null ? '—' : fmtT(d.tmin), { class: 'n' }), td(d.tmax == null ? '—' : fmtT(d.tmax), { class: 'n' }),
      td(h('span', { style: `color:${STATUS_COLOR(d)};font-weight:${d.trips ? 700 : 400}` }, d.status))));
    const tl = (c?.timeline || []).map((e) => h('tr', {}, td(fmtT(e.t), { class: 'n', style: 'white-space:nowrap' }), td(h('span', { style: e.nonSelective ? 'color:var(--danger)' : e.first ? 'color:var(--ok)' : '' }, e.text))));
    const offs = (c?.deenergized?.loads || []).map((k) => netLabel(C.M, k));
    const caseTabs = R.cases.map((x, i) => h('button', { class: 'btn small' + (i === FS.caseIdx ? ' primary' : ''), type: 'button', onclick: () => { FS.caseIdx = i; end(); overlayOf(x); setTimeout(() => guard(simDialog), 0); } },
      `${x.label}${x.I ? ` ${fmtA(x.I)}` : ''}${x.selective === false ? ' ✗' : x.selective ? ' ✓' : x.first ? ' ?' : ''}`));
    const modes = modesOf(C.M);
    const summary = !c ? t('Durum yok.') : !c.I ? t('Akım yok: {reason}', { reason: c.reason || '—' }) : !c.first ? t('{I} — hiçbir koruma kesin açmıyor', { I: fmtA(c.I) }) :
      c.cleared === false ? t('{I} — ilk açan: {v}; ARIZA TEMİZLENMİYOR ({feeds}. besleme yolunda açan koruma yok)', { I: fmtA(c.I), v: C.M.switches.get(c.first)?.label || c.first, feeds: c.feeds }) :
      c.cableMissing?.length ? t('En çok {I} — seçicilik ve temizleme KONTROL EDİLEMEDİ; eksik veri: {list}', { I: fmtA(c.I), list: c.cableMissing.join(', ') }) :
      t('{I} — ilk açan: {v}, temizleme en geç {v2}; {v3}', { I: fmtA(c.I), v: C.M.switches.get(c.first)?.label || c.first, v2: fmtT(c.clearTime), v3: c.selective ? t('SEÇİCİ (yalnız en yakın koruma açıyor)') : c.selective == null && c.missing?.length ? t('seçicilik KONTROL EDİLEMEDİ — açma verisi olmayan cihaz: {list}', { list: c.missing.map((id) => C.M.switches.get(id)?.label || id).join(', ') }) : c.selective == null ? t('seçicilik BELİRSİZ — {feeds} besleme yolu, {n} cihaz açar', { feeds: c.feeds, n: c.trips.length }) : tn('SEÇİCİ DEĞİL — {n} cihaz açabilir', c.trips.length) });
    f.append(
      h('h2', {}, t('Arıza simülasyonu — {label}', { label: R.label })),
      h('div', { class: 'actions', style: 'flex-wrap:wrap;gap:6px;justify-content:flex-start' },
        h('label', {}, t('İşletme modu '), h('select', { onchange: (e) => { FS.modeId = e.target.value; rerun(); } }, ...modes.map((m) => h('option', { value: m.id, selected: m.id === mode.id }, m.name)))),
        h('label', { title: t('Seçicilik zaman payı (alt cihazın en geç süresi + Δt < üst cihazın en erken süresi)') }, ' Δt [s] ', h('input', { type: 'number', min: 0, max: 2, step: 0.01, value: String(st.dt), style: 'width:70px', onchange: (e) => { const v = girilen(e.target, st.dt, H.toast); if (v != null) { saveSettings({ ...settings(), dt: v }); rerun(); } } })),
        h('label', { title: t('Boş bırakılırsa kısa devre hesabı kullanılır') }, t(' Elle akım [A] '), h('input', { type: 'number', min: 0, step: 1, value: FS.I ? String(FS.I) : '', style: 'width:90px', onchange: (e) => { FS.I = +e.target.value > 0 ? +e.target.value : null; rerun(); } })),
        ...FAULT_CASE_KEYS.map((k) => h('label', { title: FAULT_CASES[k].label }, ' ', h('input', { type: 'checkbox', checked: st.cases.includes(k), onchange: (e) => { const s2 = settings(); const set = new Set(s2.cases); if (e.target.checked) set.add(k); else set.delete(k); s2.cases = FAULT_CASE_KEYS.filter((x) => set.has(x)); if (!s2.cases.length) s2.cases = [k]; saveSettings(s2); rerun(); } }), ` ${k}`))),
      h('div', { class: 'actions', style: 'flex-wrap:wrap;gap:4px;justify-content:flex-start' }, ...caseTabs),
      h('p', { style: `font-size:13px;color:${c?.selective === false || c?.cleared === false || (c?.I && !c?.first) ? 'var(--danger)' : 'inherit'}` }, summary),
      h('div', { class: 'section-title' }, t('Besleme yolundaki koruma cihazları (kaynaktan arızaya)')),
      h('div', { style: 'max-height:28vh;overflow:auto' }, h('table', { class: 'count-table' },
        h('thead', {}, h('tr', {}, ...[t('Şalter'), t('Cihaz (TCC modeli)'), t('Cihaz kaynağı'), 'tmin', 'tmax', t('Durum')].map((x) => h('th', {}, x)))), h('tbody', {}, ...devRows))),
      h('div', { class: 'section-title' }, t('Zaman çizelgesi')),
      tl.length ? h('div', { style: 'max-height:22vh;overflow:auto' }, h('table', { class: 'count-table' }, h('tbody', {}, ...tl))) : h('p', { class: 'muted' }, '—'),
      h('div', { class: 'section-title' }, tn('Enerjisiz kalanlar ({n} devre, {kW} kW)', offs.length, { kW: nf(c?.deenergized?.kW, 3) })),
      h('p', { style: 'font-size:12px' }, offs.join(', ') || '—'),
      c?.selectiveLoss?.loads?.length ? h('p', { style: 'font-size:12px;color:var(--danger)' }, t('Seçicilik kaybının ek etkisi: {v} ({kW} kW)', { v: c.selectiveLoss.loads.map((k) => netLabel(C.M, k)).join(', '), kW: nf(c.selectiveLoss.kW, 3) })) : '',
      ...(c?.notes || []).map((n) => h('p', { class: 'note' }, n)),
      R.findings.length ? h('div', {}, h('div', { class: 'section-title' }, t('Bulgular')), ...R.findings.map((x) => h('p', { style: 'font-size:12px' }, h('b', {}, `${SEVERITY_TR[x.severity] || x.severity} ${x.code}: `), x.message))) : '',
      h('p', { class: 'note' }, t('Arıza akımı: IEC 60909-0 (KISADEVRE ayarları, "{name}" modu); açma süreleri TCC modelleri ({PRESET_NOTE}). Radyal kabul: yol üzerindeki her cihazdan arıza akımının tamamı geçer. Enerjisiz kalanlar ETKI ile aynı yöntemle bulunur ve çizimde kırmızı kesikli gösterilir; çizim değişmez.', { name: mode.name, PRESET_NOTE })),
      h('div', { class: 'actions', style: 'flex-wrap:wrap' },
        h('button', { class: 'btn', type: 'button', disabled: !c?.timeline?.length, title: t('Olayları sırayla oynat: açmalar çizimde kaplamaya eklenir'), onclick: () => { end(); animate(c); } }, t('Canlandır')),
        h('button', { class: 'btn', type: 'button', disabled: !c?.first, onclick: () => { guard(() => showOverlay(c.trips)); end(); } }, t('Çizimde göster')),
        h('button', { class: 'btn', type: 'button', onclick: () => saveCsv(H, `${fileBase()}_ariza.csv`, faultCsv(C.M, inOutLang(() => simulateFault(C.M, FS.node, { ...simOptions(C, modeOf(C.M)), I: FS.I })))) }, 'CSV'),
        h('button', { class: 'btn', type: 'button', onclick: () => { end(); guard(scanDialog); } }, t('Ağı tara')),
        h('label', { title: t('Ağ taraması bulgularını kural denetimine (MESAJLAR) kat') }, h('input', { type: 'checkbox', checked: st.rule, onchange: (e) => saveSettings({ ...settings(), rule: e.target.checked }) }), t(' Kural denetimine kat')),
        h('span', { style: 'flex:1' }),
        h('button', { class: 'btn', type: 'button', onclick: () => { stopAnim(); guard(clearOverlay); end(); } }, t('Kaplamayı kaldır')),
        h('button', { class: 'btn primary', type: 'button', autofocus: true, onclick: end }, t('Kapat'))));
  });
}

/** Ağ taraması (oturum önbellekli; imza: proje + ağ verisi + kısa devre ayarları + mod) */
export function runScan({ drawing = false } = {}) {
  const C = context({ drawing });
  const mode = modeOf(C.M);
  let sig = null;
  try { sig = JSON.stringify([C.project, mdoc()?.net ?? null, mdoc()?.sc2 ?? null, mode.id, drawing]); } catch { sig = null; }
  if (sig && FS.scan && FS.scanSig === sig) return { S: FS.scan, C };
  const o = simOptions(C, mode);
  const ctx = prepareFaultSim(C.M, o);
  const S = scanFaults(C.M, { ctx });
  FS.scan = S; FS.scanSig = sig;
  return { S, C };
}
/** CSV için tarama: çıktı dili arayüz dilinden farklıysa bulgular o dilde yeniden üretilir */
const scanOut = (C, S) => (getOutLang() === getLang() ? S : inOutLang(() => scanFaults(C.M, { ctx: prepareFaultSim(C.M, simOptions(C, modeOf(C.M))) })));
async function exportScan() {
  const H = getHost();
  const { S, C } = runScan();
  return saveCsv(H, `${fileBase()}_ariza_taramasi.csv`, scanCsv(C.M, scanOut(C, S)));
}

async function scanDialog() {
  const H = getHost(), { h } = H;
  const { S, C } = runScan();
  const lab = (id) => C.M.switches.get(id)?.label || id;
  const bad = S.rows.flatMap((r) => r.cases.filter((c) => c.selective === false || c.cleared === false || (c.I && !c.first)).map((c) => ({ r, c })));
  return sized(H, 'min(980px, 97vw)', (f, resolve, close) => {
    const end = () => { resolve(null); close(); };
    const rows = bad.map(({ r, c }) => h('tr', { title: t('Bu noktada simülasyonu aç'), onclick: () => { end(); runAt(r.node, { caseIdx: Math.max(0, settings().cases.indexOf(c.kase)) }); } },
      h('td', {}, r.label), h('td', {}, c.label), h('td', { class: 'n' }, fmtA(c.I)),
      h('td', {}, c.first ? (c.cleared === false ? h('span', { style: 'color:var(--danger)' }, t('{v} — temizlenmiyor', { v: lab(c.first) })) : lab(c.first)) : h('span', { style: 'color:var(--danger)' }, t('açan yok'))),
      h('td', {}, c.trips.filter((x) => x !== c.first).map(lab).join(', ') || '—'),
      h('td', { class: 'n' }, String(c.selectiveLoss?.loads?.length ?? 0))));
    f.append(
      h('h2', {}, t('Arıza / seçicilik taraması — {nodes} düğüm, {nonSelective} seçici değil', { nodes: S.counts.nodes, nonSelective: S.counts.nonSelective })),
      h('p', { class: 'muted', style: 'font-size:12px' }, t('"{name}" modu; durumlar: {v}. Ek enerjisiz: yalnız en yakın koruma açsaydı enerjili kalacak devre sayısı.', { name: S.mode.name, v: settings().cases.join(', ') })),
      bad.length ? h('div', { style: 'max-height:55vh;overflow:auto' }, h('table', { class: 'count-table' },
        h('thead', {}, h('tr', {}, ...[t('Arıza noktası'), t('Durum'), t('Akım'), t('İlk açan'), t('Ayrıca açabilen'), t('Ek enerjisiz')].map((x) => h('th', {}, x)))), h('tbody', {}, ...rows)))
        : S.counts.unchecked ? '' : !S.counts.nodes ? h('p', {}, t('Taranacak nokta yok: denetim yapılmadı.')) : h('p', {}, t('Tüm taranan noktalarda yalnız en yakın koruma açıyor (seçici).')),
      S.counts.unchecked ? h('p', { style: 'color:var(--unchecked)' }, t('{n} noktada seçicilik kontrol edilemedi (eksik veri ya da çok yönlü besleme); ayrıntı bulgularda.', { n: S.counts.unchecked })) : '',
      h('p', { class: 'note' }, t('Bulgular: {n} (ARIZA.SECICILIK, ARIZA.ACMAYOK, ARIZA.VERI). "Kural denetimine kat" açıksa MESAJLAR paletinde de görünür.', { n: S.findings.length })),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => saveCsv(H, `${fileBase()}_ariza_taramasi.csv`, scanCsv(C.M, scanOut(C, S))) }, 'CSV'),
        h('button', { class: 'btn', type: 'button', onclick: () => { end(); H.editor?.run?.('messages'); } }, t('Mesajlar')),
        h('span', { style: 'flex:1' }),
        h('button', { class: 'btn primary', type: 'button', autofocus: true, onclick: end }, t('Kapat'))));
  });
}

// ---------------- kural paketi ----------------
/** Kural paketi sağlayıcısı: çalışma kurulmuşsa (project.ext.faultsim var) ve kural açıksa ağ taraması */
export function rulePackSource() {
  const H = getHost();
  const raw = H?.project?.()?.ext?.[FAULTSIM_KEY];
  if (!raw || raw.rule === false) return null;
  try { return runScan().S; } catch { return null; }
}
try { registerFaultPack(rulePackSource); } catch (err) { console.warn('Arıza simülasyonu kural paketi kaydedilemedi', err); }

registerInit((H) => {
  if (typeof H?.modelDoc?.on !== 'function') return;
  onActiveDoc((k) => { if (k === 'load') { stopAnim(); FS.last = null; FS.node = null; FS.scan = null; FS.scanSig = null; FS.modeId = null; FS.I = null; FS.saved = null; FS.overlayKeys = null; } }, H);
});
