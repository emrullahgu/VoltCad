// Render malzeme ve ışık rengi kütüphanesi (vcmat/1). Saf mantık: src/render/materials.js; yerleşik kütüphane:
// data/render/materials.json. Belge: docs/features/materials.md
//   MALZEME, RMAT, RMALZEME, RENDERMALZEME, MATERIALS      malzeme kütüphanesi ve atama diyaloğu
// Atamalar render sahnesinin (src/ext/renderscene.js) materials alanında, .vcad docExt.renderscene ile saklanır.
// Her değişiklik tek geri alma adımıdır. Ağ erişimi yoktur; doku ve kütüphane dosyaları yalnız yerel dosyadan gelir.
// Render görselleştirmedir: ρ değerleri yaklaşıktır; fotometrik hesabın ρ'su ODA tanımından gelir.
import { registerCommand, registerAction, registerMenuItem, registerLayerRename, getHost } from '../ext-api.js';
import {
  normalizeState, serializeState, emptyState, hasState, getMaterial, allMaterials, materialFor, usageSummary, reflectanceWarnings,
  danglingRefs, assignObjects, assignBlock, setLayerRule, removeLayerRule, moveLayerRule, setDefault, upsertMaterial, removeMaterial,
  renameLayer, exportLibrary, importLibrary, reflectanceOf, checkReflectance, builtinLibrary, cctToRgb, applyCctToLight,
  linearToHex, materialFromEdit, fitsScene, serializedChars, SCENE_CHARS, ROLES, ROLE_LABELS, CATEGORIES, CATEGORY_LABELS, CCT_RANGE, LIMITS,
} from '../render/materials.js';
import { sceneOf } from './renderscene.js';
import { useMaterials } from './layeropts.js'; // -LAYER Malzeme
import { t, numIn } from '../i18n.js';

const H_ = () => getHost();
const mdoc = (H = H_()) => H?.modelDoc || H?.doc || null;

// ---------------- durum ----------------
const cache = new WeakMap(); // sahne → {raw, state}
/** Belgenin malzeme durumu (normalleştirilmiş; render sahnesinin materials alanından, ham nesne değişmedikçe önbellekten) */
export function materialsStateOf(doc) {
  if (!doc) return emptyState();
  const S = sceneOf(doc);
  const c = cache.get(S);
  if (c && c.raw === S.materials) return c.state;
  const { state } = normalizeState(S.materials);
  cache.set(S, { raw: S.materials, state });
  return state;
}
/** Yükleme / doğrulama sorunları (diyalog için) */
export function materialsIssues(doc) { return doc ? normalizeState(sceneOf(doc).materials).errors : []; }
/**
 * Nesnenin render malzemesi (diğer render birimleri için: gerçekçi raster, glTF / Blender paketi).
 * ctx: blok içindeki nesne için {block, insertUid, insertLayer}. Dönüş {id, source, material}.
 */
export function materialForEntity(doc, ent, ctx = {}) { return materialFor(ent, materialsStateOf(doc), ctx); }

useMaterials({ commitMaterials, materialsStateOf, allMaterials, setLayerRule, removeLayerRule });

/**
 * Durumu değiştirir ve tek geri alma adımı olarak işler. Dönüş: true (işlendi), false (değişiklik yok; mutate(state) false
 * dönerse de), null (reddedildi: sonuç render sahnesinin materials alanına sığmaz — kaydedilirse alan boşalırdı).
 */
export function commitMaterials(doc, label, mutate) {
  const H = H_();
  const S = sceneOf(doc);
  const before = S.materials;
  const st = normalizeState(before).state;
  if (mutate(st) === false) return false;
  const after = serializeState(st);
  if (JSON.stringify(after) === JSON.stringify(before ?? {})) return false;
  if (!fitsScene(after)) {
    H?.toast?.(t('Malzeme verisi çok büyük ({n} / {max} karakter); değişiklik uygulanmadı. Kullanılmayan nesne atamalarını kaldırın ya da nesne yerine katman / blok kuralı kullanın.', { n: serializedChars(after), max: SCENE_CHARS }), true);
    return null;
  }
  S.materials = after;
  const ed = H?.editor;
  const target = ed?.doc && typeof ed.doc.commit === 'function' ? ed.doc : (typeof doc.commit === 'function' ? doc : null);
  if (target) target.commit(label, [], { undo: () => { S.materials = before; }, redo: () => { S.materials = after; } });
  doc.dirty = true;
  H?.renderer?.request?.();
  return true;
}

// Katman yeniden adlandırılınca birebir desenli kurallar güncellenir
registerLayerRename((doc, oldName, newName) => {
  try {
    const d = doc || mdoc();
    if (!d || !hasState(materialsStateOf(d))) return;
    const S = sceneOf(d);
    const st = normalizeState(S.materials).state;
    if (renameLayer(st, oldName, newName)) {
      const ser = serializeState(st);
      if (fitsScene(ser)) { S.materials = ser; d.dirty = true; } else console.warn('MALZEME katman adı güncellenemedi: malzeme verisi sınırı aşıyor');
    }
  } catch (err) { console.warn('MALZEME katman adı güncellenemedi', err); }
});

// ---------------- seçim yardımcıları ----------------
function selectedEnts(H = H_()) {
  const ed = H?.editor;
  const d = ed?.doc;
  if (!ed?.sel || !d?.items) return [];
  return [...ed.sel].map((id) => d.items.get(id)?.e).filter(Boolean);
}
function modelEnts(doc) {
  if (!doc?.items) return [];
  const ids = Array.isArray(doc.order) ? doc.order : [...doc.items.keys()];
  return ids.map((id) => doc.items.get(id)?.e).filter(Boolean);
}

const SOURCE_LABELS = { object: () => t('nesne ataması'), block: () => t('blok ataması'), layer: () => t('katman kuralı'), default: () => t('proje varsayılanı'), fallback: () => t('yerleşik varsayılan') };
const matLabel = (m) => (m ? (m.builtin ? t(m.name) : m.name) || m.id : '?');
const f2 = (v) => (v != null && v !== '' && Number.isFinite(+v) ? (+v).toFixed(2) : '—');

// ---------------- diyalog ----------------
export async function materialsDialog() {
  const H = H_();
  const doc = mdoc(H);
  if (!H || !doc) return;
  const { h } = H;
  await H.openDlg((f, resolve, close) => {
    let curId = null;
    const st = () => materialsStateOf(doc);
    const list = h('select', { size: '14', style: 'min-width:280px;width:100%', title: t('Malzeme') });
    const filt = h('input', { type: 'search', placeholder: t('Ara…') });
    const swatch = h('div', { style: 'width:48px;height:48px;border:1px solid #888;border-radius:4px;flex:none' });
    const info = h('div', { class: 'muted' });
    const warnBox = h('div', {});
    const selInfo = h('p', { class: 'muted' });
    const usage = h('div', { class: 'muted' });
    const rulesBox = h('div', {});
    const patIn = h('input', { type: 'text', maxlength: String(LIMITS.pattern), placeholder: t('Katman deseni (ör. E-KABLO*)') });
    const roleSel = h('select', {}, h('option', { value: '' }, t('(rol yok)')), ...ROLES.map((r) => h('option', { value: r }, t(ROLE_LABELS[r]))));
    // düzenleme alanları
    const eName = h('input', { type: 'text', maxlength: String(LIMITS.name) });
    const eHex = h('input', { type: 'color' });
    const eRho = h('input', { type: 'number', min: '0', max: '1', step: '0.01' });
    const eMet = h('input', { type: 'number', min: '0', max: '1', step: '0.05' });
    const eRough = h('input', { type: 'number', min: '0', max: '1', step: '0.05' });
    const eTr = h('input', { type: 'number', min: '0', max: '1', step: '0.05' });
    const eIor = h('input', { type: 'number', min: '1', max: '3', step: '0.01' });
    const eCct = h('input', { type: 'number', min: String(CCT_RANGE[0]), max: String(CCT_RANGE[1]), step: '100', placeholder: t('(ışımaz)') });
    const eRole = h('select', {}, h('option', { value: '' }, t('(rol yok)')), ...ROLES.map((r) => h('option', { value: r }, t(ROLE_LABELS[r]))));
    const eMsg = h('div', { class: 'muted' });
    // ışık rengi
    const L = builtinLibrary().lights;
    const lightSel = h('select', {}, ...L.map((x) => h('option', { value: String(x.cct) }, `${t(x.name)} — ${x.cct} K`)), h('option', { value: '' }, t('Özel sıcaklık…')));
    const cctIn = h('input', { type: 'number', min: String(CCT_RANGE[0]), max: String(CCT_RANGE[1]), step: '50', value: String(L[0]?.cct || 4000) });
    const lSwatch = h('span', { style: 'display:inline-block;width:28px;height:18px;border:1px solid #888;vertical-align:middle' });
    const lInfo = h('span', { class: 'muted' });

    const cur = () => (curId ? getMaterial(st(), curId) : null);
    const fillList = () => {
      const q = String(filt.value || '').trim().toLocaleLowerCase('tr');
      const mats = allMaterials(st()).filter((m) => !q || matLabel(m).toLocaleLowerCase('tr').includes(q) || m.id.includes(q));
      const groups = [];
      for (const c of CATEGORIES) {
        const ms = mats.filter((m) => m.category === c);
        if (ms.length) groups.push(h('optgroup', { label: t(CATEGORY_LABELS[c]) }, ...ms.map((m) => h('option', { value: m.id }, `${matLabel(m)}${m.builtin ? '' : ' ★'}`))));
      }
      list.replaceChildren(...groups);
      if (curId && mats.some((m) => m.id === curId)) list.value = curId;
      else { curId = mats[0]?.id || null; list.value = curId || ''; }
      fillCur();
    };
    const fillCur = () => {
      const m = cur();
      if (!m) { info.textContent = ''; swatch.style.background = 'transparent'; return; }
      const r = reflectanceOf(m);
      swatch.style.background = linearToHex(m.baseColor);
      const lines = [
        `${matLabel(m)} — ${m.builtin ? t('yerleşik') : t('proje')} (${m.id})`,
        t('ρ (difüz) = {rho} · metal = {m} · pürüzlülük = {r}', { rho: f2(r.rho), m: f2(m.metallic), r: f2(m.roughness) }),
      ];
      if (m.transmission > 0) lines.push(t('Geçirgenlik = {tr} · kırılma indisi = {ior}', { tr: f2(m.transmission), ior: f2(m.ior) }));
      if (!r.lambertian) lines.push(t('Yansıması ağırlıkla aynasal ya da geçirgen: radyozitenin Lambert ρ değeriyle temsili zayıftır.'));
      if (m.emissiveStrength > 0 && m.emissive.some((v) => v > 0)) lines.push(m.emissiveCct ? t('Işıyan yüzey: {cct} K', { cct: m.emissiveCct }) : t('Işıyan yüzey'));
      if (m.role) {
        const w = checkReflectance(m.role, r.rho);
        lines.push(w ? w.msg : t('{role}: EN 12464-1 yararlı aralığında', { role: t(ROLE_LABELS[m.role]) }));
      }
      if (m.maps) lines.push(t('Dokular (kullanıcı dosyaları): {list}', { list: Object.entries(m.maps).map(([k, x]) => `${k}=${x.name}`).join(', ') }));
      info.replaceChildren(...lines.map((s) => h('div', {}, s)));
      // düzenleme alanlarını doldur
      eName.value = m.builtin ? t('{name} (kopya)', { name: matLabel(m) }) : m.name;
      eHex.value = linearToHex(m.baseColor);
      eRho.value = f2(r.rho); eMet.value = f2(m.metallic); eRough.value = f2(m.roughness); eTr.value = f2(m.transmission); eIor.value = f2(m.ior);
      eCct.value = m.emissiveCct ? String(m.emissiveCct) : ''; eRole.value = m.role || '';
      delBtn.disabled = !!m.builtin;
      saveBtn.textContent = m.builtin ? t('Kopyasını projeye kaydet') : t('Proje malzemesini güncelle');
    };
    const fillSel = () => {
      const ents = selectedEnts(H);
      if (!ents.length) { selInfo.textContent = t('Seçim yok — atama düğmeleri seçili nesnelere uygulanır.'); }
      else {
        const r = materialFor(ents[0], st());
        selInfo.textContent = t('Seçim: {n} nesne. İlk nesne: {mat} ({src}).', { n: ents.length, mat: matLabel(r.material), src: SOURCE_LABELS[r.source]() });
        if (!patIn.value) patIn.value = ents[0].layer || '0';
      }
      if (!patIn.value) patIn.value = H.editor?.currentLayer || '0';
    };
    const fillRules = () => {
      const S = st();
      const rows = S.assign.layers.map((r, i) => h('div', { class: 'row', style: 'align-items:center;gap:4px' },
        h('code', { style: 'min-width:120px' }, r.pattern), h('span', {}, `→ ${matLabel(getMaterial(S, r.mat)) || r.mat}${r.role ? ` [${t(ROLE_LABELS[r.role])}]` : ''}`),
        h('button', { class: 'btn', type: 'button', title: t('Yukarı'), onclick: () => edit(t('Malzeme kuralı taşı'), (s) => moveLayerRule(s, i, -1)) }, '↑'),
        h('button', { class: 'btn', type: 'button', title: t('Aşağı'), onclick: () => edit(t('Malzeme kuralı taşı'), (s) => moveLayerRule(s, i, 1)) }, '↓'),
        h('button', { class: 'btn', type: 'button', title: t('Kuralı sil'), onclick: () => edit(t('Malzeme kuralı sil'), (s) => removeLayerRule(s, i)) }, '✕')));
      const nObj = Object.keys(S.assign.objects).length, nBlk = Object.keys(S.assign.blocks).length;
      rulesBox.replaceChildren(
        h('div', { class: 'muted' }, t('Öncelik: nesne > blok > katman deseni (yukarıdan aşağı ilk eşleşen) > proje varsayılanı > yerleşik varsayılan.')),
        ...(rows.length ? rows : [h('div', { class: 'muted' }, t('(katman kuralı yok)'))]),
        h('div', { class: 'muted' }, t('Nesne ataması: {o} · blok ataması: {b} · proje varsayılanı: {d}', { o: nObj, b: nBlk, d: S.assign.default ? matLabel(getMaterial(S, S.assign.default)) || S.assign.default : t('(yok)') })));
      const sum = usageSummary(modelEnts(doc), S).slice(0, 6);
      usage.textContent = sum.length ? t('Çizimde en çok kullanılan: {list}', { list: sum.map((r) => `${matLabel(getMaterial(S, r.id)) || r.id} (${r.count})`).join(', ') }) : '';
    };
    const fillWarn = () => {
      const S = st();
      const ws = reflectanceWarnings(S).map((w) => `⚠ ${w.pattern ? `${w.pattern}: ` : ''}${w.msg}`);
      for (const d of danglingRefs(S)) ws.push(`⚠ ${t('Tanımsız malzeme: {id}', { id: d.id })} (${d.path})`);
      const li = materialsIssues(doc);
      if (li.length) ws.push(t('Kayıtta düzeltilen sorun sayısı: {n}', { n: li.length }));
      warnBox.replaceChildren(...ws.slice(0, 12).map((s) => h('div', {}, s)));
    };
    const fillLight = () => {
      if (lightSel.value) cctIn.value = lightSel.value;
      cctIn.disabled = !!lightSel.value;
      const T = +cctIn.value;
      if (!(T >= CCT_RANGE[0] && T <= CCT_RANGE[1])) { lInfo.textContent = t('Sıcaklık {min}–{max} K olmalı', { min: CCT_RANGE[0], max: CCT_RANGE[1] }); return; }
      const c = cctToRgb(T);
      lSwatch.style.background = linearToHex(c.color);
      lInfo.textContent = t('x = {x}, y = {y} (Planck eğrisi)', { x: numIn(t, c.xy[0], 4), y: numIn(t, c.xy[1], 4) });
    };
    const refresh = () => { fillList(); fillSel(); fillRules(); fillWarn(); };
    const edit = (label, fn) => { const r = commitMaterials(doc, label, fn); if (r) refresh(); else if (r === false) H.toast?.(t('Değişiklik yok')); return r; };

    const assignSel = (remove = false) => {
      const ents = selectedEnts(H);
      const uids = ents.map((e) => e.uid).filter(Boolean);
      if (!uids.length) { H.toast?.(t('Önce kalıcı kimliği olan nesneleri seçin'), true); return; }
      if (!remove && !curId) return;
      edit(remove ? t('Malzeme atamasını kaldır') : t('Malzeme ata'), (s) => assignObjects(s, uids, remove ? null : curId) > 0);
    };
    const assignBlocks = () => {
      const names = [...new Set(selectedEnts(H).filter((e) => e.type === 'INSERT' && e.name).map((e) => e.name))];
      if (!names.length) { H.toast?.(t('Seçimde blok eklemesi yok'), true); return; }
      if (!curId) return;
      edit(t('Bloğa malzeme ata'), (s) => names.map((n) => assignBlock(s, n, curId)).some(Boolean));
    };
    const addRule = () => {
      if (!curId) return;
      const p = String(patIn.value || '').trim();
      if (!p) { H.toast?.(t('Katman deseni gerekli'), true); return; }
      edit(t('Malzeme katman kuralı'), (s) => setLayerRule(s, p, curId, roleSel.value || null) >= 0);
    };
    const readEdit = () => {
      const num = (i) => (i.value !== '' && Number.isFinite(+i.value) ? +i.value : undefined);
      return materialFromEdit(cur(), {
        name: eName.value, hex: eHex.value, rho: num(eRho), metallic: num(eMet), roughness: num(eRough), transmission: num(eTr), ior: num(eIor),
        cct: num(eCct), role: eRole.value || null,
      }, st());
    };
    const saveMat = () => {
      const raw = readEdit();
      let res = null;
      const changed = commitMaterials(doc, t('Malzeme kaydet'), (s) => { res = upsertMaterial(s, raw); return res.ok; });
      eMsg.replaceChildren(...(res?.errors || []).map((e) => h('div', {}, `${e.path}: ${e.msg}`)));
      if (res?.ok && changed !== null) { curId = res.mat.id; refresh(); if (changed === false) H.toast?.(t('Değişiklik yok')); }
    };
    const delMat = () => {
      const m = cur();
      if (!m || m.builtin) return;
      let left = 0;
      if (commitMaterials(doc, t('Malzeme sil'), (s) => { left = removeMaterial(s, m.id); return left >= 0; })) {
        if (left > 0) H.toast?.(t('Silinen malzemeye {n} atama başvuruyor; bu nesneler bir alt düzeyden malzeme alır.', { n: left }));
        curId = null; refresh();
      }
    };
    const importMat = async () => {
      const file = await pickJson();
      if (!file) return;
      const r = importLibrary(file.text);
      if (!r.materials.length) { H.toast?.(r.errors[0]?.msg || t('İçe aktarılacak malzeme yok'), true); return; }
      let n = 0;
      edit(t('Malzeme kütüphanesi içe aktar'), (s) => { for (const m of r.materials) if (upsertMaterial(s, m).ok) n++; return n > 0; });
      H.toast?.(t('{n} malzeme içe aktarıldı{e}', { n, e: r.errors.length ? t(', {k} uyarı', { k: r.errors.length }) : '' }), r.errors.length > 0);
    };
    const exportMat = () => {
      const mats = Object.values(st().library);
      if (!mats.length) { H.toast?.(t('Projede kullanıcı malzemesi yok'), true); return; }
      H.saveBlob?.('voltcad-malzemeler.vcmat.json', JSON.stringify(exportLibrary(mats), null, 1), 'application/json', [{ name: t('VoltCAD malzeme kütüphanesi (JSON)'), extensions: ['json'] }]);
    };
    const applyLights = () => {
      const T = +cctIn.value;
      if (!(T >= CCT_RANGE[0] && T <= CCT_RANGE[1])) { H.toast?.(t('Sıcaklık {min}–{max} K olmalı', { min: CCT_RANGE[0], max: CCT_RANGE[1] }), true); return; }
      const S = sceneOf(doc);
      if (!S.lights.length) { H.toast?.(t('Render sahnesinde ışık yok'), true); return; }
      // şiddet de değişir (Y(renk)·şiddet sabit; bkz. applyCctToLight): geri alma rengi, cct'yi ve şiddeti birlikte geri yükler
      const snap = () => S.lights.map((l) => ({ color: l.color, cct: l.cct, intensity: l.intensity }));
      const before = snap();
      for (const l of S.lights) applyCctToLight(l, T);
      const after = snap();
      const put = (arr) => S.lights.forEach((l, i) => { if (!arr[i]) return; l.color = arr[i].color; l.intensity = arr[i].intensity; if (arr[i].cct == null) delete l.cct; else l.cct = arr[i].cct; });
      const ed = H.editor;
      (ed?.doc?.commit ? ed.doc : doc).commit?.(t('Render ışık rengi'), [], { undo: () => put(before), redo: () => put(after) });
      doc.dirty = true;
      H.toast?.(t('{n} render ışığına {cct} K uygulandı', { n: S.lights.length, cct: Math.round(T) }));
    };

    const delBtn = h('button', { class: 'btn', type: 'button', onclick: delMat }, t('Proje malzemesini sil'));
    const saveBtn = h('button', { class: 'btn', type: 'button', onclick: saveMat }, t('Kaydet'));
    list.addEventListener('change', () => { curId = list.value || null; fillCur(); });
    filt.addEventListener('input', fillList);
    lightSel.addEventListener('change', fillLight);
    cctIn.addEventListener('input', fillLight);
    const btn = (label, fn, title = '') => h('button', { class: 'btn', type: 'button', title, onclick: fn }, label);

    f.append(
      h('h2', {}, t('Render malzemeleri (MALZEME)')),
      h('p', { class: 'muted' }, t('Görselleştirme — ρ değerleri yaklaşıktır, ölçülmüş değildir. Fotometrik hesap (radyozite, oda) ρ değerini ODA tanımından alır.')),
      h('div', { class: 'row', style: 'align-items:flex-start;gap:12px' },
        h('div', { style: 'flex:1;min-width:260px' }, filt, list),
        h('div', { style: 'flex:1;min-width:260px' },
          h('div', { class: 'row', style: 'gap:8px;align-items:flex-start' }, swatch, info),
          warnBox,
          h('h3', {}, t('Atama')),
          selInfo,
          h('div', { class: 'row' }, btn(t('Seçili nesnelere ata'), () => assignSel(false)), btn(t('Seçili nesnelerden kaldır'), () => assignSel(true)), btn(t('Seçili blokların tanımına ata'), assignBlocks)),
          h('div', { class: 'row' }, patIn, roleSel, btn(t('Katman kuralı ekle / güncelle'), addRule)),
          h('div', { class: 'row' }, btn(t('Proje varsayılanı yap'), () => edit(t('Varsayılan malzeme'), (s) => setDefault(s, curId))), btn(t('Varsayılanı kaldır'), () => edit(t('Varsayılan malzeme'), (s) => setDefault(s, null)))))),
      rulesBox,
      usage,
      h('details', {},
        h('summary', {}, t('Malzeme düzenle / kopyala')),
        h('div', { class: 'row' }, h('label', {}, t('Ad'), eName), h('label', {}, t('Renk tonu'), eHex), h('label', {}, t('ρ (difüz)'), eRho)),
        h('div', { class: 'row' }, h('label', {}, t('Metal'), eMet), h('label', {}, t('Pürüzlülük'), eRough), h('label', {}, t('Geçirgenlik'), eTr), h('label', {}, t('Kırılma indisi'), eIor)),
        h('div', { class: 'row' }, h('label', {}, t('Işıyan yüzey sıcaklığı (K)'), eCct), h('label', {}, t('Yüzey rolü'), eRole)),
        h('p', { class: 'muted' }, t('Difüz malzemede renk tonu ve ρ birlikte rengi belirler (Y = ρ). Metal malzemede renk F0 yansıma rengidir; ρ yok sayılır. Doku dosyaları dağıtılmaz; kütüphane JSON dosyasında doku adı verilebilir.')),
        eMsg,
        h('div', { class: 'row' }, saveBtn, delBtn, btn(t('Kütüphane içe aktar (JSON)…'), importMat), btn(t('Proje malzemelerini dışa aktar…'), exportMat))),
      h('details', {},
        h('summary', {}, t('Işık renkleri (renk sıcaklığı)')),
        h('div', { class: 'row', style: 'align-items:center' }, lightSel, cctIn, lSwatch, lInfo),
        h('p', { class: 'muted' }, t('Renk Planck eğrisinden hesaplanır (en büyük kanal 1). Gerçek lambaların renk sapması (Duv) ve renksel geriverim hesaba katılmaz.')),
        h('p', { class: 'muted' }, t('Uygulanınca ışık şiddeti, renk × şiddet çarpımının parlaklığı (Y) değişmeyecek biçimde düzeltilir.')),
        h('div', { class: 'row' }, btn(t('Tüm render ışıklarına uygula'), applyLights))),
      h('div', { class: 'actions' }, h('button', { class: 'btn primary', type: 'button', onclick: () => { resolve(true); close(); } }, t('Kapat'))));
    refresh();
    fillLight();
  });
}

function pickJson() {
  return new Promise((res) => {
    const i = Object.assign(document.createElement('input'), { type: 'file', accept: '.json,application/json' });
    i.onchange = async () => { const fl = i.files?.[0]; if (!fl) return res(null); res({ name: fl.name, text: await fl.text() }); };
    i.click();
  });
}

// ---------------- komutlar ----------------
registerCommand(['MALZEME', 'RMAT', 'RMALZEME', 'RENDERMALZEME', 'MATERIALS'], 'rendermaterials');
registerAction('rendermaterials', () => { materialsDialog().catch((err) => { console.error(err); H_()?.toast?.(t('MALZEME başarısız: {err}', { err: err.message }), true); }); });
registerMenuItem({ label: t('Render malzemeleri ve ışık renkleri (MALZEME)…'), kbd: 'MALZEME', run: () => getHost().editor.run('rendermaterials') });
