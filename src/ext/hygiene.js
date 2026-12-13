// OVERKILL (iletişim kutusu + -OVERKILL komut satırı) ve HIJYEN / CLEANUP (tek tık proje hijyeni: önizleme raporu, CSV,
// tek geri alma adımı). Saf mantık: src/overkill.js, src/hygiene.js (tests/overkill.test.js, tests/hygiene.test.js).
// Çekirdek kancası: editor.js 'overkill' durumu (OVERKILL / OK / TEMIZLE) 'overkilldlg' eylemine gider.
import { registerCommand, registerAction, registerTool, registerMenuItem, getHost, extData } from '../ext-api.js';
import { IGNORE_PROPS, OVERKILL_DEFAULTS, normalizeOverkillOptions, overkillSummary, parseOverkillOption, parseYesNo, parseIgnoreList, parseSelectWord } from '../overkill.js';
import { HYGIENE_DEFAULTS, STEPS, normalizeHygieneOptions, runHygiene, commitHygiene, reportRows, reportTotal, hygieneSummary, hygieneCsv, mmToUnits } from '../hygiene.js';
import { activeStandard } from './standards.js';
import { t } from '../i18n.js';

// ---------------- Kayıtlar (DOM'suz) ----------------
registerAction('overkilldlg', (ed) => overkillDialog(ed)); // editor.js kancası
registerCommand(['-OVERKILL', '-OK', '-TEMIZLE'], 'overkillcl');
registerTool('overkillcl', (ed) => overkillTool(ed));
registerCommand(['HIJYEN', 'CLEANUP', 'PROJEHIJYENI', 'TEMIZLIK', 'HYGIENE'], 'hygiene');
registerAction('hygiene', (ed) => hygieneDialog(ed));
registerCommand(['-HIJYEN', '-CLEANUP', '-TEMIZLIK'], 'hygienecl');
registerAction('hygienecl', (ed) => hygieneQuick(ed));
registerMenuItem({ label: 'Proje hijyeni — tek tık temizlik (HIJYEN)', kbd: 'HIJYEN', run: () => getHost()?.editor.run('hygiene') });
registerMenuItem({ label: 'Yinelenen nesneleri sil (OVERKILL)', kbd: 'OVERKILL', run: () => getHost()?.editor.run('overkill') });

// ---------------- Tercihler (tarayıcıda; AutoCAD OVERKILL ayarları da kullanıcı kayıt defterindedir) ----------------
const OK_KEY = 'voltcad.overkill', HY_KEY = 'voltcad.hygiene';
function loadPref(k, def) { try { const s = globalThis.localStorage?.getItem(k); return s ? { ...def, ...JSON.parse(s) } : { ...def }; } catch { return { ...def }; } }
function savePref(k, v) { try { globalThis.localStorage?.setItem(k, JSON.stringify(v)); } catch { /* yok say */ } }
export const overkillPrefs = () => ({ ...normalizeOverkillOptions(loadPref(OK_KEY, OVERKILL_DEFAULTS)), blocks: !!loadPref(OK_KEY, { blocks: false }).blocks });
export const hygienePrefs = () => normalizeHygieneOptions(loadPref(HY_KEY, HYGIENE_DEFAULTS));

// ---------------- Yardımcılar ----------------
const msg = (s, err = false) => { const H = getHost(); if (H?.app?.message) H.app.message(s, err); else H?.toast?.(s, err); };
const stamp = () => new Date().toISOString().slice(0, 10);
const baseName = (doc) => String(doc?.name || 'cizim').replace(/\.[^.]+$/, '');
const fmtN = (v) => (Number(v) || 0).toLocaleString('tr-TR');
function stdIgnored(doc) { try { return extData('standards', {})?.ignored?.[String(doc?.name || '')] || []; } catch { return []; } }
function afterCommit(ed, doc) {
  const H = getHost();
  for (const id of [...ed.sel]) if (!doc.items.has(id)) ed.sel.delete(id);
  if (!H.modelDoc?.layers?.has(ed.currentLayer)) ed.currentLayer = '0';
  H.renderLayers?.(); ed.selectionChanged?.(); H.renderer?.request?.();
}
const restoreHook = (ed, doc) => () => setTimeout(() => afterCommit(ed, doc), 0);
/** Seçim varsa ve etkin belgeye aitse kimlikleri; yoksa null (tüm çizim) */
function scopeIds(ed, doc) { return ed.doc === doc && ed.sel?.size ? [...ed.sel].filter((id) => doc.items.has(id)) : null; }

/** OVERKILL'i uygular (yalnız OVERKILL adımı, tek geri alma adımı). scope: kimlikler, null (tüm çizim); verilmezse seçim */
function runOverkill(ed, o, scope) {
  const doc = ed.doc;
  const ids = scope === undefined ? scopeIds(ed, doc) : scope;
  const inPaper = doc !== getHost().modelDoc;
  const res = runHygiene(doc, {
    audit: false, degenerate: false, emptyText: false, gaps: false, joinPlines: false, purge: false, standards: false,
    overkill: true, overkillOpts: o, blocks: !!o.blocks && !inPaper,
  }, { ids });
  const S = res.report.steps.find((s) => s.key === 'overkill');
  const counts = Object.fromEntries(Object.entries(S.fixes).filter(([k]) => k.startsWith('ok_')).map(([k, v]) => [k.slice(3), v]));
  const n = commitHygiene(doc, res, { label: `Overkill (${ids ? 'seçim' : 'tüm çizim'})`, onRestore: restoreHook(ed, doc) });
  ed.sel.clear(); afterCommit(ed, doc);
  const lk = res.report.locked ? ` · kilitli katmanda ${res.report.locked} nesne atlandı` : '';
  const bl = S.fixes.blockOverkill ? ` · blok tanımlarında ${S.fixes.blockOverkill} değişiklik` : '';
  if (!n) msg(`OVERKILL: yinelenen / örtüşen nesne bulunamadı (${ids ? 'seçimde' : 'tüm çizimde'})${lk}`);
  else msg(`OVERKILL (${ids ? 'seçim' : 'tüm çizim'}): ${overkillSummary(counts)}${bl}${lk} — Ctrl+Z ile geri alınır`);
}

// ---------------- OVERKILL iletişim kutusu ----------------
async function overkillDialog(ed) {
  const H = getHost(), { h } = H;
  const o = overkillPrefs();
  const inPaper = ed.doc !== H.modelDoc;
  const ids = scopeIds(ed, ed.doc);
  const ok = await H.openDlg((f, resolve, close) => {
    const tol = h('input', { type: 'number', step: 'any', min: '0', value: String(o.tol), autofocus: true });
    const box = (key, label, title = '') => { const i = h('input', { type: 'checkbox', checked: !!o[key], onchange: (e) => { o[key] = e.target.checked; } }); return h('label', { class: 'chk', title }, i, ' ', label); };
    const ign = IGNORE_PROPS.map((p) => h('label', { class: 'chk', style: 'margin-top:2px' }, h('input', { type: 'checkbox', checked: o.ignore.includes(p.key), onchange: (e) => { o.ignore = e.target.checked ? [...new Set([...o.ignore, p.key])] : o.ignore.filter((k) => k !== p.key); } }), ' ', p.label));
    const go = () => { const t = Number(String(tol.value).replace(',', '.')); if (!(t >= 0)) { msg('Geçersiz tolerans', true); return; } o.tol = t; resolve(true); close(); };
    f.append(
      h('h2', {}, 'Yinelenen nesneleri sil (OVERKILL)'),
      h('p', { class: 'muted' }, ids ? `${ids.length} seçili nesne üzerinde çalışır.` : 'Seçim yok: etkin çizimdeki tüm nesneler (kilitli katmanlar hariç) taranır.'),
      h('label', {}, 'Tolerans (çizim birimi)', tol),
      h('fieldset', { style: 'border:1px solid var(--line,#444);padding:6px 10px;margin:8px 0' }, h('legend', {}, 'Yok sayılacak özellikler'), h('div', { style: 'display:grid;grid-template-columns:1fr 1fr 1fr;gap:0 12px' }, ...ign)),
      box('plines', 'Polyline içindeki parçaları iyileştir', 'Sıfır boylu parçalar, eş doğrultulu / aynı daireli ardışık parçalar birleşir; polyline parçasıyla çakışan LINE/ARC silinir'),
      h('div', { style: 'margin-left:20px' }, box('ignoreWidths', 'Polyline parça genişliklerini yok say'), box('noBreak', 'Polyline\'ları bölme (polyline\'lar değişmez)')),
      box('overlap', 'Kısmen örtüşen eş doğrultulu nesneleri birleştir'),
      box('endToEnd', 'Uç uca eklenmiş eş doğrultulu nesneleri birleştir'),
      inPaper ? null : box('blocks', 'Blok tanımlarının içini de temizle (blokları değiştirir)', 'Varsayılan kapalı: blok tanımlarına dokunulmaz'),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => { resolve(false); close(); } }, 'Vazgeç'),
        h('button', { class: 'btn primary', type: 'button', onclick: go }, 'Tamam')));
  });
  if (!ok) return;
  savePref(OK_KEY, o);
  runOverkill(ed, o);
}

// ---------------- -OVERKILL komut satırı ----------------
export function overkillTool(ed) {
  const app = ed.app;
  const o = overkillPrefs();
  const doc = ed.doc;
  // AutoCAD: önceden seçim yoksa önce "Select objects" sorulur (betikte ALL vb. gelir); seçim varsa doğrudan seçenekler
  let scope = scopeIds(ed, doc);
  let mode = scope ? 'main' : 'select';
  const yn = (v) => (v ? 'Evet' : 'Hayır');
  const t = {
    prompt: '',
    refresh() {
      const sub = {
        select: `-OVERKILL — Nesneleri seçin [Tümü(ALL)/Önceki(P)/Son(L)] (Enter: ${scope ? fmtN(scope.length) + ' nesne' : 'seçim yoksa tüm çizim'}):`,
        main: `-OVERKILL — Seçenek [Bitti(D)/Yoksay(I)/tOlerans(O)/Polyline(P)/kısmi örTüşme(T)/uç uca(E)/ilişkisellik(A)/Bloklar(B)] <Bitti>: (tol ${o.tol}${o.ignore.length ? ', yok say: ' + o.ignore.join(',') : ''})`,
        ignore: `Yok sayılacak özellikler [Hiçbiri(N)/Tümü(A)/Renk(C)/kAtman(LA)/çizgi tipi(L)/LTS/LW/kalınlık(T)/saydamlık(TR)/çizim stili(PL)/malzeme(M)] (virgülle; * tümü, - hiçbiri) <${o.ignore.join(',') || 'hiçbiri'}>:`,
        assoc: 'İlişkisel nesneleri koru [Evet(E)/Hayır(H)] <Evet>: (VoltCAD\'de ilişkisel dizi yok; seçenek etkisiz)',
        tol: `Tolerans <${o.tol}>:`,
        plines: `Polyline parçalarını iyileştir [Evet(E)/Hayır(H)] <${yn(o.plines)}>:`,
        widths: `Polyline parça genişliklerini yok say [Evet(E)/Hayır(H)] <${yn(o.ignoreWidths)}>:`,
        noBreak: `Polyline'ları bölme [Evet(E)/Hayır(H)] <${yn(o.noBreak)}>:`,
        overlap: `Kısmen örtüşen nesneleri birleştir [Evet(E)/Hayır(H)] <${yn(o.overlap)}>:`,
        endToEnd: `Uç uca nesneleri birleştir [Evet(E)/Hayır(H)] <${yn(o.endToEnd)}>:`,
        blocks: `Blok tanımlarının içini de temizle [Evet(E)/Hayır(H)] <${yn(o.blocks)}>:`,
      };
      t.prompt = sub[mode]; ed.setPrompt(t.prompt);
    },
    onPoint() { /* nokta beklenmiyor */ },
    onValue(s) {
      const back = () => { mode = 'main'; t.refresh(); return true; };
      if (mode === 'select') {
        const w = parseSelectWord(s);
        if (w === 'end') return back();
        if (w === 'all') { scope = null; app.message(`Tümü: ${fmtN(doc.items.size)} nesne bulundu`); t.refresh(); return true; }
        if (w === 'previous') { scope = scopeIds(ed, doc); t.refresh(); return true; }
        if (w === 'last') { const id = doc.order[doc.order.length - 1]; if (id != null) scope = [...new Set([...(scope || []), id])]; t.refresh(); return true; }
        // seçim sözcüğü değil ama geçerli bir seçenekse: seçimi bitir, seçeneği işle (etkileşimli kullanım kolaylığı)
        const c = parseOverkillOption(s);
        if (!c || c === 'done') { app.message('Geçersiz seçim — ALL, P, L ya da Enter', true); return true; }
        mode = 'main';
      }
      if (mode === 'main') {
        const c = parseOverkillOption(s);
        if (!c) { app.message('Geçersiz seçenek', true); return true; }
        if (c === 'done') { t.finish(); return true; }
        mode = c; t.refresh(); return true;
      }
      if (String(s).trim() === '') { t.finish(); return true; }
      if (mode === 'ignore') { const l = parseIgnoreList(s); if (!l) { app.message('Bilinmeyen özellik adı', true); return true; } o.ignore = l; return back(); }
      if (mode === 'tol') { const v = Number(String(s).replace(',', '.')); if (!(v >= 0)) { app.message('Tolerans 0 veya pozitif bir sayı olmalı', true); return true; } o.tol = v; return back(); }
      const v = parseYesNo(s);
      if (v == null) { app.message('Evet (E) ya da Hayır (H)', true); return true; }
      if (mode === 'plines') { o.plines = v; mode = v ? 'widths' : 'main'; t.refresh(); return true; }
      if (mode === 'widths') { o.ignoreWidths = v; mode = 'noBreak'; t.refresh(); return true; }
      if (mode === 'assoc') { if (!v) app.message('İlişkisellik: VoltCAD\'de ilişkisel dizi yok — seçenek etkisiz'); return back(); }
      if (mode === 'noBreak') o.noBreak = v; else if (mode === 'overlap') o.overlap = v; else if (mode === 'endToEnd') o.endToEnd = v; else if (mode === 'blocks') o.blocks = v;
      return back();
    },
    finish() { // Enter (boş girdi): alt istemde <varsayılan> korunur, ana istemde Bitti
      if (mode === 'plines') { mode = o.plines ? 'widths' : 'main'; t.refresh(); return; }
      if (mode === 'widths') { mode = 'noBreak'; t.refresh(); return; }
      if (mode !== 'main') { mode = 'main'; t.refresh(); return; }
      if (mode === 'select') { mode = 'main'; t.refresh(); return; } // Enter: seçimi bitir
      ed.finishTool();
      savePref(OK_KEY, o);
      runOverkill(ed, o, scope);
    },
  };
  t.refresh();
  return t;
}

// ---------------- HIJYEN ----------------
function hygieneCtx(ed, doc, o) {
  const std = o.standards ? activeStandard() : null;
  return { ids: null, keepLayers: [ed.currentLayer || '0'], standard: std, ignored: stdIgnored(doc) };
}

/** Komut satırı: kayıtlı ayarlarla doğrudan uygula (betik / LISP için) */
function hygieneQuick(ed) {
  const H = getHost(), doc = H.modelDoc;
  const o = hygienePrefs();
  const ctx = hygieneCtx(ed, doc, o);
  const res = runHygiene(doc, o, ctx);
  const r = commitHygiene(doc, res, { ...ctx, label: 'Proje hijyeni', onRestore: restoreHook(ed, doc) });
  afterCommit(ed, doc);
  msg(r ? `Proje hijyeni: ${hygieneSummary(res.report)} — tek adımda geri alınır (U)` : 'Proje hijyeni: temizlenecek bir şey bulunamadı');
}

async function hygieneDialog(ed) {
  const H = getHost(), { h } = H, doc = H.modelDoc;
  if (ed.doc !== doc) { msg('HIJYEN model alanında çalışır — Model sekmesine geçin', true); return; }
  const o = hygienePrefs();
  const hasStd = (() => { try { return !!activeStandard(); } catch { return false; } })();
  let res = null;
  const dlg = H.$?.('#dlg');
  dlg?.classList.add('wide');
  try {
    await H.openDlg((f, resolve, close) => {
      const done = () => { resolve(true); close(); };
      const box = (obj, key, label, title = '', onchg = null) => h('label', { class: 'chk', title }, h('input', { type: 'checkbox', checked: !!obj[key], onchange: (e) => { obj[key] = e.target.checked; res = null; onchg?.(); render(); } }), ' ', label);
      const numIn = (obj, key, step = 'any') => h('input', { type: 'number', step, min: '0', value: String(obj[key]), style: 'width:9em', onchange: (e) => { const v = Number(String(e.target.value).replace(',', '.')); if (v >= 0) { obj[key] = v; res = null; render(); } } });
      const preview = () => {
        const ctx = hygieneCtx(ed, doc, o);
        try { res = runHygiene(doc, o, ctx); } catch (err) { console.error(err); msg('Önizleme hatası: ' + err.message, true); res = null; }
        render();
      };
      const apply = () => {
        if (!res) preview();
        if (!res) return;
        savePref(HY_KEY, o);
        const ctx = hygieneCtx(ed, doc, o);
        const r = commitHygiene(doc, res, { ...ctx, label: 'Proje hijyeni', onRestore: restoreHook(ed, doc) });
        afterCommit(ed, doc);
        msg(r ? `Proje hijyeni uygulandı: ${reportTotal(res.report)} düzeltme — tek adımda geri alınır (U / Ctrl+Z)` : 'Proje hijyeni: değişiklik yok');
        done();
      };
      const unitTxt = `${o.gapTolMm} mm = ${+mmToUnits(o.gapTolMm, doc.units).toPrecision(6)} çizim birimi`;
      function render() {
        const rows = res ? reportRows(res.report) : [];
        const table = res ? (rows.length
          ? h('div', { style: 'overflow:auto;max-height:40vh' }, h('table', { class: 'count-table' },
            h('thead', {}, h('tr', {}, h('th', {}, 'Adım'), h('th', {}, 'Düzeltme'), h('th', {}, 'Sayı'))),
            h('tbody', {}, ...rows.map((r) => h('tr', {}, h('td', {}, r.label), h('td', {}, r.fixLabel), h('td', { class: 'n' }, fmtN(r.count)))))))
          : h('p', {}, h('b', {}, 'Temizlenecek bir şey bulunamadı ✓')))
          : h('p', { class: 'muted' }, 'Ne yapılacağını görmek için "Önizle"ye basın (çizim değişmez).');
        const ok = o.overkillOpts;
        f.replaceChildren(
          h('h2', {}, 'Proje hijyeni (HIJYEN / CLEANUP)'),
          h('p', { class: 'muted' }, `Çizim: ${doc.name} · ${fmtN(doc.items.size)} nesne. Tüm adımlar tek geri alma adımıdır; önce önizleyin.`),
          h('div', { style: 'display:grid;grid-template-columns:1fr 1fr;gap:4px 24px' },
            h('div', {},
              h('b', {}, t(STEPS[0].label)), box(o, 'audit', 'Geçersiz değerleri onar (NaN koordinat, ölçek, yükseklik, renk, katman, tanımsız blok)'),
              box(o, 'emptyBlockRefs', 'Boş bloklara yapılan eklemeleri sil'),
              h('b', { style: 'display:block;margin-top:8px' }, t(STEPS[1].label)), box(o, 'degenerate', 'Sıfır uzunluklu / bozuk geometriyi sil'), box(o, 'emptyText', 'Boş yazıları sil'),
              h('b', { style: 'display:block;margin-top:8px' }, t(STEPS[2].label)), box(o, 'overkill', 'OVERKILL çalıştır'),
              h('div', { style: 'margin-left:20px' },
                h('label', { class: 'chk' }, 'Tolerans ', numIn(ok, 'tol')),
                box(ok, 'plines', 'Polyline parçalarını iyileştir'), box(ok, 'overlap', 'Örtüşenleri birleştir'), box(ok, 'endToEnd', 'Uç uca olanları birleştir'),
                box(ok, 'ignoreWidths', 'Parça genişliklerini yok say'),
                h('div', { class: 'chk', style: 'flex-wrap:wrap' }, 'Yok say: ', ...IGNORE_PROPS.map((p) => h('label', { style: 'margin-right:6px' }, h('input', { type: 'checkbox', checked: ok.ignore.includes(p.key), onchange: (e) => { ok.ignore = e.target.checked ? [...new Set([...ok.ignore, p.key])] : ok.ignore.filter((k) => k !== p.key); res = null; render(); } }), ' ', p.label.toLowerCase()))),
                box(o, 'blocks', 'Blok tanımlarının içini de temizle'))),
            h('div', {},
              h('b', {}, t(STEPS[3].label)), box(o, 'gaps', 'Küçük boşluklarda uç noktaları birleştir'),
              h('div', { style: 'margin-left:20px' }, h('label', { class: 'chk' }, 'Boşluk toleransı (mm) ', numIn(o, 'gapTolMm')), h('div', { class: 'muted', style: 'font-size:11px' }, unitTxt)),
              box(o, 'joinPlines', 'Kopuk polyline\'ları birleştir (yalnız iki ucun buluştuğu yerde)'), box(o, 'joinLines', 'Zincirdeki LINE/ARC da polyline\'a katılsın'), box(o, 'closePlines', 'Ucu başlangıcına gelen polyline\'ı kapat'),
              h('b', { style: 'display:block;margin-top:8px' }, t(STEPS[4].label)), box(o, 'purge', 'Kullanılmayanları temizle'),
              h('div', { style: 'margin-left:20px' }, box(o, 'purgeLayers', 'Katmanlar'), box(o, 'purgeBlocks', 'Bloklar'), box(o, 'purgeStyles', 'Yazı stilleri'), box(o, 'purgeLtypes', 'Çizgi tipleri')),
              h('b', { style: 'display:block;margin-top:8px' }, t(STEPS[5].label)),
              hasStd ? box(o, 'standards', 'Bağlı CAD standardına göre katmanları düzelt (CHECKSTANDARDS önerileri)') : h('p', { class: 'muted' }, 'Bağlı standart yok (STANDARDS).'))),
          h('h3', { style: 'margin:10px 0 4px' }, 'Önizleme raporu'),
          table,
          res?.report.locked ? h('p', { class: 'muted' }, `Kilitli katmanlardaki ${fmtN(res.report.locked)} nesneye dokunulmaz.`) : null,
          h('div', { class: 'actions' },
            h('button', { class: 'btn', type: 'button', onclick: preview }, 'Önizle'),
            h('button', { class: 'btn', type: 'button', disabled: !res, onclick: () => res && H.saveBlob(`${baseName(doc)}_hijyen_${stamp()}.csv`, hygieneCsv(res.report, { drawing: doc.name }), 'text/csv', [{ name: 'CSV (Excel)', extensions: ['csv'] }]) }, 'CSV rapor'),
            h('button', { class: 'btn', type: 'button', onclick: () => { savePref(HY_KEY, o); msg('Hijyen ayarları kaydedildi'); } }, 'Ayarları kaydet'),
            h('button', { class: 'btn', type: 'button', onclick: done }, 'Kapat'),
            h('button', { class: 'btn primary', type: 'button', onclick: apply }, res ? `Uygula (${fmtN(reportTotal(res.report))})` : 'Önizle ve uygula')));
      }
      render();
    });
  } finally { dlg?.classList.remove('wide'); }
}
