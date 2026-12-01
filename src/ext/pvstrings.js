// FV string boyutlandırma (Dalga 2e-6): STRING penceresi, Hesap sekmesi, PAN/OND içe aktarma, "pv" kural paketi ve
// elektrik hesap raporu bölümü. Saf mantık: src/pv/strings.js, src/pv/import-panond.js, src/pv/schema.js, src/rules/pv-strings.js
// Belge: docs/features/pvstrings.md
//   STRING, FVSTRING, DIZIBOYUT, GESDIZI      string boyutlandırma penceresi (modül + evirici + saha → Ns / Np denetimi ve öneriler)
//   PVIMPORT, PANOND, FVKATALOGAL             .PAN (modül) / .OND (evirici) dosyasını kataloğa aktarır (kullanıcı ya da proje katmanı)
// .PAN / .OND dosyası doğrudan açıldığında (Aç / sürükle-bırak) da içe aktarma penceresi gelir (registerFileImporter).
// Kalıcılık: tasarımlar pano projesinin eklenti verisinde (extData('pvstrings') → .vcad "panels" ve tarayıcı deposu);
// tasarımın kullandığı modül / evirici kaydı hem tasarıma kopyalanır (çevrimdışı denetim) hem proje kataloğuna gömülür.
import {
  registerCommand, registerAction, registerMenuItem, registerCalc, registerReportSection, registerFileImporter, extData, getHost,
} from '../ext-api.js';
import { S as CAT, commitImport, syncProjectLayer } from './catalog.js';
import { readPanOnd } from '../pv/import-panond.js';
import { checkDesign, stringOptions, normalizeDesign, worstStatus, DEFAULTS, REFS, REV_FACTORS, KI_MIN } from '../pv/strings.js';
import { pvSummary, PV_KIND_LABEL } from '../pv/schema.js';
import { registerPvPack, PV_PACK } from '../rules/pv-strings.js';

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
  if (!rec?.pv) throw new Error('FV kaydı değil');
  const slot = rec.kind === 'PV_MODULE' ? 'module' : rec.kind === 'PV_INVERTER' ? 'inverter' : null;
  if (!slot) throw new Error(`Desteklenmeyen tür: ${rec.kind}`);
  design[slot] = clone(rec.pv);
  design[`${slot}Id`] = rec.id;
  design[`${slot}Label`] = rec.description;
  try { CAT.store.embed(rec.id); } catch { /* katalog yok */ }
  return design;
}

/** Yeni tasarım (ilk uygun modül / evirici ile) */
export function newDesign(name = null) {
  const s = pvStore();
  let n = s.designs.length + 1;
  while (s.designs.some((d) => d.id === `fv-${n}`)) n++;
  const d = { id: `fv-${n}`, name: name || `FV dizi ${n}`, site: { ...DEFAULTS.site }, opts: { ...DEFAULTS.opts }, config: { ns: 0, np: 1, mpptsUsed: null, nInv: 1 }, stringFuse: false, parallelGroup: null, report: false };
  const m = pvRecords('PV_MODULE'), v = pvRecords('PV_INVERTER');
  if (m.length) assignRecord(d, m[m.length > 1 ? 1 : 0]);
  if (v.length) assignRecord(d, v[0]);
  if (d.module && d.inverter) {
    const o = stringOptions(d.module, d.inverter, d.site, d.opts, { max: 1 });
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
  if (!design?.module || !design?.inverter) return { ok: false, errors: ['Modül ve evirici seçin (katalog ya da PAN/OND içe aktarma)'], checks: [], totals: null, notes: [] };
  try { return checkDesign(design); } catch (err) { return { ok: false, errors: [String(err?.message || err)], checks: [], totals: null, notes: [] }; }
}

// ---------------- PAN / OND içe aktarma ----------------
async function pickFile() {
  const desk = typeof window !== 'undefined' ? window.desktop : null;
  const filters = [{ name: 'FV modülü / evirici (PAN, OND)', extensions: ['pan', 'ond', 'PAN', 'OND'] }];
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
    const rows = rec ? Object.entries(rec.pv).map(([k, v]) => h('tr', {}, h('td', {}, k), h('td', {}, Array.isArray(v) ? (Array.isArray(v[0]) ? `${v.length} nokta` : v.join(' / ')) : String(v)))) : [];
    f.append(h('h2', {}, `FV verisi içe aktar — ${name}`),
      rec ? h('p', {}, `${PV_KIND_LABEL[rec.kind]}: `, h('b', {}, rec.description), ` — ${pvSummary(rec)}`) : null,
      ...res.errors.map((e) => h('div', { class: 'bad' }, e)),
      res.warnings.length ? h('details', { open: true }, h('summary', {}, `Uyarılar (${res.warnings.length})`), ...res.warnings.map((w) => h('div', { class: 'muted', style: 'font-size:11px' }, '• ' + w))) : null,
      rec ? h('div', { style: 'max-height:40vh;overflow:auto' }, h('table', { class: 'count-table', style: 'font-size:11px' }, h('thead', {}, h('tr', {}, h('th', {}, 'Alan'), h('th', {}, 'Değer'))), h('tbody', {}, ...rows))) : null,
      rec ? h('div', { class: 'prop-grid' }, h('label', {}, 'Hedef'), h('select', { onchange: (e) => { layer = e.target.value; } },
        h('option', { value: 'user', selected: layer0 === 'user' }, 'Kullanıcı kütüphanesi'), h('option', { value: 'project', selected: layer0 === 'project' }, 'Proje (.vcad içinde)'))) : null,
      h('p', { class: 'muted', style: 'font-size:11px' }, 'Dosya kullanıcının kendi verisidir; değerleri veri sayfasıyla karşılaştırın. Eksik alanlar (ör. seri sigorta değeri) Katalog sekmesinde ya da JSON ile tamamlanabilir.'),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, 'İptal'),
        h('button', { class: 'btn primary', type: 'button', disabled: !rec, onclick: () => { const result = commitImport([rec], layer, 'replace'); resolve({ record: rec, layer, result }); close(); } }, 'Kataloğa ekle')));
  });
}
export async function importFlow() {
  const f = await pickFile();
  if (!f) return null;
  return importPanOndFile(f.name, f.data);
}

// ---------------- Görünüm ----------------
const SEV_STYLE = { ok: 'color:#2e9d57', info: 'color:var(--muted)', unchecked: 'color:#7a6fb0', warning: 'color:#c98a00', error: 'color:#c0392b' };
const SEV_MARK = { ok: '✓', info: 'ℹ', unchecked: '?', warning: '⚠', error: '✗' };

function view(onClose = null) {
  const H = getHost(), { h, fmt } = H;
  const wrap = h('div', { 'data-pv': 'root' });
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
    const sec = (t) => g.append(h('div', { style: 'grid-column:1/-1;margin-top:6px;font-weight:700;font-size:12px' }, t));
    const add = (l, el, title = null) => g.append(h('label', { title }, l), el);
    const full = (el) => g.append(h('div', { style: 'grid-column:1/-1' }, el));

    sec('Tasarım');
    add('Tasarım', h('select', { 'data-k': 'design', onchange: (e) => { curId = s.cur = e.target.value; build(); } }, ...s.designs.map((x) => h('option', { value: x.id, selected: x.id === d.id }, x.name))));
    add('Ad', h('input', { value: d.name, 'data-k': 'name', onchange: (e) => { d.name = e.target.value || d.id; persist(); build(); } }));
    full(h('div', { class: 'row', style: 'gap:6px' },
      h('button', { class: 'btn small', type: 'button', onclick: () => { newDesign(); build(); } }, '+ Yeni tasarım'),
      h('button', { class: 'btn small', type: 'button', disabled: s.designs.length < 2, onclick: () => { s.designs.splice(s.designs.indexOf(d), 1); curId = s.cur = s.designs[0]?.id || null; persist(); build(); } }, 'Tasarımı sil'),
      h('button', { class: 'btn small', type: 'button', onclick: async () => { const r = await importFlow(); if (r?.record) { assignRecord(d, CAT.store.get(r.record.id) || r.record); persist(); build(); } } }, 'PAN / OND içe aktar…')));

    sec('Modül ve evirici (katalog)');
    const recSel = (kind, slot) => {
      const list = pvRecords(kind);
      const cur = d[`${slot}Id`];
      const opts = list.map((r) => h('option', { value: r.id, selected: r.id === cur }, `${r.description}${r.source?.typical ? ' · örnek' : ''}`));
      if (cur && !list.some((r) => r.id === cur)) opts.unshift(h('option', { value: cur, selected: true }, `${d[`${slot}Label`] || cur} (tasarımdaki kopya)`));
      if (!cur) opts.unshift(h('option', { value: '', selected: true }, '— seçin —'));
      return h('select', { 'data-k': slot, onchange: (e) => { const r = CAT.store.get(e.target.value); if (r) { assignRecord(d, r); persist(); build(); } } }, ...opts);
    };
    add('FV modülü', recSel('PV_MODULE', 'module'));
    if (d.module) full(h('div', { class: 'muted', style: 'font-size:11px' }, pvSummary({ kind: 'PV_MODULE', pv: d.module })));
    add('Evirici', recSel('PV_INVERTER', 'inverter'));
    if (d.inverter) full(h('div', { class: 'muted', style: 'font-size:11px' }, pvSummary({ kind: 'PV_INVERTER', pv: d.inverter })));

    sec('Saha sıcaklıkları');
    add('En düşük ortam sıcaklığı [°C]', num(d.site, 'Tmin'), 'Voc,maks bu sıcaklıkta (şafakta hücre ≈ ortam) hesaplanır — meteoroloji kayıtlarındaki en düşük değer');
    add('En yüksek ortam sıcaklığı [°C]', num(d.site, 'TambMax'), 'Vmp,min için en yüksek hücre sıcaklığı = ortam + (NOCT − 20)·G/800');
    add('Işınım G [W/m²]', num(d.site, 'G', { min: '0' }));
    add('En yüksek hücre sıcaklığı elle [°C]', num(d.site, 'TcellMax', { placeholder: 'NOCT\'tan' }), 'Boş: NOCT/NMOT bağıntısı; çatıya bitişik montajda daha yüksek değer girin');

    sec('Ölçütler');
    add('K_I (ISC MAX = K_I·ISC STC)', num(d.opts, 'kI', { min: String(KI_MIN), step: '0.05', placeholder: 'boş: kayıt önerisi / 1,25' }), `${REFS.iscmax}; çift yüzlü modül ya da yansıma varsa daha büyük değer girin`);
    add('Ters akım ölçütü', h('select', { 'data-k': 'revFactor', onchange: (e) => { d.opts.revFactor = +e.target.value; update(); } },
      ...REV_FACTORS.map(([v, l]) => h('option', { value: String(v), selected: +d.opts.revFactor === v }, l))), REFS.ocpr);
    add('DC/AC oranı alt / üst', h('span', { class: 'row', style: 'gap:4px' }, num(d.opts, 'dcacMin', { step: '0.05', style: 'width:64px' }), num(d.opts, 'dcacMax', { step: '0.05', style: 'width:64px' })));
    add('Öneri hedef DC/AC', num(d.opts, 'targetRatio', { step: '0.05' }));

    sec('Düzen');
    const nM = Math.max(1, d.inverter?.nMppt || 1);
    const perMpptMode = Array.isArray(d.config.mppts);
    full(h('label', { class: 'chk' }, h('input', { type: 'checkbox', checked: perMpptMode, 'data-k': 'perMppt', onchange: (e) => {
      if (e.target.checked) { const nd = normalizeDesign(d); d.config.mppts = nd.config.mppts.map((m) => ({ ...m })); while (d.config.mppts.length < nM) d.config.mppts.push({ ns: d.config.ns || 0, np: 0 }); }
      else delete d.config.mppts;
      persist(); build();
    } }), 'MPPT başına ayrı Ns / Np'));
    if (perMpptMode) {
      d.config.mppts.forEach((m, i) => add(`MPPT ${i + 1}: Ns × Np`, h('span', { class: 'row', style: 'gap:4px' }, num(m, 'ns', { min: '0', step: '1', style: 'width:64px' }), num(m, 'np', { min: '0', step: '1', style: 'width:64px' }))));
    } else {
      add('Seri modül Ns', num(d.config, 'ns', { min: '1', step: '1' }));
      add('MPPT başına paralel string Np', num(d.config, 'np', { min: '1', step: '1' }));
      add(`Kullanılan MPPT (en çok ${nM})`, num(d.config, 'mpptsUsed', { min: '1', max: String(nM), step: '1', placeholder: String(nM) }));
    }
    add('Evirici sayısı', num(d.config, 'nInv', { min: '1', step: '1' }));
    add('Ortak bara paralel string sayısı', num(d, 'parallelGroup', { min: '1', step: '1', placeholder: 'MPPT başına Np' }), 'Stringler bir birleştirme kutusunda ortak baraya bağlanıyorsa (ters akım hesabındaki Np)');
    full(h('label', { class: 'chk' }, h('input', { type: 'checkbox', checked: !!d.stringFuse, 'data-k': 'stringFuse', onchange: (e) => { d.stringFuse = e.target.checked; update(); } }), 'String sigortası (gPV) öngörüldü'));
    full(h('label', { class: 'chk' }, h('input', { type: 'checkbox', checked: !!d.report, 'data-k': 'report', onchange: (e) => { d.report = e.target.checked; persist(); } }), 'Elektrik hesap raporuna ekle (3A. Ek hesaplar)'));

    const optsBox = h('div', { 'data-pv': 'options' });
    const render = () => {
      const r = designResult(d);
      res.replaceChildren(...resultNodes(r));
      optsBox.replaceChildren(...optionNodes(d, () => build()));
    };
    wrap.replaceChildren(g, res, optsBox, h('p', { class: 'note' }, NOTE));
    render();
  };
  build();
  return wrap;
}

function resultNodes(r) {
  const { h, fmt } = getHost();
  if (r.errors?.length) return r.errors.map((e) => h('div', { class: 'bad' }, e));
  const L = r.limits, T = r.totals, out = [];
  const st = worstStatus(r);
  out.push(h('div', { style: `margin-top:8px;font-weight:700;${SEV_STYLE[st]}` }, `${SEV_MARK[st]} ${r.ok ? (st === 'ok' ? 'Tasarım uygun' : 'Tasarım uygun (uyarılarla)') : 'Tasarım UYGUN DEĞİL'}`));
  out.push(h('div', {}, `Hücre sıcaklığı ${fmt(L.T.Tmin, 1)} … ${fmt(L.T.Tmax, 1)} °C (${L.T.basis}) · Voc ${fmt(L.vocTmin, 2)} V (soğuk) · Vmp ${fmt(L.vmpTmax, 2)} … ${fmt(L.vmpTmin, 2)} V · ISC MAX = ${fmt(L.kI, 2)} × Isc = ${fmt(L.iscMax, 2)} A`));
  out.push(h('div', {}, 'Ns aralığı: ', h('b', {}, `${L.nMin} … ${L.nMax}`), ` (gerilim sınırı ${fmt(L.vLim, 0)} V ${L.vLimBy} → N_maks = ${L.nMaxV}; MPPT penceresi ${L.nMinMppt} … ${L.nMaxMppt}${L.nMinStart > 1 ? `; başlama ≥ ${L.nMinStart}` : ''}) · MPPT başına Np ≤ ${L.npMax.map((x) => (x == null ? '?' : x)).join('/')}`));
  out.push(h('div', { style: 'margin-top:6px;font-weight:700' }, 'Denetimler'));
  for (const c of r.checks) out.push(h('div', { style: `${SEV_STYLE[c.severity] || ''};font-size:12px`, 'data-code': c.code, title: c.clause }, `${SEV_MARK[c.severity] || '•'} ${c.message}`));
  if (T) out.push(h('div', { style: 'margin-top:6px' }, `Toplam: ${T.strings} string, ${T.modules} modül, ${fmt(T.Pdc_W / 1000, 2)} kWp DC / ${fmt(T.Pac_W / 1000, 2)} kW AC`, T.eta != null ? ` · evirici verimi ≈ %${fmt(T.eta, 1)}` : ''));
  for (const n of r.notes || []) out.push(h('div', { class: 'muted', style: 'font-size:11px' }, 'Kabul: ' + n));
  return out;
}

function optionNodes(d, rebuild) {
  const { h, fmt } = getHost();
  if (!d.module || !d.inverter) return [];
  const o = stringOptions(d.module, d.inverter, d.site, d.opts, { nInv: Math.max(1, Math.round(+d.config?.nInv || 1)), max: 12 });
  if (!o.ok) return [];
  if (!o.options.length) return [h('div', { class: 'bad', style: 'margin-top:6px' }, `Uygun düzen yok (${o.empty || 'sınırlar'}): modül/evirici eşleşmesini değiştirin`)];
  return [
    h('div', { style: 'margin-top:10px;font-weight:700' }, `Önerilen düzenler (${o.total} seçenekten ilk ${o.options.length}; hedef DC/AC ${fmt(+d.opts.targetRatio || DEFAULTS.opts.targetRatio, 2)})`),
    h('div', { style: 'overflow:auto;max-height:30vh' }, h('table', { class: 'count-table', 'data-pv': 'options-table', style: 'font-size:11px' },
      h('thead', {}, h('tr', {}, ...['Ns', 'Np', 'MPPT', 'Modül', 'kWp', 'DC/AC', 'Durum', ''].map((t) => h('th', {}, t)))),
      h('tbody', {}, ...o.options.map((x) => h('tr', {},
        h('td', {}, String(x.ns)), h('td', {}, String(x.np)), h('td', {}, String(x.mpptsUsed)), h('td', {}, String(x.modules)),
        h('td', { style: 'text-align:right' }, fmt(x.Pdc_W / 1000, 2)), h('td', { style: 'text-align:right' }, x.ratio == null ? '—' : fmt(x.ratio, 2)),
        h('td', { style: SEV_STYLE[x.status === 'ok' ? 'ok' : 'warning'] }, x.status === 'ok' ? 'uygun' : x.warnings.join(', ')),
        h('td', {}, h('button', { class: 'btn small', type: 'button', onclick: () => { applyOption(d, x); rebuild(); } }, 'Uygula'))))))),
  ];
}

const NOTE = 'Ön tasarım denetimi: ' + REFS.std + ' ve ' + REFS.inst + ' esas alınmıştır; madde numaraları ve çarpanlar lisanslı metinden doğrulanmalıdır. '
  + 'Voc,maks en düşük ortam sıcaklığında (hücre ≈ ortam), Vmp,min NOCT bağıntısıyla en yüksek hücre sıcaklığında hesaplanır. '
  + 'ISC MAX = K_I·ISC STC (K_I ≥ 1,25). Ters akım ölçütünde Np paralel string sayısıdır. Gölge, uyumsuzluk, kablo gerilim düşümü ve DC koruma seçimi bu hesabın dışındadır (Dalga 2e-7 / 3). '
  + 'Örnek (jenerik) kayıtlar kurgusaldır; gerçek ürün verisi kullanın.';

// ---------------- Hesap sekmesi, komutlar, menü, dosya açma ----------------
registerCalc({ key: 'pvstrings', label: 'FV string boyutlandırma (IEC 62548-1)', render: () => view() });

registerCommand(['STRING', 'FVSTRING', 'DIZIBOYUT', 'GESDIZI'], 'pvstring');
registerAction('pvstring', () => {
  const H = getHost(), { h } = H;
  return H.openDlg((f, resolve, close) => {
    f.append(h('h2', {}, 'FV string boyutlandırma — IEC 62548-1:2023'),
      h('div', { style: 'max-height:68vh;overflow:auto;padding-right:6px' }, view()),
      h('div', { class: 'actions' }, h('button', { class: 'btn primary', type: 'button', onclick: () => { resolve(true); close(); } }, 'Kapat')));
  });
});
registerCommand(['PVIMPORT', 'PANOND', 'FVKATALOGAL'], 'pvimport');
registerAction('pvimport', () => importFlow());
registerMenuItem({ label: 'FV string boyutlandırma…', kbd: 'STRING', run: () => getHost().editor.run('STRING') });
registerMenuItem({ label: 'FV modül / evirici içe aktar (PAN, OND)…', kbd: 'PVIMPORT', run: () => getHost().editor.run('PVIMPORT') });
registerFileImporter('pan', (name, buffer) => importPanOndFile(name, buffer));
registerFileImporter('ond', (name, buffer) => importPanOndFile(name, buffer));

// ---------------- Elektrik hesap raporu ----------------
const OK = '0.05 0.5 0.2', BAD = '0.78 0.1 0.1', WARNC = '0.55 0.4 0.05';
const PDF_SEV = { error: BAD, warning: WARNC, unchecked: '0.4 0.35 0.6', info: '0.3 0.3 0.35', ok: OK };
/** Rapor bölümü: "rapora ekle" işaretli tasarımlar (test edilebilir: ctx.designs verilebilir) */
export function reportSection(D, ctx = {}) {
  const designs = ctx.designs || getHost()?.project?.()?.ext?.[KEY]?.designs || [];
  const f = ctx.f || ((v, d = 2) => (v == null || !isFinite(v) ? '—' : (+v).toLocaleString('tr-TR', { maximumFractionDigits: d })));
  for (const d of designs) {
    if (!d?.report) continue;
    const r = designResult(d);
    D.heading(`FV string boyutlandırma — ${d.name || d.id}`, 2);
    if (r.errors?.length) { D.para('Hesap yapılamadı: ' + r.errors.join('; '), 9, { color: BAD }); ctx.issues?.push(`FV string (${d.name || d.id}): girdiler eksik`); continue; }
    const L = r.limits, T = r.totals, m = d.module, v = d.inverter;
    D.kv([
      ['Modül', `${d.moduleLabel || d.moduleId || '—'}: Pmax ${f(m.Pmax_W, 0)} W, Voc ${f(m.Voc_V)} V, Isc ${f(m.Isc_A)} A, Vmp ${f(m.Vmp_V)} V, Imp ${f(m.Imp_A)} A, βVoc ${f(m.betaVoc_pct, 3)} %/K`],
      ['Evirici', `${d.inverterLabel || d.inverterId || '—'}: ${f(v.Pac_nom_W / 1000, 1)} kW AC, ${v.nMppt} MPPT ${f(v.Vmppt_min_V, 0)}–${f(v.Vmppt_max_V, 0)} V, en çok ${f(v.Vdc_max_V, 0)} V DC`],
      ['Saha', `Hücre ${f(L.T.Tmin, 1)} … ${f(L.T.Tmax, 1)} °C (${L.T.basis}); K_I = ${f(L.kI, 2)}`],
      ['Düzen', `${r.design.config.mppts.map((x, i) => `MPPT ${i + 1}: ${x.ns} × ${x.np}`).join('; ')}; ${r.design.config.nInv} evirici → ${T.modules} modül, ${f(T.Pdc_W / 1000, 2)} kWp, DC/AC ${f(T.ratio, 2)}`],
      ['Ns aralığı', `${L.nMin} … ${L.nMax} (N_maks gerilim = ${L.nMaxV}); MPPT başına Np ≤ ${L.npMax.map((x) => (x == null ? '?' : x)).join('/')}`],
    ], 8.5, 34);
    D.table([{ t: 'Kod', w: 14 }, { t: 'Denetim', w: 72 }, { t: 'Durum', w: 14 }],
      r.checks.map((c) => ({ cells: [c.code, c.message, c.ok === true ? 'uygun' : c.ok === null ? 'denetlenmedi' : c.severity === 'error' ? 'UYGUN DEĞİL' : c.severity === 'warning' ? 'uyarı' : 'bilgi'], colors: [null, null, PDF_SEV[c.ok === true ? 'ok' : c.severity]] })), { pt: 7.2 });
    for (const c of r.checks) if (c.ok === false && c.severity === 'error') ctx.issues?.push(`FV string (${d.name || d.id}): ${c.message}`);
    for (const n of r.notes || []) D.para('Kabul: ' + n, 7.6, { color: WARNC, gap: 0.3 });
    D.para(NOTE, 7.4, { color: '0.3 0.3 0.35' });
  }
}
registerReportSection(reportSection);
