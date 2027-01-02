// AUTODEVRE (OTODEVRE): seçili priz / armatür sembollerini otomatik devrelere ayırır.
// TESISATDENETIM: atanmamış semboller, projede olmayan panolar, güzergâhsız devreler ve cetvelde uygunsuz devreler.
// Saf mantık: src/autocircuit.js — bu dosya yalnız arayüz ve kayıt.
import { labelText, labelTitle, labelUpdates, labelReport } from '../routelabel.js';
import { insXY } from '../ocs.js';
import { registerCommand, registerAction, registerMenuItem, registerXdataField, getHost } from '../ext-api.js';
import { newId } from '../editor.js';
import { isLoadSymbol, typeKey, getAttr, panelLocation, symbolInfo, syncPanel, syncAsking, handLines, lengthUnknown, lengthUnknownText, DEFAULT_POWER } from '../electrical.js';
import { balancePhases } from '../panel.js';
import { unitToMeter } from '../calc.js';
import {
  CAT_LABEL, DEFAULT_CAT_ORDER, planCat, applyCircuitKinds, loadItems, planCircuits, circuitNumbers, parseCircuitNo, usedNumbers, suggestStartNo,
  circuitRoute, autoCircuitChanges, balanceNewPhases, commitWithPanels, drawingCircuits, auditInstallation, driftHead, driftLines, routeOnly, powerGapText, offRouteText, symbolCount, MAX_CIRCUIT_NO,
} from '../autocircuit.js';
import { polyLength, parsePowerW } from '../electrical.js';
import { lowerFirst, t, tn, numLocale, tc } from '../i18n.js';
import { emptyText, verdictText } from '../verdict.js';
import { noLoadSymbol } from '../help/advice.js';
import { noteHeight } from '../schemsize.js';

// Etikette programın yazdığı kablo adı DXF/DWG'de de taşınır: elle değiştirilen etiket dönüşte tanınır (src/routelabel.js)
registerXdataField({ key: '_autoCable', inBlocks: true, get: (e) => (e?.type === 'TEXT' ? e._autoCable : null), set: (e, v) => { if (e.type === 'TEXT') e._autoCable = v; } });

registerCommand(['AUTODEVRE', 'OTODEVRE'], 'autocircuit');
registerCommand(['TESISATDENETIM', 'TESISATDENETIMI', 'TDENETIM'], 'installaudit');
registerAction('autocircuit', () => guard(autoCircuit, 'AUTODEVRE'));
registerAction('installaudit', () => guard(auditDialog, 'TESISATDENETIM'));
registerMenuItem({ label: t('Otomatik devre oluştur (AUTODEVRE)'), run: () => getHost().editor.run('autocircuit') });
registerMenuItem({ label: t('Tesisat denetimi (TESISATDENETIM)'), run: () => getHost().editor.run('installaudit') });

const LS_OPT = 'voltcad.autoCircuit', LS_POW = 'voltcad.symPower';
const lsGet = (k) => { try { const v = JSON.parse(localStorage.getItem(k)); return v && typeof v === 'object' ? v : {}; } catch { return {}; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* tarayıcı depolaması yok: yalnız hatırlama kaybolur */ } };
const isAssigned = (e) => !!(getAttr(e, 'PANO') && getAttr(e, 'DEVRE'));
/** Dik açılı güzergâhın eksen açısı: etkin KKS (UCS) döndürülmüşse onun açısı, yoksa 0 */
const ucsAngle = (editor) => +editor.ucs?.a || 0;
const catName = (c) => CAT_LABEL[c] || c;

function guard(fn, name) {
  const H = getHost();
  if (H.app.inLayout) { H.toast(t('{name} model sekmesinde çalışır — Model sekmesine geçin', { name }), true); return; }
  Promise.resolve().then(fn).catch((err) => { console.error(err); H.toast(`${name}: ${err.message}`, true); });
}
/** Diyalog genişliği (paylaşılan #dlg; kapanınca eski hâline döner) */
function sized(H, width, build) {
  const dlg = H.$('#dlg');
  const prev = dlg.style.width;
  dlg.style.width = width;
  return H.openDlg(build).finally(() => { dlg.style.width = prev; });
}
const curPanel = (proj) => proj.list[Math.max(0, Math.min(proj.cur || 0, proj.list.length - 1))];
/** Öznitelikteki güç metni ("1,5" de olabilir) → sayı alanı değeri */
const numText = (v) => { const W = parsePowerW(v); return W == null ? '' : String(W); };
/** syncPanel seçenekleri (pano cetvelindeki güzergâh payı / düşey pay) */
const syncOpt = (p) => ({ hand: 'same', extraPct: +p.routeExtra || 0, vertical: +p.vertical || 0, panels: getHost().project().list.map((q) => q.name) });

// ---------------- AUTODEVRE ----------------
/** Dizi eklemesi satır × sütun kadar semboldür; pencere başlığı, tablo ve önizleme aynı sayıyı yazar */
const countOf = (ents) => ents.reduce((n, e) => n + (e ? symbolCount(e) : 0), 0);
async function autoCircuit() {
  const H = getHost(), { app, editor } = H;
  const doc = H.doc;
  const isLoad = (id) => isLoadSymbol(doc.items.get(id)?.e);
  let ids = [...editor.sel].filter(isLoad);
  if (!ids.length) {
    const got = await editor.askSelection(t('AUTODEVRE — Devrelere ayrılacak priz / armatür sembollerini seçin, Enter'));
    if (!got) return;
    ids = got.filter(isLoad);
  }
  if (!ids.length) { H.toast(noLoadSymbol(), true); return; }
  const proj = H.project();
  if (!proj?.list?.length) { H.toast(t('Projede pano yok — önce pano cetvelini açın (PANO)'), true); return; }

  const res = await setupDialog(H, doc, ids, proj);
  if (!res) return;
  const sp = lsGet(LS_POW); for (const [k, v] of res.power) sp[k] = v; lsSet(LS_POW, sp);
  lsSet(LS_OPT, { limits: res.limits, ortho: res.ortho, label: res.label, catOrder: res.catOrder, phase: res.phase, skipUsed: res.skipUsed });

  // pano yeri: çizimde PANO özniteliği eşleşen pano sembolü; yoksa kullanıcı gösterir
  let start = panelLocation(doc, res.pano), panoSymbolId = null;
  if (!start) {
    let p;
    try { p = await editor.ask('point', t('AUTODEVRE — {pano} panosunun yerini gösterin (pano sembolüne tıklarsanız sembol {pano} olarak etiketlenir)', { pano: res.pano })); } catch { return; }
    if (!p) return;
    start = [p[0], p[1]];
    const pid = editor.hitTest(p[0], p[1], editor.tol(10), (it) => it.e.type === 'INSERT' && symbolInfo(it.e.name)?.cat === 'pano');
    if (pid != null) {
      const pe = doc.items.get(pid).e, cur = getAttr(pe, 'PANO');
      start = insXY(pe);
      if (!cur) panoSymbolId = pid;
      else H.toast(t('Gösterilen pano sembolü "{cur}" olarak etiketli — yalnız konumu kullanıldı', { cur }));
    }
  }

  ids = ids.filter((id) => doc.items.has(id)); // pano noktası sorulurken silinen semboller
  const effIds = res.reassign ? ids : ids.filter((id) => !isAssigned(doc.items.get(id).e));
  const { items } = loadItems(doc, effIds, res.power);
  if (!items.length) { H.toast(t('Dağıtılacak sembol kalmadı (hepsi atanmış; yeniden dağıtmak için seçeneği işaretleyin)'), true); return; }
  const angle = ucsAngle(editor);
  const plan = planCircuits(items, start, { limits: res.limits, ortho: res.ortho, angle, catOrder: res.catOrder });
  const pn = proj.list.find((p) => p.name === res.pano);
  const used = usedNumbers(doc, pn, res.pano, new Set(items.map((i) => i.id)));
  const nos = circuitNumbers(res.startNo, plan.length, (no) => used.hard.has(no) || (res.skipUsed && used.soft.has(no)));
  plan.forEach((c, i) => { c.no = nos[i]; });
  const rowOf = (pano, no) => proj.list.find((p) => p.name === pano)?.circuits.find((r) => String(r.no) === String(no)) || null;
  const out = autoCircuitChanges(doc, plan, { pano: res.pano, start, newId, ortho: res.ortho, angle, label: res.label, textHeight: noteHeight(editor, doc), keepHeight: !app.textHeight, rowOf, panoSymbolId });

  // cetvel değişiklikleri çizimle aynı geri alma adımında: geri al / yinele farkı uygular (aradaki elle düzenlemeler korunur)
  const names = [res.pano, ...out.oldPanos].filter((n) => proj.list.some((p) => p.name === n));
  const toM = unitToMeter(doc.units);
  const { fixes: kindFixes, hand } = commitWithPanels(H, doc, t('AUTODEVRE {pano}: {planCount} devre', { pano: res.pano, planCount: plan.length }), out.changes, names, (pns) => {
    let addedNos = [], fixes = [], hand = [];
    const snap = drawingCircuits(doc, proj.list); // çizim bir kez okunur
    for (const p of pns) {
      const r = syncPanel(p, doc, toM, { ...syncOpt(p), snap });
      hand.push(...handLines([{ name: p.name, ...r }]));
      if (p === pn) { addedNos = r.added; fixes = applyCircuitKinds(p, plan, r.added); }
    }
    // "yalnız yeni devreler": cetvele yeni eklenen satırlar (dolu numara güncellendiyse o satırın fazına dokunulmaz)
    if (pn && res.phase === 'new') balanceNewPhases(pn, addedNos);
    else if (pn && res.phase === 'all') balancePhases(pn);
    return { fixes, hand };
  });
  H.renderLayers();
  editor.sel.clear(); editor.selectionChanged();
  H.renderer.request();
  const skipped = countOf(ids.filter((id) => !effIds.includes(id)).map((id) => doc.items.get(id)?.e));
  await resultDialog(H, { res, plan, out, pn, toM, skipped, kindFixes, hand });
}

function setupDialog(H, doc, ids, proj) {
  const { h } = H;
  const saved = lsGet(LS_OPT);
  const symPow = lsGet(LS_POW);
  const ents = ids.map((id) => doc.items.get(id).e);
  const assignedN = countOf(ents.filter(isAssigned));
  const panos = new Set(ents.map((e) => getAttr(e, 'PANO')).filter(Boolean));
  const defPano = panos.size === 1 && proj.list.some((p) => p.name === [...panos][0]) ? [...panos][0] : curPanel(proj).name;
  const unitM = H.unitMm() / 1000;
  const pnOf = (n) => proj.list.find((p) => p.name === n);
  const allCats = [...new Set(ents.map((e) => planCat(e)))];
  allCats.sort((a, b) => DEFAULT_CAT_ORDER.indexOf(a) - DEFAULT_CAT_ORDER.indexOf(b));

  return sized(H, 'min(860px, 97vw)', (f, resolve, close) => {
    const pSel = h('select', { name: 'pano' }, ...proj.list.map((p) => h('option', { value: p.name, selected: p.name === defPano }, p.name)));
    const noIn = h('input', { name: 'startNo', value: suggestStartNo(doc, pnOf(defPano), defPano), style: 'width:80px' });
    const skipChk = h('input', { type: 'checkbox', name: 'skipUsed', checked: saved.skipUsed !== false });
    const reChk = h('input', { type: 'checkbox', name: 'reassign', checked: false });
    const orthoChk = h('input', { type: 'checkbox', name: 'ortho', checked: saved.ortho !== false });
    const labelChk = h('input', { type: 'checkbox', name: 'label', checked: saved.label !== false });
    const orderSel = h('select', { name: 'catOrder' },
      h('option', { value: 'aydinlatma,priz,priz3f', selected: (saved.catOrder || DEFAULT_CAT_ORDER)[0] !== 'priz' }, t('Önce aydınlatma, sonra priz (trifaze priz en sonda)')),
      h('option', { value: 'priz,aydinlatma,priz3f', selected: (saved.catOrder || [])[0] === 'priz' }, t('Önce priz, sonra aydınlatma (trifaze priz en sonda)')));
    const phaseSel = h('select', { name: 'phase' },
      h('option', { value: 'none', selected: !saved.phase || saved.phase === 'none' }, t('Dağıtma (yeni devreler L1 fazında kalır)')),
      h('option', { value: 'new', selected: saved.phase === 'new' }, t('Yalnız yeni devreleri en az yüklü faza dağıt')),
      h('option', { value: 'all', selected: saved.phase === 'all' }, t('Panodaki tüm tek fazlı devreleri yeniden dengele (Fazları dengele)')));
    // devre sınırları (kategori başına; boş = uygulanmaz)
    const lim = {};
    const limBody = h('tbody');
    for (const c of allCats) {
      const sv = saved.limits?.[c] || {};
      lim[c] = {
        maxCount: h('input', { type: 'number', name: `maxCount-${c}`, min: '1', step: '1', value: sv.maxCount ? String(sv.maxCount) : '', placeholder: t('girin / boş'), style: 'width:110px' }),
        maxW: h('input', { type: 'number', name: `maxW-${c}`, min: '0', step: 'any', value: sv.maxW ? String(sv.maxW) : '', placeholder: t('girin / boş'), style: 'width:110px' }),
        n: h('span'),
      };
      limBody.append(h('tr', {}, h('td', {}, catName(c), ' ', lim[c].n), h('td', {}, lim[c].maxCount), h('td', {}, lim[c].maxW)));
    }
    // sembol güçleri [W/adet]
    const pw = new Map();
    const powGrid = h('div', { class: 'prop-grid', style: 'grid-template-columns: 1fr 130px' });
    const effIds = () => (reChk.checked ? ids : ids.filter((id) => !isAssigned(doc.items.get(id).e)));
    function renderPower() {
      const types = new Map();
      for (const id of effIds()) { const e = doc.items.get(id).e, tv = typeKey(e); const r = types.get(tv.key) || { ...tv, pcat: planCat(e), n: 0, attrs: new Set() }; r.n += symbolCount(e); r.attrs.add(numText(getAttr(e, 'GUC'))); types.set(tv.key, r); }
      powGrid.replaceChildren();
      for (const tv of [...types.values()].sort((a, b) => a.label.localeCompare(b.label, 'tr'))) {
        let inp = pw.get(tv.key);
        if (!inp) {
          const attr = tv.attrs.size === 1 && isFinite(+[...tv.attrs][0]) ? [...tv.attrs][0] : '';
          const v = attr !== '' ? attr : symPow[tv.key] ?? DEFAULT_POWER[tv.pcat] ?? '';
          inp = h('input', { type: 'number', name: `power-${tv.key}`, step: 'any', min: '0', value: String(v), placeholder: t('W girin') });
          inp.dataset.src = attr !== '' ? t('öznitelik') : symPow[tv.key] != null ? t('hatırlanan') : DEFAULT_POWER[tv.pcat] != null ? t('proje kabulü') : '';
          inp.addEventListener('input', update);
          pw.set(tv.key, inp);
        }
        const src = inp.dataset.src;
        powGrid.append(h('label', { title: tv.key }, `${tv.label} × ${tv.n} (${lowerFirst(catName(tv.pcat))})${src ? ` — ${src}` : ''}`), inp);
      }
      for (const c of allCats) {
        const n = effIds().reduce((s, id) => { const e = doc.items.get(id).e; return s + (planCat(e) === c ? symbolCount(e) : 0); }, 0);
        lim[c].n.textContent = t('({n} sembol)', { n });
      }
      return types;
    }
    const preview = h('div', { class: 'result', style: 'max-height:240px;overflow:auto' });
    const okBtn = h('button', { class: 'btn primary', type: 'button', onclick: () => { const r = read(); if (r.err) { H.toast(r.err, true); return; } resolve(r.res); close(); } }, t('Oluştur'));
    let types = new Map();

    function read() {
      const eff = effIds();
      if (!eff.length) return { err: t('Dağıtılacak sembol yok: seçimdeki tüm semboller atanmış (yeniden dağıtmak için seçeneği işaretleyin)') };
      if (!parseCircuitNo(noIn.value)) return { err: t('Başlangıç devre numarası {v} değerini aşmayan bir sayıyla bitmelidir (ör. 5, L01)', { v: MAX_CIRCUIT_NO.toLocaleString(numLocale()) }) };
      const cats = new Set(eff.map((id) => planCat(doc.items.get(id).e)));
      const limits = {};
      for (const c of allCats) {
        const mc = lim[c].maxCount.value.trim(), mw = lim[c].maxW.value.trim();
        if (mc !== '' && !(Number.isInteger(+mc) && +mc >= 1)) return { err: t('{c}: en fazla sembol sayısı 1 veya daha büyük tam sayı olmalı', { c: catName(c) }) };
        if (mw !== '' && !(+mw > 0)) return { err: t('{c}: en fazla güç pozitif olmalı', { c: catName(c) }) };
        if (cats.has(c) && mc === '' && mw === '') return { err: t('{c} için en az bir devre sınırı (sembol sayısı veya güç) girin', { c: catName(c) }) };
        limits[c] = { maxCount: mc === '' ? null : +mc, maxW: mw === '' ? null : +mw };
      }
      const power = new Map();
      for (const key of types.keys()) {
        const v = pw.get(key).value.trim();
        if (v === '' || !(+v >= 0)) return { err: t('Güç girin (W/adet, 0 olabilir): {v}', { v: types.get(key).label }) };
        power.set(key, +v);
      }
      return { res: { pano: pSel.value, startNo: noIn.value.trim(), skipUsed: skipChk.checked, reassign: reChk.checked, limits, power, ortho: orthoChk.checked, label: labelChk.checked, catOrder: orderSel.value.split(','), phase: phaseSel.value } };
    }

    function update() {
      const r = read();
      okBtn.disabled = !!r.err;
      if (r.err) { preview.replaceChildren(h('span', { class: 'bad' }, r.err)); return; }
      const o = r.res;
      const start = panelLocation(doc, o.pano);
      const { items } = loadItems(doc, effIds(), o.power);
      if (!start) {
        preview.replaceChildren(h('div', {}, t('{itemsCount} sembol dağıtılacak. {pano} panosunun yeri çizimde bulunamadı (PANO özniteliği {pano} olan pano sembolü yok): ', { itemsCount: items.length, pano: o.pano }),
          t('"Oluştur"dan sonra pano yerini çizimde gösterin; gruplama o noktadan başlar.')));
        return;
      }
      const angle = ucsAngle(H.editor);
      const plan = planCircuits(items, start, { limits: o.limits, ortho: o.ortho, angle, catOrder: o.catOrder });
      let nos;
      try {
        const u = usedNumbers(doc, pnOf(o.pano), o.pano, new Set(items.map((i) => i.id)));
        nos = circuitNumbers(o.startNo, plan.length, (no) => u.hard.has(no) || (o.skipUsed && u.soft.has(no)));
      } catch (err) { preview.replaceChildren(h('span', { class: 'bad' }, err.message)); return; }
      const rows = plan.map((c, i) => {
        const L = polyLength(circuitRoute(start, c.items, o.ortho, angle)) * unitM;
        return h('tr', {}, h('td', {}, `${o.pano}/${nos[i]}`), h('td', {}, catName(c.cat)), h('td', { class: 'n' }, String(c.n)), h('td', { class: 'n' }, H.fmt(c.W, 0)), h('td', { class: 'n' }, lengthUnknown(doc) ? '?' : H.fmt(L, 1)),
          h('td', {}, c.over ? h('span', { class: 'bad' }, t('tek sembol sınırı aşıyor ({v})', { v: [c.over.count && tc('sayı', 'adet'), c.over.W && t('güç')].filter(Boolean).join(', ') })) : ''));
      });
      preview.replaceChildren(
        h('div', {}, t('{planCount} devre, {v} sembol — pano noktası ({v2}; {v3})', { planCount: plan.length, v: items.reduce((s, i) => s + i.n, 0), v2: H.fmt(start[0], 1), v3: H.fmt(start[1], 1) })),
        h('table', { class: 'count-table' }, h('thead', {}, h('tr', {}, ...[t('Devre'), t('Tür'), t('Sembol'), t('Güç W'), t('Güzergâh m'), ''].map((tv) => h('th', {}, tv)))), h('tbody', {}, ...rows)));
    }

    pSel.onchange = () => { noIn.value = suggestStartNo(doc, pnOf(pSel.value), pSel.value); update(); };
    for (const el of [noIn, skipChk, orthoChk, orderSel, ...Object.values(lim).flatMap((l) => [l.maxCount, l.maxW])]) { el.addEventListener('input', update); el.addEventListener('change', update); }
    reChk.addEventListener('change', () => { types = renderPower(); update(); });
    types = renderPower();

    f.append(h('h2', {}, t('Otomatik devre oluşturma — {idsCount} sembol', { idsCount: countOf(ids.map((id) => doc.items.get(id).e)) })),
      h('div', { class: 'row', style: 'gap:10px;flex-wrap:wrap;align-items:flex-end' },
        h('label', {}, t('Pano'), pSel), h('label', {}, t('Başlangıç devre no'), noIn),
        h('label', { class: 'chk', title: t('Kapalıysa cetvelde aynı numaralı satır bu devreyle güncellenir. Çizimde başka sembolü olan devre numaraları her durumda atlanır.') }, skipChk, t('Cetvelde dolu numaraları atla'))),
      assignedN ? h('label', { class: 'chk' }, reChk, t('Seçimde zaten bir devreye atanmış {assignedN} sembolü de yeniden dağıt (işaretlenmezse bunlara dokunulmaz)', { assignedN })) : '',
      h('div', { class: 'section-title' }, t('Devre başına sınırlar — proje kabulü')),
      h('table', { class: 'count-table' }, h('thead', {}, h('tr', {}, h('th', {}, t('Kategori')), h('th', {}, t('En fazla sembol / devre')), h('th', {}, t('En fazla güç / devre [W]')))), limBody),
      h('p', { class: 'note' }, t('Sınırlar proje kabulüdür: şartnamenize, ilgili yönetmeliğe ve kesit / koruma hesabına göre siz girin; program bir yönetmelik sınırı varsaymaz. Boş bırakılan sınır uygulanmaz; her kategori için en az biri girilmelidir. Priz, aydınlatma ve trifaze priz sembolleri asla aynı devreye konmaz (trifaze priz devresi cetvele 3F olarak eklenir). Sıradaki en yakın sembol sınırı aşacaksa devre kapanır.')),
      h('div', { class: 'section-title' }, t('Sembol güçleri [W/adet]')),
      powGrid,
      h('p', { class: 'note' }, t('Güçler kullanıcı girdisidir: değerler DEVRE komutunun hatırladığı tablodan veya sembol özniteliğinden gelir, "proje kabulü" işaretli değer programın önerdiği kabuldür (tek fazlı priz 300 W) — şartnamenize göre değiştirin. Trifaze priz ve armatür gücü için öneri yoktur, girilmelidir. Girilen değerler sembol türü için hatırlanır.')),
      h('div', { class: 'section-title' }, t('Güzergâh, numaralama ve fazlar')),
      h('div', { class: 'row', style: 'gap:10px;flex-wrap:wrap' }, h('label', {}, t('Numaralama'), orderSel), h('label', {}, t('Faz dağıtımı'), phaseSel)),
      h('div', { class: 'row', style: 'gap:14px;flex-wrap:wrap' }, h('label', { class: 'chk', title: t('Döndürülmüş UCS etkinse parçalar UCS eksenlerine paralel çizilir') }, orthoChk, t('Dik açılı güzergâh (uzaklık |dx|+|dy|{v})', { v: ucsAngle(H.editor) ? t(', UCS {angle}° eksenlerinde', { angle: H.fmt((ucsAngle(H.editor) * 180) / Math.PI, 2) }) : '' })), h('label', { class: 'chk' }, labelChk, t('Güzergâha devre etiketi yaz'))),
      h('div', { class: 'section-title' }, t('Önizleme')),
      preview,
      h('p', { class: 'note' }, t('Gruplama: her devre panodan başlar, güzergâh uzaklığına göre en yakın komşu zinciriyle sınır dolana kadar sürer (deterministik; eşitlikte x, y sırası). Güzergâh ve etiket DEVRE komutuyla aynı biçimde E-LINYE katmanına çizilir; tüm işlem tek adımda geri alınır. Sonra TESISATDENETIM ile In ≤ Iz′, %e ve Zs denetimini yapın.')),
      h('div', { class: 'actions' }, h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('İptal')), okBtn));
    update();
  });
}

function resultDialog(H, { res, plan, out, pn, toM, skipped, kindFixes = [], hand = [] }) {
  const { h } = H;
  const routes = new Map(out.routes.map((r) => [r.no, r]));
  return sized(H, 'min(760px, 97vw)', (f, resolve, close) => {
    const rows = plan.map((c) => {
      const row = pn?.circuits.find((r) => String(r.no) === String(c.no));
      const L = routes.get(c.no)?.length || 0;
      return h('tr', {}, h('td', {}, `${res.pano}/${c.no}`), h('td', {}, catName(c.cat)), h('td', { class: 'n' }, String(c.n)), h('td', { class: 'n' }, H.fmt(c.W, 0)),
        h('td', { class: 'n' }, L ? (lengthUnknown(H.doc) ? '?' : H.fmt(L * toM, 1)) : '—'), h('td', {}, row?.phase || ''), h('td', {}, row?.cable || ''),
        h('td', {}, c.over ? h('span', { style: 'color:var(--danger)' }, t('tek sembol sınırı aşıyor')) : ''));
    });
    const notes = lengthUnknown(H.doc) ? [t('DİKKAT: {text}.', { text: lengthUnknownText() })] : [];
    if (skipped) notes.push(t('Zaten atanmış {skipped} sembole dokunulmadı.', { skipped }));
    if (out.redrawn.length) notes.push(t('Sembolü azalan devrelerin güzergâhı yeniden çizildi: {v}.', { v: out.redrawn.join(', ') }));
    if (out.emptied.length) notes.push(t('Tüm sembolleri taşınan devreler cetvelde duruyor (güç değerleri eski): {v} — pano cetvelinden silin veya düzenleyin.', { v: out.emptied.join(', ') }));
    if (plan.some((c) => c.over)) notes.push(t('Tek başına sınırı aşan sembol (ör. dizi ekleme) kendi devresine konuldu.'));
    if (kindFixes.length) notes.push(t('Dolu numarası kullanılan cetvel satırlarının faz türü devreye uyduruldu: {v} — kesit ve korumayı cetvelde gözden geçirin.', { v: kindFixes.map((k) => `${k.no} (${k.from} → ${k.to})`).join(', ') }));
    if (hand.length) notes.push(t('Cetvel çizimden güncellendi: {v}', { v: hand.join('; ') }));
    f.append(h('h2', {}, t('AUTODEVRE — {pano}: {planCount} devre oluşturuldu', { pano: res.pano, planCount: plan.length })),
      h('table', { class: 'count-table' }, h('thead', {}, h('tr', {}, ...[t('Devre'), t('Tür'), t('Sembol'), t('Güç W'), t('Güzergâh m'), t('Faz'), t('Kablo'), ''].map((tv) => h('th', {}, tv)))), h('tbody', {}, ...rows)),
      ...notes.map((tv) => h('p', { class: 'muted', style: 'margin:0' }, tv)),
      h('p', { class: 'note' }, t('Devreler {pano} cetveline aktarıldı (P = ΣGUC; L = güzergâh × (1 + güzergâh payı) + düşey pay). Kesit ve koruma için cetveli açın; uygunluk için TESISATDENETIM. Geri al (U) tüm işlemi — semboller, güzergâhlar ve cetvel — tek adımda geri alır.', { pano: res.pano })),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); setTimeout(() => guard(auditDialog, 'TESISATDENETIM'), 0); } }, t('Tesisat denetimi')),
        h('button', { class: 'btn primary', type: 'button', autofocus: true, onclick: () => { resolve(null); close(); } }, t('Tamam'))));
  });
}

// ---------------- TESISATDENETIM ----------------
/** Panoların cetvellerini çizimden günceller (syncPanel) — tek geri alma adımı */
function syncFromDrawing(H, names) {
  const doc = H.doc, toM = unitToMeter(doc.units), list = H.project().list, snap = drawingCircuits(doc, list);
  return syncAsking(list.filter((p) => names.includes(p.name)).map((p) => ({ name: p.name, ...syncPanel(structuredClone(p), doc, toM, { ...syncOpt(p), snap }) })), H.confirm, (hand) => syncNow(H, names, hand));
}
function syncNow(H, names, hand) {
  const doc = H.doc, toM = unitToMeter(doc.units);
  const r = commitWithPanels(H, doc, t('Cetvel çizimden güncellendi: {v}', { v: names.join(', ') }), [], names, (pns) => { const snap = drawingCircuits(doc, H.project().list); return pns.map((p) => ({ name: p.name, ...syncPanel(p, doc, toM, { ...syncOpt(p), autoPhase: true, snap, hand }) })); });
  // PANO penceresindeki "Çizimden güncelle" ile aynı: programın yazdığı etiketler de cetveldeki kabloya gelir
  const lu = labelUpdates(doc, H.project().list.filter((p) => names.includes(p.name)));
  if (lu.changes.length) doc.commit(t('Linye etiketleri güncellendi'), lu.changes);
  const msg = r.map((x) => `${x.name}: ${x.added.length ? t('eklenen {v}', { v: x.added.join(', ') }) : ''}${x.added.length && x.changes.length ? '; ' : ''}${x.changes.join('; ')}`).filter((tv) => !/: $/.test(tv));
  if (lu.changes.length || lu.skipped.length) msg.push(labelReport(doc, lu));
  H.toast(msg.length ? msg.join(' — ') : t('Cetvel zaten güncel'));
}

/** Programın yazdığı linye etiketlerini cetveldeki kabloya getirir */
function updateLabels(H) {
  const doc = H.doc, r = labelUpdates(doc, H.project().list);
  if (r.changes.length) doc.commit(t('Linye etiketleri güncellendi'), r.changes);
  H.toast(labelReport(doc, r), !r.changes.length);
}

function selectIds(H, ids, what) {
  const { editor, renderer } = H, doc = H.doc;
  const live = ids.filter((id) => doc.items.has(id));
  editor.sel.clear();
  for (const id of live) editor.sel.add(id);
  editor.selectionChanged();
  let b = null;
  for (const id of live) {
    const bb = doc.items.get(id).bbox;
    if (!bb) continue;
    b = b ? [Math.min(b[0], bb[0]), Math.min(b[1], bb[1]), Math.max(b[2], bb[2]), Math.max(b[3], bb[3])] : [...bb];
  }
  if (b) renderer.zoomBox(b, 0.25);
  renderer.request();
  H.toast(t('{liveCount} nesne seçildi — {what}. Listeye dönmek için TESISATDENETIM', { liveCount: live.length, what }));
}

/** Pencere başlığındaki genel sonuç: çizimle uyumsuz cetvelin (A.drift; ör. silinen güzergâhın boyu) sonucu "sorun bulunmadı" olamaz */
export const auditVerdict = (A) => [A.total ? t('{total} bulgu', { total: A.total }) : '', A.uncheckedRows.length ? tn('{n} satır kontrol edilemedi', A.uncheckedRows.length) : ''].filter(Boolean).join(', ')
  || (A.empty ? emptyText() : A.drift.length ? verdictText(null) : t('sorun bulunmadı'));

async function auditDialog() {
  const H = getHost(), { h } = H;
  const doc = H.doc;
  const A = auditInstallation(doc, H.project(), { unitM: H.unitMm() / 1000 });
  return sized(H, 'min(900px, 97vw)', (f, resolve, close) => {
    const pick = (ids, what) => h('button', { class: 'btn small', type: 'button', disabled: !ids.length, title: ids.length ? t('İlgili nesneleri seç ve göster') : t('Çizimde ilgili nesne yok'), onclick: () => { resolve(null); close(); selectIds(H, ids, what); } }, ids.length ? t('Seç ({idsCount})', { idsCount: ids.length }) : t('çizimde yok'));
    const row = (text, ids, what, extra = null) => h('tr', {}, h('td', { style: 'white-space:normal;color:var(--fg);font-family:inherit' }, text, extra), h('td', { style: 'width:1%;white-space:nowrap' }, pick(ids, what)));
    const section = (title, n, rows, okText, scope, unk = 0, unkText = t('Bir bölümü kontrol edilemedi (aşağıda); kontrol edilenlerde uygunsuzluk bulunmadı')) => [
      h('div', { class: 'section-title', style: 'display:flex;gap:8px' }, h('span', {}, title), h('span', { style: `color:${n ? 'var(--danger)' : unk ? 'var(--unchecked)' : scope ? 'var(--ok)' : 'var(--muted)'}` }, n ? `${n}` : unk ? '?' : scope ? '✓' : '—')),
      n ? h('table', { class: 'count-table' }, h('tbody', {}, ...rows)) : h('div', { class: 'muted', style: 'font-size:12px' }, unk ? unkText : scope ? okText : t('Denetlenecek öğe yok')),
    ];
    const circ = (b, color) => row(`${b.virtual ? t('{pano} → {v} besleme', { pano: b.pano, v: b.no.slice(1) }) : b.no ? `${b.pano}/${b.no}` : b.pano}${b.desc ? ` ${b.desc}` : ''}: `, b.ids, b.virtual ? t('{v} panosu', { v: b.no.slice(1) }) : t('{pano}/{no} nesneleri', { pano: b.pano, no: b.no }),
      h('span', { style: `color:${color}` }, b.issues.length ? b.issues.map((i) => i.text).join('; ') : t('kontrol edilemedi')));
    const un = A.unassigned;
    const sections = [
      ...section(t('Devreye atanmamış yük sembolleri'), un.ids.length ? 1 : 0,
        [row(t('{length} priz / armatür sembolü{v} bir devreye atanmamış (PANO veya DEVRE özniteliği boş)', { length: un.ids.length, v: un.count !== un.ids.length ? t(' (dizilerle {count} adet)', { count: un.count }) : '' }), un.ids, t('atanmamış semboller'))],
        t('Tüm priz ve armatür sembolleri bir devreye atanmış.'), A.scope.loads),
      ...section(t('Projede olmayan PANO adları'), A.unknownPanels.length,
        A.unknownPanels.map((u) => row(t('"{pano}" — {v}{v2}{v3}; pano cetvelinde bu adda pano yok', { pano: u.pano, v: u.loads ? t('{loads} yük sembolü{v}', { loads: u.loads, v: u.devre.length ? t(' (devre {v})', { v: u.devre.join(', ') }) : '' }) : '', v2: u.loads && u.panels ? ', ' : '', v3: u.panels ? t('{panels} pano sembolü', { panels: u.panels }) : '' }), u.ids, t('{pano} panosuna bağlı semboller', { pano: u.pano }))),
        t('Çizimdeki tüm PANO adları projede tanımlı.'), A.scope.panos),
      ...section(t('Güzergâhı olmayan devreler'), A.noRoute.length,
        A.noRoute.map((c) => row(t('{key} — {n} sembol; E-LINYE güzergâhı yok (cetvelde L çizimden alınamaz)', { key: c.key, n: c.n }), c.ids, t('{key} sembolleri', { key: c.key }))),
        t('Tüm devrelerin linye güzergâhı var.'), A.scope.circuits),
      ...section(t('Sembolü olmayan güzergâh / etiketler'), A.orphanRoutes.length,
        A.orphanRoutes.map((o) => row(t('{key} — {routes} güzergâh, {labels} etiket; çizimde bu devreye atanmış sembol yok', { key: o.key, routes: o.routes, labels: o.labels }), o.ids, t('{key} güzergâhı', { key: o.key }))),
        t('Sahipsiz güzergâh yok.'), A.scope.routes),
      ...section(t('Güzergâhın uğramadığı semboller'), A.offRoutes.length,
        A.offRoutes.map((o) => row(`${o.key} — ${offRouteText(o.off)}`, o.ids, t('{key} sembolleri', { key: o.key }))),
        t('Programın çizdiği güzergâhlar devrelerinin bütün sembollerine uğruyor.'), A.scope.routes),
      ...section(t('Cetvele aktarılmamış / cetveli güncel olmayan devreler'), A.unsynced.length,
        [...A.unsynced.map((u) => row(`${u.key} — ${u.missing ? t('cetvelde satırı yok (çizimde P = {v} kW)', { v: H.fmt(u.diffs[0].drawing, 3) }) : t('cetvel güncel değil: {v}', { v: u.diffs.map((d) => (d.field === 'P' ? t('P cetvelde {panel} kW, çizimde {drawing} kW', { panel: H.fmt(d.panel, 3), drawing: H.fmt(d.drawing, 3) }) : t('L cetvelde {panel} m, çizimde {drawing} m', { panel: H.fmt(d.panel, 1), drawing: H.fmt(d.drawing, 1) }))).join('; ') })}`, u.ids, t('{key} nesneleri', { key: u.key }))),
          ...(A.unsynced.length ? [h('tr', {}, h('td', { colspan: '2', style: 'font-family:inherit' }, h('button', { class: 'btn small', type: 'button', title: t('İlgili panolarda pano cetvelindeki "Çizimden güncelle" ile aynı aktarım (P = ΣGUC, L = güzergâh); elle yazılmış değer değişecekse önce sorulur, geri alınabilir'), onclick: () => { resolve(null); close(); syncFromDrawing(H, [...new Set(A.unsynced.map((u) => u.pano))]).finally(() => setTimeout(() => guard(auditDialog, 'TESISATDENETIM'), 0)); } }, t('Cetvelleri çizimden güncelle'))))] : [])],
        t('Çizimdeki tüm devreler cetvelde ve cetvel P / L değerleri çizimle aynı.'), A.scope.circuits, A.powerGaps.length,
        t('Gücü tam okunamayan devrelerin P değeri çizimle karşılaştırılamadı: {list}', { list: [...A.powerGaps.slice(0, 10).map((g) => g.key), ...(A.powerGaps.length > 10 ? [t('ve {n} devre daha', { n: A.powerGaps.length - 10 })] : [])].join(', ') })),
      ...section(labelTitle(), A.labels.length,
        [...A.labels.map((d) => row(labelText(d), d.id == null ? [] : [d.id], t('{key} nesneleri', { key: d.key }))),
          h('tr', {}, h('td', { colspan: '2', style: 'font-family:inherit' }, h('button', { class: 'btn small', type: 'button', onclick: () => { resolve(null); close(); updateLabels(H); setTimeout(() => guard(auditDialog, 'TESISATDENETIM'), 0); } }, t('Etiketleri güncelle'))))],
        t('Linye etiketlerindeki kablolar cetvelle aynı.'), A.scope.routes),
      ...section(t('Cetvelde sembolü kalmamış devreler'), A.staleRows.length,
        A.staleRows.map((s) => row(t('{pano}/{no} {desc} — çizimden aktarılmış (P = {P} kW) ancak çizimde sembolü yok', { pano: s.pano, no: s.no, desc: s.desc, P: H.fmt(s.P, 3) }), [], '')),
        t('Çizimden aktarılmış tüm cetvel satırlarının sembolü var.'), A.scope.synced),
      ...section(t('Gücü tam okunamayan devreler'), A.powerGaps.length,
        A.powerGaps.map((g) => row(`${g.key} — ${powerGapText(g)}`, g.ids, t('{key} sembolleri', { key: g.key }))),
        t('Devrelere atanmış bütün sembollerin gücü okunuyor.'), A.scope.circuits),
      ...section(t('Cetvelde uygunsuz devreler'), A.badRows.length + (A.error ? 1 : 0),
        [...(A.error ? [h('tr', {}, h('td', { colspan: '2', style: 'color:var(--danger);font-family:inherit' }, t('Proje hesaplanamadı: {error}', { error: A.error })))] : []),
          ...A.badRows.map((b) => circ(b, 'var(--danger)'))],
        t('Tüm cetvel satırlarında Ib ≤ In ≤ Iz′, %e sınırı ve (Ze girilmişse) otomatik kesme koşulu sağlanıyor.'), A.scope.rows, A.uncheckedRows.length || A.drift.length,
        routeOnly(A.drift) ? [driftHead(t, A.drift), ...driftLines(A.drift, t)].join(' ') : A.drift.length ? t('SONUÇ GEÇERSİZ: cetvel çizimle uyumlu değil. PANO penceresinde "Çizimden güncelle" düğmesine basıp denetimi yineleyin') : undefined),
      ...(A.uncheckedRows.length ? [h('div', { class: 'section-title', style: 'display:flex;gap:8px', 'data-audit': 'unchecked' }, h('span', {}, t('Kontrol edilemeyen devreler (eksik veri)')), h('span', { style: 'color:var(--unchecked)' }, `${A.uncheckedRows.length}`)),
        h('table', { class: 'count-table' }, h('tbody', {}, ...A.uncheckedRows.map((b) => circ(b, 'var(--unchecked)'))))] : []),
    ];
    f.append(h('h2', {}, t('Tesisat denetimi — {v}', { v: auditVerdict(A) })),
      h('div', { style: 'max-height:62vh;overflow:auto' }, ...sections),
      h('p', { class: 'note' }, t('Cetvel denetimi pano cetveliyle aynı hesaplardır ve cetveldeki değerlerle yapılır — cetvel çizimle güncel değilse önce güncelleyin. Ölçütler: Ib ≤ In ≤ Iz′ (IEC 60364-4-43, 433.1); Iz′ = Iz · kθ · kg (Iz: IEC 60364-5-52 Tablo B.52.2–B.52.5, yüklü iletken 1F: 2, 3F: 3; kθ: Tablo B.52.14; kg: Tablo B.52.17); %e ≤ pano %e sınırı; Σ%e ≤ proje Σ sınırı (girilmişse); otomatik kesme Zs·Ia ≤ U0 (IEC 60364-4-41, 411.4.4; Ia: IEC 60898-1 ani açma üst sınırı B 5·In, C 10·In, D 20·In; Ze girilmiş veya türetilmişse). %e sınırları, Ze ve döşeme koşulları panoda girilen proje değerleridir.')),
      h('div', { class: 'actions', style: 'flex-wrap:wrap' },
        un.ids.length ? h('button', { class: 'btn', type: 'button', title: t('Atanmamış sembolleri seçip AUTODEVRE ile devrelere ayır'), onclick: () => { resolve(null); close(); const { editor } = H; editor.sel.clear(); for (const id of un.ids) editor.sel.add(id); editor.selectionChanged(); setTimeout(() => guard(autoCircuit, 'AUTODEVRE'), 0); } }, t('Atanmamışları AUTODEVRE ile dağıt')) : '',
        h('span', { style: 'flex:1' }),
        h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); setTimeout(() => guard(auditDialog, 'TESISATDENETIM'), 0); } }, t('Yenile')),
        h('button', { class: 'btn primary', type: 'button', autofocus: true, onclick: () => { resolve(null); close(); } }, t('Kapat'))));
  });
}
