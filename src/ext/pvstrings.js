// FV string boyutlandırma (Dalga 2e-6): STRING penceresi, Hesap sekmesi, PAN/OND içe aktarma, "pv" kural paketi ve
// elektrik hesap raporu bölümü. Saf mantık: src/pv/strings.js, src/pv/import-panond.js, src/pv/schema.js, src/rules/pv-strings.js
// Belge: docs/features/pvstrings.md
//   STRING, FVSTRING, DIZIBOYUT, GESDIZI      string boyutlandırma penceresi (modül + evirici + saha → Ns / Np denetimi ve öneriler)
//   PVIMPORT, PANOND, FVKATALOGAL             .PAN (modül) / .OND (evirici) dosyasını kataloğa aktarır (kullanıcı ya da proje katmanı)
// .PAN / .OND dosyası doğrudan açıldığında (Aç / sürükle-bırak) da içe aktarma penceresi gelir (registerFileImporter).
// Kalıcılık: tasarımlar pano projesinin eklenti verisinde (extData('pvstrings') → .vcad "panels" ve tarayıcı deposu);
// tasarımın kullandığı modül / evirici kaydı hem tasarıma kopyalanır (çevrimdışı denetim) hem proje kataloğuna gömülür.
import {
  registerCommand, registerAction, registerMenuItem, registerCalc, registerReportSection, registerFileImporter, extData, extOpen, getHost,
} from '../ext-api.js';
import { designDiffs } from './pvlayout.js';
import { S as CAT, commitImport, syncProjectLayer } from './catalog.js';
import { readPanOnd } from '../pv/import-panond.js';
import { checkDesign, stringOptions, normalizeDesign, worstStatus, designVerdict, DEFAULTS, REFS, REV_FACTORS, KI_MIN } from '../pv/strings.js';
import { pvSummary, PV_KIND_LABEL } from '../pv/schema.js';
import { registerPvPack, PV_PACK } from '../rules/pv-strings.js';
import { reportUnchecked, sectionVerdict } from '../rules/calcfind.js';
import { t, tOut, tn, N_, numLocale, getOutLang, tc } from '../i18n.js';
import { recordText } from '../catalog.js';
import { tName } from '../i18n-data.js';
import { toOut, savedOut, nameOut } from '../i18nout.js';

const KEY = 'pvstrings';
let fallback = null;
let curId = null;

registerPvPack();
export { PV_PACK };

const clone = (o) => (o == null ? o : JSON.parse(JSON.stringify(o)));

/** Proje kapsamlı durum: {v: 1, designs: [tasarım], cur} */
export function pvStore() {
  const H = getHost();
  if (!H?.project?.()) return (fallback ||= { v: 1, designs: [], cur: null });
  const s = extData(KEY, { v: 1, designs: [], cur: null });
  if (!Array.isArray(s.designs)) s.designs = [];
  return s;
}
let saveTimer = null;
function persist() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => { try { getHost()?.saveProject?.(); } catch { /* yok say */ } }, 250);
  import('./rules.js').then((m) => m.schedule?.()).catch(() => false); // canlı kural denetimi (MESAJLAR)
}

/** Katalogdaki FV kayıtları (proje > kullanıcı > jenerik), güce göre sıralı */
export function pvRecords(kind) {
  try { syncProjectLayer(); } catch { /* proje yok */ }
  const key = kind === 'PV_MODULE' ? (r) => r.pv?.Pmax_W ?? 0 : (r) => r.pv?.Pac_nom_W ?? 0;
  return CAT.store.all().filter((r) => r.kind === kind && r.pv).sort((a, b) => key(a) - key(b) || a.id.localeCompare(b.id));
}

/** Tasarıma katalog kaydını bağlar (veri kopyalanır, kayıt proje kataloğuna gömülür) */
export function assignRecord(design, rec) {
  if (!rec?.pv) throw new Error(t('FV kaydı değil'));
  const slot = rec.kind === 'PV_MODULE' ? 'module' : rec.kind === 'PV_INVERTER' ? 'inverter' : null;
  if (!slot) throw new Error(t('Desteklenmeyen tür: {kind}', { kind: rec.kind }));
  design[slot] = clone(rec.pv);
  design[`${slot}Id`] = rec.id;
  design[`${slot}Label`] = rec.description;
  try { CAT.store.embed(rec.id); } catch { /* katalog yok */ }
  return design;
}

/**
 * Sıradaki tasarım numarası hiçbir zaman yeniden kullanılmaz: silinen tasarımın GESDC ayarı, topraklama / devreye alma ölçümleri,
 * yerleşimi ve verim seçimi kimliğe bağlıdır; aynı kimlik verilirse hepsi sessizce yeni tasarıma geçer.
 */
function nextDesignNo(s) {
  const X = getHost()?.project?.()?.ext || {};
  const used = [...s.designs.map((d) => d.id), ...Object.keys(X.pvelec?.items || {}), ...Object.keys(X.pvcomm?.items || {}), ...(X.pvlayout?.layouts || []).map((l) => l?.strings?.designId), X.pvyield?.designId];
  let n = Math.max(+s.seq || 0, 0) + 1;
  for (const id of used) { const m = /^fv-(\d+)$/.exec(id || ''); if (m && +m[1] >= n) n = +m[1] + 1; }
  s.seq = n;
  return n;
}

/** Yeni tasarım (ilk uygun modül / evirici ile) */
export function newDesign(name = null) {
  const s = pvStore();
  const n = nextDesignNo(s);
  const d = { id: `fv-${n}`, name: name || tOut('FV dizi {no}', { no: n }), site: { ...DEFAULTS.site }, opts: { ...DEFAULTS.opts }, config: { ns: 0, np: 1, mpptsUsed: null, nInv: 1 }, stringFuse: false, parallelGroup: null, report: false };
  const m = pvRecords('PV_MODULE'), v = pvRecords('PV_INVERTER');
  if (m.length) assignRecord(d, m[m.length > 1 ? 1 : 0]);
  if (v.length) assignRecord(d, v[0]);
  if (d.module && d.inverter) {
    const o = stringOptions(d.module, d.inverter, d.site, d.opts, { max: 1, stringFuse: d.stringFuse });
    if (o.options[0]) Object.assign(d.config, { ns: o.options[0].ns, np: o.options[0].np, mpptsUsed: o.options[0].mpptsUsed });
  }
  s.designs.push(d);
  s.cur = curId = d.id;
  persist();
  return d;
}

/** Seçili tasarım (yoksa oluşturur) */
export function currentDesign() {
  const s = pvStore();
  const id = curId || s.cur;
  return s.designs.find((d) => d.id === id) || s.designs[0] || newDesign();
}

/** Öneri satırını tasarıma uygular */
export function applyOption(design, opt) {
  design.config = { ...(design.config || {}), ns: opt.ns, np: opt.np, mpptsUsed: opt.mpptsUsed };
  delete design.config.mppts;
  persist();
  return design;
}

/** Tasarım sonucu (hatada {ok:false, errors}) */
export function designResult(design) {
  if (!design?.module || !design?.inverter) return { ok: false, errors: [t('Modül ve evirici seçin (katalog ya da PAN/OND içe aktarma)')], checks: [], totals: null, notes: [] };
  try { return checkDesign(design); } catch (err) { return { ok: false, errors: [String(err?.message || err)], checks: [], totals: null, notes: [] }; }
}

// ---------------- PAN / OND içe aktarma ----------------
async function pickFile() {
  const desk = typeof window !== 'undefined' ? window.desktop : null;
  const filters = [{ name: t('FV modülü / evirici (PAN, OND)'), extensions: ['pan', 'ond', 'PAN', 'OND'] }];
  if (desk?.openFile) { const f = await desk.openFile(filters); return f ? { name: f.name, data: f.data } : null; }
  if (typeof document === 'undefined') return null;
  return new Promise((res) => {
    const i = document.createElement('input');
    i.type = 'file'; i.accept = '.pan,.ond,.PAN,.OND';
    i.onchange = async () => { const f = i.files?.[0]; res(f ? { name: f.name, data: await f.arrayBuffer() } : null); };
    i.click();
  });
}

/**
 * Dosyayı okuyup önizleme penceresi açar; onaylanınca kataloğa yükler.
 * @returns {Promise<{record, layer, result}|null>}
 */
export function importPanOndFile(name, data, { layer: layer0 = 'user' } = {}) {
  const H = getHost(), { h } = H;
  const res = readPanOnd(data, { fileName: name });
  return H.openDlg((f, resolve, close) => {
    let layer = layer0;
    const rec = res.record;
    const rows = rec ? Object.entries(rec.pv).map(([k, v]) => h('tr', {}, h('td', {}, k), h('td', {}, Array.isArray(v) ? (Array.isArray(v[0]) ? tn('{n} nokta', v.length) : v.join(' / ')) : String(v)))) : [];
    f.append(h('h2', {}, t('FV verisi içe aktar — {name}', { name })),
      rec ? h('p', {}, `${PV_KIND_LABEL[rec.kind]}: `, h('b', {}, recordText(rec)), ` — ${pvSummary(rec)}`) : '',
      ...res.errors.map((e) => h('div', { class: 'bad' }, e)),
      res.warnings.length ? h('details', { open: true }, h('summary', {}, tn('Uyarılar ({n})', res.warnings.length)), ...res.warnings.map((w) => h('div', { class: 'muted', style: 'font-size:11px' }, '• ' + w))) : '',
      rec ? h('div', { style: 'max-height:40vh;overflow:auto' }, h('table', { class: 'count-table', style: 'font-size:11px' }, h('thead', {}, h('tr', {}, h('th', {}, tc('veri', 'Alan')), h('th', {}, t('Değer')))), h('tbody', {}, ...rows))) : '',
      rec ? h('div', { class: 'prop-grid' }, h('label', {}, t('Hedef')), h('select', { onchange: (e) => { layer = e.target.value; } },
        h('option', { value: 'user', selected: layer0 === 'user' }, t('Kullanıcı kütüphanesi')), h('option', { value: 'project', selected: layer0 === 'project' }, t('Proje (.vcad içinde)')))) : '',
      h('p', { class: 'muted', style: 'font-size:11px' }, t('Dosya kullanıcının kendi verisidir; değerleri veri sayfasıyla karşılaştırın. Eksik alanlar (ör. seri sigorta değeri) Katalog sekmesinde ya da JSON ile tamamlanabilir.')),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('İptal')),
        h('button', { class: 'btn primary', type: 'button', disabled: !rec, onclick: () => { const result = commitImport([rec], layer, 'replace'); resolve({ record: rec, layer, result }); close(); } }, t('Kataloğa ekle'))));
  });
}
export async function importFlow() {
  const f = await pickFile();
  if (!f) return null;
  return importPanOndFile(f.name, f.data);
}

// ---------------- Görünüm ----------------
const SEV_STYLE = { ok: 'color:var(--ok)', info: 'color:var(--muted)', unchecked: 'color:var(--unchecked)', warning: 'color:var(--warn)', error: 'color:var(--danger)' };
const SEV_MARK = { ok: '✓', info: 'ℹ', unchecked: '?', warning: '⚠', error: '✗' };

function view(onClose = null) {
  const H = getHost(), { h, fmt } = H;
  const wrap = h('div', { 'data-pv': 'root' });
  extOpen([KEY, 'catalog'], () => { const d = currentDesign(); pvStore().cur = d.id; });
  const build = () => {
    const s = pvStore();
    const d = currentDesign();
    curId = s.cur = d.id;
    d.site ||= { ...DEFAULTS.site }; d.opts ||= { ...DEFAULTS.opts }; d.config ||= { ns: 0, np: 1, nInv: 1 };
    const res = h('div', { class: 'result', 'data-pv': 'result' });
    const update = () => { persist(); render(); };
    const num = (o, k, a = {}, title = null) => h('input', { type: 'number', step: 'any', value: o[k] === '' || o[k] == null ? '' : String(o[k]), 'data-k': k, title, ...a,
      oninput: (e) => { o[k] = e.target.value === '' ? null : +e.target.value; update(); } });
    const g = h('div', { class: 'prop-grid', style: 'margin-top:8px' });
    const sec = (tt) => g.append(h('div', { style: 'grid-column:1/-1;margin-top:6px;font-weight:700;font-size:12px' }, tt));
    const add = (l, el, title = null) => g.append(h('label', { title }, l), el);
    const full = (el) => g.append(h('div', { style: 'grid-column:1/-1' }, el));

    sec(t('Tasarım'));
    add(t('Tasarım'), h('select', { 'data-k': 'design', onchange: (e) => { curId = s.cur = e.target.value; build(); } }, ...s.designs.map((x) => h('option', { value: x.id, selected: x.id === d.id }, x.name))));
    add(t('Ad'), h('input', { value: d.name, 'data-k': 'name', onchange: (e) => { d.name = e.target.value || d.id; persist(); build(); } }));
    full(h('div', { class: 'row', style: 'gap:6px' },
      h('button', { class: 'btn small', type: 'button', onclick: () => { newDesign(); build(); } }, t('+ Yeni tasarım')),
      h('button', { class: 'btn small', type: 'button', disabled: s.designs.length < 2, onclick: () => { s.designs.splice(s.designs.indexOf(d), 1); curId = s.cur = s.designs[0]?.id || null; persist(); build(); } }, t('Tasarımı sil')),
      h('button', { class: 'btn small', type: 'button', onclick: async () => { const r = await importFlow(); if (r?.record) { assignRecord(d, CAT.store.get(r.record.id) || r.record); persist(); build(); } } }, t('PAN / OND içe aktar…'))));

    sec(t('Modül ve evirici (katalog)'));
    const recSel = (kind, slot) => {
      const list = pvRecords(kind);
      const cur = d[`${slot}Id`];
      const opts = list.map((r) => h('option', { value: r.id, selected: r.id === cur }, `${recordText(r)}${r.source?.typical ? t(' · örnek') : ''}`));
      if (cur && !list.some((r) => r.id === cur)) opts.unshift(h('option', { value: cur, selected: true }, t('{v} (tasarımdaki kopya)', { v: tName(d[`${slot}Label`] || cur) })));
      if (!cur) opts.unshift(h('option', { value: '', selected: true }, t('— seçin —')));
      return h('select', { 'data-k': slot, onchange: (e) => { const r = CAT.store.get(e.target.value); if (r) { assignRecord(d, r); persist(); build(); } } }, ...opts);
    };
    add(t('FV modülü'), recSel('PV_MODULE', 'module'));
    if (d.module) full(h('div', { class: 'muted', style: 'font-size:11px' }, pvSummary({ kind: 'PV_MODULE', pv: d.module })));
    add(t('Evirici'), recSel('PV_INVERTER', 'inverter'));
    if (d.inverter) full(h('div', { class: 'muted', style: 'font-size:11px' }, pvSummary({ kind: 'PV_INVERTER', pv: d.inverter })));

    sec(t('Saha sıcaklıkları'));
    add(t('En düşük ortam sıcaklığı [°C]'), num(d.site, 'Tmin'), t('Voc,maks bu sıcaklıkta (şafakta hücre ≈ ortam) hesaplanır — meteoroloji kayıtlarındaki en düşük değer'));
    add(t('En yüksek ortam sıcaklığı [°C]'), num(d.site, 'TambMax'), t('Vmp,min için en yüksek hücre sıcaklığı = ortam + (NOCT − 20)·G/800'));
    add(t('Işınım G [W/m²]'), num(d.site, 'G', { min: '0' }));
    add(t('En yüksek hücre sıcaklığı elle [°C]'), num(d.site, 'TcellMax', { placeholder: t('NOCT\'tan') }), t('Boş: NOCT/NMOT bağıntısı; çatıya bitişik montajda daha yüksek değer girin'));

    sec(t('Ölçütler'));
    add('K_I (ISC MAX = K_I·ISC STC)', num(d.opts, 'kI', { min: String(KI_MIN), step: '0.05', placeholder: t('boş: kayıt önerisi / 1,25') }), t('{iscmax}; çift yüzlü modül ya da yansıma varsa daha büyük değer girin', { iscmax: REFS.iscmax }));
    add(t('Ters akım ölçütü'), h('select', { 'data-k': 'revFactor', onchange: (e) => { d.opts.revFactor = +e.target.value; update(); } },
      ...REV_FACTORS.map(([v, l]) => h('option', { value: String(v), selected: +d.opts.revFactor === v }, l))), REFS.ocpr);
    add(t('DC/AC oranı alt / üst'), h('span', { class: 'row', style: 'gap:4px' }, num(d.opts, 'dcacMin', { step: '0.05', style: 'width:64px' }), num(d.opts, 'dcacMax', { step: '0.05', style: 'width:64px' })));
    add(t('Öneri hedef DC/AC'), num(d.opts, 'targetRatio', { step: '0.05' }));

    sec(t('Düzen'));
    const nM = Math.max(1, d.inverter?.nMppt || 1);
    const perMpptMode = Array.isArray(d.config.mppts);
    full(h('label', { class: 'chk' }, h('input', { type: 'checkbox', checked: perMpptMode, 'data-k': 'perMppt', onchange: (e) => {
      if (e.target.checked) { const nd = normalizeDesign(d); d.config.mppts = nd.config.mppts.map((m) => ({ ...m })); while (d.config.mppts.length < nM) d.config.mppts.push({ ns: d.config.ns || 0, np: 0 }); }
      else delete d.config.mppts;
      persist(); build();
    } }), t('MPPT başına ayrı Ns / Np')));
    if (perMpptMode) {
      d.config.mppts.forEach((m, i) => add(`MPPT ${i + 1}: Ns × Np`, h('span', { class: 'row', style: 'gap:4px' }, num(m, 'ns', { min: '0', step: '1', style: 'width:64px' }), num(m, 'np', { min: '0', step: '1', style: 'width:64px' }))));
    } else {
      add(t('Seri modül Ns'), num(d.config, 'ns', { min: '1', step: '1' }));
      add(t('MPPT başına paralel string Np'), num(d.config, 'np', { min: '1', step: '1' }));
      add(t('Kullanılan MPPT (en çok {nM})', { nM }), num(d.config, 'mpptsUsed', { min: '1', max: String(nM), step: '1', placeholder: String(nM) }));
    }
    add(t('Evirici sayısı'), num(d.config, 'nInv', { min: '1', step: '1' }));
    add(t('Ortak bara paralel string sayısı'), num(d, 'parallelGroup', { min: '1', step: '1', placeholder: t('MPPT başına Np') }), t('Stringler bir birleştirme kutusunda ortak baraya bağlanıyorsa (ters akım hesabındaki Np)'));
    full(h('label', { class: 'chk' }, h('input', { type: 'checkbox', checked: !!d.stringFuse, 'data-k': 'stringFuse', onchange: (e) => { d.stringFuse = e.target.checked; update(); } }), t('String sigortası (gPV) öngörüldü')));
    full(h('label', { class: 'chk' }, h('input', { type: 'checkbox', checked: !!d.report, 'data-k': 'report', onchange: (e) => { d.report = e.target.checked; persist(); } }), t('Elektrik hesap raporuna ekle (3A. Ek hesaplar)')));

    const optsBox = h('div', { 'data-pv': 'options' });
    const render = () => {
      const r = designResult(d);
      res.replaceChildren(...resultNodes(r), ...designDiffs(d.id).map((x) => h('div', { style: `${SEV_STYLE.warning};font-size:12px`, 'data-pv': 'layout-diff' }, `${SEV_MARK.warning} ${x.text}`)));
      optsBox.replaceChildren(...optionNodes(d, () => build()));
    };
    wrap.replaceChildren(g, res, optsBox, h('p', { class: 'note' }, t(NOTE, NOTE_P)));
    render();
  };
  build();
  return wrap;
}

const kilo = (fmt, w) => (w == null ? '—' : fmt(w / 1000, 2));
function resultNodes(r) {
  const { h, fmt } = getHost();
  if (r.errors?.length) return r.errors.map((e) => h('div', { class: 'bad' }, e));
  const L = r.limits, T = r.totals, out = [];
  const st = r.ok == null ? 'unchecked' : worstStatus(r);
  out.push(h('div', { style: `margin-top:8px;font-weight:700;${SEV_STYLE[st]}` }, `${SEV_MARK[st]} ${designVerdict(r)}`));
  out.push(h('div', {}, t('Hücre sıcaklığı {Tmin} … {Tmax} °C ({basis}) · Voc {vocTmin} V (soğuk) · Vmp {vmpTmax} … {vmpTmin} V · ISC MAX = {kI} × Isc = {iscMax} A', { Tmin: fmt(L.T.Tmin, 1), Tmax: fmt(L.T.Tmax, 1), basis: L.T.basis, vocTmin: fmt(L.vocTmin, 2), vmpTmax: fmt(L.vmpTmax, 2), vmpTmin: fmt(L.vmpTmin, 2), kI: fmt(L.kI, 2), iscMax: fmt(L.iscMax, 2) })));
  out.push(h('div', {}, t('Ns aralığı: '), h('b', {}, `${L.nMin} … ${L.nMax}`), t(' (gerilim sınırı {vLim} V {vLimBy} → N_maks = {nMaxV}; MPPT penceresi {nMinMppt} … {nMaxMppt}{v}) · MPPT başına Np ≤ {v2}', { vLim: fmt(L.vLim, 0), vLimBy: L.vLimBy, nMaxV: L.nMaxV, nMinMppt: L.nMinMppt, nMaxMppt: L.nMaxMppt, v: L.nMinStart > 1 ? t('; başlama ≥ {nMinStart}', { nMinStart: L.nMinStart }) : '', v2: L.npMax.map((x) => (x == null ? '?' : x)).join('/') })));
  out.push(h('div', { style: 'margin-top:6px;font-weight:700' }, t('Denetimler')));
  for (const c of r.checks) out.push(h('div', { style: `${SEV_STYLE[c.severity] || ''};font-size:12px`, 'data-code': c.code, title: c.clause }, `${SEV_MARK[c.severity] || '•'} ${c.message}`));
  if (T) out.push(h('div', { style: 'margin-top:6px' }, t('Toplam: {strings} string, {modules} modül, {v} kWp DC / {v2} kW AC', { strings: T.strings, modules: T.modules, v: kilo(fmt, T.Pdc_W), v2: kilo(fmt, T.Pac_W) }), T.eta != null ? t(' · evirici verimi ≈ %{eta}', { eta: fmt(T.eta, 1) }) : ''));
  for (const n of r.notes || []) out.push(h('div', { class: 'muted', style: 'font-size:11px' }, t('Kabul: {note}', { note: n })));
  return out;
}

function optionNodes(d, rebuild) {
  const { h, fmt } = getHost();
  if (!d.module || !d.inverter) return [];
  const o = stringOptions(d.module, d.inverter, d.site, d.opts, { nInv: Math.max(1, Math.round(+d.config?.nInv || 1)), max: 12, stringFuse: !!d.stringFuse, parallelGroup: normalizeDesign(d).parallelGroup });
  if (!o.ok) return [];
  if (!o.options.length) return [h('div', { class: 'bad', style: 'margin-top:6px' }, t('Uygun düzen yok ({empty}): modül/evirici eşleşmesini değiştirin', { empty: o.empty || t('sınırlar') }))];
  return [
    h('div', { style: 'margin-top:10px;font-weight:700' }, t('Önerilen düzenler ({total} seçenekten ilk {n}; hedef DC/AC {v})', { total: o.total, n: o.options.length, v: fmt(+d.opts.targetRatio || DEFAULTS.opts.targetRatio, 2) })),
    h('div', { style: 'overflow:auto;max-height:30vh' }, h('table', { class: 'count-table', 'data-pv': 'options-table', style: 'font-size:11px' },
      h('thead', {}, h('tr', {}, ...['Ns', 'Np', 'MPPT', t('Modül'), 'kWp', 'DC/AC', t('Durum'), ''].map((tt) => h('th', {}, tt)))),
      h('tbody', {}, ...o.options.map((x) => h('tr', {},
        h('td', {}, String(x.ns)), h('td', {}, String(x.np)), h('td', {}, String(x.mpptsUsed)), h('td', {}, String(x.modules)),
        h('td', { style: 'text-align:right' }, x.Pdc_W > 0 ? fmt(x.Pdc_W / 1000, 2) : '—'), h('td', { style: 'text-align:right' }, x.ratio == null ? '—' : fmt(x.ratio, 2)),
        h('td', { style: SEV_STYLE[x.status] || '' }, x.status === 'ok' ? t('uygun') : x.warnings.join(', ')),
        h('td', {}, h('button', { class: 'btn small', type: 'button', onclick: () => { applyOption(d, x); rebuild(); } }, t('Uygula')))))))),
  ];
}

const NOTE = N_('Ön tasarım denetimi: {std} ve {inst} esas alınmıştır; madde numaraları ve çarpanlar lisanslı metinden doğrulanmalıdır. Voc,maks en düşük ortam sıcaklığında (hücre ≈ ortam), Vmp,min NOCT bağıntısıyla en yüksek hücre sıcaklığında hesaplanır. ISC MAX = K_I·ISC STC (K_I ≥ 1,25). Ters akım ölçütünde Np paralel string sayısıdır. Gölge, uyumsuzluk, kablo gerilim düşümü ve DC koruma seçimi bu hesabın dışındadır. Örnek (jenerik) kayıtlar kurgusaldır; gerçek ürün verisi kullanın.');
const NOTE_P = { std: REFS.std, inst: REFS.inst };

// ---------------- Hesap sekmesi, komutlar, menü, dosya açma ----------------
registerCalc({ key: 'pvstrings', label: t('FV string boyutlandırma (IEC 62548-1)'), render: () => view() });

registerCommand(['STRING', 'FVSTRING', 'DIZIBOYUT', 'GESDIZI'], 'pvstring');
registerAction('pvstring', () => {
  const H = getHost(), { h } = H;
  return H.openDlg((f, resolve, close) => {
    f.append(h('h2', {}, t('FV string boyutlandırma — IEC 62548-1:2023')),
      h('div', { style: 'max-height:68vh;overflow:auto;padding-right:6px' }, view()),
      h('div', { class: 'actions' }, h('button', { class: 'btn primary', type: 'button', onclick: () => { resolve(true); close(); } }, t('Kapat'))));
  });
});
registerCommand(['PVIMPORT', 'PANOND', 'FVKATALOGAL'], 'pvimport');
registerAction('pvimport', () => importFlow());
registerMenuItem({ label: t('FV string boyutlandırma…'), kbd: 'STRING', run: () => getHost().editor.run('STRING') });
registerMenuItem({ label: t('FV modül / evirici içe aktar (PAN, OND)…'), kbd: 'PVIMPORT', run: () => getHost().editor.run('PVIMPORT') });
registerFileImporter('pan', (name, buffer) => importPanOndFile(name, buffer));
registerFileImporter('ond', (name, buffer) => importPanOndFile(name, buffer));

// ---------------- Elektrik hesap raporu ----------------
const OK = '0.05 0.5 0.2', BAD = '0.78 0.1 0.1', WARNC = '0.55 0.4 0.05';
const PDF_SEV = { error: BAD, warning: WARNC, unchecked: '0.4 0.35 0.6', info: '0.3 0.3 0.35', ok: OK };
/** Rapor bölümü: "rapora ekle" işaretli tasarımlar (test edilebilir: ctx.designs verilebilir) */
export function reportSection(D, ctx = {}) {
  const designs = ctx.designs || getHost()?.project?.()?.ext?.[KEY]?.designs || [];
  const f = ctx.f || ((v, d = 2) => (v == null || v === '' || !isFinite(v) ? '—' : (+v).toLocaleString(numLocale(getOutLang()), { maximumFractionDigits: d })));
  for (const d of designs) {
    if (!d?.report) continue;
    const r = designResult(d);
    D.heading(tOut('FV string boyutlandırma — {name}', { name: d.name || d.id }), 2);
    if (r.errors?.length) { D.para(tOut('Hesap yapılamadı: {errors}', { errors: r.errors.map((e) => toOut(e)).join('; ') }), 9, { color: BAD }); reportUnchecked(ctx, tOut('FV string ({name}): girdiler eksik', { name: d.name || d.id })); continue; }
    const L = r.limits, T = r.totals, m = d.module, v = d.inverter;
    D.kv([
      [tOut('Modül'), `${nameOut(d.moduleLabel) || d.moduleId || '—'}: Pmax ${f(m.Pmax_W, 0)} W, Voc ${f(m.Voc_V)} V, Isc ${f(m.Isc_A)} A, Vmp ${f(m.Vmp_V)} V, Imp ${f(m.Imp_A)} A, βVoc ${f(m.betaVoc_pct, 3)} %/K`],
      [tOut('Evirici'), tOut('{inverterLabel}: {v} kW AC, {nMppt} MPPT {Vmppt_min_V}–{Vmppt_max_V} V, en çok {Vdc_max_V} V DC', { inverterLabel: nameOut(d.inverterLabel) || d.inverterId || '—', v: v.Pac_nom_W > 0 ? f(v.Pac_nom_W / 1000, 1) : '—', nMppt: v.nMppt, Vmppt_min_V: f(v.Vmppt_min_V, 0), Vmppt_max_V: f(v.Vmppt_max_V, 0), Vdc_max_V: f(v.Vdc_max_V, 0) })],
      [tOut('Saha'), tOut('Hücre {Tmin} … {Tmax} °C ({basis}); K_I = {kI}', { Tmin: f(L.T.Tmin, 1), Tmax: f(L.T.Tmax, 1), basis: L.T.basis, kI: f(L.kI, 2) })],
      [tOut('Düzen'), tOut('{v}; {nInv} evirici → {modules} modül, {v2} kWp, DC/AC {ratio}', { v: r.design.config.mppts.map((x, i) => `MPPT ${i + 1}: ${x.ns} × ${x.np}`).join('; '), nInv: r.design.config.nInv, modules: T.modules, v2: T.Pdc_W == null ? '—' : f(T.Pdc_W / 1000, 2), ratio: f(T.ratio, 2) })],
      [tOut('Ns aralığı'), tOut('{nMin} … {nMax} (N_maks gerilim = {nMaxV}); MPPT başına Np ≤ {v}', { nMin: L.nMin, nMax: L.nMax, nMaxV: L.nMaxV, v: L.npMax.map((x) => (x == null ? '?' : x)).join('/') })],
    ], 8.5, 34);
    D.table([{ t: tOut('Kod'), w: 14 }, { t: tOut('Denetim'), w: 72 }, { t: tOut('Durum'), w: 14 }],
      r.checks.map((c) => ({ cells: [c.code, toOut(c.message), c.ok === true ? tOut('uygun') : c.ok === null ? tOut('kontrol edilemedi') : c.severity === 'error' ? tOut('UYGUN DEĞİL') : c.severity === 'warning' ? tOut('uyarı') : tOut('bilgi')], colors: [null, null, PDF_SEV[c.ok === true ? 'ok' : c.severity]] })), { pt: 7.2 });
    D.para(tOut('Sonuç: {v}', { v: designVerdict(r, { out: true }) }), 9, { bold: true, color: r.ok === true ? OK : r.ok === false ? BAD : PDF_SEV.unchecked });
    if (r.ok == null) reportUnchecked(ctx, tOut('FV string ({name}): {message}', { name: d.name || d.id, message: designVerdict(r, { out: true }) }));
    for (const c of r.checks) if (c.ok === false && c.severity === 'error') ctx.issues?.push(tOut('FV string ({name}): {message}', { name: d.name || d.id, message: toOut(c.message) }));
    const fark = ctx.designs ? [] : designDiffs(d.id, tOut);
    for (const x of fark) D.para(tOut('Not: {note}', { note: x.text }), 7.6, { color: WARNC, gap: 0.3 });
    sectionVerdict(ctx, tOut('FV string boyutlandırma — {name}', { name: d.name || d.id }), { notes: fark.map((x) => x.text) });
    for (const n of r.notes || []) D.para(tOut('Kabul: {note}', { note: toOut(n) }), 7.6, { color: WARNC, gap: 0.3 });
    D.para(tOut(NOTE, { std: savedOut(NOTE_P.std), inst: savedOut(NOTE_P.inst) }), 7.4, { color: '0.3 0.3 0.35' });
  }
}
registerReportSection(reportSection);
