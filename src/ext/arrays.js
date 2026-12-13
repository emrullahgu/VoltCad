// Diziler: ARRAY (tür seçimi), ARRAYRECT (diyalog + canlı önizleme, ilişkili/ilişkisiz), ARRAYEDIT, ARRAYPATH.
// Geometri ve belge işlemleri src/arrays.js içindedir (DOM'suz, test edilir); bu dosya yalnız arayüz ve kayıt yapar.
import { registerCommand, registerTool, registerAction, registerMenuItem, getHost } from '../ext-api.js';
import { linePath, drawLabel, fmt, newId } from '../editor.js';
import { apply, translate, tess, primsBBox } from '../geometry.js';
import {
  rectParams, rectOffsets, createRectArray, editRectArray, isArrayInsert, arrayParamsOf, canDirectMinsert, MAX_ARRAY_ENTITIES,
  PATH_TYPES, pathModel, reversePath, pathPoint, pathArrayItems, createPathArray,
} from '../arrays.js';
import { t, numLocale } from '../i18n.js';

const R2D = 180 / Math.PI;
const PREVIEW_ITEMS = 400; // önizlemede çizilen en çok öğe
const num = (s) => +String(s).trim().replace(',', '.');
const round3 = (v) => +(+v).toPrecision(3);

// ---------------------------------------------------------------- Komut kayıtları
registerCommand(['ARRAYRECT', 'DIKDIZI', 'DIZIDIKDORTGEN'], 'arrayrect');
registerCommand(['ARRAYPATH', 'YOLDIZI', 'DIZIYOL'], 'arraypath');
registerCommand(['ARRAYEDIT', 'DIZIDUZENLE'], 'arrayedit');

// ARRAY / AR / DIZI (çekirdek 'array' adı): AutoCAD gibi önce dizi türü sorulur
registerTool('array', (ed) => {
  const go = (cmd) => { ed.run(cmd); return true; };
  return {
    prompt: t('DİZİ — Dizi türü [D=Dikdörtgen / Y=Yol / P=Polar] <Dikdörtgen>'),
    onValue(s) {
      const k = s.trim().toUpperCase().replace(/İ/g, 'I');
      if (['D', 'R', 'DIKDORTGEN', 'RECTANGULAR'].includes(k)) return go('ARRAYRECT');
      if (['Y', 'PA', 'YOL', 'PATH'].includes(k)) return go('ARRAYPATH');
      if (['P', 'PO', 'POLAR', 'DAIRESEL'].includes(k)) return go('ARRAYPOLAR');
      ed.app.message(t('Dizi türü: D (dikdörtgen), Y (yol) ya da P (polar)'), true);
      return true;
    },
    finish() { ed.run('ARRAYRECT'); },
  };
}, { needsSel: true });

registerAction('arrayrect', (ed) => { rectDialog(ed, { ids: [...ed.sel] }); }, { needsSel: true });

registerAction('arrayedit', (ed) => {
  const ids = [...ed.sel].filter((id) => isArrayInsert(ed.doc.items.get(id)?.e));
  if (ids.length === 1) { rectDialog(ed, { editId: ids[0] }); return; }
  if (ids.length > 1) ed.app.message(t('Birden çok dizi seçili — düzenlenecek tek diziyi seçin'));
  // seçim yoksa tıklayarak seç
  ed.tool = {
    name: 'arrayedit', prompt: t('DİZİ DÜZENLE — İlişkili diziyi seçin (VC_ARRAY bloğu ya da MINSERT)'),
    onPoint(p) {
      const id = ed.hitTest(p[0], p[1], ed.tol(8), (it) => isArrayInsert(it.e));
      if (id == null) { ed.app.message(t('Bu noktada ilişkili dizi yok')); return; }
      ed.sel.clear(); ed.sel.add(id); ed.selectionChanged();
      rectDialog(ed, { editId: id });
    },
  };
  ed.app.prompt(ed.tool.prompt); ed.app.onTool?.('arrayedit'); ed.r.request();
});

registerTool('arraypath', (ed) => pathTool(ed), { needsSel: true });

registerMenuItem({ label: t('Dikdörtgen dizi…'), kbd: 'ARRAYRECT', run: () => getHost().editor.run('ARRAYRECT') });
registerMenuItem({ label: t('Yol boyunca dizi'), kbd: 'ARRAYPATH', run: () => getHost().editor.run('ARRAYPATH') });
registerMenuItem({ label: t('İlişkili diziyi düzenle…'), kbd: 'ARRAYEDIT', run: () => getHost().editor.run('ARRAYEDIT') });

// ---------------------------------------------------------------- Önizleme yardımcıları
/** Dünya koordinatlı ilkelleri (prims) matris listesine göre çiz */
function drawPrims(ctx, r, prims, mats) {
  ctx.save(); ctx.strokeStyle = 'rgba(255,176,32,.85)'; ctx.lineWidth = 1;
  const path = new Path2D();
  let budget = 250000;
  for (const m of mats) {
    for (const p of prims) {
      const rings = p.t === 'pl' ? [p.pts] : p.t === 'fill' ? p.rings : [];
      for (const rg of rings) {
        for (let i = 0; i < rg.length && budget > 0; i += 2, budget--) {
          const [wx, wy] = apply(m, rg[i], rg[i + 1]); const [x, y] = r.toScreen(wx, wy);
          i ? path.lineTo(x, y) : path.moveTo(x, y);
        }
        if (p.closed && rg.length >= 4) path.closePath();
      }
      if (p.t === 'text') { const [wx, wy] = apply(m, p.x, p.y); const [x, y] = r.toScreen(wx, wy); path.moveTo(x, y); path.lineTo(x + Math.max(4, p.str.length * p.h * 0.6 * r.view.s), y); }
    }
    if (budget <= 0) break;
  }
  ctx.stroke(path); ctx.restore();
}

function unionBox(doc, ids) {
  let b = null;
  for (const id of ids) { const x = doc.items.get(id)?.bbox; if (x) b = b ? [Math.min(b[0], x[0]), Math.min(b[1], x[1]), Math.max(b[2], x[2]), Math.max(b[3], x[3])] : [...x]; }
  return b;
}

let styled = false;
function ensureStyle(H) {
  if (styled) return; styled = true;
  // diyalog sağ üstte, arka plan karartılmaz: canlı önizleme görünür kalır
  document.head.append(H.h('style', {}, '.dlg.vc-array-dlg{margin:64px 16px auto auto;width:min(400px,calc(100vw - 24px))}.dlg.vc-array-dlg::backdrop{background:transparent}'
    + '@media (max-width:700px){.dlg.vc-array-dlg{margin:auto auto 12px auto}}.vc-array-dlg .vc-arr-info{font-size:12px;line-height:1.45;margin:0}'));
}

// ---------------------------------------------------------------- ARRAYRECT / ARRAYEDIT diyaloğu
async function rectDialog(ed, { ids = null, editId = null }) {
  const H = getHost(), app = ed.app, doc = ed.doc, h = H.h;
  const editIns = editId != null ? doc.items.get(editId)?.e : null;
  if (editId != null && !isArrayInsert(editIns)) { app.message(t('Seçili nesne ilişkili dizi değil'), true); return; }
  const srcIds = editIns ? [editId] : ids.filter((id) => doc.items.has(id));
  if (!srcIds.length) { app.message(t('Dizilecek nesne yok'), true); return; }

  // varsayılanlar: son kullanılan satır/sütun/açı; aralık = seçim boyutu × 1,5 (önceki DİZİ diyaloğuyla aynı; kullanıcı değiştirir)
  // Dizi açısı etkin KKS'nin (UCS) X eksenine göre girilir/gösterilir (KKS yoksa dünya X ekseni); INSERT'e dünya açısı yazılır.
  const ucsA = ed.ucs?.a || 0;
  const st = app._arrRect || (app._arrRect = { rows: 3, cols: 4, angle: 0, assoc: true });
  const srcEnts = editIns ? [] : srcIds.map((id) => doc.items.get(id).e);
  const editBlockN = editIns ? Math.max(1, doc.blocks.get(editIns.name)?.entities?.length || 1) : 0;
  let init;
  if (editIns) init = { ...arrayParamsOf(editIns), angle: normDeg(((editIns.rotation || 0) - ucsA) * R2D), assoc: true };
  else {
    const bb = unionBox(doc, srcIds) || [0, 0, 1, 1];
    const w = bb[2] - bb[0], hh = bb[3] - bb[1], s = Math.max(w, hh) || 1;
    init = { rows: st.rows, cols: st.cols, colSpacing: round3((w || s) * 1.5), rowSpacing: round3((hh || s) * 1.5), angle: st.angle, assoc: st.assoc };
  }

  // önizleme ilkelleri: tek öğe (0,0) dünya geometrisi
  let itemPrims;
  if (editIns) {
    itemPrims = [];
    tess({ ...structuredClone(editIns), columnCount: 1, rowCount: 1 }, { m: [1, 0, 0, 1, 0, 0], layer: null, color: null, blocks: doc.blocks, depth: 0 }, itemPrims);
  } else itemPrims = srcIds.flatMap((id) => doc.items.get(id)?.prims || []);
  const ib = primsBBox(itemPrims), anchor = ib ? [ib[0], ib[1]] : null;

  let cur = null; // geçerli parametreler (radyan açı) ya da null
  const prevTool = {
    name: editIns ? 'arrayedit' : 'arrayrect',
    prompt: editIns ? t('DİZİ DÜZENLE — değerleri diyalogda girin') : t('DİKDÖRTGEN DİZİ — değerleri diyalogda girin (önizleme çizimde)'),
    preview(ctx, r) {
      if (!cur) return;
      const offs = rectOffsets(cur);
      drawPrims(ctx, r, itemPrims, offs.slice(0, PREVIEW_ITEMS).map((o) => translate(o.d[0], o.d[1])));
      if (offs.length > PREVIEW_ITEMS && anchor) drawLabel(ctx, r, [anchor[0] + offs[PREVIEW_ITEMS].d[0], anchor[1] + offs[PREVIEW_ITEMS].d[1]], t('… önizlemede ilk {PREVIEW_ITEMS} öğe', { PREVIEW_ITEMS }));
    },
  };
  ed.tool = prevTool; app.prompt(prevTool.prompt); app.onTool?.(prevTool.name); ed.r.request();

  ensureStyle(H);
  const dlgEl = H.$('#dlg');
  const res = await H.openDlg((f, resolve, close) => {
    dlgEl.classList.add('vc-array-dlg');
    // 12 anlamlı basamak: çok küçük/büyük birimlerde de değer sıfıra yuvarlanmaz, içe aktarılan değerler bozulmaz
    const numInput = (v, attrs = {}) => h('input', { type: 'number', step: 'any', value: String(+(+v).toPrecision(12)), ...attrs });
    const rows = numInput(init.rows, { min: '1', step: '1', autofocus: true }), cols = numInput(init.cols, { min: '1', step: '1' });
    const rsp = numInput(init.rowSpacing), csp = numInput(init.colSpacing), ang = numInput(init.angle);
    const assoc = h('input', { type: 'checkbox', checked: !!init.assoc, disabled: !!editIns });
    const info = h('p', { class: 'muted vc-arr-info' });
    const ang0 = ang.value; // düzenlemede açı alanı değişmediyse INSERT açısı tam korunur (yuvarlama blok kopyası doğurmasın)
    const read = () => rectParams({ rows: num(rows.value), cols: num(cols.value), rowSpacing: num(rsp.value), colSpacing: num(csp.value),
      angle: editIns && ang.value === ang0 ? editIns.rotation || 0 : ucsA + num(ang.value) / R2D });
    const nSrc = editIns ? editBlockN : srcIds.length;
    const update = () => {
      const p = read();
      if (p.error) { cur = null; info.textContent = p.error; info.style.color = '#ff6b6b'; ed.r.request(); return; }
      cur = p;
      const n = p.rows * p.cols, big = n * nSrc > MAX_ARRAY_ENTITIES;
      info.style.color = big ? '#ff6b6b' : '';
      const W = Math.abs((p.cols - 1) * p.colSpacing), Hh = Math.abs((p.rows - 1) * p.rowSpacing), u = ed.unitName();
      info.textContent = t('{v}Toplam {v2} öğe ({rows} satır × {cols} sütun); ', { v: big ? t('Çok büyük dizi (en çok {v} nesne). ', { v: MAX_ARRAY_ENTITIES.toLocaleString(numLocale()) }) : '', v2: n.toLocaleString(numLocale()), rows: p.rows, cols: p.cols })
        + t('ekleme noktaları ızgarası {W} × {Hh} {u}.', { W: fmt(W), Hh: fmt(Hh), u })
        + (editIns || assoc.checked ? t(' İlişkili: tek blok eklemesi (MINSERT eşdeğeri), ARRAYEDIT ile değiştirilir; ayrı nesnelere dönüştürmek için PARÇALA (X).') : t(' İlişkisiz: {v} ayrı kopya.', { v: ((n - 1) * nSrc).toLocaleString(numLocale()) }))
        + (!editIns && assoc.checked ? assocNote(srcEnts, p, ucsA) : '');
      ed.r.request();
    };
    for (const el of [rows, cols, rsp, csp, ang, assoc]) el.addEventListener('input', update);
    const ok = () => {
      const p = read();
      if (p.error) { H.toast(p.error, true); return; }
      if (p.rows * p.cols * nSrc > MAX_ARRAY_ENTITIES) { H.toast(t('Dizi çok büyük'), true); return; }
      resolve({ p, assoc: editIns ? true : assoc.checked }); close();
    };
    f.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.tagName === 'INPUT') { e.preventDefault(); ok(); } });
    f.append(
      h('h2', {}, editIns ? t('Diziyi düzenle — {name}', { name: editIns.name }) : t('Dikdörtgen dizi')),
      h('div', { class: 'row' }, h('label', {}, t('Satır sayısı'), rows), h('label', {}, t('Sütun sayısı'), cols)),
      h('div', { class: 'row' }, h('label', {}, t('Satır aralığı ({v})', { v: ed.unitName() || t('birim') }), rsp), h('label', {}, t('Sütun aralığı ({v})', { v: ed.unitName() || t('birim') }), csp)),
      h('div', { class: 'row' }, h('label', {}, ucsA ? t('Dizi açısı (°, KKS X eksenine göre)') : t('Dizi açısı (°)'), ang), h('span')),
      ...(editIns ? [] : [h('label', { class: 'chk', title: t('Seçim VC_ARRAY_n bloğuna dönüşür; satır/sütun/aralık/açı alanlı tek INSERT eklenir') }, assoc, t('İlişkili (tek blok — sonradan ARRAYEDIT ile düzenlenebilir)'))]),
      h('p', { class: 'muted vc-arr-info' }, t('Aralık: ardışık öğelerin aynı noktaları arası mesafe (merkezden merkeze); negatif değer sola / aşağı yerleştirir. Açı satır eksenini saat yönü tersine döndürür; öğeler kendi yönünü korur.')),
      info,
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('İptal')),
        h('button', { class: 'btn primary', type: 'button', onclick: ok }, editIns ? t('Uygula') : t('Oluştur'))));
    update();
  });
  dlgEl.classList.remove('vc-array-dlg');
  if (ed.tool === prevTool) ed.finishTool();
  if (!res) return;
  const { p, assoc } = res;
  if (editIns) {
    const docs = [H.modelDoc, doc !== H.modelDoc ? doc : null].filter(Boolean);
    const r = editRectArray(doc, editId, p, { docs });
    if (r.error) { app.message(r.error, true); return; }
    ed.selectionChanged();
    app.message(t('Dizi güncellendi: {rows} × {cols}{v}', { rows: p.rows, cols: p.cols, v: r.newBlock ? t(' (yeni blok {name})', { name: r.name }) : '' })
      + (r.renamed ? t(' — "{renamed}" bloğunun döndürülmüş kopyası kullanılıyor; metraj/devre/fotometri bu diziyi "{renamed}" olarak saymaz', { renamed: r.renamed }) : ''), !!r.renamed);
    return;
  }
  app._arrRect = { rows: p.rows, cols: p.cols, angle: normDeg((p.angle - ucsA) * R2D), assoc };
  const r = createRectArray(doc, srcIds, p, { assoc, newId, layer: commonOr(doc, srcIds, ed.newEntityProps().layer), colorIndex: 256 });
  if (r.error) { app.message(r.error, true); return; }
  ed.sel.clear(); if (assoc) ed.sel.add(r.insertId); ed.selectionChanged();
  app.message(assoc ? t('İlişkili dizi {name}: {rows} × {cols} = {v} öğe ({v2})', { name: r.name, rows: p.rows, cols: p.cols, v: p.rows * p.cols, v2: r.direct ? t('sembol doğrudan MINSERT oldu') : t('tek blok eklemesi') }) : t('Dizi {rows} × {cols}: {length} yeni nesne', { rows: p.rows, cols: p.cols, length: r.ids.length }));
}

/** −180 < a ≤ 180 (derece) */
function normDeg(a) { a = ((a % 360) + 360) % 360; return a > 180 ? a - 360 : a; }

/** İlişkili dizide sembol/blok uyarısı: tek blok ve açısı eşitse doğrudan MINSERT, değilse iç içe VC_ARRAY bloğu */
function assocNote(ents, p, ucsA) {
  if (canDirectMinsert(ents, p)) return t(' "{v}" eklemesi doğrudan MINSERT olur (blok adı ve öznitelikler korunur; metraj/devre/fotometri her öğeyi sayar).', { v: ents[0].name });
  const blk = ents.filter((e) => e.type === 'INSERT');
  if (!blk.length) return '';
  const one = ents.length === 1 && blk.length === 1 ? blk[0] : null;
  const hint = one && canDirectMinsert([one], { angle: one.rotation || 0 }) ? t(' Doğrudan MINSERT için dizi açısını sembol açısına ({v}°) eşitleyin', { v: fmt(normDeg(((one.rotation || 0) - ucsA) * R2D)) }) : t(' Tek sembol seçin');
  return t(' Uyarı: seçimdeki blok/semboller VC_ARRAY bloğunun içine alınır; metraj, devre ve fotometri iç içe blokları saymaz.{hint} ya da ilişkisiz dizi kullanın.', { hint });
}

// ---------------------------------------------------------------- ARRAYPATH
function pathTool(ed) {
  const app = ed.app, doc = ed.doc;
  const st = app._arrPath || (app._arrPath = { method: 'divide', count: 5, spacing: 0, align: true });
  const src = [...ed.sel];
  const tv = {
    prompt: t('YOL DİZİSİ — Yol eğrisini seçin (çizgi, yay, daire, polyline, spline, elips)'),
    state: 'path', pathId: null, P0: null, rev: false, bp: null, ref: null, tan1: null, ids: src, layout: null,
    base: () => (tv.state === 'tan2' ? tv.tan1 : null),
    path() { return tv.P0 && (tv.rev ? reversePath(tv.P0) : tv.P0); },
    compute() {
      const P = tv.path();
      tv.layout = P ? pathArrayItems(P, { method: st.method, count: st.method === 'divide' ? st.count : st.limit || 0, spacing: st.spacing, align: st.align, base: tv.bp, refAngle: tv.ref }) : null;
      return tv.layout;
    },
    status() {
      const L = tv.layout;
      if (!L) return '';
      const how = st.method === 'divide' ? t('eşit böl, aralık {spacing}', { spacing: fmt(L.spacing) }) : t('aralık {spacing}{v}', { spacing: fmt(L.spacing), v: L.clipped ? t(' (en çok {fit} sığar)', { fit: L.fit }) : '' });
      return t('{count} öğe ({how}; yol {length}), hizalama {v}{v2}{v3}{v4}', { count: L.count, how, length: fmt(L.length), v: st.align ? t('açık') : t('kapalı'), v2: tv.bp ? t(', baz noktası seçili') : '', v3: tv.ref != null ? t(', teğet yönü seçili') : '', v4: tv.rev ? t(', ters yön') : '' });
    },
    opts() {
      tv.state = 'opts'; tv.compute();
      ed.setPrompt(t('YOL DİZİSİ — {v} · Enter: oluştur [A=adet / M=aralık / E=eşit böl / H=hizala / B=baz noktası / T=teğet yönü / R=ters yön]', { v: tv.status() }));
      ed.r.request();
    },
    onPoint(p) {
      if (tv.state === 'path') {
        const id = ed.hitTest(p[0], p[1], ed.tol(8), (it) => PATH_TYPES.includes(it.e.type) && !src.includes(it.id));
        if (id == null) { app.message(t('Yol olarak çizgi, yay, daire, polyline, spline ya da elips seçin (dizilecek nesneler yol olamaz)')); return; }
        const P = pathModel(doc.items.get(id).e);
        if (!P) { app.message(t('Bu nesne yol olarak kullanılamıyor (sıfır uzunluk)'), true); return; }
        tv.pathId = id; tv.P0 = P; tv.ids = src.filter((x) => x !== id);
        if (!tv.ids.length) { ed.finishTool(t('Dizilecek nesne kalmadı (yol nesnesi kaynak olamaz)')); return; }
        // varsayılan aralık (ilk kullanım ya da önceki çizimden kalan değer bu yola sığmıyorsa): max(seçim boyutu, L/10) × 1,5
        if (!(st.spacing > 0) || st.spacing >= P.length) { const b = unionBox(doc, tv.ids) || [0, 0, 1, 1]; st.spacing = round3(Math.max(b[2] - b[0], b[3] - b[1], P.length / 10) * 1.5) || 1; }
        tv.prims = tv.ids.flatMap((x) => doc.items.get(x)?.prims || []);
        tv.opts(); return;
      }
      if (tv.state === 'base') { tv.bp = p; tv.opts(); return; }
      if (tv.state === 'tan1') { tv.tan1 = p; tv.state = 'tan2'; ed.setPrompt(t('YOL DİZİSİ — Teğet yönü: 2. nokta (kaynakta yola teğet olacak doğrultu)')); return; }
      if (tv.state === 'tan2') {
        const dx = p[0] - tv.tan1[0], dy = p[1] - tv.tan1[1];
        if (Math.hypot(dx, dy) < 1e-12) { app.message(t('İki nokta çakışık'), true); return; }
        tv.ref = Math.atan2(dy, dx); tv.opts(); return;
      }
    },
    onValue(s) {
      if (tv.state === 'path') return false;
      const v = s.trim().toUpperCase().replace(/İ/g, 'I').replace(/Ş/g, 'S').replace(/Ğ/g, 'G');
      const setCount = (n) => {
        if (st.method === 'measure' && n === 0) { st.limit = 0; tv.opts(); return; } // aralıkla: 0 = yol boyunca sığan kadar
        if (!(n >= 1) || !Number.isFinite(n)) { app.message(t('Adet en az 1 olmalı'), true); return; }
        if (st.method === 'divide') st.count = Math.round(n); else st.limit = Math.round(n);
        tv.opts();
      };
      const setSpacing = (d) => { if (!(d > 0)) { app.message(t('Aralık pozitif olmalı'), true); return; } st.spacing = d; st.method = 'measure'; tv.opts(); };
      if (tv.state === 'valA' || tv.state === 'valM') {
        const n = num(v); if (!Number.isFinite(n)) return false;
        (tv.state === 'valA' ? setCount : setSpacing)(n); return true;
      }
      if (tv.state !== 'opts') return false;
      let m;
      if ((m = v.match(/^(A|ADET)\s*=?\s*(-?[\d.,]+)?$/))) { if (m[2]) setCount(num(m[2])); else { tv.state = 'valA'; ed.setPrompt(st.method === 'divide' ? t('YOL DİZİSİ — Öğe sayısı <{count}>', { count: st.count }) : t('YOL DİZİSİ — En çok öğe sayısı (0: yol boyunca sığan kadar) <{limit}>', { limit: st.limit || 0 })); } return true; }
      if ((m = v.match(/^(M|ARALIK|MESAFE)\s*=?\s*(-?[\d.,]+)?$/))) { if (m[2]) setSpacing(num(m[2])); else { tv.state = 'valM'; ed.setPrompt(t('YOL DİZİSİ — Öğeler arası mesafe (yol boyunca) <{spacing}>', { spacing: fmt(st.spacing) })); } return true; }
      if (/^(E|ESIT|BOL)$/.test(v)) { st.method = 'divide'; tv.opts(); return true; }
      if (/^(H|HIZALA)$/.test(v)) { st.align = !st.align; tv.opts(); return true; }
      if (/^(B|BAZ)$/.test(v)) { tv.state = 'base'; ed.setPrompt(t('YOL DİZİSİ — Baz noktası (kaynak nesnelerde; yolun başlangıcına gelir) <Enter: yol başlangıcı>')); return true; }
      if (/^(T|TEGET)$/.test(v)) { tv.state = 'tan1'; ed.setPrompt(t('YOL DİZİSİ — Teğet yönü: 1. nokta <Enter: ilk öğenin mevcut yönü>')); return true; }
      if (/^(R|TERS)$/.test(v)) { tv.rev = !tv.rev; tv.opts(); return true; }
      if (/^-?[\d.,]+$/.test(v)) { const n = num(v); if (st.method === 'divide') setCount(n); else setSpacing(n); return true; }
      return false;
    },
    finish() {
      if (tv.state === 'path') { ed.finishTool(); return; }
      if (tv.state === 'base') { tv.bp = null; tv.opts(); return; }
      if (tv.state === 'tan1' || tv.state === 'tan2') { tv.ref = null; tv.tan1 = null; tv.opts(); return; }
      if (tv.state === 'valM') { st.method = 'measure'; tv.opts(); return; } // Enter: varsayılan aralığı kabul et
      if (tv.state === 'valA') { tv.opts(); return; }
      tv.create();
    },
    create() {
      const L = tv.compute();
      if (!L || !L.items.length) { app.message(t('Yerleşim hesaplanamadı (aralık/adet?)'), true); return; }
      if (L.count < 2) { app.message(t('Yalnız 1 öğe sığıyor — adedi artırın ya da aralığı yol uzunluğundan ({length}) küçük girin', { length: fmt(L.length) }), true); return; }
      const r = createPathArray(doc, tv.ids, L, { newId });
      if (r.error) { app.message(r.error, true); return; }
      ed.sel.clear(); for (const id of [...tv.ids, ...r.ids]) if (doc.items.has(id)) ed.sel.add(id); ed.selectionChanged();
      ed.finishTool(t('Yol dizisi: {count} öğe, aralık {spacing} — {length} yeni nesne{v}', { count: L.count, spacing: fmt(L.spacing), length: r.ids.length, v: r.moved ? t(' (kaynaklar ilk öğe konumuna alındı)') : '' }));
    },
    preview(ctx, r, c) {
      if (tv.state === 'path') return;
      if (tv.state === 'tan2' && tv.tan1) linePath(ctx, r, [tv.tan1, c]);
      const L = tv.state === 'base' ? (() => { const keep = tv.bp; tv.bp = c; const x = tv.compute(); tv.bp = keep; return x; })() : tv.layout;
      if (!L) return;
      // yol vurgusu
      const P = tv.path();
      ctx.save(); ctx.strokeStyle = 'rgba(0,200,255,.55)'; ctx.lineWidth = 3;
      const pts = []; const N = Math.min(600, Math.max(32, P.segs.length * 16));
      for (let i = 0; i <= N; i++) { const q = pathPointSafe(P, (P.length * i) / N); pts.push([q.x, q.y]); }
      linePath(ctx, r, pts); ctx.restore();
      drawPrims(ctx, r, tv.prims, L.items.slice(0, PREVIEW_ITEMS).map((it) => it.m));
      ctx.save(); ctx.fillStyle = '#00c8ff';
      for (const it of L.items.slice(0, PREVIEW_ITEMS)) { const [x, y] = r.toScreen(it.x, it.y); ctx.fillRect(x - 2, y - 2, 4, 4); }
      ctx.restore();
      const last = L.items[L.items.length - 1];
      drawLabel(ctx, r, [last.x, last.y], t('{count} öğe · aralık {spacing}{v}', { count: L.count, spacing: fmt(L.spacing), v: L.items.length > PREVIEW_ITEMS ? t(' (önizleme {PREVIEW_ITEMS})', { PREVIEW_ITEMS }) : '' }));
    },
  };
  return tv;
}

function pathPointSafe(P, s) { return pathPoint(P, Math.min(s, P.length)); }

/** Kaynakların ortak katmanı; karışıksa geçerli katman (ilişkili dizi INSERT'i bu katmana yerleşir) */
function commonOr(doc, ids, fallback) {
  const L = ids.map((id) => doc.items.get(id)?.e.layer);
  return L.every((x) => x === L[0]) ? L[0] : fallback;
}
