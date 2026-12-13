// SEMAURET — devre / motor listesinden çok hatlı şema sayfası üretimi (arayüz).
// Saf mantık: src/schemgen.js · Yerleşik makrolar: src/schemgen-macros.js · Belge: docs/features/schemgen.md
//
// Komutlar:
//   SCHEMGEN, SEMAURET, SEMAOLUSTUR     pano projesindeki devrelerden şema sayfaları üret / yeniden üret (diyalog)
//   SCHEMLOCK, SEMAKILIT                etkin SEMAURET sayfasını kilitle / kilidi aç (yeniden üretimde korunur)
// Kalıcılık: .vcad → docExt.schemgen (ayarlar, kurallar, sayfa kayıtları); DXF → nesne başına VOLTCAD XDATA "schemgen"
// (sayfa / devre işareti; sayfa kayıtları DXF'e yazılmaz, yüklemede işaretlerden yeniden kurulur).
import {
  registerCommand, registerAction, registerMenuItem, registerNativeHook, registerLoadHook, registerXdataField, getHost,
} from '../ext-api.js';
import {
  planGeneration, applyGeneration, normalizeState, normalizeSettings, normalizeRules, circuitsFromPanels, previewRows, scanGenerated,
  setPageLock, validMarker, DEFAULT_RULES, STARTS, LOADS,
} from '../schemgen.js';
import { builtinMacros } from '../schemgen-macros.js';
import { crossrefFindings } from '../crossref.js';
import { library as vmacLibrary } from './macros.js';
import { newId } from '../editor.js';

/** Oturum durumu (testler de okur) */
export const S = { last: null };

// ---------------------------------------------------------------- kalıcılık

const hasState = (s) => !!s && ((s.pages && s.pages.length) || s.settings);
registerNativeHook({
  key: 'schemgen',
  save: (doc) => (hasState(doc.vcSchemgen) ? JSON.parse(JSON.stringify(normalizeState(doc.vcSchemgen))) : undefined),
  load: (doc, data) => { if (data && typeof data === 'object') doc.vcSchemgen = normalizeState(data); else delete doc.vcSchemgen; },
});
// DXF / DWG yüklemesi: önceki projenin kayıtları taşınmaz; sayfalar nesne işaretlerinden yeniden tanınır (scanGenerated)
registerLoadHook((db, doc) => { delete doc.vcSchemgen; });
registerXdataField({
  key: 'schemgen', label: 'SEMAURET sayfa / devre işareti',
  get: (e) => (validMarker(e?._sg) ? e._sg : ''),
  set: (e, v) => { if (validMarker(v)) e._sg = v; },
});

// ---------------------------------------------------------------- komutlar

registerCommand(['SCHEMGEN', 'SEMAURET', 'SEMAOLUSTUR'], 'schemgen');
registerCommand(['SCHEMLOCK', 'SEMAKILIT'], 'schemlock');
registerAction('schemgen', () => guard(dialog, 'SEMAURET'));
registerAction('schemlock', () => guard(() => toggleLock(), 'SEMAKILIT'));
registerMenuItem({ label: 'Şema sayfası üret (devre listesinden) — SEMAURET', kbd: 'SEMAURET', run: () => getHost().editor.run('SEMAURET') });
registerMenuItem({ label: 'Şema sayfasını kilitle / aç — SEMAKILIT', kbd: 'SEMAKILIT', run: () => getHost().editor.run('SEMAKILIT') });

function guard(fn, name) {
  const H = getHost();
  Promise.resolve().then(fn).catch((err) => { console.error(err); H.toast(`${name}: ${err.message}`, true); });
}
function refreshUi(H) {
  const md = H.modelDoc;
  if (H.app?.inLayout && !md.layouts?.[H.app.layoutIndex]) H.app.setLayout?.(-1);
  H.app?.renderLayoutTabs?.();
  H.renderer?.request?.();
}

// ---------------------------------------------------------------- uygulanabilir işlemler (testler de çağırır)

/** Kural tablosu ve makro kütüphanesi: proje ayarları → varsayılan; kütüphane = .vmac kütüphanesi (jenerik / proje / kullanıcı) */
export function context(H = getHost(), opt = {}) {
  const md = H.modelDoc;
  const st = normalizeState(md.vcSchemgen);
  const settings = normalizeSettings({ ...st.settings, ...(opt.settings || {}) });
  let library = opt.library;
  if (!library) { try { library = vmacLibrary(md).map((x) => x.macro); } catch { library = []; } }
  const rules = opt.rules ? normalizeRules(opt.rules) : settings.rules || DEFAULT_RULES;
  const circuits = opt.circuits || circuitsFromPanels(H.project?.()?.list || [], { only: opt.panels, overrides: settings.overrides });
  return { md, st, settings, library, rules, circuits };
}

/**
 * Şema sayfalarını üretir (tek geri alma adımı). Etkin pafta kaldırılacak bir SEMAURET sayfasıysa önce Model'e geçilir.
 * @param {{circuits?, panels?, settings?, rules?, library?}} opt
 * @returns {{pages, removed, kept, linked, plan, findings, text}}
 */
export function runGenerate(opt = {}, H = getHost()) {
  const { md, settings, library, rules, circuits } = context(H, opt);
  if (!circuits.length) throw new Error('Üretilecek devre yok (pano projesinde devre tanımlayın — PANO)');
  // kapsam: seçilen panolar (seçilmeyen panoların sayfaları silinmez); hepsi seçiliyse bütün kilitsiz sayfalar
  const all = (H.project?.()?.list || []).map((p) => p.name);
  const panels = opt.circuits && !opt.panels ? undefined
    : !opt.panels || all.every((n) => opt.panels.includes(n)) ? '*' : opt.panels;
  const plan = planGeneration(md, { circuits, settings, rules: opt.rules ? rules : undefined, library, panels });
  const cur = H.app?.inLayout ? md.layouts?.[H.app.layoutIndex] : null;
  if (cur && plan.removed.some((p) => p.L === cur)) H.app.setLayout?.(-1);
  const res = applyGeneration(md, plan, { lead: H.doc, newId, onChange: () => refreshUi(H) });
  const lockedKept = plan.kept.filter((k) => k.reason !== 'kapsam').map((k) => k.L.name);
  const scopeKept = plan.kept.filter((k) => k.reason === 'kapsam').map((k) => k.L.name);
  let findings = [];
  try { findings = crossrefFindings(md).filter((f) => f.severity !== 'info'); } catch (err) { console.warn('SEMAURET denetim', err); }
  const text = `SEMAURET: ${res.pages.length} sayfa (${res.pages.reduce((s, p) => s + p.circuits.length, 0)} devre)`
    + `${lockedKept.length ? ` · ${lockedKept.length} kilitli sayfa korundu (${lockedKept.join(', ')})` : ''}`
    + `${scopeKept.length ? ` · seçilmeyen panoların ${scopeKept.length} sayfasına dokunulmadı` : ''}`
    + `${res.removed.length ? ` · ${res.removed.length} sayfa yenilendi` : ''}`
    + `${plan.skipped.length ? ` · ${plan.skipped.length} devre atlandı` : ''}`
    + `${findings.length ? ` · ${findings.length} çapraz referans bulgusu (CAPRAZREF)` : ' · çapraz referans temiz'}`
    + `${plan.warnings.length ? ` · ${plan.warnings.length} uyarı` : ''}`;
  S.last = { ...res, plan, findings, text };
  return S.last;
}

/** Etkin paftanın kilidini değiştirir (ya da locked ile ayarlar) */
export function toggleLock(locked = null, H = getHost()) {
  const md = H.modelDoc;
  const L = H.app?.inLayout ? md.layouts?.[H.app.layoutIndex] : null;
  if (!L) throw new Error('Bir SEMAURET paftasına geçin (pafta sekmesi)');
  const g = scanGenerated(md).find((p) => p.L === L);
  if (!g) throw new Error(`"${L.name}" SEMAURET ile üretilmiş bir sayfa değil`);
  const want = locked == null ? g.reason !== 'kilit' : !!locked;
  const changed = setPageLock(md, L, want, { onChange: () => refreshUi(H) });
  const msg = changed ? `${L.name}: ${want ? 'kilitlendi — yeniden üretimde korunur' : 'kilit açıldı — yeniden üretimde yenilenir'}` : `${L.name}: değişiklik yok`;
  H.toast?.(msg);
  return changed;
}

// ---------------------------------------------------------------- diyalog

async function dialog() {
  const H = getHost(), { h } = H;
  const md = H.modelDoc;
  const panels = H.project?.()?.list || [];
  if (!panels.length) throw new Error('Pano projesi boş — önce PANO ile devre listesi oluşturun');
  const st = normalizeState(md.vcSchemgen);
  const settings = normalizeSettings(st.settings);
  const overrides = structuredClone(settings.overrides || {});
  let rulesText = JSON.stringify(settings.rules || DEFAULT_RULES, null, 1);
  const chosen = new Set(panels.map((p) => p.name));
  const dlg = H.$?.('#dlg');
  const prevW = dlg?.style.width;
  if (dlg) dlg.style.width = 'min(980px, calc(100vw - 24px))';
  const res = await H.openDlg((f, resolve, close) => {
    const prefix = h('input', { value: settings.prefix, style: 'width:90px' });
    const startPage = h('input', { type: 'number', min: '1', value: String(settings.startPage), style: 'width:70px' });
    const desc = h('input', { value: settings.desc, style: 'width:100%' });
    const fn = h('input', { value: settings.fn, placeholder: '=KUM', style: 'width:90px' });
    const byPanel = h('input', { type: 'checkbox', checked: settings.byPanel });
    const feeders = h('input', { type: 'checkbox', checked: settings.feeders });
    const rulesTa = h('textarea', { rows: 8, style: 'width:100%;font-family:monospace;font-size:11px' });
    rulesTa.value = rulesText;
    const ruleErr = h('div', { class: 'muted' });
    const table = h('div', { style: 'max-height:38vh;overflow:auto;border:1px solid var(--line, #444)' });
    const pagesInfo = h('div', { class: 'muted' });
    const panelBox = h('div', { class: 'row', style: 'gap:10px;flex-wrap:wrap' }, ...panels.map((p) => {
      const cb = h('input', { type: 'checkbox', checked: chosen.has(p.name), onchange: () => { if (cb.checked) chosen.add(p.name); else chosen.delete(p.name); draw(); } });
      return h('label', { class: 'row', style: 'gap:4px' }, cb, p.name);
    }));
    const curRules = () => {
      try { const r = normalizeRules(JSON.parse(rulesTa.value)); ruleErr.textContent = r.length ? `${r.length} kural` : 'Kural yok — varsayılanlar kullanılır'; return r.length ? r : DEFAULT_RULES; }
      catch (err) { ruleErr.textContent = `Kural tablosu okunamadı: ${err.message} — varsayılanlar kullanılır`; return DEFAULT_RULES; }
    };
    let library = [];
    try { library = vmacLibrary(md).map((x) => x.macro); } catch { library = []; }
    const draw = () => {
      const rules = curRules();
      const circuits = circuitsFromPanels(panels, { only: [...chosen], overrides });
      const rows = previewRows(circuits, rules, library, builtinMacros());
      table.replaceChildren(h('table', { class: 'tbl', style: 'font-size:11px;border-collapse:collapse;width:100%' },
        h('tr', {}, ...['Devre', 'Açıklama', 'Yük', 'P (kW)', 'Yol verme (elle)', 'Sürücü', 'Kural', 'Makro', 'Sütun'].map((tt) => h('th', { style: 'text-align:left' }, tt))),
        ...rows.map((r) => {
          const ov = overrides[r.key] || {};
          const sel = h('select', { onchange: () => { const o = { ...(overrides[r.key] || {}) }; if (sel.value) o.start = sel.value; else delete o.start; setOv(r.key, o); draw(); } },
            h('option', { value: '' }, 'Otomatik (kural)'), ...Object.entries(STARTS).map(([k, l]) => h('option', { value: k, selected: ov.start === k }, l)));
          const c = circuits.find((x) => x.key === r.key);
          const vfd = h('input', { type: 'checkbox', checked: !!c?.vfd, onchange: () => { const o = { ...(overrides[r.key] || {}) }; o.vfd = vfd.checked; setOv(r.key, o); draw(); } });
          return h('tr', {}, h('td', {}, r.key), h('td', {}, r.name), h('td', {}, LOADS[r.load] || r.load), h('td', {}, r.pKw == null ? '' : String(r.pKw).replace('.', ',')),
            h('td', {}, sel), h('td', {}, vfd), h('td', {}, r.rule), h('td', { title: r.warning || '' }, r.macro || h('span', { class: 'muted' }, r.warning || '—')), h('td', {}, r.span ? String(r.span) : ''));
        })));
      const scan = scanGenerated(md, st);
      const total = rows.reduce((s, r) => s + (r.span || 0), 0);
      pagesInfo.textContent = `${rows.filter((r) => r.macro).length} devre · ≈ ${Math.max(1, Math.ceil(total / 8))} sayfa (8 sütun)`
        + (scan.length ? ` · mevcut SEMAURET sayfaları: ${scan.map((p) => `${p.L.name}${p.locked ? (p.reason === 'kilit' ? ' (kilitli)' : ' (elle değişmiş → korunur)') : ''}`).join(', ')}` : '');
    };
    const setOv = (k, o) => { if (Object.keys(o).length) overrides[k] = o; else delete overrides[k]; };
    rulesTa.oninput = () => { rulesText = rulesTa.value; draw(); };
    draw();
    f.append(h('h2', {}, 'SEMAURET — devre listesinden şema sayfaları'),
      h('p', { class: 'muted' }, 'Pano projesindeki devreler kural tablosuyla makroya (DOL, yıldız / üçgen, frekans dönüştürücü, besleme) eşlenir, A3 sayfalara sütun sütun yerleştirilir; sayfa geçişlerinde eşli kesinti noktaları çizilir ve çapraz referans yenilenir. Tümü tek geri alma adımıdır. Elle değiştirilen ya da kilitlenen (SEMAKILIT) sayfalar yeniden üretimde korunur.'),
      h('div', { class: 'prop-grid' }, h('label', {}, 'Panolar'), panelBox,
        h('label', {}, 'Pafta adı öneki'), prefix, h('label', {}, 'İlk sayfa no'), startPage, h('label', {}, 'Sayfa açıklaması'), desc, h('label', {}, 'İşlev yapısı (=)'), fn),
      h('label', { class: 'row', style: 'gap:6px' }, byPanel, 'Her pano yeni sayfadan başlasın (ayrı bara zinciri)'),
      h('label', { class: 'row', style: 'gap:6px' }, feeders, 'Motor dışı devreleri besleme makrosuyla üret'),
      table, pagesInfo,
      h('details', {}, h('summary', {}, 'Kural tablosu (JSON — ilk eşleşen kazanır)'), rulesTa, ruleErr,
        h('button', { class: 'btn small', type: 'button', onclick: () => { rulesTa.value = JSON.stringify(DEFAULT_RULES, null, 1); rulesText = rulesTa.value; draw(); } }, 'Varsayılan kurallar'),
        h('p', { class: 'muted' }, 'when: {load: ["motor","pompa","fan"], pMin: kW (hariç), pMax: kW (dahil), vfd: true|false}; start: dol | yd | vfd | feeder | skip; macro: kütüphanedeki .vmac makrosunun adı (isteğe bağlı). Eşikler proje kabulüdür.')),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, 'Vazgeç'),
        h('button', { class: 'btn primary', type: 'button', onclick: () => {
          let rules = null;
          try { const r = normalizeRules(JSON.parse(rulesTa.value)); rules = r.length && JSON.stringify(r) !== JSON.stringify(normalizeRules(DEFAULT_RULES)) ? r : null; } catch { rules = null; }
          resolve({ panels: [...chosen], settings: { prefix: prefix.value, startPage: +startPage.value || 1, desc: desc.value, fn: fn.value.trim(), byPanel: byPanel.checked, feeders: feeders.checked, rules, overrides } });
          close();
        } }, 'Üret')));
  }).finally(() => { if (dlg) dlg.style.width = prevW; });
  if (!res) return;
  const r = runGenerate({ panels: res.panels, settings: res.settings }, H);
  H.toast(r.text, r.findings.length > 0);
  if (r.plan.warnings.length) console.warn('SEMAURET uyarıları', r.plan.warnings);
}
