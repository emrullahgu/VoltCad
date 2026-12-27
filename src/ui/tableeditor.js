// Tablo düzenleyicisi (TABLEDIT, çift tık) — elektronik tablo benzeri pencere. Model: src/table/model.js, belge: docs/features/tablo.md
// Pencere modelin KOPYASI üzerinde çalışır; Tamam tek geri alma adımı olarak uygular (src/ext/table.js). Pencere içinde kendi geri al / yinele'si vardır.
import { t, tn } from '../i18n.js';
import { isMod } from '../platform.js';
import * as M from '../table/model.js';
import { styleFor, growRows, fitRows, fitCols } from '../table/geom.js';

let clip = null; // son kopyalanan hücreler (metni panodakiyle aynıysa formül ve biçimle yapıştırılır)
const PAGE = 200; // aynı anda çizilen satır
const ACI = { 1: '#ff0000', 2: '#ffff00', 3: '#00ff00', 4: '#00ffff', 5: '#0000ff', 6: '#ff00ff', 7: '#ffffff', 8: '#808080', 9: '#c0c0c0' };
const css = (c, def) => (typeof c === 'string' ? c : ACI[c] || (c === 0 || c === 256 ? def : '#b0b0b0'));
export const LWS = [-2, -1, -3, 0, 13, 18, 25, 30, 35, 50, 70, 100];
export const lwLabel = (w) => (w === -2 ? 'ByBlock' : w === -1 ? 'ByLayer' : w === -3 ? t('Varsayılan') : (w / 100).toFixed(2));
export const alignNames = () => [t('Üst sol'), t('Üst orta'), t('Üst sağ'), t('Orta sol'), t('Tam orta'), t('Orta sağ'), t('Alt sol'), t('Alt orta'), t('Alt sağ')];
export const option = (h, v, label, cur) => h('option', { value: String(v), ...(String(v) === String(cur) ? { selected: true } : {}) }, label);
/** Renk seçici: ByBlock / ByLayer / temel renkler / özel. none: ek ilk seçenek [değer, etiket] */
export function colorSelect(h, cur, onPick, { none = null, title = '' } = {}) {
  const custom = h('input', { type: 'color', title: t('Özel renk'), value: typeof cur === 'string' ? cur : '#808080' });
  const names = [t('Kırmızı'), t('Sarı'), t('Yeşil'), t('Camgöbeği'), t('Mavi'), t('Macenta'), t('Beyaz'), t('Koyu gri'), t('Açık gri')];
  const known = none?.[0] === cur || cur === 0 || cur === 256 || ACI[cur];
  const sel = h('select', { title }, ...(none ? [option(h, none[0], none[1], cur)] : []), ...(none?.[0] === 0 ? [] : [option(h, 0, 'ByBlock', cur)]), option(h, 256, 'ByLayer', cur), ...names.map((n, i) => option(h, i + 1, n, cur)),
    ...(known || cur == null ? [] : [option(h, cur, typeof cur === 'string' ? cur : `ACI ${cur}`, cur)]), option(h, 'x', t('Özel…'), null));
  sel.onchange = () => { if (sel.value === 'x') { custom.click(); return; } if (sel.value !== '') onPick(sel.value === 'null' ? null : sel.value[0] === '#' ? sel.value : +sel.value); };
  custom.onchange = () => onPick(custom.value);
  return h('span', { class: 'grp', style: 'border:0;padding:0' }, sel, custom);
}

/** @param {{openDlg, h}} H  @returns {Promise<model|null>} */
export function openTableEditor(H, doc, src, { at = null, onExport = null, textStyles = ['Standard'], tableStyles = ['Standard'], fmt = (v) => String(v) } = {}) {
  const { h } = H;
  return H.openDlg((f, resolve, close) => {
    let T = structuredClone(src), A = at ? { ...at } : { r: 0, c: 0 }, B = { ...A }, axis = null, page = 0, editing = false, drag = false, dirty = false, armed = false;
    const undo = [], redo = [], home = {}; // home: kesilen hücrelerin penceresi
    const S = () => styleFor(doc, T), range = () => (axis ? { r1: Math.min(A.r, B.r), c1: Math.min(A.c, B.c), r2: Math.max(A.r, B.r), c2: Math.max(A.c, B.c) } : M.expandRange(T, { r1: A.r, c1: A.c, r2: B.r, c2: B.c }));
    /** Satır / sütun başlığından seçim: birleşik başlık hücresi seçimi bütün tabloya yaymaz (biçim yalnız seçilen sütuna gider) */
    const line = (ax, i, ext) => {
      commitBox(); const nr = M.nRows(T), nc = M.nCols(T), a = ext ? (ax === 'c' ? A.c : A.r) : i;
      const X = ax === 'c' ? { r1: 0, r2: nr - 1, c1: Math.min(a, i), c2: Math.max(a, i) } : { c1: 0, c2: nc - 1, r1: Math.min(a, i), r2: Math.max(a, i) }, P = M.lineParts(T, X, ax)[0];
      axis = P ? ax : null;
      if (ax === 'c') { A = { r: P ? P.r1 : 0, c: a }; B = { r: nr - 1, c: i }; } else { A = { r: a, c: P ? P.c1 : 0 }; B = { r: i, c: nc - 1 }; }
      render(); focus();
    };
    /** fn seçimin her parçasında */
    const each = (z, X, fn) => { const P = axis ? M.lineParts(z, X, axis) : [X]; let ok = false; for (const Q of P.length ? P : [X]) ok = fn(Q) !== false || ok; return ok; };
    const msg = h('div', { class: 'tbl-msg', role: 'status' }), say = (s, bad = false) => { msg.textContent = s; msg.classList.toggle('bad', bad); };
    const ref = h('div', { class: 'ref' }), box = h('textarea', { rows: 1, 'aria-label': t('Hücre içeriği'), placeholder: t('Metin ya da formül: =SUM(A1:A5)') });
    const sink = h('textarea', { class: 'sink', 'aria-label': t('Tablo ızgarası') }), holder = h('div', {}), wrap = h('div', { class: 'tbl-wrap' }, sink, holder), /* sink yerinden oynatılmaz: odak kaybolur */ tools = h('div', { class: 'tbl-bar' }), size = h('div', { class: 'tbl-bar' });
    const clampSel = () => { for (const p of [A, B]) { p.r = Math.max(0, Math.min(M.nRows(T) - 1, p.r)); p.c = Math.max(0, Math.min(M.nCols(T) - 1, p.c)); } const m = M.mergeRoot(T, A.r, A.c); if (A.r === B.r && A.c === B.c) { A = { r: m.r, c: m.c }; B = { ...A }; } };
    /** Değişiklik: pencere içi geri alma adımı + formüller + satır büyütme */
    const act = (fn) => {
      M.pinSep(T); // ayırıcı değişiklikten önceki hücrelere göredir
      const before = structuredClone(T), r = fn(T);
      if (r === false) { T = before; render(); return false; }
      M.recalc(T); growRows(doc, T, S());
      if (JSON.stringify(before) !== JSON.stringify(T)) { undo.push(before); if (undo.length > 100) undo.shift(); redo.length = 0; dirty = true; armed = false; }
      clampSel(); render(); return true;
    };
    const step = (from, to) => { if (!from.length) return; to.push(T); T = from.pop(); clampSel(); render(); };
    const commitBox = () => { if (!editing) return true; editing = false; const v = box.value; if (M.cellAt(T, A.r, A.c)?.lk) { say(t('Hücre kilitli'), true); render(); return true; } if (M.editText(M.cellAt(T, A.r, A.c)) !== v) act((x) => { M.setText(x, A.r, A.c, v); }); return true; };
    const focus = () => sink.focus({ preventScroll: true });
    const go = (r, c, ext = false) => {
      commitBox(); axis = null; r = Math.max(0, Math.min(M.nRows(T) - 1, r)); c = Math.max(0, Math.min(M.nCols(T) - 1, c));
      if (ext) B = { r, c }; else { const m = M.mergeRoot(T, r, c); A = { r: m.r, c: m.c }; B = { ...A }; }
      page = Math.floor((ext ? B.r : A.r) / PAGE); render(); focus();
    };
    const move = (dr, dc, ext) => { const p = ext ? B : A, m = M.mergeRoot(T, p.r, p.c); go(dr > 0 ? m.r + m.rs : m.r + dr, dc > 0 ? m.c + m.cs : m.c + dc, ext); };
    /** Sekme: satır sonunda sonraki satırın başı; son hücrede yeni satır (AutoCAD gibi) */
    const tab = (back) => {
      const m = M.mergeRoot(T, A.r, A.c);
      if (back) { if (A.c > 0) move(0, -1); else if (A.r > 0) go(A.r - 1, M.nCols(T) - 1); return; }
      if (m.c + m.cs < M.nCols(T)) { move(0, 1); return; }
      if (m.r + m.rs >= M.nRows(T) && !act((z) => M.insertRows(z, M.nRows(z)))) return;
      go(m.r + m.rs, 0);
    };
    const cellTd = (r, c, X, st) => {
      const m = M.mergeRoot(T, r, c), lastRow = Math.min(M.nRows(T), (page + 1) * PAGE), x = M.cellAt(T, m.r, m.c), q = M.cellFormat(T, st, m.r, m.c);
      const td = h('td', { ...(m.cs > 1 ? { colspan: m.cs } : {}), ...(m.rs > 1 ? { rowspan: Math.min(m.rs, lastRow - r) } : {}) }, x?.blk ? `[${x.blk.name}]` : M.cellPlain(x));
      const w = (s, e) => { const b = M.edgeStyle(T, st, ...(s === 'b' ? [m.r + m.rs - 1, m.c] : s === 'r' ? [m.r, m.c + m.cs - 1] : [m.r, m.c]), s); return b.v ? `border-${e}:${b.w > 35 ? 2 : 1}px solid ${css(b.c, 'var(--fg)')}` : ''; };
      td.style.cssText = [`text-align:${['left', 'center', 'right'][(q.al - 1) % 3]}`, `vertical-align:${['top', 'middle', 'bottom'][Math.floor((q.al - 1) / 3)]}`, q.bg ? `background:${css(q.bg, 'transparent')};color:#000` : '', q.c && css(q.c) ? `color:${css(q.c)}` : '', w('t', 'top'), w('b', 'bottom'), w('l', 'left'), w('r', 'right')].filter(Boolean).join(';');
      if (r >= X.r1 && r <= X.r2 && c >= X.c1 && c <= X.c2) td.classList.add('sel');
      if (m.r === A.r && m.c === A.c) td.classList.add('act');
      if (x?.f) { td.classList.add('fx'); td.title = x.f; } else if (x?.lk) td.title = t('Hücre kilitli');
      td.dataset.r = r; td.dataset.c = c;
      return td;
    };
    function render() { M.holdMerges(T, renderNow); }
    function renderNow() {
      const X = range(), st = S(), nr = M.nRows(T), nc = M.nCols(T), top = wrap.scrollTop, left = wrap.scrollLeft;
      page = Math.min(page, Math.floor((nr - 1) / PAGE));
      const r0 = page * PAGE, r1 = Math.min(nr, r0 + PAGE), W = T.cols.reduce((a, b) => a + b, 0), px = Math.max(60, Math.min(220, 900 / nc));
      const cg = h('colgroup', {}, h('col', { style: 'width:36px' }), ...T.cols.map((w) => h('col', { style: `width:${Math.max(40, Math.min(420, (w / W) * nc * px)).toFixed(0)}px` })));
      const head = h('tr', {}, h('th', { class: 'rh', style: 'z-index:3', title: t('Tümünü seç'), onclick: () => { commitBox(); axis = null; A = { r: 0, c: 0 }; B = { r: nr - 1, c: nc - 1 }; render(); focus(); } }, ''), ...T.cols.map((_, c) => h('th', { class: c >= X.c1 && c <= X.c2 ? 'on' : '', onclick: (e) => line('c', c, e.shiftKey) }, M.colName(c))));
      const body = [];
      for (let r = r0; r < r1; r++) {
        const tr = h('tr', {}, h('th', { class: 'rh' + (r >= X.r1 && r <= X.r2 ? ' on' : ''), onclick: (e) => line('r', r, e.shiftKey) }, String(r + 1)));
        for (let c = 0; c < nc; c++) { const m = M.mergeRoot(T, r, c); if (m.c === c && (m.r === r || (r === r0 && m.r < r0))) tr.append(cellTd(r, c, X, st)); }
        body.push(tr);
      }
      holder.replaceChildren(h('table', {}, cg, h('thead', {}, head), h('tbody', {}, ...body)));
      wrap.scrollTop = top; wrap.scrollLeft = left;
      wrap.querySelector('td.act')?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
      ref.textContent = X.r1 === X.r2 && X.c1 === X.c2 ? M.cellRef(X.r1, X.c1) : `${M.cellRef(X.r1, X.c1)}:${M.cellRef(X.r2, X.c2)}`;
      if (!editing) box.value = M.editText(M.cellAt(T, A.r, A.c));
      buildTools(X, st);
    }
    const btn = (label, title, run, off = false) => h('button', { class: 'btn', type: 'button', title, ...(off ? { disabled: true } : {}), onclick: () => { commitBox(); run(); focus(); } }, label);
    const pick = (title, opts, run, cur = '') => { const s = h('select', { title, 'aria-label': title }, ...opts.map(([v, l]) => option(h, v, l, cur))); s.onchange = () => { const v = s.value; commitBox(); if (v !== '') run(v); focus(); }; return s; };
    const numBox = (title, v, run, step_ = 'any') => { const i = h('input', { type: 'number', step: step_, min: '0', value: v, title, 'aria-label': title }); i.onchange = () => { commitBox(); run(i.value); focus(); }; i.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); i.blur(); } }; return i; };
    const grp = (...a) => h('span', { class: 'grp' }, ...a);
    let lw = -2, bc = 0;
    function buildTools(X, st) {
      const x = M.cellAt(T, A.r, A.c) || {}, q = M.cellFormat(T, st, A.r, A.c), one = X.r1 === X.r2 && X.c1 === X.c2, isM = M.merges(T).some((m) => m.r >= X.r1 && m.r <= X.r2 && m.c >= X.c1 && m.c <= X.c2), n = X.r2 - X.r1 + 1, k = X.c2 - X.c1 + 1;
      const fail = (v, s) => { if (v === false) say(s, true); else say(''); };
      tools.replaceChildren(
        grp(btn('↶', t('Geri al (Ctrl+Z)'), () => step(undo, redo), !undo.length), btn('↷', t('Yinele (Ctrl+Y)'), () => step(redo, undo), !redo.length)),
        grp(pick(t('Satır'), [['', t('Satır…')], ['a', t('Üste satır ekle')], ['b', t('Alta satır ekle')], ['d', t('Seçili satırları sil')]], (v) => { if (v === 'd') fail(act((z) => M.deleteRows(z, X.r1, X.r2)), t('Tabloda en az bir satır kalmalı')); else fail(act((z) => M.insertRows(z, v === 'a' ? X.r1 : X.r2 + 1, n, v === 'a' ? X.r1 : X.r2)), t('Satır eklenemedi (tablo sınırı)')); }),
          pick(t('Sütun'), [['', t('Sütun…')], ['a', t('Sola sütun ekle')], ['b', t('Sağa sütun ekle')], ['d', t('Seçili sütunları sil')]], (v) => { if (v === 'd') fail(act((z) => M.deleteCols(z, X.c1, X.c2)), t('Tabloda en az bir sütun kalmalı')); else fail(act((z) => M.insertCols(z, v === 'a' ? X.c1 : X.c2 + 1, k, v === 'a' ? X.c1 : X.c2)), t('Sütun eklenemedi (tablo sınırı)')); })),
        grp(pick(t('Hücreleri birleştir'), [['', t('Birleştir…')], ['all', t('Tümünü birleştir')], ['row', t('Satır satır birleştir')], ['col', t('Sütun sütun birleştir')]], (v) => { if (act((z) => each(z, X, (Q) => M.mergeCells(z, Q, v))) === false && !one) say(t('Hücre kilitli'), true); }), btn(t('Birleşimi aç'), t('Birleştirmeyi çöz'), () => act((z) => { each(z, X, (Q) => M.unmergeCells(z, Q)); }), !isM)),
        grp(pick(t('Hizalama'), [['0', t('Stilden')], ...alignNames().map((a, i) => [i + 1, a])], (v) => act((z) => { each(z, X, (Q) => M.setFormat(z, Q, { al: +v || null })); }), q.al),
          pick(t('Yazı stili'), [['', t('Yazı stili…')], ['\u0000', t('Stilden')], ...[...new Set([...textStyles, q.st])].map((s) => [s, s])], (v) => act((z) => { each(z, X, (Q) => M.setFormat(z, Q, { st: v === '\u0000' ? null : v })); }), q.st),
          h('label', {}, t('Yükseklik'), numBox(t('Yazı yüksekliği (boş: stilden)'), fmt(q.h), (v) => act((z) => { each(z, X, (Q) => M.setFormat(z, Q, { h: +v > 0 ? +v : null })); }))),
          pick(t('Dönüş'), [0, 90, 180, 270].map((d) => [d, d + '°']), (v) => act((z) => { each(z, X, (Q) => M.setFormat(z, Q, { rot: +v })); }), q.rot),
          pick(t('Ondalık hane (formül)'), [['', t('Hane…')], ['-1', t('Otomatik')], ...[0, 1, 2, 3, 4].map((d) => [d, String(d)])], (v) => act((z) => { each(z, X, (Q) => M.setFormat(z, Q, { dec: +v < 0 ? null : +v })); }), x.dec ?? '')),
        grp(h('label', {}, t('Yazı'), colorSelect(h, x.c ?? null, (v) => { commitBox(); act((z) => { each(z, X, (Q) => M.setFormat(z, Q, { c: v })); }); focus(); }, { none: [null, t('Stilden')], title: t('Yazı rengi') })),
          h('label', {}, t('Zemin rengi'), colorSelect(h, x.bg ?? null, (v) => { commitBox(); act((z) => { each(z, X, (Q) => M.setFormat(z, Q, { bg: v })); }); focus(); }, { none: [null, t('Stilden')], title: t('Zemin rengi (ByBlock: zemin yok)') }))),
        grp(pick(t('Kenarlık'), [['', t('Kenarlık…')], ['all', t('Tüm kenarlar')], ['outside', t('Dış kenarlar')], ['inside', t('İç kenarlar')], ['top', t('Üst kenar')], ['bottom', t('Alt kenar')], ['left', t('Sol kenar')], ['right', t('Sağ kenar')], ['none', t('Kenarlık yok')]], (v) => act((z) => { each(z, X, (Q) => M.setBorders(z, Q, v, { w: lw, c: bc })); })),
          pick(t('Kenarlık kalınlığı (mm)'), LWS.map((w) => [w, lwLabel(w)]), (v) => { lw = +v; }, lw), colorSelect(h, bc, (v) => { bc = v; }, { title: t('Kenarlık rengi') })),
        grp(pick(t('Formül ekle'), [['', 'Σ…'], ['SUM', t('Toplam (SUM)')], ['AVERAGE', t('Ortalama (AVERAGE)')], ['COUNT', t('Sayı adedi (COUNT)')], ['MAX', 'MAX'], ['MIN', 'MIN']], (fn) => autoFn(fn, X, one)),
          pick(t('Doldur'), [['', t('Doldur…')], ['down', t('Aşağı doldur (Ctrl+D)')], ['right', t('Sağa doldur (Ctrl+R)')]], (v) => actUnlocked((z) => { each(z, X, (Q) => M.fillRange(z, Q, v)); }))),
        grp(btn(x.lk ? t('Kilidi aç') : t('Kilitle'), t('Hücreleri değişikliğe kapatır'), () => act((z) => { each(z, X, (Q) => M.setFormat(z, Q, { lk: x.lk ? null : 1 })); })), btn(t('Biçimi temizle'), t('Hücreye özgü biçimi kaldırır (stile döner)'), () => act((z) => { each(z, X, (Q) => M.clearFormat(z, Q)); })))
      );
      const pages = Math.ceil(M.nRows(T) / PAGE);
      size.replaceChildren(
        grp(h('label', {}, t('Satır yüksekliği'), numBox(t('Satır yüksekliği'), fmt(T.rows[X.r1]), (v) => { if (+v > 0) act((z) => { for (let r = X.r1; r <= X.r2; r++) z.rows[r] = +v; }); })), h('label', {}, t('Sütun genişliği'), numBox(t('Sütun genişliği'), fmt(T.cols[X.c1]), (v) => { if (+v > 0) act((z) => { for (let c = X.c1; c <= X.c2; c++) z.cols[c] = +v; }); }))),
        grp(btn(t('Sütunu sığdır'), t('Seçili sütunları metne göre ayarla'), () => act((z) => { fitCols(doc, z, S(), X.c1, X.c2); })), btn(t('Satırı sığdır'), t('Seçili satırları en küçük yüksekliğe getir'), () => act((z) => { fitRows(doc, z, S(), X.r1, X.r2); })),
          btn(t('Eşit satır'), t('Seçili satırların yüksekliğini eşitle'), () => act((z) => { const a = z.rows.slice(X.r1, X.r2 + 1).reduce((p, v) => p + v, 0) / n; for (let r = X.r1; r <= X.r2; r++) z.rows[r] = a; }), n < 2), btn(t('Eşit sütun'), t('Seçili sütunların genişliğini eşitle'), () => act((z) => { const a = z.cols.slice(X.c1, X.c2 + 1).reduce((p, v) => p + v, 0) / k; for (let c = X.c1; c <= X.c2; c++) z.cols[c] = a; }), k < 2)),
        grp(h('label', {}, t('Tablo stili'), pick(t('Tablo stili'), [...new Set([...tableStyles, T.style])].map((s) => [s, s]), (v) => act((z) => { z.style = v; delete z.k; delete z.hm; delete z.vm; }), T.style))),
        ...(pages > 1 ? [grp(btn('◀', t('Önceki satırlar'), () => { page = Math.max(0, page - 1); render(); wrap.scrollTop = 0; }, !page), h('span', { class: 'muted' }, `${page * PAGE + 1}–${Math.min(M.nRows(T), (page + 1) * PAGE)} / ${M.nRows(T)}`), btn('▶', t('Sonraki satırlar'), () => { page = Math.min(pages - 1, page + 1); render(); wrap.scrollTop = 0; }, page >= pages - 1))] : [])
      );
    }
    /** Σ: tek hücrede üstteki (yoksa soldaki) sayılar; aralıkta seçimin altına yazılır */
    function autoFn(fn, X, one) {
      const isN = (r, c) => { const x = M.cellAt(T, r, c); return !!x && !M.covered(T, r, c) && M.parseNumber(M.cellPlain(x)) != null; };
      if (!one && X.r2 > X.r1) {
        act((z) => { const full = (r) => { for (let c = X.c1; c <= X.c2; c++) { const x = M.cellAt(z, r, c); if (M.covered(z, r, c) || x?.lk || x?.t || x?.f || x?.blk) return true; } return false; }; let q = X.r2 + 1; while (q < M.nRows(z) && full(q)) q++; /* dolu hücrenin üstüne yazılmaz */ if (q >= M.nRows(z) && !M.insertRows(z, M.nRows(z))) return false; for (let c = X.c1; c <= X.c2; c++) M.setText(z, q, c, `=${fn}(${M.cellRef(X.r1, c)}:${M.cellRef(X.r2, c)})`); });
        return;
      }
      let r = A.r - 1, c = A.c - 1, a = '';
      M.holdMerges(T, () => { while (r >= 0 && isN(r, A.c)) r--; });
      if (r < A.r - 1) a = `${M.cellRef(r + 1, A.c)}:${M.cellRef(A.r - 1, A.c)}`; else { while (c >= 0 && isN(A.r, c)) c--; if (c < A.c - 1) a = `${M.cellRef(A.r, c + 1)}:${M.cellRef(A.r, A.c - 1)}`; }
      editing = true; box.value = `=${fn}(${a})`; setTimeout(() => { box.focus(); const p = box.value.length - 1; box.setSelectionRange(p, p); }, 0);
    }
    const start = (v) => { if (M.cellAt(T, A.r, A.c)?.lk) { say(t('Hücre kilitli'), true); return; } editing = true; if (v != null) box.value = v; box.focus(); box.setSelectionRange(box.value.length, box.value.length); };
    box.addEventListener('focus', () => { editing = true; });
    box.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter' && !e.altKey && !isMod(e)) { e.preventDefault(); commitBox(); move(e.shiftKey ? -1 : 1, 0); } else if (e.key === 'Enter' && e.altKey) { e.preventDefault(); box.setRangeText('\n', box.selectionStart, box.selectionEnd, 'end'); } else if (e.key === 'Tab') { e.preventDefault(); commitBox(); tab(e.shiftKey); } else if (e.key === 'Escape') { e.preventDefault(); editing = false; render(); focus(); } else if (e.key === 'Enter') { e.preventDefault(); done(); }
    });
    sink.addEventListener('keydown', (e) => {
      const k = e.key, ctl = isMod(e), D = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] }[k];
      if (e.isComposing) return;
      e.stopPropagation();
      if (D) { e.preventDefault(); if (ctl) go(D[0] ? (D[0] < 0 ? 0 : M.nRows(T) - 1) : (e.shiftKey ? B : A).r, D[1] ? (D[1] < 0 ? 0 : M.nCols(T) - 1) : (e.shiftKey ? B : A).c, e.shiftKey); else move(...D, e.shiftKey); } else if (k === 'Enter' && ctl) { e.preventDefault(); done(); } else if (k === 'Enter') { e.preventDefault(); move(e.shiftKey ? -1 : 1, 0); } else if (k === 'Tab') { e.preventDefault(); tab(e.shiftKey); } else if (k === 'F2') { e.preventDefault(); start(); } else if (k === 'Delete' || k === 'Backspace') { e.preventDefault(); actUnlocked((z) => { each(z, range(), (Q) => M.clearCells(z, Q)); }); } else if (k === 'Home') { e.preventDefault(); go(ctl ? 0 : A.r, 0, e.shiftKey); } else if (k === 'End') { e.preventDefault(); go(ctl ? M.nRows(T) - 1 : A.r, M.nCols(T) - 1, e.shiftKey); } else if (k === 'PageDown' || k === 'PageUp') { e.preventDefault(); go(A.r + (k === 'PageDown' ? 15 : -15), A.c, e.shiftKey); } else if (k === 'Escape') { e.preventDefault(); quit(); } else if (ctl && /^[zyadr]$/i.test(k)) {
        e.preventDefault(); const q = k.toLowerCase();
        if (q === 'z') step(e.shiftKey ? redo : undo, e.shiftKey ? undo : redo); else if (q === 'y') step(redo, undo); else if (q === 'a') { axis = null; A = { r: 0, c: 0 }; B = { r: M.nRows(T) - 1, c: M.nCols(T) - 1 }; render(); } else actUnlocked((z) => { each(z, range(), (Q) => M.fillRange(z, Q, q === 'd' ? 'down' : 'right')); });
        focus();
      }
    });
    sink.addEventListener('input', () => { const v = sink.value; sink.value = ''; if (v) start(v); });
    /** Seçimde kilitli hücre var mı (full: yalnız içeriği olanlar) */
    const lockedIn = (full = false) => { let y = false; each(T, range(), (Q) => M.eachCell(T, M.expandRange(T, Q), (r, c) => { const x = M.cellAt(T, r, c); if (x?.lk && (!full || x.t || x.f || x.blk)) y = true; })); return y; };
    /** İşlem kilitli hücreleri atlar: atlandığı söylenir */
    const actUnlocked = (fn) => { const y = lockedIn(); act(fn); say(y ? t('Kilitli hücreler değişmedi') : '', y); };
    const copy = (e, cut = false) => { const X = range(), rows = [], P = cut && axis ? M.lineParts(T, X, axis) : [], own = (r, c) => !P.length || P.some((Q) => r >= Q.r1 && r <= Q.r2 && c >= Q.c1 && c <= Q.c2); /* başlıktan kesmede araya giren birleşik hücre boşalmaz: panoya da alınmaz */ M.holdMerges(T, () => { for (let r = X.r1; r <= X.r2; r++) { const o = []; for (let c = X.c1; c <= X.c2; c++) { const s = M.covered(T, r, c) || !own(r, c) ? '' : M.cellPlain(M.cellAt(T, r, c)); o.push(M.clipCell(s)); } rows.push(o.join('\t')); } }); const s = rows.join('\r\n'); clip = { s, home, ...M.copyCells(T, X, cut) }; if (P.length) clip.cells = clip.cells.map((q, i) => q.map((x, j) => (own(X.r1 + i, X.c1 + j) ? x : undefined))); e.clipboardData.setData('text/plain', s); e.preventDefault(); e.stopPropagation(); };
    sink.addEventListener('copy', (e) => copy(e));
    sink.addEventListener('cut', (e) => {
      // kilitli hücre boşalmaz: yine de panoya alınsaydı yapıştırınca değer iki kez bulunur, toplamlar değişirdi
      if (lockedIn(true)) { e.preventDefault(); e.stopPropagation(); say(t('Hücre kilitli'), true); return; }
      copy(e, true); act((z) => { each(z, range(), (Q) => M.clearCells(z, Q)); }); focus();
    });
    sink.addEventListener('paste', (e) => {
      e.preventDefault(); e.stopPropagation();
      const s = e.clipboardData?.getData('text/plain') || '', txt = M.parseGrid(s, '\t', true), X = range(), own = clip && s && clip.s.replace(/\r/g, '') === s.replace(/\r/g, '') ? clip : null, grid = own ? own.cells.map((q, i) => q.map((_, j) => txt[i]?.[j] ?? '')) : txt; // kendi kopyamızda sondaki boş satırlar da yapışır
      if (!grid.length) return;
      const live = own?.home === home && M.cutLive(T, own); // aynı penceredeki kesme: başvurular taşınan hücreyi izler
      let res = null;
      if (grid.length === 1 && grid[0].length === 1) actUnlocked((z) => { each(z, X, (Q) => { if (own) M.pasteCells(z, Q, own); else M.eachCell(z, Q, (r, c) => M.setText(z, r, c, grid[0][0])); }); if (live) M.followCut(z, own, X); });
      else act((z) => { res = M.pasteGrid(z, X.r1, X.c1, grid); if (own) M.pasteCells(z, res, own); if (live) M.followCut(z, own, res); });
      if (res) { axis = null; A = { r: res.r1, c: res.c1 }; B = { r: res.r2, c: res.c2 }; render(); say(tn('{n} satır yapıştırıldı', grid.length) + (res.skipped ? ' · ' + tn('{n} değer yazılamadı (birleşik ya da kilitli hücre, tablo sınırı)', res.skipped) : ''), !!res.skipped); }
      focus();
    });
    const cellOf = (e) => { const d = e.target.closest?.('td'); return d ? [+d.dataset.r, +d.dataset.c] : null; };
    // araç çubuğunda yazılıp onaylanmamış sayı, seçim değişmeden önce eski seçime uygulanır
    wrap.addEventListener('pointerdown', () => { const a = f.ownerDocument?.activeElement; if (a && a !== box && a !== sink && f.contains(a)) a.blur(); }, true);
    wrap.addEventListener('mousedown', (e) => { if (e.target.closest?.('td, th')) e.preventDefault(); }); // odak ızgarada kalır
    wrap.addEventListener('pointerdown', (e) => { const p = cellOf(e); if (!p || e.button) return; e.preventDefault(); drag = !e.shiftKey; go(...p, e.shiftKey); });
    wrap.addEventListener('pointerover', (e) => { const p = drag && (e.buttons & 1) ? cellOf(e) : null; if (p && (p[0] !== B.r || p[1] !== B.c)) { axis = null; B = { r: p[0], c: p[1] }; render(); } });
    f.addEventListener('pointerup', () => { drag = false; });
    wrap.addEventListener('dblclick', (e) => { if (cellOf(e)) start(); });
    const dlg = () => f.closest('dialog');
    const finish = (v) => { dlg()?.removeEventListener('cancel', onCancel); resolve(v); close(); };
    const done = () => { commitBox(); finish(dirty && JSON.stringify(T) !== JSON.stringify(src) ? T : null); };
    const quit = () => { commitBox(); if (dirty && !armed) { armed = true; say(t('Kaydedilmemiş değişiklik var: atmak için yeniden İptal ya da Esc'), true); return; } finish(null); };
    const onCancel = (e) => { e.preventDefault(); quit(); };
    f.classList.add('tbl-form');
    f.addEventListener('submit', (e) => { e.preventDefault(); });
    f.append(h('h2', {}, t('Tablo düzenle')), tools, h('div', { class: 'tbl-edit' }, ref, box), wrap, size, msg,
      h('div', { class: 'actions' }, ...(onExport ? [h('button', { class: 'btn', type: 'button', onclick: () => { commitBox(); onExport(T); } }, t('CSV olarak dışa aktar…'))] : []),
        h('button', { class: 'btn', type: 'button', onclick: quit }, t('İptal')), h('button', { class: 'btn primary', type: 'button', onclick: done }, t('Tamam'))));
    clampSel(); page = Math.floor(A.r / PAGE); render();
    setTimeout(() => { dlg()?.addEventListener('cancel', onCancel); focus(); }, 0);
  });
}
