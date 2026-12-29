// OVERKILL (iletişim kutusu + -OVERKILL komut satırı) ve HIJYEN / CLEANUP (tek tık proje hijyeni: önizleme raporu, CSV,
// tek geri alma adımı). Saf mantık: src/overkill.js, src/hygiene.js (tests/overkill.test.js, tests/hygiene.test.js).
// Çekirdek kancası: editor.js 'overkill' durumu (OVERKILL / OK / TEMIZLE) 'overkilldlg' eylemine gider.
import { registerCommand, registerAction, registerTool, registerMenuItem, getHost, drawingName, extData } from '../ext-api.js';
import { IGNORE_PROPS, OVERKILL_DEFAULTS, normalizeOverkillOptions, overkillSummary, parseOverkillOption, parseYesNo, parseIgnoreList, parseSelectWord } from '../overkill.js';
import { HYGIENE_DEFAULTS, STEPS, normalizeHygieneOptions, runHygiene, commitHygiene, reportRows, reportTotal, hygieneSummary, hygieneCsv, mmToUnits } from '../hygiene.js';
import { activeStandard, layerFollows } from './standards.js';
import { lastId, previousIds } from '../selectobj.js'; // Ü3.2
import { t, tn, numLocale, parseNum } from '../i18n.js';
import { todayIso } from '../i18nout.js';

// ---------------- Kayıtlar (DOM'suz) ----------------
registerAction('overkilldlg', (ed) => overkillDialog(ed)); // editor.js kancası
registerCommand(['-OVERKILL', '-OK', '-TEMIZLE'], 'overkillcl');
registerTool('overkillcl', (ed) => overkillTool(ed));
registerCommand(['HIJYEN', 'CLEANUP', 'PROJEHIJYENI', 'TEMIZLIK', 'HYGIENE'], 'hygiene');
registerAction('hygiene', (ed) => hygieneDialog(ed));
registerCommand(['-HIJYEN', '-CLEANUP', '-TEMIZLIK'], 'hygienecl');
registerAction('hygienecl', (ed) => hygieneQuick(ed));
registerMenuItem({ label: t('Proje temizliği — tek tıkla (HIJYEN)'), kbd: 'HIJYEN', run: () => getHost()?.editor.run('hygiene') });
registerMenuItem({ label: t('Yinelenen nesneleri sil (OVERKILL)'), kbd: 'OVERKILL', run: () => getHost()?.editor.run('overkill') });

// ---------------- Tercihler (tarayıcıda; AutoCAD OVERKILL ayarları da kullanıcı kayıt defterindedir) ----------------
const OK_KEY = 'voltcad.overkill', HY_KEY = 'voltcad.hygiene';
function loadPref(k, def) { try { const s = globalThis.localStorage?.getItem(k); return s ? { ...def, ...JSON.parse(s) } : { ...def }; } catch { return { ...def }; } }
function savePref(k, v) { try { globalThis.localStorage?.setItem(k, JSON.stringify(v)); } catch { /* yok say */ } }
export const overkillPrefs = () => ({ ...normalizeOverkillOptions(loadPref(OK_KEY, OVERKILL_DEFAULTS)), blocks: !!loadPref(OK_KEY, { blocks: false }).blocks });
export const hygienePrefs = () => normalizeHygieneOptions(loadPref(HY_KEY, HYGIENE_DEFAULTS));

// ---------------- Yardımcılar ----------------
const msg = (s, err = false) => { const H = getHost(); if (H?.app?.message) H.app.message(s, err); else H?.toast?.(s, err); };
const stamp = () => todayIso();
const baseName = (doc) => String(drawingName(doc) || 'cizim').replace(/\.[^.]+$/, '');
const fmtN = (v) => (Number(v) || 0).toLocaleString(numLocale());
function stdIgnored(doc) { try { return extData('standards', {})?.ignored?.[String(doc?.name || '')] || []; } catch { return []; } }
function afterCommit(ed, doc) {
  const H = getHost();
  for (const id of [...ed.sel]) if (!doc.items.has(id)) ed.sel.delete(id);
  if (!H.modelDoc?.layers?.has(ed.currentLayer)) ed.currentLayer = '0';
  H.renderLayers?.(); ed.selectionChanged?.(); H.renderer?.request?.();
}
const restoreHook = (ed, doc) => layerFollows(ed, getHost().modelDoc, () => afterCommit(ed, doc));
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
  const onRestore = restoreHook(ed, doc);
  const n = commitHygiene(doc, res, { label: t('Overkill ({v})', { v: ids ? t('seçim') : t('tüm çizim') }), onRestore });
  ed.sel.clear(); afterCommit(ed, doc); onRestore.done();
  const lk = res.report.locked ? tn(' · kilitli katmanda {locked} nesne atlandı', res.report.locked, { locked: res.report.locked }) : '';
  const bl = S.fixes.blockOverkill ? tn(' · blok tanımlarında {blockOverkill} değişiklik', S.fixes.blockOverkill, { blockOverkill: S.fixes.blockOverkill }) : '';
  if (!n) msg(t('OVERKILL: yinelenen / örtüşen nesne bulunamadı ({v}){lk}', { v: ids ? t('seçimde') : t('tüm çizimde'), lk }));
  else msg(t('OVERKILL ({v}): {counts}{bl}{lk} — Ctrl+Z ile geri alınır', { v: ids ? t('seçim') : t('tüm çizim'), counts: overkillSummary(counts), bl, lk }));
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
    const go = () => { const tl = parseNum(String(tol.value)); if (!(tl >= 0)) { msg(t('Geçersiz tolerans'), true); return; } o.tol = tl; resolve(true); close(); };
    f.append(
      h('h2', {}, t('Yinelenen nesneleri sil (OVERKILL)')),
      h('p', { class: 'muted' }, ids ? tn('{n} seçili nesne üzerinde çalışır.', ids.length) : t('Seçim yok: etkin çizimdeki tüm nesneler (kilitli katmanlar hariç) taranır.')),
      h('label', {}, t('Tolerans (çizim birimi)'), tol),
      h('fieldset', { style: 'border:1px solid var(--line,#444);padding:6px 10px;margin:8px 0' }, h('legend', {}, t('Yok sayılacak özellikler')), h('div', { style: 'display:grid;grid-template-columns:1fr 1fr 1fr;gap:0 12px' }, ...ign)),
      box('plines', t('Polyline içindeki parçaları iyileştir'), t('Sıfır boylu parçalar, eş doğrultulu / aynı daireli ardışık parçalar birleşir; polyline parçasıyla çakışan LINE/ARC silinir')),
      h('div', { style: 'margin-left:20px' }, box('ignoreWidths', t('Polyline parça genişliklerini yok say')), box('noBreak', t('Polyline\'ları bölme (polyline\'lar değişmez)'))),
      box('overlap', t('Kısmen örtüşen eş doğrultulu nesneleri birleştir')),
      box('endToEnd', t('Uç uca eklenmiş eş doğrultulu nesneleri birleştir')),
      inPaper ? '' : box('blocks', t('Blok tanımlarının içini de temizle (blokları değiştirir)'), t('Varsayılan kapalı: blok tanımlarına dokunulmaz')),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => { resolve(false); close(); } }, t('Vazgeç')),
        h('button', { class: 'btn primary', type: 'button', onclick: go }, t('Tamam'))));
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
  let mode = scope ? 'main' : 'select', all = false;
  const yn = (v) => (v ? t('Evet') : t('Hayır'));
  const tool = {
    prompt: '',
    refresh() {
      const sub = {
        select: t('-OVERKILL — Nesneleri seçin [Tümü(ALL)/Önceki(P)/Son(L)] (Enter: {v}):', { v: scope ? tn('{n} nesne', scope.length, { n: fmtN(scope.length) }) : t('seçim yoksa tüm çizim') }),
        main: t('-OVERKILL — Seçenek [Bitti(D)/Yoksay(I)/tOlerans(O)/Polyline(P)/kısmi örTüşme(T)/uç uca(E)/ilişkisellik(A)/Bloklar(B)] <Bitti>: (tol {tol}{v})', { tol: o.tol, v: o.ignore.length ? t(', yok say: {list}', { list: o.ignore.join(',') }) : '' }),
        ignore: t('Yok sayılacak özellikler [Hiçbiri(N)/Tümü(A)/Renk(C)/kAtman(LA)/çizgi tipi(L)/LTS/LW/kalınlık(T)/saydamlık(TR)/çizim stili(PL)/malzeme(M)] (virgülle; * tümü, - hiçbiri) <{v}>:', { v: o.ignore.join(',') || t('hiçbiri') }),
        assoc: t('İlişkisel nesneleri koru [Evet(E)/Hayır(H)] <Evet>: (VoltCAD\'de bu seçeneğin etkisi yok)'),
        tol: t('Tolerans <{tol}>:', { tol: o.tol }),
        plines: t('Polyline parçalarını iyileştir [Evet(E)/Hayır(H)] <{plines}>:', { plines: yn(o.plines) }),
        widths: t('Polyline parça genişliklerini yok say [Evet(E)/Hayır(H)] <{ignoreWidths}>:', { ignoreWidths: yn(o.ignoreWidths) }),
        noBreak: t('Polyline\'ları bölme [Evet(E)/Hayır(H)] <{noBreak}>:', { noBreak: yn(o.noBreak) }),
        overlap: t('Kısmen örtüşen nesneleri birleştir [Evet(E)/Hayır(H)] <{overlap}>:', { overlap: yn(o.overlap) }),
        endToEnd: t('Uç uca nesneleri birleştir [Evet(E)/Hayır(H)] <{endToEnd}>:', { endToEnd: yn(o.endToEnd) }),
        blocks: t('Blok tanımlarının içini de temizle [Evet(E)/Hayır(H)] <{blocks}>:', { blocks: yn(o.blocks) }),
      };
      tool.prompt = sub[mode]; ed.setPrompt(tool.prompt);
    },
    onPoint() { /* nokta beklenmiyor */ },
    onValue(s) {
      const back = () => { mode = 'main'; tool.refresh(); return true; };
      if (mode === 'select') {
        const w = parseSelectWord(s);
        if (w === 'end') return back();
        if (w === 'all') { all = true; scope = null; app.message(tn('Tümü: {size} nesne bulundu', doc.items.size, { size: fmtN(doc.items.size) })); tool.refresh(); return true; }
        if (w === 'previous' || w === 'last') {
          const last = lastId(doc), ids = w === 'previous' ? previousIds(ed) : last == null ? [] : [last];
          if (!ids.length) app.message(w === 'previous' ? t('Önceki seçim kümesi yok.') : t('Çizimde seçilebilecek nesne yok.'), true);
          if (!all) scope = [...new Set([...(scope || []), ...ids])]; // boş kalırsa [] (null: tüm çizim)
          tool.refresh(); return true;
        }
        // seçim sözcüğü değil ama geçerli bir seçenekse: seçimi bitir, seçeneği işle (etkileşimli kullanım kolaylığı)
        const c = parseOverkillOption(s);
        if (!c || c === 'done') { app.message(t('Geçersiz seçim — ALL, P, L ya da Enter'), true); return true; }
        mode = 'main';
      }
      if (mode === 'main') {
        const c = parseOverkillOption(s);
        if (!c) { app.message(t('Geçersiz seçenek'), true); return true; }
        if (c === 'done') { tool.finish(); return true; }
        mode = c; tool.refresh(); return true;
      }
      if (String(s).trim() === '') { tool.finish(); return true; }
      if (mode === 'ignore') { const l = parseIgnoreList(s); if (!l) { app.message(t('Bilinmeyen özellik adı'), true); return true; } o.ignore = l; return back(); }
      if (mode === 'tol') { const v = parseNum(String(s)); if (!(v >= 0)) { app.message(t('Tolerans 0 veya pozitif bir sayı olmalı'), true); return true; } o.tol = v; return back(); }
      const v = parseYesNo(s);
      if (v == null) { app.message(t('Evet (E) ya da Hayır (H)'), true); return true; }
      if (mode === 'plines') { o.plines = v; mode = v ? 'widths' : 'main'; tool.refresh(); return true; }
      if (mode === 'widths') { o.ignoreWidths = v; mode = 'noBreak'; tool.refresh(); return true; }
      if (mode === 'assoc') { if (!v) app.message(t('İlişkisellik: VoltCAD\'de bu seçeneğin etkisi yok')); return back(); }
      if (mode === 'noBreak') o.noBreak = v; else if (mode === 'overlap') o.overlap = v; else if (mode === 'endToEnd') o.endToEnd = v; else if (mode === 'blocks') o.blocks = v;
      return back();
    },
    finish() { // Enter (boş girdi): alt istemde <varsayılan> korunur, ana istemde Bitti
      if (mode === 'plines') { mode = o.plines ? 'widths' : 'main'; tool.refresh(); return; }
      if (mode === 'widths') { mode = 'noBreak'; tool.refresh(); return; }
      if (mode !== 'main') { mode = 'main'; tool.refresh(); return; }
      if (mode === 'select') { mode = 'main'; tool.refresh(); return; } // Enter: seçimi bitir
      ed.finishTool();
      savePref(OK_KEY, o);
      runOverkill(ed, o, scope);
    },
  };
  tool.refresh();
  return tool;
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
  const onRestore = restoreHook(ed, doc);
  const r = commitHygiene(doc, res, { ...ctx, label: t('Proje temizliği'), onRestore });
  afterCommit(ed, doc); onRestore.done();
  msg(r ? t('Proje temizliği: {report} — tek adımda geri alınır (U)', { report: hygieneSummary(res.report) }) : t('Proje temizliği: temizlenecek bir şey bulunamadı'));
}

async function hygieneDialog(ed) {
  const H = getHost(), { h } = H, doc = H.modelDoc;
  if (ed.doc !== doc) { msg(t('HIJYEN model alanında çalışır — Model sekmesine geçin'), true); return; }
  const o = hygienePrefs();
  const hasStd = (() => { try { return !!activeStandard(); } catch { return false; } })();
  let res = null;
  const dlg = H.$?.('#dlg');
  dlg?.classList.add('wide');
  try {
    await H.openDlg((f, resolve, close) => {
      const done = () => { resolve(true); close(); };
      const box = (obj, key, label, title = '', onchg = null) => h('label', { class: 'chk', title }, h('input', { type: 'checkbox', checked: !!obj[key], onchange: (e) => { obj[key] = e.target.checked; res = null; onchg?.(); render(); } }), ' ', label);
      const numIn = (obj, key, step = 'any') => h('input', { type: 'number', step, min: '0', value: String(obj[key]), style: 'width:9em', onchange: (e) => { const v = parseNum(String(e.target.value)); if (v >= 0) { obj[key] = v; res = null; render(); } } });
      const preview = () => {
        const ctx = hygieneCtx(ed, doc, o);
        try { res = runHygiene(doc, o, ctx); } catch (err) { console.error(err); msg(t('Önizleme hatası: {msg}', { msg: err.message }), true); res = null; }
        render();
      };
      const apply = () => {
        if (!res) preview();
        if (!res) return;
        savePref(HY_KEY, o);
        const ctx = hygieneCtx(ed, doc, o);
        const onRestore = restoreHook(ed, doc);
        const r = commitHygiene(doc, res, { ...ctx, label: t('Proje temizliği'), onRestore });
        afterCommit(ed, doc); onRestore.done();
        msg(r ? tn('Proje temizliği uygulandı: {report} düzeltme — tek adımda geri alınır (U / Ctrl+Z)', reportTotal(res.report), { report: reportTotal(res.report) }) : t('Proje temizliği: değişiklik yok'));
        done();
      };
      const unitTxt = tn('{gapTolMm} mm = {v} çizim birimi', +mmToUnits(o.gapTolMm, doc.units).toPrecision(6), { gapTolMm: o.gapTolMm, v: +mmToUnits(o.gapTolMm, doc.units).toPrecision(6) });
      function render() {
        const rows = res ? reportRows(res.report) : [];
        const table = res ? (rows.length
          ? h('div', { style: 'overflow:auto;max-height:40vh' }, h('table', { class: 'count-table' },
            h('thead', {}, h('tr', {}, h('th', {}, t('Adım')), h('th', {}, t('Düzeltme')), h('th', {}, t('Sayı')))),
            h('tbody', {}, ...rows.map((r) => h('tr', {}, h('td', {}, r.label), h('td', {}, r.fixLabel), h('td', { class: 'n' }, fmtN(r.count)))))))
          : h('p', {}, h('b', {}, t('Temizlenecek bir şey bulunamadı ✓'))))
          : h('p', { class: 'muted' }, t('Ne yapılacağını görmek için "Önizle"ye basın (çizim değişmez).'));
        const ok = o.overkillOpts;
        f.replaceChildren(
          h('h2', {}, t('Proje temizliği (HIJYEN / CLEANUP)')),
          h('p', { class: 'muted' }, tn('Çizim: {name} · {size} nesne. Tüm adımlar tek geri alma adımıdır; önce önizleyin.', doc.items.size, { name: drawingName(doc), size: fmtN(doc.items.size) })),
          h('div', { style: 'display:grid;grid-template-columns:1fr 1fr;gap:4px 24px' },
            h('div', {},
              h('b', {}, t(STEPS[0].label)), box(o, 'audit', t('Geçersiz değerleri onar (bozuk koordinat, ölçek, yükseklik, renk, katman, tanımsız blok)')),
              box(o, 'emptyBlockRefs', t('Boş bloklara yapılan eklemeleri sil')),
              box(o, 'uprightAttrs', t('Baş aşağı devre numaralarını okunur yap'), t('Eski sürümler, döndürülmüş sembolün devre numarasını baş aşağı yazabiliyordu. Yazı aynı yerde çevrilir.')),
              h('b', { style: 'display:block;margin-top:8px' }, t(STEPS[1].label)), box(o, 'degenerate', t('Sıfır uzunluklu / bozuk geometriyi sil')), box(o, 'emptyText', t('Boş yazıları sil')),
              h('b', { style: 'display:block;margin-top:8px' }, t(STEPS[2].label)), box(o, 'overkill', t('OVERKILL çalıştır')),
              h('div', { style: 'margin-left:20px' },
                h('label', { class: 'chk' }, t('Tolerans') + ' ', numIn(ok, 'tol')),
                box(ok, 'plines', t('Polyline parçalarını iyileştir')), box(ok, 'overlap', t('Örtüşenleri birleştir')), box(ok, 'endToEnd', t('Uç uca olanları birleştir')),
                box(ok, 'ignoreWidths', t('Parça genişliklerini yok say')),
                h('div', { class: 'chk', style: 'flex-wrap:wrap' }, t('Yok say: '), ...IGNORE_PROPS.map((p) => h('label', { style: 'margin-right:6px' }, h('input', { type: 'checkbox', checked: ok.ignore.includes(p.key), onchange: (e) => { ok.ignore = e.target.checked ? [...new Set([...ok.ignore, p.key])] : ok.ignore.filter((k) => k !== p.key); res = null; render(); } }), ' ', p.label.toLowerCase()))),
                box(o, 'blocks', t('Blok tanımlarının içini de temizle')))),
            h('div', {},
              h('b', {}, t(STEPS[3].label)), box(o, 'gaps', t('Küçük boşluklarda uç noktaları birleştir')),
              h('div', { style: 'margin-left:20px' }, h('label', { class: 'chk' }, t('Boşluk toleransı (mm) '), numIn(o, 'gapTolMm')), h('div', { class: 'muted', style: 'font-size:11px' }, unitTxt)),
              box(o, 'joinPlines', t('Kopuk polyline\'ları birleştir (yalnız iki ucun buluştuğu yerde)')), box(o, 'joinLines', t('Zincirdeki LINE/ARC da polyline\'a katılsın')), box(o, 'closePlines', t('Ucu başlangıcına gelen polyline\'ı kapat')),
              h('b', { style: 'display:block;margin-top:8px' }, t(STEPS[4].label)), box(o, 'purge', t('Kullanılmayanları temizle')),
              h('div', { style: 'margin-left:20px' }, box(o, 'purgeLayers', t('Katmanlar')), box(o, 'purgeBlocks', t('Bloklar')), box(o, 'purgeStyles', t('Yazı stilleri')), box(o, 'purgeLtypes', t('Çizgi tipleri'))),
              h('b', { style: 'display:block;margin-top:8px' }, t(STEPS[5].label)),
              hasStd ? box(o, 'standards', t('Bağlı CAD standardına göre katmanları düzelt (CHECKSTANDARDS önerileri)')) : h('p', { class: 'muted' }, t('Bağlı standart yok (STANDARDS).')))),
          h('h3', { style: 'margin:10px 0 4px' }, t('Önizleme raporu')),
          table,
          res?.report.locked ? h('p', { class: 'muted' }, t('Kilitli katmanlardaki {n} nesneye dokunulmaz.', { n: fmtN(res.report.locked) })) : '',
          h('div', { class: 'actions' },
            h('button', { class: 'btn', type: 'button', onclick: preview }, t('Önizle')),
            h('button', { class: 'btn', type: 'button', disabled: !res, onclick: () => res && H.saveBlob(`${baseName(doc)}_hijyen_${stamp()}.csv`, hygieneCsv(res.report, { drawing: drawingName(doc) }), 'text/csv', [{ name: 'CSV (Excel)', extensions: ['csv'] }]) }, t('CSV rapor')),
            h('button', { class: 'btn', type: 'button', onclick: () => { savePref(HY_KEY, o); msg(t('Temizlik ayarları kaydedildi')); } }, t('Ayarları kaydet')),
            h('button', { class: 'btn', type: 'button', onclick: done }, t('Kapat')),
            h('button', { class: 'btn primary', type: 'button', onclick: apply }, res ? t('Uygula ({n})', { n: fmtN(reportTotal(res.report)) }) : t('Önizle ve uygula'))));
      }
      render();
    });
  } finally { dlg?.classList.remove('wide'); }
}
