// CAD standartları: STANDARDS (STA) standart dosyalarını bağla, CHECKSTANDARDS (CHK) denetle / düzelt / yok say / rapor,
// LAYTRANS (katman çevir) ve STANDARDSVIOLATION (canlı bildirim). Saf mantık: src/standards.js (tests/standards.test.js).
//   Standart kaynakları: .vcstd (JSON), .dwg / .dxf / .dws şablonu (katman, çizgi tipi, yazı ve ölçü stilleri okunur),
//   yerleşik "VoltCAD elektrik standardı" (E-… katmanları). Bağlantılar ve yok sayılanlar proje verisinde (extData) saklanır.
import { registerCommand, registerAction, registerMenuItem, registerLoadHook, getHost, drawingName, extData, registerDocState } from '../ext-api.js';
import {
  parseStandard, serializeStandard, mergeStandards, builtinStandard, standardFromDb, standardFromDoc, checkStandards, fixProblems, commitFix,
  problemIds, reportCsv, reportHtml, uncheckedNote, newViolations, setDimStyleTable, KIND_LABEL, FILE_EXT, key,
} from '../standards.js';
import { t, tn, getLang, tc } from '../i18n.js';
import { fileLoss, noticeLoss } from './openguard.js';
import { ensureTable } from './dimstyle.js';
import { todayIso } from '../i18nout.js';

const KEY = 'standards';
const store = () => {
  const s = extData(KEY, { files: [], builtin: true, live: false, ignored: {} });
  if (!Array.isArray(s.files)) s.files = [];
  if (!s.ignored || typeof s.ignored !== 'object') s.ignored = {};
  if (typeof s.builtin !== 'boolean') s.builtin = true;
  return s;
};
const save = () => { try { getHost()?.saveProject?.(); } catch { /* yok say */ } };
const msg = (s, err = false) => { const H = getHost(); if (H?.app?.message) H.app.message(s, err); else H?.toast?.(s, err); };

// ---------------------------------------------------------------- etkin standart
const parsed = new WeakMap();
function stdOf(f) { let s = parsed.get(f.std); if (!s) { s = parseStandard(f.std, f.name); parsed.set(f.std, s); } return s; }
let builtinMemo = null;
/** Bağlı ve etkin standartların birleşimi (liste sırası öncelik); hiçbiri yoksa null */
export function activeStandard() {
  const s = store();
  const list = [];
  for (const f of s.files) if (f.enabled !== false) { try { list.push(stdOf(f)); } catch (err) { console.warn('Standart dosyası okunamadı', f.name, err); } }
  if (s.builtin) list.push(builtinMemo || (builtinMemo = builtinStandard()));
  return list.length ? mergeStandards(list) : null;
}
const docKey = (doc) => String(doc?.name || '');
const ignoredSet = (doc) => new Set(store().ignored[docKey(doc)] || []);
function setIgnored(doc, k, on) {
  const s = store(), d = docKey(doc);
  const set = new Set(s.ignored[d] || []);
  if (on) set.add(k); else set.delete(k);
  if (set.size) s.ignored[d] = [...set]; else delete s.ignored[d];
  save();
}

// ---------------------------------------------------------------- DWG/DXF şablonu okuma (ayrı işçi, uygulamanın ayrıştırıcısı)
let worker = null, reqId = 0;
const pending = new Map();
function parseCad(name, buffer) {
  if (!worker) {
    worker = new Worker(new URL('../parser.worker.js', import.meta.url), { type: 'module' });
    worker.onmessage = (ev) => { const p = pending.get(ev.data.id); if (p) { pending.delete(ev.data.id); ev.data.ok ? p.res(ev.data.db) : p.rej(new Error(t(ev.data.error, ev.data.params))); } };
    worker.onerror = (ev) => { for (const p of pending.values()) p.rej(new Error(ev.message || t('Dosya okunurken beklenmeyen bir hata oluştu.'))); pending.clear(); worker = null; };
  }
  const id = ++reqId;
  return new Promise((res, rej) => { pending.set(id, { res, rej }); worker.postMessage({ id, name, buffer }, [buffer]); });
}
const decode = (buf) => { const u8 = new Uint8Array(buf); try { return new TextDecoder('utf-8', { fatal: true }).decode(u8); } catch { return new TextDecoder('windows-1254').decode(u8); } };
async function pickFile(accept, filters) {
  const desk = window.desktop;
  if (desk?.openFile) { const f = await desk.openFile(filters); return f ? { name: f.name, data: f.data } : null; }
  return new Promise((res) => {
    const i = document.createElement('input');
    i.type = 'file'; i.accept = accept;
    i.onchange = async () => { const f = i.files?.[0]; res(f ? { name: f.name, data: await f.arrayBuffer() } : null); };
    i.click();
  });
}
/** Dosyadan standart: .vcstd/.json → JSON, .dwg/.dxf/.dws → tablolar (AutoCAD .dws bir DWG dosyasıdır) */
async function loadStandardFile() {
  const f = await pickFile(`.${FILE_EXT},.json,.dwg,.dxf,.dws`, [{ name: t('CAD standardı (.vcstd, .dws, .dwg, .dxf)'), extensions: [FILE_EXT, 'json', 'dws', 'dwg', 'dxf'] }]);
  if (!f) return null;
  const ext = (f.name.match(/\.([^.]+)$/)?.[1] || '').toLowerCase();
  const base = f.name.replace(/\.[^.]+$/, '');
  if (ext === FILE_EXT || ext === 'json') return { name: f.name, source: ext, std: parseStandard(decode(f.data), base) };
  if (!['dwg', 'dxf', 'dws'].includes(ext)) throw new Error(t('Desteklenmeyen dosya: {name}', { name: f.name }));
  const db = await parseCad(ext === 'dws' ? base + '.dwg' : f.name, f.data);
  await noticeLoss(fileLoss(f.name, db));
  return { name: f.name, source: ext, std: standardFromDb(db, base) };
}
function attach(entry) {
  const s = store();
  const obj = JSON.parse(serializeStandard(entry.std));
  const i = s.files.findIndex((x) => x.name === entry.name);
  const rec = { name: entry.name, source: entry.source, enabled: true, std: obj };
  if (i >= 0) s.files[i] = rec; else s.files.push(rec);
  save();
}

// ---------------------------------------------------------------- yükleme kancası: DIMSTYLE tablosu + canlı bildirim
let hookDoc = null;
const watched = new WeakSet();
function watch(doc) {
  if (!doc || watched.has(doc)) return;
  watched.add(doc);
  doc.on((kind) => {
    if (kind === 'load') {
      if (hookDoc === doc) hookDoc = null; else setDimStyleTable(doc, []); // .vcad: DWG/DXF ölçü stili tablosu yok
      live.known = null;
    }
    if (kind === 'load' || kind === 'change') scheduleLive(doc, kind === 'load');
  });
}
registerLoadHook((db, doc) => { setDimStyleTable(doc, db?.dimstyles || []); hookDoc = doc; watch(doc); });
setTimeout(() => { try { watch(getHost()?.modelDoc); } catch { /* yok say */ } }, 0);

const live = { timer: 0, known: null };
registerDocState({ key: 'standards', save: () => { clearTimeout(live.timer); return { known: live.known }; }, restore: (doc, st) => { watch(doc); live.known = st?.known || null; } }); // Ü5.9
function scheduleLive(doc, opened) {
  if (!store().live) return;
  clearTimeout(live.timer);
  live.timer = setTimeout(() => {
    try {
      const std = activeStandard();
      if (!std || !doc.items) return;
      const r = checkStandards(doc, std, { ignored: ignoredSet(doc) });
      const open = r.problems.filter((p) => !p.ignored);
      if (opened || !live.known) {
        if (opened && open.length) msg(tn('Standart denetimi: {n} sorun ({name}) — ayrıntı: CHECKSTANDARDS', open.length, { name: std.name }));
      } else {
        const nv = newViolations(live.known, r);
        if (nv.length) getHost()?.toast?.(t('Standart ihlali: {text}{more} — CHECKSTANDARDS', { text: nv[0].text, more: nv.length > 1 ? ` (+${nv.length - 1})` : '' }), true);
      }
      live.known = new Set(r.problems.map((p) => p.key));
    } catch (err) { console.warn('Canlı standart denetimi', err); }
  }, 600 + Math.min(4000, (doc.items?.size || 0) / 200));
}

// ---------------------------------------------------------------- ortak arayüz
async function wideDlg(build) {
  const H = getHost(), dlg = H.$?.('#dlg');
  dlg?.classList.add('wide');
  try { return await H.openDlg(build); } finally { dlg?.classList.remove('wide'); }
}
const btn = (h, label, onclick, cls = 'btn small', extra = {}) => h('button', { class: cls, type: 'button', onclick, ...extra }, label);
function afterFix(plan) {
  const H = getHost(), md = H.modelDoc, ed = H.editor;
  const r = plan?.renames.layer.get(key(ed.currentLayer));
  if (r) ed.currentLayer = r;
  if (!md.layers.has(ed.currentLayer)) ed.currentLayer = '0';
  for (const id of [...ed.sel]) if (!md.items.has(id) && ed.doc === md) ed.sel.delete(id);
  H.renderLayers?.(); H.renderer?.request?.(); ed.selectionChanged?.();
}
/**
 * Komut geçerli katmanı da değiştirdiyse (silinen / adı değişen katman) geri al ve yinele onu da taşır; sonradan başka katman seçildiyse o kalır.
 * Komuttan önce çağrılır; dönen işlev geri alma kancasıdır, komut bitince done() ile yeni katman not edilir.
 */
export function layerFollows(ed, md, after) {
  const was = ed.currentLayer;
  let now = was;
  const back = (dir) => {
    const [from, to] = dir === 'undo' ? [now, was] : [was, now];
    if (getHost().modelDoc === md && md.layers.has(to) && (ed.currentLayer === from || !md.layers.has(ed.currentLayer))) ed.currentLayer = to;
    setTimeout(after, 0);
  };
  back.done = () => { now = ed.currentLayer; };
  return back;
}
function applyFix(std, items) {
  const H = getHost(), md = H.modelDoc, back = layerFollows(H.editor, md, () => afterFix(null));
  if (items.some((x) => x.problem.kind === 'dimstyle')) ensureTable(md); // yönetici ve yazıcılarla aynı tablo düzeltilir
  const plan = fixProblems(md, std, items);
  if (!plan.fixed.length) { msg(plan.skipped.length ? t('Düzeltilemedi: {v}', { v: plan.skipped[0].reason }) : t('Düzeltilecek sorun yok'), true); return plan; }
  commitFix(md, plan, { onRestore: back });
  afterFix(plan);
  back.done();
  msg(tn('{n} sorun düzeltildi{v} (Ctrl+Z ile geri alınır)', plan.fixed.length, { v: plan.skipped.length ? t(', {n} atlandı', { n: plan.skipped.length }) : '' }));
  return plan;
}
const stamp = () => todayIso();
const baseName = (doc) => String(drawingName(doc) || 'cizim').replace(/\.[^.]+$/, '');

// ---------------------------------------------------------------- CHECKSTANDARDS
registerCommand(['CHECKSTANDARDS', 'CHK', 'STANDARTDENETLE', 'STDENETLE'], 'checkstandards');
registerAction('checkstandards', () => checkDialog());
registerMenuItem({ label: t('Standartları denetle (CHECKSTANDARDS)'), kbd: 'CHK', run: () => checkDialog() });

const MAX_ROWS = 400;
async function checkDialog() {
  const H = getHost(), { h } = H, md = H.modelDoc;
  let std = activeStandard();
  if (!std) { msg(t('Bağlı standart yok — STANDARDS ile standart dosyası ekleyin veya yerleşik standardı açın'), true); return standardsDialog(); }
  let showIgnored = false;
  let result = null;
  const choice = new Map(); // sorun anahtarı → seçilen hedef
  await wideDlg((f, resolve, close) => {
    const done = () => { resolve(true); close(); };
    const render = () => {
      std = activeStandard() || std;
      result = checkStandards(md, std, { ignored: ignoredSet(md) });
      const open = result.problems.filter((p) => !p.ignored);
      const list = result.problems.filter((p) => showIgnored || !p.ignored);
      const fixable = open.filter((p) => (choice.get(p.key) ?? p.recommended));
      const stats = Object.entries(result.stats).map(([k, s]) => t('{kind}: {ok}/{checked} uygun', { kind: KIND_LABEL[k], ok: s.ok, checked: s.checked }) + `${s.skipped ? t(' ({skipped} XREF atlandı)', { skipped: s.skipped }) : ''}`).join(' · ');
      const rows = list.slice(0, MAX_ROWS).map((p) => {
        let sel = null;
        if (p.code === 'name') {
          const cur = choice.get(p.key) ?? p.recommended ?? '';
          sel = h('select', { onchange: (e) => { choice.set(p.key, e.target.value); } },
            h('option', { value: '', selected: !cur }, t('— seçin —')),
            ...p.candidates.map((c) => h('option', { value: c, selected: c === cur }, c + (c === p.recommended ? ' ★' : ''))));
        } else sel = h('span', { class: 'muted' }, p.kind === 'dimension' ? t('"{def}" değerleri', { def: p.def }) : p.wildcard ? t('joker "{def}" özellikleri', { def: p.def }) : t('standart özellikler'));
        const fix = btn(h, t('Düzelt'), () => {
          const target = p.code === 'name' ? (choice.get(p.key) ?? p.recommended) : p.recommended;
          if (!target) { msg(t('Önce "Değiştir" sütunundan standart bir hedef seçin'), true); return; }
          applyFix(std, [{ problem: p, target }]); render();
        }, 'btn small primary', { disabled: p.ignored });
        const ign = btn(h, p.ignored ? t('Geri al') : t('Yok say'), () => { setIgnored(md, p.key, !p.ignored); render(); });
        const pick = btn(h, t('Seç'), () => {
          const ids = problemIds(md, p);
          if (H.editor.doc !== md) { msg(t('Seçim için Model sekmesine geçin'), true); return; }
          H.editor.sel.clear(); for (const id of ids) H.editor.sel.add(id);
          H.editor.selectionChanged?.(); H.renderer?.request?.();
          msg(tn('{n} nesne seçildi ({v} {v1})', ids.length, { v: KIND_LABEL[p.kind], v1: p.kind === 'dimension' ? '' : p.name }));
          done();
        }, 'btn small', { title: t('Bu sorunu taşıyan model nesnelerini seç') });
        return h('tr', { style: p.ignored ? 'opacity:max(.55, var(--dim-min))' : '' },
          h('td', {}, KIND_LABEL[p.kind]),
          h('td', {}, p.kind === 'dimension' ? t('{count} ölçü', { count: p.count }) : p.name),
          h('td', {}, p.code === 'name' ? h('span', {}, t('Standart dışı ad'), p.reason ? h('div', { class: 'muted' }, t('öneri: {reason}', { reason: p.reason })) : null)
            : h('span', {}, ...p.diffs.map((d) => h('div', {}, `${d.label}: `, h('b', {}, d.actualText), ` → ${d.expectedText}`)))),
          h('td', { class: 'n' }, String(p.count)),
          h('td', {}, sel),
          h('td', { style: 'white-space:nowrap' }, fix, ' ', ign, ' ', pick));
      });
      const ignCount = result.problems.length - open.length, note = uncheckedNote(result);
      f.replaceChildren(...[
        h('h2', {}, t('Standartları denetle (CHECKSTANDARDS)')),
        h('p', { class: 'muted' }, t('Standart: {name} · Çizim: {name2} · {stats}', { name: std.name, name2: drawingName(md), stats })),
        h('p', {}, open.length ? h('b', {}, tn('{n} sorun', '{n} sorun', open.length)) : h('b', note ? { style: 'color:var(--unchecked)' } : {}, note || t('Standart ihlali yok ✓')), open.length && note ? ` · ${note}` : '', ignCount ? t(' · {ignCount} yok sayılan', { ignCount }) : '',
          ' ', h('label', { class: 'chk', style: 'display:inline-flex;margin-left:12px' }, h('input', { type: 'checkbox', checked: showIgnored, onchange: (e) => { showIgnored = e.target.checked; render(); } }), t(' Yok sayılanları göster'))),
        list.length ? h('div', { style: 'overflow:auto;max-height:52vh' }, h('table', { class: 'count-table' },
          h('thead', {}, h('tr', {}, ...[t('Tür'), t('Ad'), t('Sorun (çizimde → standartta)'), t('Kullanım'), tc('yerine', 'Değiştir'), ''].map((tt) => h('th', {}, tt)))), h('tbody', {}, ...rows))) : null,
        list.length > MAX_ROWS ? h('p', { class: 'muted' }, t('İlk {MAX_ROWS} sorun gösteriliyor (toplam {n}); raporlar tamamını içerir.', { MAX_ROWS, n: list.length })) : null,
        h('p', { class: 'muted' }, t('★ önerilen hedef (çeviri kuralı veya yalnız Türkçe harf / büyük-küçük harf farkı). Ad düzeltmesi: hedef çizimde varsa nesneler ona taşınır ve standart dışı tanım silinir, yoksa yeniden adlandırılıp standart özellikler uygulanır. Her düzeltme tek adımda geri alınır.')),
        h('div', { class: 'actions' },
          btn(h, t('CSV rapor'), () => H.saveBlob(`${baseName(md)}_standart_${stamp()}.csv`, reportCsv(result, { drawing: drawingName(md) }), 'text/csv', [{ name: 'CSV (Excel)', extensions: ['csv'] }]), 'btn'),
          btn(h, t('HTML rapor'), () => H.saveBlob(`${baseName(md)}_standart_${stamp()}.html`, reportHtml(result, { drawing: drawingName(md) }), 'text/html', [{ name: 'HTML', extensions: ['html'] }]), 'btn'),
          btn(h, t('Standart ayarları…'), () => { done(); setTimeout(() => standardsDialog(), 0); }, 'btn'),
          btn(h, t('Önerilenlerin tümünü düzelt ({n})', { n: fixable.length }), () => {
            applyFix(std, fixable.map((p) => ({ problem: p, target: choice.get(p.key) ?? p.recommended }))); render();
          }, 'btn', { disabled: !fixable.length }),
          btn(h, t('Kapat'), done, 'btn primary'))].filter(Boolean));
    };
    render();
  });
}

// ---------------------------------------------------------------- STANDARDS
registerCommand(['STANDARDS', 'STA', 'STANDARTLAR', 'STANDART'], 'standards');
registerAction('standards', () => standardsDialog());
registerMenuItem({ label: t('CAD standartları — dosya bağla, ayarlar (STANDARDS)'), kbd: 'STA', run: () => standardsDialog() });

function counts(std) {
  return [tn('{n} katman', std.layers.length), tn('{n} çizgi tipi', std.linetypes.length), tn('{n} yazı stili', std.textStyles.length), tn('{n} ölçü stili', std.dimStyles.length), std.layerMap.length ? tn('{n} çeviri kuralı', std.layerMap.length) : ''].filter(Boolean).join(', ');
}
async function standardsDialog() {
  const H = getHost(), { h } = H, md = H.modelDoc;
  await H.openDlg((f, resolve, close) => {
    const done = () => { resolve(true); close(); };
    const exportStd = (std, name) => H.saveBlob(`${name.replace(/\.[^.]+$/, '').replace(/[\\/:*?"<>|]/g, '_')}.${FILE_EXT}`, serializeStandard(std), 'application/json', [{ name: t('VoltCAD standardı'), extensions: [FILE_EXT] }]);
    const render = () => {
      const s = store();
      const rows = s.files.map((x, i) => {
        let info;
        try { info = counts(stdOf(x)); } catch (err) { info = t('okunamadı: {msg}', { msg: err.message }); }
        const move = (d) => { const j = i + d; if (j < 0 || j >= s.files.length) return; [s.files[i], s.files[j]] = [s.files[j], s.files[i]]; save(); render(); };
        return h('tr', {},
          h('td', {}, h('input', { type: 'checkbox', checked: x.enabled !== false, title: t('Denetimde kullan'), onchange: (e) => { x.enabled = e.target.checked; save(); render(); } })),
          h('td', {}, h('b', {}, x.name), h('div', { class: 'muted' }, `${(x.source === 'çizim' ? t('çizim') : (x.source || '')).toLocaleUpperCase(getLang())} · ${info}`)),
          h('td', { style: 'white-space:nowrap' }, btn(h, '↑', () => move(-1), 'btn small', { title: t('Öncelik: yukarı') }), ' ', btn(h, '↓', () => move(1), 'btn small', { title: t('Öncelik: aşağı') }), ' ',
            btn(h, t('Dışa aktar'), () => exportStd(stdOf(x), x.name)), ' ',
            btn(h, t('Kaldır'), () => { s.files.splice(i, 1); save(); render(); })));
      });
      const status = h('span', { class: 'muted' });
      f.replaceChildren(
        h('h2', {}, t('CAD standartları (STANDARDS)')),
        h('p', { class: 'muted' }, t('Bağlı standartlar CHECKSTANDARDS denetiminde birlikte kullanılır; aynı adlı tanımlarda listede üstteki geçerlidir. Kaynak: VoltCAD standardı (.vcstd), AutoCAD standart dosyası (.dws) veya şablon olarak kullanılan bir DWG/DXF (katmanlar, çizgi tipleri, yazı ve ölçü stilleri alınır).')),
        rows.length ? h('table', { class: 'count-table' }, h('tbody', {}, ...rows)) : h('p', { class: 'muted' }, t('Bağlı standart dosyası yok.')),
        h('label', { class: 'chk' }, h('input', { type: 'checkbox', checked: s.builtin, onchange: (e) => { s.builtin = e.target.checked; save(); } }),
          t(' Yerleşik VoltCAD elektrik standardı (E-PRIZ, E-AYDINLATMA, E-PANO … katmanları ve renkleri, çeviri kuralları)')),
        h('label', { class: 'chk' }, h('input', { type: 'checkbox', checked: !!s.live, onchange: (e) => { s.live = e.target.checked; live.known = null; save(); if (s.live) scheduleLive(md, false); } }),
          t(' Canlı bildirim (STANDARDSVIOLATION): çizim değiştikçe yeni standart ihlallerini bildir')),
        h('div', { class: 'row', style: 'flex-wrap:wrap;gap:6px' },
          btn(h, t('Standart dosyası ekle (.vcstd / .dws / .dwg / .dxf)…'), async () => {
            status.textContent = t('Okunuyor…');
            try { const e = await loadStandardFile(); if (e) { attach(e); render(); msg(t('{name} bağlandı — {std}', { name: e.name, std: counts(e.std) })); } else status.textContent = ''; }
            catch (err) { console.error(err); status.textContent = ''; msg(t('Standart dosyası okunamadı: {msg}', { msg: err.message }), true); }
          }, 'btn'),
          btn(h, t('Bu çizimden standart oluştur'), () => {
            const std = standardFromDoc(md, t('{md} standardı', { md: baseName(md) }));
            attach({ name: `${baseName(md)}.${FILE_EXT}`, source: 'çizim', std }); render();
            msg(t('Çizimden standart oluşturuldu — {std}. "Dışa aktar" ile .{FILE_EXT} olarak kaydedin.', { std: counts(std), FILE_EXT }));
          }, 'btn'),
          btn(h, t('Yerleşik standardı dışa aktar'), () => exportStd(builtinStandard(), 'voltcad-elektrik'), 'btn'),
          status),
        h('div', { class: 'actions' },
          btn(h, t('Katman çevir (LAYTRANS)…'), () => { done(); setTimeout(() => laytransDialog(), 0); }, 'btn'),
          btn(h, t('Denetle (CHECKSTANDARDS)'), () => { done(); setTimeout(() => checkDialog(), 0); }, 'btn'),
          btn(h, t('Kapat'), done, 'btn primary')));
    };
    render();
  });
}

// ---------------------------------------------------------------- STANDARDSVIOLATION
registerCommand(['STANDARDSVIOLATION', 'STANDARTBILDIRIM'], 'standardsviolation');
registerAction('standardsviolation', () => {
  const s = store();
  s.live = !s.live; live.known = null; save();
  msg(t('Canlı standart bildirimi {v}{v1}', { v: s.live ? t('AÇIK') : t('KAPALI'), v1: s.live && !activeStandard() ? t(' — bağlı standart yok (STANDARDS)') : '' }));
  if (s.live) scheduleLive(getHost().modelDoc, false);
});

// ---------------------------------------------------------------- LAYTRANS
registerCommand(['LAYTRANS', 'KATMANCEVIR'], 'laytrans');
registerAction('laytrans', () => laytransDialog());
registerMenuItem({ label: t('Katman çevir — standart katmanlara eşle (LAYTRANS)'), kbd: 'LAYTRANS', run: () => laytransDialog() });

async function laytransDialog() {
  const H = getHost(), { h } = H, md = H.modelDoc;
  const std = activeStandard();
  if (!std || !std.layers.some((l) => !l.wildcard)) { msg(t('Katman çevirisi için katman tanımlı bir standart bağlayın (STANDARDS)'), true); return; }
  const r = checkStandards(md, { ...std, options: { check: { layers: true, linetypes: false, textStyles: false, dimStyles: false } } });
  const byName = new Map(r.problems.filter((p) => p.kind === 'layer' && p.code === 'name').map((p) => [p.name, p]));
  const targets = std.layers.filter((l) => !l.wildcard).map((l) => l.name);
  await wideDlg((f, resolve, close) => {
    const sels = [];
    const rows = [...md.layers.keys()].filter((n) => !n.includes('|')).sort((a, b) => a.localeCompare(b, 'tr')).map((n) => {
      const p = byName.get(n);
      const s = h('select', { disabled: !p },
        h('option', { value: '' }, p ? t('— değiştirme —') : t('standart')),
        ...(p ? targets.map((tt) => h('option', { value: tt, selected: tt === p.recommended }, tt + (tt === p.recommended ? ' ★' : ''))) : []));
      if (p) sels.push({ p, s });
      return h('tr', {}, h('td', {}, n), h('td', { class: 'n' }, String(p?.count ?? '')), h('td', {}, s), h('td', { class: 'muted' }, p?.reason || ''));
    });
    const go = () => {
      const items = sels.filter((x) => x.s.value).map((x) => ({ problem: x.p, target: x.s.value }));
      if (!items.length) { msg(t('Çevrilecek katman seçilmedi'), true); return; }
      applyFix(std, items);
      resolve(true); close();
    };
    f.append(h('h2', {}, t('Katman çevir (LAYTRANS)')),
      h('p', { class: 'muted' }, t('Standart: {name}. Standart dışı katmanlar seçilen standart katmana çevrilir: hedef çizimde varsa nesneler (bloklar ve paftalar dahil) taşınır ve kaynak silinir, yoksa katman yeniden adlandırılıp standart renk / çizgi tipi / kalınlık uygulanır. Tek adımda geri alınır.', { name: std.name })),
      h('div', { style: 'overflow:auto;max-height:55vh' }, h('table', { class: 'count-table' },
        h('thead', {}, h('tr', {}, ...[t('Çizimdeki katman'), t('Nesne'), t('Çevir →'), t('Öneri')].map((tt) => h('th', {}, tt)))), h('tbody', {}, ...rows))),
      h('div', { class: 'actions' }, btn(h, t('İptal'), () => { resolve(null); close(); }, 'btn'), btn(h, t('Çevir'), go, 'btn primary', { disabled: !sels.length })));
  });
}
