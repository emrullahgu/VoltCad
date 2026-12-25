// Özel ölçek listesi — AutoCAD SCALELISTEDIT benzeri. Saf mantık src/scalelist.js; belge docs/features/scalelist.md
//   SCALELISTEDIT / OLCEKLISTESI / ÖLÇEKLİSTESİ / OLCEKLER   listeyi düzenle: ekle, düzenle, sil, yukarı/aşağı, varsayılanlara dön
// Liste belgeye özgüdür ve .vcad içinde 'scalelist' olarak saklanır (registerNativeHook). Liste; ölçekli PDF / yazdırma
// diyaloğundaki ölçek seçicisinde ve pafta görünüm penceresi ölçeği diyaloğunda (VPSCALE) kullanılır. Her iki yerde de
// listede olmayan bir "1:N" ya da "K:1" yazılabilir; "Listeye ekle" ile kalıcı hâle gelir.
import { registerCommand, registerAction, registerMenuItem, registerNativeHook, getHost } from '../ext-api.js';
import { scaleListOf, sanitizeList, isCustomList, parseScale, defaultName, scaleN, formatN, fmtNum, DEFAULT_SCALES } from '../scalelist.js';
import { applyScaleList } from '../anno/scales.js'; // ek açıklamalı nesnelerin ölçek adları
import { t, tn, parseNum, decimalSep } from '../i18n.js';
import { enterRuns } from '../ui/dialogs.js';

/** Yazıda gösterilen sayı: fmtNum hep virgül yazar, burada arayüz dilinin ayırıcısı */
const showNum = (v) => fmtNum(v).replace(',', decimalSep());
/** Ekranda ölçek adı: orandan türetilmiş ad (1:33,333) arayüz dilinin ayırıcısıyla. Saklanan ad değişmez (CANNOSCALE ve nesneler adla başvurur) */
export const showName = (s) => { const d = defaultName(s); return s.name === d || s.name === d.replace(/,/g, '.') ? d.replace(/,/g, decimalSep()) : s.name; };
/** Adıyla verilen ölçeğin ekranda gösterilen adı */
export const scaleLabel = (doc, nm) => { const s = scaleListOf(doc).find((x) => x.name === nm); return s ? showName(s) : nm; };
const docOf = (H = getHost()) => H?.modelDoc || H?.doc;
/** Girdi alanı değeri: parseNum'un okuduğu biçim (arayüz dilinin ondalık ayırıcısı, gruplamasız, tam duyarlık) */
export const fmtInput = (v) => String(v).replace('.', decimalSep());
const say = (m, bad = false) => { const H = getHost(); if (H?.app?.message) H.app.message(m, bad); else H?.toast?.(m, bad); };

registerNativeHook({
  key: 'scalelist',
  save: (doc) => (doc && Array.isArray(doc._scaleList) && isCustomList(doc._scaleList) ? { v: 1, list: sanitizeList(doc._scaleList) } : undefined),
  load: (doc, data) => {
    if (!doc) return;
    const l = data && typeof data === 'object' ? sanitizeList(data.list) : [];
    if (l.length) doc._scaleList = l; else delete doc._scaleList;
  },
});

/** Belgeye ölçek ekler (aynı ad varsa günceller); eklenen kaydı döner */
export function addScale(doc, entry) {
  const list = scaleListOf(doc);
  const name = String(entry.name || defaultName(entry)).trim();
  const i = list.findIndex((s) => s.name.toLocaleUpperCase('tr') === name.toLocaleUpperCase('tr'));
  const rec = { name, paper: +entry.paper, drawing: +entry.drawing };
  if (i >= 0) list[i] = rec; else list.push(rec);
  doc._scaleList = sanitizeList(list);
  doc.dirty = true;
  return rec;
}

export function scaleListDialog(H = getHost()) {
  const doc = docOf(H);
  if (!doc) { say(t('Açık çizim yok'), true); return null; }
  const { h } = H;
  let list = scaleListOf(doc).map((s) => ({ ...s, from: s.name })); // from: diyalog açılırkenki ad
  let sel = 0;
  return H.openDlg((f, resolve, close) => {
    const box = h('select', { size: 14, style: 'width:100%;font-family:inherit' });
    const info = h('p', { class: 'muted' });
    const nameIn = h('input', { placeholder: t('Boş: oran (ör. 1:75)'), style: 'width:150px' });
    const paperIn = h('input', { value: '1', style: 'width:70px' });
    const drawIn = h('input', { placeholder: t('ör. 75'), style: 'width:80px' });
    const msg = h('p', { class: 'muted' });
    const readForm = () => {
      const paper = parseNum(paperIn.value), drawing = parseNum(drawIn.value);
      if (!(paper > 0 && drawing > 0 && Number.isFinite(paper) && Number.isFinite(drawing) && paper < 1e9 && drawing < 1e9)) return null;
      return { paper, drawing, name: nameIn.value.trim().slice(0, 64) || defaultName({ paper, drawing }).replace(/,/g, decimalSep()) };
    };
    const dupOf = (r, except) => list.findIndex((s, i) => i !== except && [s.name, showName(s)].some((n) => n.toLocaleUpperCase('tr') === r.name.toLocaleUpperCase('tr')));
    const updForm = () => {
      const r = readForm();
      if (!r) { msg.textContent = t('Kâğıt ve çizim birimi pozitif sayı olmalı (ör. 1 = 50 → 1:50; 2 = 1 → 2:1).'); return; }
      const N = scaleN(r);
      msg.textContent = t('{name}: {paper} kâğıt mm = {drawing} çizim mm → {N}{v}', { name: r.name, paper: showNum(r.paper), drawing: showNum(r.drawing), N: formatN(N).replace(',', decimalSep()), v: N < 1 ? t(' (büyütme)') : '' });
    };
    const render = () => {
      box.replaceChildren(...list.map((s, i) => h('option', { value: String(i), selected: i === sel }, `${showName(s)}   (${showNum(s.paper)} = ${showNum(s.drawing)})`)));
      const s = list[sel];
      info.textContent = s ? t('Seçili: {name} — {paper} kâğıt birimi = {drawing} çizim birimi · {s}', { name: showName(s), paper: showNum(s.paper), drawing: showNum(s.drawing), s: formatN(scaleN(s)).replace(',', decimalSep()) }) : '';
    };
    const load = () => { const s = list[sel]; if (!s) return; nameIn.value = showName(s); paperIn.value = fmtInput(s.paper); drawIn.value = fmtInput(s.drawing); updForm(); };
    box.addEventListener('change', () => { sel = +box.value; render(); load(); });
    [nameIn, paperIn, drawIn].forEach((el) => el.addEventListener('input', updForm));
    const add = () => {
      const r = readForm(); if (!r) { updForm(); return; }
      if (dupOf(r, -1) >= 0) { msg.textContent = t('"{name}" adlı ölçek zaten var — değiştirmek için Güncelle\'yi kullanın.', { name: r.name }); return; }
      list.push(r); sel = list.length - 1; render(); updForm();
    };
    enterRuns(add, nameIn, paperIn, drawIn);
    const update = () => {
      const r = readForm(); if (!r || !list[sel]) { updForm(); return; }
      if (dupOf(r, sel) >= 0) { msg.textContent = t('"{name}" adlı başka bir ölçek var.', { name: r.name }); return; }
      if (r.name === showName(list[sel])) r.name = list[sel].name; // ada dokunulmadı
      list[sel] = { ...r, from: list[sel].from }; render(); updForm();
    };
    const del = () => { if (list.length <= 1) { msg.textContent = t('Listede en az bir ölçek kalmalı.'); return; } list.splice(sel, 1); sel = Math.min(sel, list.length - 1); render(); load(); };
    const move = (d) => { const j = sel + d; if (j < 0 || j >= list.length) return; [list[sel], list[j]] = [list[j], list[sel]]; sel = j; render(); };
    const reset = () => { list = DEFAULT_SCALES.map((s) => ({ ...s })); sel = 0; render(); load(); };
    const ok = () => {
      const l = sanitizeList(list);
      const n = applyScaleList(doc, l, list.filter((s) => s.from).map((s) => [s.from, s.name]));
      say(tn('Ölçek listesi kaydedildi ({n} ölçek)', l.length) + (n ? ' — ' + t('{c} nesnenin ölçek listesi güncellendi', { c: n }) : ''));
      resolve(true); close();
    };
    const b = (tt, fn, cls = 'btn small') => h('button', { class: cls, type: 'button', onclick: fn }, tt);
    f.append(h('h2', {}, t('Ölçek listesi (SCALELISTEDIT)')),
      h('p', { class: 'muted' }, t('Bu çizimin ölçekleri. Ölçekli PDF / yazdırma ve pafta penceresi ölçeği (VPSCALE) diyaloglarında listelenir; .vcad ile kaydedilir.')),
      h('div', { style: 'display:flex;gap:10px' }, h('div', { style: 'flex:1' }, box),
        h('div', { style: 'display:flex;flex-direction:column;gap:6px;min-width:130px' },
          b(t('Sil'), del), b(t('Yukarı'), () => move(-1)), b(t('Aşağı'), () => move(1)), b(t('Varsayılanlara dön'), reset))),
      info,
      h('div', { class: 'row', style: 'align-items:end;gap:6px;flex-wrap:wrap' }, h('label', {}, t('Ad'), nameIn), h('label', {}, t('Kâğıt birimi'), paperIn),
        h('span', { style: 'padding-bottom:8px' }, '='), h('label', {}, t('Çizim birimi'), drawIn), b(t('Ekle'), add), b(t('Güncelle'), update)),
      msg,
      h('div', { class: 'actions' }, b(t('İptal'), () => { resolve(null); close(); }, 'btn'), b(t('Tamam'), ok, 'btn primary')));
    render(); load();
  });
}

/**
 * Ölçek seçici (select + serbest metin): diyaloglarda kullanılır.
 * @returns {{el, read(): {N:number,label:string}|null, setN(N), addToList()}}
 */
export function scalePicker(H, { N = null, fit = false, onChange = null } = {}) {
  const { h } = H;
  const doc = docOf(H);
  const list = scaleListOf(doc);
  const sel = h('select', {});
  const custom = h('input', { placeholder: t('ör. 1:75 ya da 2:1'), style: 'width:120px;display:none' });
  const addBtn = h('button', { class: 'btn small', type: 'button', style: 'display:none', title: t('Bu ölçeği çizimin ölçek listesine ekle (SCALELISTEDIT)') }, t('Listeye ekle'));
  const fill = (curN) => {
    const opts = [];
    if (fit) opts.push(h('option', { value: 'fit' }, t('Kâğıda sığdır')));
    list.forEach((s, i) => opts.push(h('option', { value: String(i) }, showName(s))));
    opts.push(h('option', { value: 'custom' }, t('Özel…')));
    sel.replaceChildren(...opts);
    if (curN == null) { sel.value = fit ? 'fit' : '0'; return; }
    const i = list.findIndex((s) => Math.abs(scaleN(s) - curN) <= 1e-6 * Math.max(1, curN));
    if (i >= 0) sel.value = String(i);
    else { sel.value = 'custom'; custom.value = formatN(curN).replace(',', decimalSep()); }
  };
  const sync = () => { const c = sel.value === 'custom'; custom.style.display = c ? '' : 'none'; addBtn.style.display = c ? '' : 'none'; };
  fill(N); sync();
  sel.addEventListener('change', () => { sync(); if (sel.value === 'custom') custom.focus(); onChange?.(); });
  custom.addEventListener('input', () => onChange?.());
  const read = () => {
    if (sel.value === 'fit') return { N: null, label: 'fit' };
    if (sel.value === 'custom') { const p = parseScale(custom.value); return p ? { N: scaleN(p), label: defaultName(p), entry: p } : null; }
    const s = list[+sel.value]; return s ? { N: scaleN(s), label: s.name } : null;
  };
  addBtn.addEventListener('click', () => {
    const r = read();
    if (!r?.entry) { say(t('Geçerli bir ölçek yazın (ör. 1:75)'), true); return; }
    const rec = addScale(doc, r.entry);
    list.splice(0, list.length, ...scaleListOf(doc));
    fill(scaleN(rec)); sync();
    say(t('{name} ölçek listesine eklendi', { name: showName(rec) }));
    onChange?.();
  });
  return { el: h('span', { style: 'display:inline-flex;gap:6px;align-items:center;flex-wrap:wrap' }, sel, custom, addBtn), read, setN: (n) => { fill(n); sync(); } };
}

registerAction('scaleListEdit', () => scaleListDialog());
registerCommand(['SCALELISTEDIT', 'OLCEKLISTESI', 'ÖLÇEKLİSTESİ', 'OLCEKLER', '-SCALELISTEDIT'], 'scaleListEdit');
registerMenuItem({ label: t('Ölçek listesi (SCALELISTEDIT)'), run: () => scaleListDialog() });
