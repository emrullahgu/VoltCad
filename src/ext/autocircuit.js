// AUTODEVRE (OTODEVRE): seçili priz / armatür sembollerini otomatik devrelere ayırır.
// TESISATDENETIM: atanmamış semboller, projede olmayan panolar, güzergâhsız devreler ve cetvelde uygunsuz devreler.
// Saf mantık: src/autocircuit.js — bu dosya yalnız arayüz ve kayıt.
import { registerCommand, registerAction, registerMenuItem, getHost } from '../ext-api.js';
import { newId } from '../editor.js';
import { isLoadSymbol, typeKey, getAttr, panelLocation, symbolInfo, syncPanel, DEFAULT_POWER } from '../electrical.js';
import { balancePhases } from '../panel.js';
import { unitToMeter } from '../calc.js';
import {
  CAT_LABEL, DEFAULT_CAT_ORDER, planCat, applyCircuitKinds, loadItems, planCircuits, circuitNumbers, parseCircuitNo, usedNumbers, suggestStartNo,
  circuitRoute, autoCircuitChanges, balanceNewPhases, panelDiff, applyPanelDiff, auditInstallation, symbolCount, MAX_CIRCUIT_NO,
} from '../autocircuit.js';
import { polyLength } from '../electrical.js';

registerCommand(['AUTODEVRE', 'OTODEVRE'], 'autocircuit');
registerCommand(['TESISATDENETIM', 'TESISATDENETIMI', 'TDENETIM'], 'installaudit');
registerAction('autocircuit', () => guard(autoCircuit, 'AUTODEVRE'));
registerAction('installaudit', () => guard(auditDialog, 'TESISATDENETIM'));
registerMenuItem({ label: 'Otomatik devre oluştur (AUTODEVRE)', run: () => getHost().editor.run('autocircuit') });
registerMenuItem({ label: 'Tesisat denetimi (TESISATDENETIM)', run: () => getHost().editor.run('installaudit') });

const LS_OPT = 'voltcad.autoCircuit', LS_POW = 'voltcad.symPower';
const lsGet = (k) => { try { const v = JSON.parse(localStorage.getItem(k)); return v && typeof v === 'object' ? v : {}; } catch { return {}; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* tarayıcı depolaması yok: yalnız hatırlama kaybolur */ } };
const isAssigned = (e) => !!(getAttr(e, 'PANO') && getAttr(e, 'DEVRE'));
/** Dik açılı güzergâhın eksen açısı: etkin KKS (UCS) döndürülmüşse onun açısı, yoksa 0 */
const ucsAngle = (editor) => +editor.ucs?.a || 0;
const catName = (c) => CAT_LABEL[c] || c;

function guard(fn, name) {
  const H = getHost();
  if (H.app.inLayout) { H.toast(`${name} model sekmesinde çalışır — Model sekmesine geçin`, true); return; }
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
const numText = (v) => String(v ?? '').trim().replace(',', '.');
/** syncPanel seçenekleri (pano cetvelindeki güzergâh payı / düşey pay) */
const syncOpt = (p) => ({ extraPct: +p.routeExtra || 0, vertical: +p.vertical || 0 });

/**
 * Çizim değişikliği + pano cetveli değişikliği tek geri alma adımında: mutate(panolar) commit'ten sonra cetvelleri
 * değiştirir; geri al / yinele yalnız bu farkı uygular (aradaki elle düzenlemeler korunur).
 */
function commitWithPanels(H, doc, label, changes, names, mutate) {
  const pns = names.map((n) => H.project().list.find((p) => p.name === n)).filter(Boolean);
  const before = pns.map((p) => structuredClone(p));
  let diffs = [];
  const replay = (dir) => {
    const list = H.project()?.list || [];
    for (const d of diffs) { const p = list.find((x) => x.name === d.name); if (p) applyPanelDiff(p, d, dir); }
    H.saveProject();
  };
  doc.commit(label, changes, { undo: () => replay('undo'), redo: () => replay('redo') });
  const result = mutate(pns);
  diffs = pns.map((p, i) => panelDiff(before[i], p));
  H.saveProject();
  return result;
}

// ---------------- AUTODEVRE ----------------
async function autoCircuit() {
  const H = getHost(), { app, editor } = H;
  const doc = H.doc;
  const isLoad = (id) => isLoadSymbol(doc.items.get(id)?.e);
  let ids = [...editor.sel].filter(isLoad);
  if (!ids.length) {
    const got = await editor.askSelection('AUTODEVRE — Devrelere ayrılacak priz / armatür sembollerini seçin, Enter');
    if (!got) return;
    ids = got.filter(isLoad);
  }
  if (!ids.length) { H.toast('Seçimde yük sembolü (priz, armatür) yok', true); return; }
  const proj = H.project();
  if (!proj?.list?.length) { H.toast('Projede pano yok — önce pano cetvelini açın (PANO)', true); return; }

  const res = await setupDialog(H, doc, ids, proj);
  if (!res) return;
  const sp = lsGet(LS_POW); for (const [k, v] of res.power) sp[k] = v; lsSet(LS_POW, sp);
  lsSet(LS_OPT, { limits: res.limits, ortho: res.ortho, label: res.label, catOrder: res.catOrder, phase: res.phase, skipUsed: res.skipUsed });

  // pano yeri: çizimde PANO özniteliği eşleşen pano sembolü; yoksa kullanıcı gösterir
  let start = panelLocation(doc, res.pano), panoSymbolId = null;
  if (!start) {
    let p;
    try { p = await editor.ask('point', `AUTODEVRE — ${res.pano} panosunun yerini gösterin (pano sembolüne tıklarsanız sembol ${res.pano} olarak etiketlenir)`); } catch { return; }
    if (!p) return;
    start = [p[0], p[1]];
    const pid = editor.hitTest(p[0], p[1], editor.tol(10), (it) => it.e.type === 'INSERT' && symbolInfo(it.e.name)?.cat === 'pano');
    if (pid != null) {
      const pe = doc.items.get(pid).e, cur = getAttr(pe, 'PANO');
      start = [pe.insertionPoint.x, pe.insertionPoint.y];
      if (!cur) panoSymbolId = pid;
      else H.toast(`Gösterilen pano sembolü "${cur}" olarak etiketli — yalnız konumu kullanıldı`);
    }
  }

  ids = ids.filter((id) => doc.items.has(id)); // pano noktası sorulurken silinen semboller
  const effIds = res.reassign ? ids : ids.filter((id) => !isAssigned(doc.items.get(id).e));
  const { items } = loadItems(doc, effIds, res.power);
  if (!items.length) { H.toast('Dağıtılacak sembol kalmadı (hepsi atanmış; yeniden dağıtmak için seçeneği işaretleyin)', true); return; }
  const angle = ucsAngle(editor);
  const plan = planCircuits(items, start, { limits: res.limits, ortho: res.ortho, angle, catOrder: res.catOrder });
  const pn = proj.list.find((p) => p.name === res.pano);
  const used = usedNumbers(doc, pn, res.pano, new Set(items.map((i) => i.id)));
  const nos = circuitNumbers(res.startNo, plan.length, (no) => used.hard.has(no) || (res.skipUsed && used.soft.has(no)));
  plan.forEach((c, i) => { c.no = nos[i]; });
  const rowOf = (pano, no) => proj.list.find((p) => p.name === pano)?.circuits.find((r) => String(r.no) === String(no)) || null;
  const out = autoCircuitChanges(doc, plan, { pano: res.pano, start, newId, ortho: res.ortho, angle, label: res.label, textHeight: app.textHeight || editor.defaultTextHeight(), rowOf, panoSymbolId });

  // cetvel değişiklikleri çizimle aynı geri alma adımında: geri al / yinele farkı uygular (aradaki elle düzenlemeler korunur)
  const names = [res.pano, ...out.oldPanos].filter((n) => proj.list.some((p) => p.name === n));
  const toM = unitToMeter(doc.units);
  const kindFixes = commitWithPanels(H, doc, `AUTODEVRE ${res.pano}: ${plan.length} devre`, out.changes, names, (pns) => {
    let addedNos = [], fixes = [];
    for (const p of pns) {
      const r = syncPanel(p, doc, toM, syncOpt(p));
      if (p === pn) { addedNos = r.added; fixes = applyCircuitKinds(p, plan, r.added); }
    }
    // "yalnız yeni devreler": cetvele yeni eklenen satırlar (dolu numara güncellendiyse o satırın fazına dokunulmaz)
    if (pn && res.phase === 'new') balanceNewPhases(pn, addedNos);
    else if (pn && res.phase === 'all') balancePhases(pn);
    return fixes;
  });
  H.renderLayers();
  editor.sel.clear(); editor.selectionChanged();
  H.renderer.request();
  const skipped = ids.length - effIds.length;
  await resultDialog(H, { res, plan, out, pn, toM, skipped, kindFixes });
}

function setupDialog(H, doc, ids, proj) {
  const { h } = H;
  const saved = lsGet(LS_OPT);
  const symPow = lsGet(LS_POW);
  const ents = ids.map((id) => doc.items.get(id).e);
  const assignedN = ents.filter(isAssigned).length;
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
      h('option', { value: 'aydinlatma,priz,priz3f', selected: (saved.catOrder || DEFAULT_CAT_ORDER)[0] !== 'priz' }, 'Önce aydınlatma, sonra priz (trifaze priz en sonda)'),
      h('option', { value: 'priz,aydinlatma,priz3f', selected: (saved.catOrder || [])[0] === 'priz' }, 'Önce priz, sonra aydınlatma (trifaze priz en sonda)'));
    const phaseSel = h('select', { name: 'phase' },
      h('option', { value: 'none', selected: !saved.phase || saved.phase === 'none' }, 'Dağıtma (yeni devreler L1 fazında kalır)'),
      h('option', { value: 'new', selected: saved.phase === 'new' }, 'Yalnız yeni devreleri en az yüklü faza dağıt'),
      h('option', { value: 'all', selected: saved.phase === 'all' }, 'Panodaki tüm tek fazlı devreleri yeniden dengele (Fazları dengele)'));
    // devre sınırları (kategori başına; boş = uygulanmaz)
    const lim = {};
    const limBody = h('tbody');
    for (const c of allCats) {
      const sv = saved.limits?.[c] || {};
      lim[c] = {
        maxCount: h('input', { type: 'number', name: `maxCount-${c}`, min: '1', step: '1', value: sv.maxCount ? String(sv.maxCount) : '', placeholder: 'girin / boş', style: 'width:110px' }),
        maxW: h('input', { type: 'number', name: `maxW-${c}`, min: '0', step: 'any', value: sv.maxW ? String(sv.maxW) : '', placeholder: 'girin / boş', style: 'width:110px' }),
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
          inp = h('input', { type: 'number', name: `power-${tv.key}`, step: 'any', min: '0', value: String(v), placeholder: 'W girin' });
          inp.dataset.src = attr !== '' ? 'öznitelik' : symPow[tv.key] != null ? 'hatırlanan' : DEFAULT_POWER[tv.pcat] != null ? 'proje kabulü' : '';
          inp.addEventListener('input', update);
          pw.set(tv.key, inp);
        }
        const src = inp.dataset.src;
        powGrid.append(h('label', { title: tv.key }, `${tv.label} × ${tv.n} (${catName(tv.pcat).toLowerCase()})${src ? ` — ${src}` : ''}`), inp);
      }
      for (const c of allCats) {
        const n = effIds().reduce((s, id) => { const e = doc.items.get(id).e; return s + (planCat(e) === c ? symbolCount(e) : 0); }, 0);
        lim[c].n.textContent = `(${n} sembol)`;
      }
      return types;
    }
    const preview = h('div', { class: 'result', style: 'max-height:240px;overflow:auto' });
    const okBtn = h('button', { class: 'btn primary', type: 'button', onclick: () => { const r = read(); if (r.err) { H.toast(r.err, true); return; } resolve(r.res); close(); } }, 'Oluştur');
    let types = new Map();

    function read() {
      const eff = effIds();
      if (!eff.length) return { err: 'Dağıtılacak sembol yok: seçimdeki tüm semboller atanmış (yeniden dağıtmak için seçeneği işaretleyin)' };
      if (!parseCircuitNo(noIn.value)) return { err: `Başlangıç devre numarası ${MAX_CIRCUIT_NO.toLocaleString('tr-TR')} değerini aşmayan bir sayıyla bitmelidir (ör. 5, L01)` };
      const cats = new Set(eff.map((id) => planCat(doc.items.get(id).e)));
      const limits = {};
      for (const c of allCats) {
        const mc = lim[c].maxCount.value.trim(), mw = lim[c].maxW.value.trim();
        if (mc !== '' && !(Number.isInteger(+mc) && +mc >= 1)) return { err: `${catName(c)}: en fazla sembol sayısı 1 veya daha büyük tam sayı olmalı` };
        if (mw !== '' && !(+mw > 0)) return { err: `${catName(c)}: en fazla güç pozitif olmalı` };
        if (cats.has(c) && mc === '' && mw === '') return { err: `${catName(c)} için en az bir devre sınırı (sembol sayısı veya güç) girin` };
        limits[c] = { maxCount: mc === '' ? null : +mc, maxW: mw === '' ? null : +mw };
      }
      const power = new Map();
      for (const key of types.keys()) {
        const v = pw.get(key).value.trim();
        if (v === '' || !(+v >= 0)) return { err: `Güç girin (W/adet, 0 olabilir): ${types.get(key).label}` };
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
        preview.replaceChildren(h('div', {}, `${items.length} sembol dağıtılacak. ${o.pano} panosunun yeri çizimde bulunamadı (PANO özniteliği ${o.pano} olan pano sembolü yok): `,
          '"Oluştur"dan sonra pano yerini çizimde gösterin; gruplama o noktadan başlar.'));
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
        return h('tr', {}, h('td', {}, `${o.pano}/${nos[i]}`), h('td', {}, catName(c.cat)), h('td', { class: 'n' }, String(c.n)), h('td', { class: 'n' }, H.fmt(c.W, 0)), h('td', { class: 'n' }, H.fmt(L, 1)),
          h('td', {}, c.over ? h('span', { class: 'bad' }, `tek sembol sınırı aşıyor (${[c.over.count && 'adet', c.over.W && 'güç'].filter(Boolean).join(', ')})`) : ''));
      });
      preview.replaceChildren(
        h('div', {}, `${plan.length} devre, ${items.reduce((s, i) => s + i.n, 0)} sembol — pano noktası (${H.fmt(start[0], 1)}; ${H.fmt(start[1], 1)})`),
        h('table', { class: 'count-table' }, h('thead', {}, h('tr', {}, ...['Devre', 'Tür', 'Sembol', 'Güç W', 'Güzergâh m', ''].map((tv) => h('th', {}, tv)))), h('tbody', {}, ...rows)));
    }

    pSel.onchange = () => { noIn.value = suggestStartNo(doc, pnOf(pSel.value), pSel.value); update(); };
    for (const el of [noIn, skipChk, orthoChk, orderSel, ...Object.values(lim).flatMap((l) => [l.maxCount, l.maxW])]) { el.addEventListener('input', update); el.addEventListener('change', update); }
    reChk.addEventListener('change', () => { types = renderPower(); update(); });
    types = renderPower();

    f.append(h('h2', {}, `Otomatik devre oluşturma — ${ids.length} sembol`),
      h('div', { class: 'row', style: 'gap:10px;flex-wrap:wrap;align-items:flex-end' },
        h('label', {}, 'Pano', pSel), h('label', {}, 'Başlangıç devre no', noIn),
        h('label', { class: 'chk', title: 'Kapalıysa cetvelde aynı numaralı satır bu devreyle güncellenir. Çizimde başka sembolü olan devre numaraları her durumda atlanır.' }, skipChk, 'Cetvelde dolu numaraları atla')),
      assignedN ? h('label', { class: 'chk' }, reChk, `Seçimde zaten bir devreye atanmış ${assignedN} sembolü de yeniden dağıt (işaretlenmezse bunlara dokunulmaz)`) : '',
      h('div', { class: 'section-title' }, 'Devre başına sınırlar — proje kabulü'),
      h('table', { class: 'count-table' }, h('thead', {}, h('tr', {}, h('th', {}, 'Kategori'), h('th', {}, 'En fazla sembol / devre'), h('th', {}, 'En fazla güç / devre [W]'))), limBody),
      h('p', { class: 'note' }, 'Sınırlar proje kabulüdür: şartnamenize, ilgili yönetmeliğe ve kesit / koruma hesabına göre siz girin; program bir yönetmelik sınırı varsaymaz. Boş bırakılan sınır uygulanmaz; her kategori için en az biri girilmelidir. Priz, aydınlatma ve trifaze priz sembolleri asla aynı devreye konmaz (trifaze priz devresi cetvele 3F olarak eklenir). Sıradaki en yakın sembol sınırı aşacaksa devre kapanır.'),
      h('div', { class: 'section-title' }, 'Sembol güçleri [W/adet]'),
      powGrid,
      h('p', { class: 'note' }, 'Güçler kullanıcı girdisidir: değerler DEVRE komutunun hatırladığı tablodan (voltcad.symPower) veya sembol özniteliğinden gelir, "proje kabulü" işaretli değer programın önerdiği kabuldür (tek fazlı priz 300 W) — şartnamenize göre değiştirin. Trifaze priz ve armatür gücü için öneri yoktur, girilmelidir. Girilen değerler sembol türü için hatırlanır.'),
      h('div', { class: 'section-title' }, 'Güzergâh, numaralama ve fazlar'),
      h('div', { class: 'row', style: 'gap:10px;flex-wrap:wrap' }, h('label', {}, 'Numaralama', orderSel), h('label', {}, 'Faz dağıtımı', phaseSel)),
      h('div', { class: 'row', style: 'gap:14px;flex-wrap:wrap' }, h('label', { class: 'chk', title: 'Döndürülmüş KKS (UCS) etkinse parçalar KKS eksenlerine paralel çizilir' }, orthoChk, `Dik açılı güzergâh (uzaklık |dx|+|dy|${ucsAngle(H.editor) ? `, KKS ${H.fmt((ucsAngle(H.editor) * 180) / Math.PI, 2)}° eksenlerinde` : ''})`), h('label', { class: 'chk' }, labelChk, 'Güzergâha devre etiketi yaz')),
      h('div', { class: 'section-title' }, 'Önizleme'),
      preview,
      h('p', { class: 'note' }, 'Gruplama: her devre panodan başlar, güzergâh uzaklığına göre en yakın komşu zinciriyle sınır dolana kadar sürer (deterministik; eşitlikte x, y sırası). Güzergâh ve etiket DEVRE komutuyla aynı biçimde E-LINYE katmanına çizilir; tüm işlem tek adımda geri alınır. Sonra TESISATDENETIM ile In ≤ Iz′, %e ve Zs denetimini yapın.'),
      h('div', { class: 'actions' }, h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, 'İptal'), okBtn));
    update();
  });
}

function resultDialog(H, { res, plan, out, pn, toM, skipped, kindFixes = [] }) {
  const { h } = H;
  const routes = new Map(out.routes.map((r) => [r.no, r]));
  return sized(H, 'min(760px, 97vw)', (f, resolve, close) => {
    const rows = plan.map((c) => {
      const row = pn?.circuits.find((r) => String(r.no) === String(c.no));
      const L = routes.get(c.no)?.length || 0;
      return h('tr', {}, h('td', {}, `${res.pano}/${c.no}`), h('td', {}, catName(c.cat)), h('td', { class: 'n' }, String(c.n)), h('td', { class: 'n' }, H.fmt(c.W, 0)),
        h('td', { class: 'n' }, L ? H.fmt(L * toM, 1) : '—'), h('td', {}, row?.phase || ''), h('td', {}, row?.cable || ''),
        h('td', {}, c.over ? h('span', { style: 'color:var(--danger)' }, 'tek sembol sınırı aşıyor') : ''));
    });
    const notes = [];
    if (skipped) notes.push(`Zaten atanmış ${skipped} sembole dokunulmadı.`);
    if (out.redrawn.length) notes.push(`Sembolü azalan devrelerin güzergâhı yeniden çizildi: ${out.redrawn.join(', ')}.`);
    if (out.emptied.length) notes.push(`Tüm sembolleri taşınan devreler cetvelde duruyor (güç değerleri eski): ${out.emptied.join(', ')} — pano cetvelinden silin veya düzenleyin.`);
    if (plan.some((c) => c.over)) notes.push('Tek başına sınırı aşan sembol (ör. dizi ekleme) kendi devresine konuldu.');
    if (kindFixes.length) notes.push(`Dolu numarası kullanılan cetvel satırlarının faz türü devreye uyduruldu: ${kindFixes.map((k) => `${k.no} (${k.from} → ${k.to})`).join(', ')} — kesit ve korumayı cetvelde gözden geçirin.`);
    f.append(h('h2', {}, `AUTODEVRE — ${res.pano}: ${plan.length} devre oluşturuldu`),
      h('table', { class: 'count-table' }, h('thead', {}, h('tr', {}, ...['Devre', 'Tür', 'Sembol', 'Güç W', 'Güzergâh m', 'Faz', 'Kablo', ''].map((tv) => h('th', {}, tv)))), h('tbody', {}, ...rows)),
      ...notes.map((tv) => h('p', { class: 'muted', style: 'margin:0' }, tv)),
      h('p', { class: 'note' }, `Devreler ${res.pano} cetveline aktarıldı (P = ΣGUC; L = güzergâh × (1 + güzergâh payı) + düşey pay). Kesit ve koruma için cetveli açın; uygunluk için TESISATDENETIM. Geri al (U) tüm işlemi — semboller, güzergâhlar ve cetvel — tek adımda geri alır.`),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); setTimeout(() => guard(auditDialog, 'TESISATDENETIM'), 0); } }, 'Tesisat denetimi'),
        h('button', { class: 'btn primary', type: 'button', autofocus: true, onclick: () => { resolve(null); close(); } }, 'Tamam')));
  });
}

// ---------------- TESISATDENETIM ----------------
/** Panoların cetvellerini çizimden günceller (syncPanel) — tek geri alma adımı */
function syncFromDrawing(H, names) {
  const doc = H.doc, toM = unitToMeter(doc.units);
  const r = commitWithPanels(H, doc, `Cetvel çizimden güncellendi: ${names.join(', ')}`, [], names, (pns) => pns.map((p) => ({ name: p.name, ...syncPanel(p, doc, toM, syncOpt(p)) })));
  const msg = r.map((x) => `${x.name}: ${x.added.length ? `eklenen ${x.added.join(', ')}` : ''}${x.added.length && x.changes.length ? '; ' : ''}${x.changes.join('; ')}`).filter((tv) => !/: $/.test(tv));
  H.toast(msg.length ? msg.join(' — ') : 'Cetvel zaten güncel');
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
  H.toast(`${live.length} nesne seçildi — ${what}. Listeye dönmek için TESISATDENETIM`);
}

async function auditDialog() {
  const H = getHost(), { h } = H;
  const doc = H.doc;
  const A = auditInstallation(doc, H.project(), { unitM: H.unitMm() / 1000 });
  return sized(H, 'min(900px, 97vw)', (f, resolve, close) => {
    const pick = (ids, what) => h('button', { class: 'btn small', type: 'button', disabled: !ids.length, title: ids.length ? 'İlgili nesneleri seç ve göster' : 'Çizimde ilgili nesne yok', onclick: () => { resolve(null); close(); selectIds(H, ids, what); } }, ids.length ? `Seç (${ids.length})` : 'çizimde yok');
    const row = (text, ids, what, extra = null) => h('tr', {}, h('td', { style: 'white-space:normal;color:var(--fg);font-family:inherit' }, text, extra), h('td', { style: 'width:1%;white-space:nowrap' }, pick(ids, what)));
    const section = (title, n, rows, okText) => [
      h('div', { class: 'section-title', style: 'display:flex;gap:8px' }, h('span', {}, title), h('span', { style: `color:${n ? 'var(--danger)' : 'var(--ok)'}` }, n ? `${n}` : '✓')),
      n ? h('table', { class: 'count-table' }, h('tbody', {}, ...rows)) : h('div', { class: 'muted', style: 'font-size:12px' }, okText),
    ];
    const un = A.unassigned;
    const sections = [
      ...section('Devreye atanmamış yük sembolleri', un.ids.length ? 1 : 0,
        [row(`${un.ids.length} priz / armatür sembolü${un.count !== un.ids.length ? ` (dizilerle ${un.count} adet)` : ''} bir devreye atanmamış (PANO veya DEVRE özniteliği boş)`, un.ids, 'atanmamış semboller')],
        'Tüm priz ve armatür sembolleri bir devreye atanmış.'),
      ...section('Projede olmayan PANO adları', A.unknownPanels.length,
        A.unknownPanels.map((u) => row(`"${u.pano}" — ${u.loads ? `${u.loads} yük sembolü${u.devre.length ? ` (devre ${u.devre.join(', ')})` : ''}` : ''}${u.loads && u.panels ? ', ' : ''}${u.panels ? `${u.panels} pano sembolü` : ''}; pano cetvelinde bu adda pano yok`, u.ids, `${u.pano} panosuna bağlı semboller`)),
        'Çizimdeki tüm PANO adları projede tanımlı.'),
      ...section('Güzergâhı olmayan devreler', A.noRoute.length,
        A.noRoute.map((c) => row(`${c.key} — ${c.n} sembol; E-LINYE güzergâhı yok (cetvelde L çizimden alınamaz)`, c.ids, `${c.key} sembolleri`)),
        'Tüm devrelerin linye güzergâhı var.'),
      ...section('Sembolü olmayan güzergâh / etiketler', A.orphanRoutes.length,
        A.orphanRoutes.map((o) => row(`${o.key} — ${o.routes} güzergâh, ${o.labels} etiket; çizimde bu devreye atanmış sembol yok`, o.ids, `${o.key} güzergâhı`)),
        'Sahipsiz güzergâh yok.'),
      ...section('Cetvele aktarılmamış / cetveli güncel olmayan devreler', A.unsynced.length,
        [...A.unsynced.map((u) => row(`${u.key} — ${u.missing ? `cetvelde satırı yok (çizimde P = ${H.fmt(u.diffs[0].drawing, 3)} kW)` : `cetvel güncel değil: ${u.diffs.map((d) => (d.field === 'P' ? `P cetvelde ${H.fmt(d.panel, 3)} kW, çizimde ${H.fmt(d.drawing, 3)} kW` : `L cetvelde ${H.fmt(d.panel, 1)} m, çizimde ${H.fmt(d.drawing, 1)} m`)).join('; ')}`}`, u.ids, `${u.key} nesneleri`)),
          ...(A.unsynced.length ? [h('tr', {}, h('td', { colspan: '2', style: 'font-family:inherit' }, h('button', { class: 'btn small', type: 'button', title: 'İlgili panolarda pano cetvelindeki "Çizimden güncelle" ile aynı aktarım (P = ΣGUC, L = güzergâh); geri alınabilir', onclick: () => { resolve(null); close(); syncFromDrawing(H, [...new Set(A.unsynced.map((u) => u.pano))]); setTimeout(() => guard(auditDialog, 'TESISATDENETIM'), 0); } }, 'Cetvelleri çizimden güncelle')))] : [])],
        'Çizimdeki tüm devreler cetvelde ve cetvel P / L değerleri çizimle aynı.'),
      ...section('Cetvelde sembolü kalmamış devreler', A.staleRows.length,
        A.staleRows.map((s) => row(`${s.pano}/${s.no} ${s.desc} — çizimden aktarılmış (P = ${H.fmt(s.P, 3)} kW) ancak çizimde sembolü yok`, [], '')),
        'Çizimden aktarılmış tüm cetvel satırlarının sembolü var.'),
      ...section('Cetvelde uygunsuz devreler', A.badRows.length + (A.error ? 1 : 0),
        [...(A.error ? [h('tr', {}, h('td', { colspan: '2', style: 'color:var(--danger);font-family:inherit' }, `Proje hesaplanamadı: ${A.error}`))] : []),
          ...A.badRows.map((b) => row(`${b.virtual ? `${b.pano} → ${b.no.slice(1)} besleme` : `${b.pano}/${b.no}`} ${b.desc}: `, b.ids, b.virtual ? `${b.no.slice(1)} panosu` : `${b.pano}/${b.no} nesneleri`,
            h('span', { style: 'color:var(--danger)' }, b.issues.map((i) => i.text).join('; '))))],
        'Tüm cetvel satırlarında Ib ≤ In ≤ Iz′, %e sınırı ve (Ze girilmişse) otomatik kesme koşulu sağlanıyor.'),
    ];
    f.append(h('h2', {}, `Tesisat denetimi — ${A.total ? `${A.total} bulgu` : 'sorun bulunmadı'}`),
      h('div', { style: 'max-height:62vh;overflow:auto' }, ...sections),
      h('p', { class: 'note' }, 'Cetvel denetimi pano cetveliyle aynı hesaplardır (computeProject) ve cetveldeki değerlerle yapılır — cetvel çizimle güncel değilse önce güncelleyin. Ölçütler: Ib ≤ In ≤ Iz′ (IEC 60364-4-43, 433.1); Iz′ = Iz · kθ · kg (Iz: IEC 60364-5-52 Tablo B.52.2–B.52.5, yüklü iletken 1F: 2, 3F: 3; kθ: Tablo B.52.14; kg: Tablo B.52.17); %e ≤ pano %e sınırı; Σ%e ≤ proje Σ sınırı (girilmişse); otomatik kesme Zs·Ia ≤ U0 (IEC 60364-4-41, 411.4.4; Ia: IEC 60898-1 ani açma üst sınırı B 5·In, C 10·In, D 20·In; Ze girilmiş veya türetilmişse). %e sınırları, Ze ve döşeme koşulları panoda girilen proje değerleridir.'),
      h('div', { class: 'actions', style: 'flex-wrap:wrap' },
        un.ids.length ? h('button', { class: 'btn', type: 'button', title: 'Atanmamış sembolleri seçip AUTODEVRE ile devrelere ayır', onclick: () => { resolve(null); close(); const { editor } = H; editor.sel.clear(); for (const id of un.ids) editor.sel.add(id); editor.selectionChanged(); setTimeout(() => guard(autoCircuit, 'AUTODEVRE'), 0); } }, 'Atanmamışları AUTODEVRE ile dağıt') : '',
        h('span', { style: 'flex:1' }),
        h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); setTimeout(() => guard(auditDialog, 'TESISATDENETIM'), 0); } }, 'Yenile'),
        h('button', { class: 'btn primary', type: 'button', autofocus: true, onclick: () => { resolve(null); close(); } }, 'Kapat')));
  });
}
