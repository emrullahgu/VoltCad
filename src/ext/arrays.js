// Diziler: ARRAY, ARRAYRECT, ARRAYPATH, ARRAYPOLAR (istemler: src/commands/array.js), ARRAYRECTDLG (diyalog + canlı önizleme), ARRAYEDIT.
// Geometri ve belge işlemleri src/arrays.js içindedir (DOM'suz, test edilir); bu dosya yalnız arayüz ve kayıt yapar.
import { registerCommand, registerTool, registerAction, registerMenuItem, getHost } from '../ext-api.js';
import { drawLabel, fmt, newId } from '../editor.js';
import { arrayTool, arrayRectTool, arrayPathTool, arrayPolarTool, drawPrims, unionBox, commonOr } from '../commands/array.js';
import { translate, tess, primsBBox } from '../geometry.js';
import {
  rectParams, rectOffsets, createRectArray, editRectArray, isArrayInsert, arrayParamsOf, canDirectMinsert, MAX_ARRAY_ENTITIES,
} from '../arrays.js';
import { t, numLocale } from '../i18n.js';
import { sayi } from '../karar.js';

const R2D = 180 / Math.PI;
const PREVIEW_ITEMS = 400; // önizlemede çizilen en çok öğe
const num = (s) => +String(s).trim().replace(',', '.');
const round3 = (v) => +(+v).toPrecision(3);

// ---------------------------------------------------------------- Komut kayıtları
registerCommand(['ARRAYRECT', 'DIKDIZI', 'DIZIDIKDORTGEN'], 'arrayrect');
registerCommand(['ARRAYPATH', 'YOLDIZI', 'DIZIYOL'], 'arraypath');
registerCommand(['ARRAYEDIT', 'DIZIDUZENLE'], 'arrayedit');

// Ü1.10: AutoCAD istem sıralı araçlar src/commands/array.js'te; canlı önizlemeli diyalog ARRAYRECTDLG ve menüden açılır
registerCommand(['ARRAYRECTDLG', 'DIZIDIYALOG'], 'arrayrectdlg');
registerTool('array', arrayTool, { needsSel: true });
registerTool('arrayrect', arrayRectTool, { needsSel: true });
registerTool('arraypath', arrayPathTool, { needsSel: true });
registerTool('arraypolar', arrayPolarTool, { needsSel: true });
registerAction('arrayrectdlg', (ed) => { rectDialog(ed, { ids: [...ed.sel] }); }, { needsSel: true });

registerAction('arrayedit', (ed) => {
  const ids = [...ed.sel].filter((id) => isArrayInsert(ed.doc.items.get(id)?.e));
  if (ids.length === 1) { rectDialog(ed, { editId: ids[0] }); return; }
  if (ids.length > 1) ed.app.message(t('Birden çok dizi seçili — düzenlenecek tek diziyi seçin'));
  // seçim yoksa tıklayarak seç
  ed.tool = {
    name: 'arrayedit', picking: true, prompt: t('DİZİ DÜZENLE — İlişkili diziyi seçin (VC_ARRAY bloğu ya da MINSERT)'),
    onPoint(p) {
      const id = ed.hitTest(p[0], p[1], ed.tol(8), (it) => isArrayInsert(it.e));
      if (id == null) { ed.app.message(t('Bu noktada ilişkili dizi yok')); return; }
      ed.sel.clear(); ed.sel.add(id); ed.selectionChanged();
      rectDialog(ed, { editId: id });
    },
  };
  ed.app.prompt(ed.tool.prompt); ed.app.onTool?.('arrayedit'); ed.r.request();
});

registerMenuItem({ label: t('Dikdörtgen dizi…'), kbd: 'ARRAYRECTDLG', run: () => getHost().editor.run('ARRAYRECTDLG') });
registerMenuItem({ label: t('Yol boyunca dizi'), kbd: 'ARRAYPATH', run: () => getHost().editor.run('ARRAYPATH') });
registerMenuItem({ label: t('İlişkili diziyi düzenle…'), kbd: 'ARRAYEDIT', run: () => getHost().editor.run('ARRAYEDIT') });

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
    const read = () => (sayi(ang.value) == null ? { error: t('Değer girilmedi: dizi açısı (0 yazılabilir)') } : rectParams({ rows: num(rows.value), cols: num(cols.value), rowSpacing: num(rsp.value), colSpacing: num(csp.value),
      angle: editIns && ang.value === ang0 ? editIns.rotation || 0 : ucsA + num(ang.value) / R2D }));
    const nSrc = editIns ? editBlockN : srcIds.length;
    const update = () => {
      const p = read();
      if (p.error) { cur = null; info.textContent = p.error; info.style.color = 'var(--danger)'; ed.r.request(); return; }
      cur = p;
      const n = p.rows * p.cols, big = n * nSrc > MAX_ARRAY_ENTITIES;
      info.style.color = big ? 'var(--danger)' : '';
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
