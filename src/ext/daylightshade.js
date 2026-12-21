// Gün ışığı gölgeleme elemanları ve jaluzi/perde durumları (Dalga 4, dl-shading). Saf mantık: src/daylight/shading.js.
// Belge: docs/features/daylight-shading.md
//   GOLGELEME, GUNGOLGE, DLSHADE, DAYLIGHTSHADING      eleman kütüphanesi, pencere ataması, durum ve güneş denetimi
// Kalıcılık: .vcad docExt.daylightshade (registerNativeHook); ortak oturumda belge alanı olarak senkronize edilir.
// Pencere anahtarı: çizimdeki pencere nesnesinin uid'si ya da gün ışığı modelinin pencere kimliği (dl-ui / dl-dc).
// Her değişiklik tek geri alma adımıdır. Ağ erişimi yoktur.
import { registerCommand, registerAction, registerMenuItem, registerNativeHook, registerInit, registerCollabField, getHost } from '../ext-api.js';
import {
  SHADE_KINDS, SHADE_KIND_LABELS, SHADE_STATES, SHADE_STATE_LABELS, SHADE_CONTROLS, SHADE_CONTROL_LABELS, SHADE_POSITIONS,
  SHADE_POSITION_LABELS, SHADE_LIMITS, emptyState, normalizeState, serializeState, newDevice, upsertDevice, removeDevice,
  assignDevice, getDevice, applyShading, shadeBoxRoom, windowFrame, sunDirection, profileAngle, horizontalShadowAngle,
  overhangCutoff, finCutoff, sunShadedFraction, deviceTransmittance, cutoffSlatAngle,
} from '../daylight/shading.js';
import { sunPosition } from '../pv/sun.js';
import { t } from '../i18n.js';

const KEY = 'daylightshade';
const states = new WeakMap(); // belge → {state, fresh, issues}

/** Belgenin gölgeleme durumu (normalleştirilmiş). Yoksa boş durum kurulur. */
export function shadeStateOf(doc) {
  if (!doc || typeof doc !== 'object') return emptyState();
  let s = states.get(doc);
  if (!s) { s = { state: emptyState(), fresh: false, issues: [] }; states.set(doc, s); }
  return s.state;
}
/** Yüklemede düzeltilen sorunlar */
export const shadeLoadIssues = (doc) => states.get(doc)?.issues || [];

registerNativeHook({
  key: KEY,
  save: (doc) => { const s = states.get(doc); return s ? serializeState(s.state) : undefined; },
  load: (doc, data) => {
    if (data === undefined) return;
    const { state, errors } = normalizeState(data);
    states.set(doc, { state, fresh: true, issues: errors });
  },
});
try { registerCollabField({ key: KEY, label: t('Gün ışığı gölgeleme elemanları') }); } catch (err) { console.warn('GOLGELEME ortak çalışma alanı kaydedilemedi', err); }

registerInit((H) => {
  const m = H?.modelDoc;
  if (!m || typeof m.on !== 'function') return;
  m.on((k) => {
    if (k !== 'load') return;
    const s = states.get(m);
    if (!s?.fresh) states.delete(m); // .vcad kancası kurmadıysa (DXF / DWG / yeni çizim) önceki çizimin durumu silinir
    else s.fresh = false;
  });
});

/**
 * Pencere listesine belgenin gölgelemesini uygular (gün ışığı motorları için; bkz. shading.js applyShading).
 * @returns {{windows, obstructions, factors, warnings}}
 */
export function shadeWindows(doc, windows, ctx = {}) { return applyShading(windows, shadeStateOf(doc), ctx); }
/** Kutu oda (df.js boxRoom girdisi) için: {room, obstructions, factors, warnings} */
export function shadeRoom(doc, room, ctx = {}) { return shadeBoxRoom(room, shadeStateOf(doc), ctx); }

/**
 * Durumu değiştirir ve tek geri alma adımı olarak işler. mutate(state) false dönerse ya da değişiklik yoksa false.
 */
export function commitShade(doc, label, mutate) {
  const H = getHost();
  const cur = shadeStateOf(doc);
  const before = serializeState(cur);
  const work = normalizeState(before).state;
  if (mutate(work) === false) return false;
  const after = serializeState(work);
  if (JSON.stringify(after) === JSON.stringify(before)) return false;
  const put = (v) => { const s = states.get(doc) || { fresh: false, issues: [] }; s.state = normalizeState(v).state; states.set(doc, s); };
  put(after);
  const ed = H?.editor;
  const target = ed?.doc && typeof ed.doc.commit === 'function' ? ed.doc : (typeof doc.commit === 'function' ? doc : null);
  if (target) target.commit(label, [], { undo: () => put(before), redo: () => put(after) });
  doc.dirty = true;
  return true;
}

// ---------------- diyalog ----------------
const f2 = (v, d = 2) => (Number.isFinite(v) ? v.toFixed(d) : '—');
const devLabel = (d) => `${d.id} · ${t(SHADE_KIND_LABELS[d.kind])}${d.name ? ` — ${d.name}` : ''}`;

/** Türe göre düzenlenebilir alanlar: [alan, etiket, tür, seçenekler] */
function fieldsFor(kind) {
  const num = (k, label, step = '0.01', min = '0', max = String(SHADE_LIMITS.length)) => ({ k, label, type: 'number', step, min, max });
  const tau = (k, label) => ({ k, label, type: 'number', step: '0.01', min: '0', max: '1', placeholder: t('(üretici verisi)') });
  const sel = (k, label, opts) => ({ k, label, type: 'select', opts });
  switch (kind) {
    case 'overhang': return [num('depth', t('Çıkma (m)')), num('gap', t('Pencere üstünden yükseklik (m)')), num('extL', t('Sola taşma (m)')), num('extR', t('Sağa taşma (m)'))];
    case 'fin': return [sel('side', t('Taraf (dışarıdan bakış)'), [['left', t('Sol')], ['right', t('Sağ')], ['both', t('İki yan')]]), num('depth', t('Çıkma (m)')), num('gap', t('Pencere kenarından uzaklık (m)')), num('extTop', t('Üstten taşma (m)')), num('extBottom', t('Alttan taşma (m)'))];
    case 'louvre': return [num('width', t('Lamel genişliği w (m)'), '0.005', '0.0001', '5'), num('spacing', t('Lamel aralığı s (m)'), '0.005', '0.0001', '5'), num('angle', t('Lamel açısı φ (°, dış kenar aşağı +)'), '1', '-90', '90'), tau('tau', t('Dağınık geçirgenlik τ (boşsa geometrik)'))];
    case 'blind': return [
      sel('state', t('Durum'), SHADE_STATES.blind.map((s) => [s, t(SHADE_STATE_LABELS[s])])),
      sel('control', t('Kontrol'), SHADE_CONTROLS.map((s) => [s, t(SHADE_CONTROL_LABELS[s])])),
      sel('position', t('Konum'), SHADE_POSITIONS.map((s) => [s, t(SHADE_POSITION_LABELS[s])])),
      num('width', t('Lamel genişliği w (m)'), '0.005', '0.0001', '5'), num('spacing', t('Lamel aralığı s (m)'), '0.005', '0.0001', '5'),
      num('angle', t('Eğik durumda lamel açısı φ (°)'), '1', '-90', '90'),
      tau('tauTilted', t('Eğik durumda τ (boşsa geometrik)')), tau('tauClosed', t('Kapalı durumda τ_v,n-h')), num('minSunlit', t('Güneşli oran eşiği (0–1)'), '0.05', '0', '1')];
    case 'screen': return [
      sel('state', t('Durum'), SHADE_STATES.screen.map((s) => [s, t(SHADE_STATE_LABELS[s])])),
      sel('control', t('Kontrol'), SHADE_CONTROLS.filter((c) => c !== 'cutoff').map((s) => [s, t(SHADE_CONTROL_LABELS[s])])),
      sel('position', t('Konum'), SHADE_POSITIONS.map((s) => [s, t(SHADE_POSITION_LABELS[s])])),
      tau('tauClosed', t('Kapalı durumda τ_v,n-h')), num('minSunlit', t('Güneşli oran eşiği (0–1)'), '0.05', '0', '1')];
    default: return [];
  }
}

function selectedUids(H) {
  const ed = H?.editor, d = ed?.doc;
  if (!ed?.sel || !d?.items) return [];
  return [...ed.sel].map((id) => d.items.get(id)?.e?.uid).filter((u) => u !== undefined && u !== null && u !== '').map(String);
}

export async function shadeDialog() {
  const H = getHost();
  const doc = H?.modelDoc || H?.doc;
  if (!H || !doc) return;
  const { h } = H;
  await H.openDlg((f, resolve, close) => {
    let curId = null;
    const st = () => shadeStateOf(doc);
    const list = h('select', { size: '10', style: 'min-width:260px;width:100%', title: t('Gölgeleme elemanı') });
    const kindSel = h('select', {}, ...SHADE_KINDS.map((k) => h('option', { value: k }, t(SHADE_KIND_LABELS[k]))));
    const form = h('div', {});
    const msg = h('div', { class: 'muted' });
    const assignBox = h('div', { class: 'muted' });
    const keyIn = h('input', { type: 'text', maxlength: String(SHADE_LIMITS.key), placeholder: t('Pencere anahtarı (uid ya da pencere kimliği)') });
    let inputs = {};
    // güneş denetimi
    const now = new Date();
    const cW = h('input', { type: 'number', step: '0.1', min: '0.1', value: '1.5' });
    const cH = h('input', { type: 'number', step: '0.1', min: '0.1', value: '1.5' });
    const cAz = h('input', { type: 'number', step: '1', min: '0', max: '360', value: '180' });
    const cLat = h('input', { type: 'number', step: '0.01', min: '-90', max: '90', value: '39.93' });
    const cLon = h('input', { type: 'number', step: '0.01', min: '-180', max: '180', value: '32.86' });
    const cTz = h('input', { type: 'number', step: '0.5', min: '-12', max: '14', value: '3' });
    const cDate = h('input', { type: 'date', value: `${now.getFullYear()}-06-21` });
    const cTime = h('input', { type: 'time', value: '12:00' });
    const checkOut = h('div', {});

    const fillList = () => {
      const S = st();
      list.replaceChildren(...S.devices.map((d) => h('option', { value: d.id }, devLabel(d))));
      if (curId && getDevice(S, curId)) list.value = curId; else { curId = S.devices[0]?.id || null; list.value = curId || ''; }
      fillForm(); fillAssign();
    };
    const fillForm = () => {
      const d = curId ? getDevice(st(), curId) : null;
      inputs = {};
      if (!d) { form.replaceChildren(h('p', { class: 'muted' }, t('Eleman yok. Tür seçip "Ekle" ile başlayın.'))); return; }
      const rows = [h('label', {}, t('Ad'), inputs.name = h('input', { type: 'text', maxlength: String(SHADE_LIMITS.name), value: d.name || '' }))];
      for (const fd of fieldsFor(d.kind)) {
        let el;
        if (fd.type === 'select') { el = h('select', {}, ...fd.opts.map(([v, l]) => h('option', { value: v }, l))); el.value = d[fd.k]; }
        else el = h('input', { type: 'number', step: fd.step, min: fd.min, max: fd.max, placeholder: fd.placeholder || '', value: d[fd.k] === null || d[fd.k] === undefined ? '' : String(d[fd.k]) });
        inputs[fd.k] = el;
        rows.push(h('label', {}, fd.label, el));
      }
      form.replaceChildren(h('div', { class: 'row', style: 'flex-wrap:wrap;gap:8px' }, ...rows));
    };
    const fillAssign = () => {
      const S = st();
      const keys = Object.entries(S.assign).filter(([, ids]) => !curId || ids.includes(curId)).map(([k]) => k);
      const all = Object.keys(S.assign).length;
      assignBox.replaceChildren(
        h('div', {}, curId ? t('Bu elemanın atandığı pencere sayısı: {n} (toplam atanmış pencere: {all})', { n: keys.length, all }) : ''),
        h('div', {}, keys.slice(0, 12).join(', ') + (keys.length > 12 ? ' …' : '')));
    };
    const edit = (label, fn) => { if (commitShade(doc, label, fn) === false) msg.textContent = t('Değişiklik yok.'); else msg.textContent = ''; fillList(); };
    const add = () => edit(t('Gölgeleme elemanı ekle'), (S) => {
      const { device } = newDevice(kindSel.value);
      const r = upsertDevice(S, device);
      if (!r.device) { msg.textContent = r.errors.join(' · '); return false; }
      curId = r.device.id;
      return true;
    });
    const save = () => {
      const d = curId ? getDevice(st(), curId) : null;
      if (!d) return;
      const nd = { ...d, name: inputs.name?.value ?? d.name };
      for (const fd of fieldsFor(d.kind)) {
        const v = inputs[fd.k]?.value;
        nd[fd.k] = fd.type === 'number' ? (v === '' ? null : Number(v)) : v;
      }
      let errs = [];
      edit(t('Gölgeleme elemanı düzenle'), (S) => { const r = upsertDevice(S, nd); errs = r.errors; return !!r.device; });
      if (errs.length) msg.textContent = errs.join(' · ');
    };
    const del = () => { if (curId) edit(t('Gölgeleme elemanı sil'), (S) => removeDevice(S, curId)); };
    const assign = (remove, keys) => {
      if (!curId) return;
      if (!keys.length) { msg.textContent = t('Önce pencere nesnelerini seçin ya da bir pencere anahtarı yazın.'); return; }
      let n = 0;
      edit(remove ? t('Gölgeleme ataması kaldır') : t('Gölgeleme ata'), (S) => { n = assignDevice(S, keys, curId, { remove }); return n > 0; });
      if (n) msg.textContent = t('{n} pencere güncellendi', { n });
    };
    const runCheck = () => {
      const d = curId ? getDevice(st(), curId) : null;
      const W = +cW.value, Hh = +cH.value, az = +cAz.value;
      const lines = [];
      try {
        if (!(W > 0 && Hh > 0) || !Number.isFinite(az)) throw new Error(t('Pencere boyutları ve azimutu geçersiz'));
        const [y, mo, da] = String(cDate.value || '').split('-').map(Number);
        const [hh, mm] = String(cTime.value || '12:00').split(':').map(Number);
        if (![y, mo, da, hh, mm].every(Number.isFinite)) throw new Error(t('Tarih ya da saat geçersiz'));
        const sun = sunPosition({ year: y, month: mo, day: da, hour: hh, minute: mm, second: 0, tz: +cTz.value }, +cLat.value, +cLon.value);
        // azimutu az olan düşey pencere: dışa normal n, dışarıdan bakışta saat tersi köşeler
        const a = az * Math.PI / 180, n = [Math.sin(a), Math.cos(a), 0], u = [-Math.cos(a), Math.sin(a), 0]; // u = yukarı × n (dışarıdan bakışta sağ)
        const P = (s, z) => [u[0] * s, u[1] * s, z];
        const poly = [P(0, 0), P(W, 0), P(W, Hh), P(0, Hh)];
        const fr = windowFrame(poly, n);
        const ap = profileAngle(sun.elevation, sun.azimuth, az);
        const hsa = horizontalShadowAngle(sun.azimuth, az);
        lines.push(t('Güneş: yükselti {el}°, azimut {az}° · profil açısı {ap}° · yatay gölge açısı {hsa}°', { el: f2(sun.elevation, 1), az: f2(sun.azimuth, 1), ap: ap === null ? '—' : f2(ap, 1), hsa: f2(hsa, 1) }));
        if (!(sun.elevation > 0)) lines.push(t('Güneş ufkun altında.'));
        else if (ap === null) lines.push(t('Güneş pencerenin arkasında: doğrudan güneş yok.'));
        if (d) {
          if (d.kind === 'overhang') lines.push(t('Tam gölge eşiği (sonsuz saçak): profil açısı ≥ {c}°', { c: f2(overhangCutoff({ depth: d.depth, gap: d.gap, height: Hh }), 1) }));
          if (d.kind === 'fin') lines.push(t('Tam gölge eşiği (sonsuz kanat): |yatay gölge açısı| ≥ {c}°', { c: f2(finCutoff({ depth: d.depth, gap: d.gap, width: W }), 1) }));
          if (d.kind === 'overhang' || d.kind === 'fin') {
            const sf = sunShadedFraction(fr, [d], sunDirection(sun.elevation, sun.azimuth), { samples: 40 });
            lines.push(t('Pencerenin gölgeli oranı (sonlu eleman): %{p}', { p: f2(100 * sf, 0) }));
          }
          if (d.kind === 'louvre' || d.kind === 'blind') {
            const c = cutoffSlatAngle(d, ap);
            lines.push(ap === null ? t('Kesme açısı: güneş önde değil') : c === null ? t('Kesme açısı: bu lamel oranıyla doğrudan ışın kesilemez') : t('Kesme lamel açısı: {c}°', { c: f2(c, 1) }));
          }
          const tr = deviceTransmittance(d, { sunElev: sun.elevation, sunAz: sun.azimuth, winAz: az, sunlitFraction: 1 });
          const src = { none: t('etkisiz (dış engel olarak hesaba katılır)'), open: t('açık'), user: t('kullanıcı değeri'), geometric: t('geometrik, yansımasız (alt sınır)'), missing: t('kapalı τ girilmemiş — opak alındı'), opaque: t('opak') }[tr.source];
          lines.push(t('Durum: {state} · DF çarpanı τ = {tau} ({src})', { state: tr.state === 'fixed' ? t('sabit') : t(SHADE_STATE_LABELS[tr.state] || tr.state), tau: f2(tr.tau, 3), src }));
        }
      } catch (err) { lines.push(`⚠ ${err.message}`); }
      checkOut.replaceChildren(...lines.map((s) => h('div', {}, s)));
    };
    list.addEventListener('change', () => { curId = list.value || null; fillForm(); fillAssign(); });
    const btn = (label, fn, title = '') => h('button', { class: 'btn', type: 'button', title, onclick: fn }, label);
    const issues = shadeLoadIssues(doc);

    f.append(
      h('h2', {}, t('Gün ışığı gölgeleme elemanları (GOLGELEME)')),
      h('p', { class: 'muted' }, t('Saçak ve yan kanatlar gün ışığı hesabına dış engel olarak, lamel / jaluzi / perde pencere geçirgenliğine çarpan olarak girer. Kapalı perde ve jaluzi geçirgenliği ürüne özgüdür: üretici verisini girin. Sonuçlar tasarım aşaması içindir.')),
      issues.length ? h('p', { class: 'muted' }, t('Kayıtta düzeltilen sorun sayısı: {n}', { n: issues.length })) : null,
      h('div', { class: 'row', style: 'align-items:flex-start;gap:12px' },
        h('div', { style: 'flex:1;min-width:240px' }, list, h('div', { class: 'row' }, kindSel, btn(t('Ekle'), add), btn(t('Sil'), del))),
        h('div', { style: 'flex:2;min-width:300px' }, form, h('div', { class: 'row' }, btn(t('Kaydet'), save)), msg)),
      h('h3', {}, t('Pencere ataması')),
      assignBox,
      h('div', { class: 'row' },
        btn(t('Seçili nesnelere ata'), () => assign(false, selectedUids(H))), btn(t('Seçimden kaldır'), () => assign(true, selectedUids(H))),
        keyIn, btn(t('Anahtara ata'), () => assign(false, keyIn.value.trim() ? [keyIn.value.trim()] : [])), btn(t('Anahtardan kaldır'), () => assign(true, keyIn.value.trim() ? [keyIn.value.trim()] : []))),
      h('details', {},
        h('summary', {}, t('Güneş denetimi (seçili eleman, tek düşey pencere)')),
        h('div', { class: 'row', style: 'flex-wrap:wrap;gap:8px' },
          h('label', {}, t('Genişlik (m)'), cW), h('label', {}, t('Yükseklik (m)'), cH), h('label', {}, t('Pencere azimutu (°)'), cAz),
          h('label', {}, t('Enlem (°)'), cLat), h('label', {}, t('Boylam (°)'), cLon), h('label', {}, t('Saat dilimi (h)'), cTz),
          h('label', {}, t('Tarih'), cDate), h('label', {}, t('Saat'), cTime)),
        h('div', { class: 'row' }, btn(t('Hesapla'), runCheck)),
        checkOut),
      h('div', { class: 'actions' }, h('button', { class: 'btn primary', type: 'button', onclick: () => { resolve(true); close(); } }, t('Kapat'))));
    fillList();
  });
}

// ---------------- komutlar ----------------
registerCommand(['GOLGELEME', 'GUNGOLGE', 'DLSHADE', 'DAYLIGHTSHADING'], 'daylightshade');
registerAction('daylightshade', () => { shadeDialog().catch((err) => { console.error(err); getHost()?.toast?.(t('GOLGELEME başarısız: {err}', { err: err.message }), true); }); });
registerMenuItem({ label: t('Gün ışığı gölgeleme elemanları (GOLGELEME)…'), kbd: 'GOLGELEME', run: () => getHost().editor.run('daylightshade') });
