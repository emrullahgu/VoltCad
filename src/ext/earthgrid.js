// Topraklama ağı (IEEE Std 80-2013): Hesap sekmesi, TOPRAKAG komutu ve elektrik raporu bölümü.
// Hesap mantığı src/earthgrid.js içindedir (DOM'suz, test edilir).
import { registerCommand, registerTool, registerAction, registerMenuItem, registerCalc, registerReportSection, extData, getHost } from '../ext-api.js';
import { registerExtBlank } from '../extblank.js';
import { ieee80, calcSteps, rectFrame, entityRectFrame, gridEntities, gridNoteIssue, LAYER, NOTE_LAYER, ROD_BLOCK } from '../earthgrid.js';
import { ensureSymbolBlock } from '../symbols.js';
import { linePath } from '../editor.js';
import { withEarthMethod, verifyFinding, METHODS, DEFAULT_METHOD, EXT_KEY as EARTH_KEY } from '../earthing/method.js';
import { t, tOut, N_, numLocale, getOutLang } from '../i18n.js';
import { reportFinding } from '../rules/calcfind.js';
import { calcInputChanged } from './findings.js';
import { toOut } from '../i18nout.js';
import { sectionFailed } from '../rules/calcfind.js';

// Varsayılanlar yalnız örnek amaçlıdır (proje kabulü değildir); kullanıcı kendi proje verisini girer.
export const DEFAULTS = {
  rho: 400, rhoS: 2500, hs: 0.102, Lx: 70, Ly: 70, mode: 'D', D: 7, nX: 11, nY: 11, h: 0.5, d: 0.01,
  nR: 20, Lr: 7.5, rodPlace: 'perimeter', igMode: 'direct', IG: 1908, If: 3180, Sf: 0.6, Df: '', XR: '', f: 50,
  tf: 0.5, ts: 0.5, weight: 50, UTp: '', rFactor: '', report: false,
};
const KEY = 'earthgrid';
let fallback = null;

/** Proje kapsamlı durum (.vcad ve tarayıcıda saklanır) */
export function egState() {
  const H = getHost();
  if (!H?.project?.()) return (fallback ||= { ...DEFAULTS });
  const st = extData(KEY, { ...DEFAULTS });
  for (const [k, v] of Object.entries(DEFAULTS)) if (!(k in st)) st[k] = v;
  return st;
}
registerExtBlank(KEY, egState);
/** Proje kapsamlı topraklama yöntemi (tek seçim yeri: src/earthing/method.js; ayar ext.earthing) */
function earthSetting(create = false) {
  const H = getHost();
  const p = H?.project?.();
  if (!p) return null;
  if (!create && !p.ext?.[EARTH_KEY]) return null;
  const x = extData(EARTH_KEY, { method: DEFAULT_METHOD, profiles: {} });
  if (!x.profiles || typeof x.profiles !== 'object') x.profiles = {};
  return x;
}
/** ieee80 hesabı (projenin ya da pencere taslağının topraklama yöntemi ve UTp(tf) eğrisiyle) */
export const egCalc = (st, earth = undefined) => ieee80(withEarthMethod(st, earth === undefined ? getHost()?.project?.() : { ext: { [EARTH_KEY]: earth } }));
/** Çizimdeki ağ notları şimdiki sonuca uymuyorsa {severity, text} */
const noteIssue = (r, o) => { const H = getHost(); return gridNoteIssue(H?.modelDoc || H?.doc, r, o); };
let saveTimer = null;
const persist = () => { clearTimeout(saveTimer); saveTimer = setTimeout(() => { try { getHost()?.saveProject?.(); } catch { /* yok say */ } calcInputChanged(); }, 250); };

// ---------------- Form ----------------
/** Girdi formu; yapısal seçimler (aralık/sayı, akım girişi) değişince kendini yeniden kurar */
function formView(st, { lockDims = false, earth = earthSetting, onChange }) {
  const { h } = getHost();
  const wrap = h('div');
  const build = () => {
    const g = h('div', { class: 'prop-grid', style: 'margin-top:8px' });
    const sec = (tl) => g.append(h('div', { style: 'grid-column:1/-1;margin-top:6px;font-weight:700;font-size:12px' }, tl));
    const add = (l, el, title = null) => g.append(h('label', { title }, l), el);
    const inp = (k, a = {}) => h('input', { type: 'number', step: 'any', value: st[k] === '' || st[k] == null ? '' : String(st[k]), 'data-k': k, ...a,
      oninput: (e) => { st[k] = e.target.value === '' ? '' : +e.target.value; onChange(); } });
    const sel = (k, opts, rebuild = false) => h('select', { 'data-k': k, onchange: (e) => { const v = e.target.value; st[k] = v !== '' && !isNaN(+v) ? +v : v; if (rebuild) build(); onChange(); } },
      ...opts.map(([v, l]) => h('option', { value: String(v), selected: String(st[k]) === String(v) }, l)));
    sec(t('Toprak ve yüzey tabakası'));
    add(t('Toprak özdirenci ρ [Ω·m]'), inp('rho'), t('Homojen toprak kabulü; yerinde ölçümle (ör. Wenner) belirlenmeli'));
    add(t('Yüzey özdirenci ρs [Ω·m]'), inp('rhoS'), t('Yüzey tabakası malzemesinin (ör. kırma taş) ıslak özdirenci — ölçüm/üretici verisi (proje kabulü)'));
    add(t('Yüzey kalınlığı hs [m]'), inp('hs', { min: '0' }), t('0: yüzey tabakası yok (Cs = 1, ρs = ρ)'));
    sec(t('Ağ geometrisi (dikdörtgen)'));
    const lock = lockDims ? { disabled: true, style: 'opacity:max(.6, var(--dim-min))', title: t('Seçilen dikdörtgenden alındı') } : {};
    add(t('Ağ boyu Lx [m]'), inp('Lx', lock));
    add(t('Ağ eni Ly [m]'), inp('Ly', lock));
    add(t('İletken düzeni'), sel('mode', [['D', t('Aralık D ile')], ['N', t('İletken sayıları ile')]], true));
    if (st.mode === 'N') {
      add(t("x'e paralel iletken nX"), inp('nX', { step: '1', min: '2' }), t('Her biri Lx boyunda, y yönünde eşit aralıklı'));
      add(t("y'ye paralel iletken nY"), inp('nY', { step: '1', min: '2' }), t('Her biri Ly boyunda, x yönünde eşit aralıklı'));
    } else add(t('İletken aralığı D [m]'), inp('D'), t('İletken sayıları gerçek aralık ≤ D olacak şekilde yukarı yuvarlanır'));
    add(t('Gömülme derinliği h [m]'), inp('h'));
    add(t('İletken çapı d [m]'), inp('d', { step: '0.001' }));
    sec(t('Topraklama çubukları'));
    add(t('Çubuk sayısı nR'), inp('nR', { step: '1', min: '0' }));
    add(t('Çubuk boyu Lr [m]'), inp('Lr'));
    add(t('Çubuk yerleşimi'), sel('rodPlace', [['perimeter', t('Köşeler + çevre (Kii = 1)')], ['interior', t('Yalnız iç bölge (köşe/çevrede yok)')]]));
    sec(t('Arıza akımı ve süreler'));
    add(t('Ağ akımı girişi'), sel('igMode', [['direct', t('IG doğrudan')], ['fault', t('If, Sf, Df ile (IG = Df·Sf·If)')]], true));
    if (st.igMode === 'fault') {
      add('If = 3I0 [A]', inp('If'), t('Simetrik toprak arıza akımı (etkin değer); gelecekteki sistem büyümesi payı dahil edilmeli'));
      add(t('Sf (proje kabulü)'), inp('Sf', { step: '0.01' }), t('Akım bölme katsayısı: ağdan toprağa akan / toplam arıza akımı'));
      add(t('Df (boş: X/R ile)'), inp('Df', { step: '0.001', placeholder: t('X/R ile hesapla') }), t('Azalma katsayısı; boş ve X/R de boşsa Df = 1 alınır'));
      add(t('X/R (arıza yeri)'), inp('XR', { placeholder: t('isteğe bağlı') }));
      add(t('Frekans f [Hz]'), inp('f'));
    } else add(t('Ağ akımı IG [A]'), inp('IG'), t('Ağ ile çevre toprak arasında akan en büyük akım'));
    add(t('Arıza süresi tf [s]'), inp('tf', { step: '0.01' }), t('Df hesabında kullanılır'));
    add(t('Şok süresi ts [s]'), inp('ts', { step: '0.01' }), t('İzin verilen vücut akımı/gerilimi için'));
    add(t('Kontrol ölçütü'), sel('weight', [[50, t('50 kg vücut ağırlığı (proje kabulü)')], [70, t('70 kg vücut ağırlığı (proje kabulü)')]]));
    sec(t('İzin verilen dokunma gerilimi UTp(tf) — yöntem profili'));
    const es = earth();
    const curM = es?.method || '';
    add(t('Topraklama yöntemi (proje)'), h('select', { 'data-k': 'earthMethod', onchange: (e) => { const x = earth(true); if (x) x.method = e.target.value || null; onChange(); } },
      h('option', { value: '', selected: !curM }, t('— seçilmedi (yalnız elle UTp) —')),
      ...METHODS.map((m) => h('option', { value: m.id, selected: m.id === curM }, m.label))), t('UTp(tf) eğrisinin tek seçim yeri (TOPRAKYONTEM ile eğri noktaları, kaynak ve doğrulama düzenlenir). Profil değişince UTp kaynağı raporda yazılır.'));
    add(t('Azalma katsayısı r'), inp('rFactor', { step: '0.01', placeholder: st.igMode === 'fault' ? t('boş: Sf') : t('boş: 1') }), t('EN 50522: UE = r·IE·ZE. Kablo ekranı / toprak iletkenleriyle dönen payın dışında toprağa akan oran (0 < r ≤ 1)'));
    add(t('Elle UTp [V] (boş: eğriden)'), inp('UTp', { placeholder: t('boş: profil eğrisinden') }), t('Girilirse profil eğrisi yerine bu değer kullanılır (eski projelerle uyumlu). Boşsa seçilen profilin UTp(tf) eğrisinden log-log enterpolasyonla okunur (tf boşsa ts).'));
    const rep = h('input', { type: 'checkbox', checked: !!st.report, onchange: (e) => { st.report = e.target.checked; onChange(); } });
    wrap.replaceChildren(g, h('label', { class: 'chk' }, rep, t('Elektrik hesap raporuna ekle (3A. Ek hesaplar)')));
  };
  build();
  return wrap;
}

const WARN = 'color:var(--warn)';
/** Ayrıntılı sonuç (Hesap sekmesi) */
function resultNodes(r, { full = true } = {}) {
  const { h, fmt } = getHost();
  if (!r.ok) return r.errors.map((e) => h('div', { class: 'bad' }, e));
  const out = [];
  if (full) {
    for (const s of calcSteps(r)) {
      if (s.group) { out.push(h('div', { style: 'margin-top:8px;font-weight:700' }, s.group)); continue; }
      if (s.v == null) { out.push(h('div', {}, `${s.sym}: ${s.formula}`)); continue; }
      out.push(h('div', {}, `${s.sym} = `, h('b', {}, `${fmt(s.v, s.dg)}${s.unit ? ' ' + s.unit : ''}`), s.eq ? h('span', { style: 'color:var(--muted)' }, t('   [Denk. {eq}]', { eq: s.eq })) : null,
        h('div', { style: 'color:var(--muted);font-size:11px;padding-left:10px;line-height:1.35' }, s.formula)));
    }
  } else {
    out.push(h('div', {}, t('{nX} + {nY} iletken (Dx {Dx} m, Dy {Dy} m), LC = {LC} m, {nR} çubuk × {Lr} m', { nX: r.g.nX, nY: r.g.nY, Dx: fmt(r.g.Dx, 2), Dy: fmt(r.g.Dy, 2), LC: fmt(r.g.LC, 1), nR: r.nR, Lr: fmt(r.Lr, 2) })));
    out.push(h('div', {}, `Cs = ${fmt(r.Cs, 4)}   Rg = ${fmt(r.Rg, 3)} Ω   IG = ${fmt(r.IG, 0)} A   GPR = ${fmt(r.GPR, 0)} V`));
  }
  out.push(...checkNodes(r));
  return out;
}
function checkNodes(r) {
  const { h, fmt } = getHost();
  const w = r.weight, out = [h('div', { style: 'margin-top:8px;font-weight:700' }, t('Kontrol ({w} kg ölçütü)', { w }))];
  const line = (lbl, v, lim, limLbl, ok, v3) => h('div', {}, `${lbl} = ${fmt(v, 1)} V ${ok ? '≤' : '>'} ${limLbl} = ${fmt(lim, 1)} V  `, h('span', v3 == null ? { style: WARN } : { class: v3 ? 'ok' : 'bad' }, v3 == null ? t('Kontrol edilemedi') : v3 ? t('UYGUN') : t('UYGUN DEĞİL')));
  out.push(line('Em', r.Em, r.Etouch, `Edokunma,${w}`, r.checks.touch, r.verdict.touch));
  out.push(line('Es', r.Es, r.Estep, t('Eadım,{w}', { w }), r.checks.step, r.verdict.step));
  if (r.UTp != null) {
    out.push(h('div', { style: 'color:var(--muted);font-size:11px' }, r.utp?.text || ''));
    out.push(line('Em', r.Em, r.UTp, `UTp (${utpTag(r)})`, r.checks.etty, r.verdict.etty));
    if (r.UE != null) out.push(h('div', {}, `UE = r·IE·ZE = ${fmt(r.UE, 0)} V ${r.checks.ue ? '≤' : '>'} UTp = ${fmt(r.UTp, 0)} V${r.checks.ue && r.utpDoubt ? '' : r.checks.ue ? t(' — dokunma gerilimi ayrıca kanıtlanmasa da olur (EN 50522)') : t(' — Em ≤ UTp ile kanıtlanmalı')}`));
    out.push(h('div', {}, `GPR = ${fmt(r.GPR, 0)} V ${r.checks.ettyGpr ? '≤' : '>'} UTp = ${fmt(r.UTp, 0)} V${r.checks.ettyGpr ? '' : t(' — yönetmelikteki ek önlemler / ayrıntılı dokunma gerilimi ölçümü gerekir')}`));
  } else out.push(h('div', { style: WARN }, t('⚠ İzin verilen dokunma gerilimi (UTp) belirlenemedi: {text} — TOPRAKYONTEM ile eğri girin ya da elle UTp yazın', { text: r.utp?.text || t('girilmedi') })));
  out.push(h('div', {}, r.checks.gpr
    ? t('GPR = {GPR} V ≤ Edokunma,{w}: ağ dokunma gerilimini aşacak potansiyele yükselmez (ayrıntılı analiz gerekmez)', { GPR: fmt(r.GPR, 0), w })
    : t('GPR = {GPR} V > Edokunma,{w}: ağ (Em) ve adım (Es) kontrolü belirleyicidir', { GPR: fmt(r.GPR, 0), w })));
  out.push(h('div', { style: 'margin-top:4px' }, h('span', { class: r.safe ? 'ok' : 'bad' }, r.safe
    ? t('Tasarım IEEE 80 adım ve dokunma gerilimi ölçütlerini{v} sağlıyor', { v: r.UTp != null ? t(' ve UTp sınırını ({v})', { v: utpTag(r) }) : '' })
    : r.utpBeyond ? t('Topraklama ağı: kontrol edilemedi, UTp eğrisi tf = {tf} s arıza süresini kapsamıyor (eğri daha kısa sürede bitiyor)', { tf: fmt(r.tUTp, 3) })
    : r.dfUnknown ? t('Kontrol edilemedi: Df ya da X/R girilmedi, ağ akımı daha büyük olabilir. Asimetri payıyla ölçüt aşılabilir.')
    : r.utpOnly ? verifyText(r)
    : r.undetermined ? t('Kontrol edilemedi: girdiler denklemlerin geçerlilik aralığı dışında (aşağıdaki uyarılar) — sonuç güvenlik kanıtı sayılmaz')
    : t('Tasarım ölçütleri sağlamıyor — aralığı küçültün, çubuk / iletken ekleyin, yüzey tabakası kullanın veya IG\'yi azaltın'))));
  const note = noteIssue(r);
  if (note) out.push(h('div', { style: WARN, 'data-eg': 'note' }, '⚠ ' + note.text));
  for (const tl of r.warnings) out.push(h('div', { style: WARN }, '⚠ ' + tl));
  return out;
}

const verifyText = (r) => verifyFinding(r.utp, t('Topraklama ağı'))?.message || t('Topraklama ağı: izin verilen dokunma gerilimi (UTp) belirlenemedi, yönetmeliğe uygunluk kontrol edilemedi');
/** UTp kaynağının kısa adı */
/** UTp kaynağı etiketi; out: rapora yazılırken çıktı dili */
const utpTag = (r, out = false) => {
  if (r.utp?.source !== 'curve') return out ? tOut('elle') : t('elle');
  const curve = r.utp.method === 'tr' ? (out ? tOut('TR yönetmelik eğrisi') : t('TR yönetmelik eğrisi')) : (out ? tOut('EN 50522 eğrisi') : t('EN 50522 eğrisi'));
  return curve + (r.utp.unverified ? (out ? tOut(', doğrulanmadı') : t(', doğrulanmadı')) : '');
};
const NOTE_SRC = N_('IEEE Std 80-2013 basitleştirilmiş denklemleri: homojen toprak, eşit aralıklı dikdörtgen ağ. Denklem numarası yalnız kesin bilinen bağıntılarda verilmiştir (27, 29, 30, 32, 33, 52); diğerleri numarasız yazılmıştır, standart metniyle karşılaştırın. ρ yerinde ölçümle belirlenmeli; çok katmanlı toprak, düzensiz ağ veya geçerlilik sınırları dışındaki durumlarda bilgisayar destekli analiz gerekir. ρs, hs, Sf, Df ve vücut ağırlığı (50/70 kg) proje kabulüdür; varsayılan değerler yalnız örnektir. İletken kesiti (ısıl dayanım) ve aktarılan potansiyeller bu hesapta yoktur. Türkiye\'deki projelerde izin verilen dokunma gerilimi için "Elektrik Tesislerinde Topraklamalar Yönetmeliği" (arıza süresine bağlı UTp eğrisi) esas alınır; IEEE 80 sınırları karşılaştırma amaçlıdır. UTp yönetmelikten okunup girildiğinde Em ve GPR bu değerle ayrıca karşılaştırılır; girilmemişse yönetmelik kontrolü yapılmamıştır.');
const NOTE = t(NOTE_SRC);

// ---------------- Hesap sekmesi ----------------
registerCalc({
  key: 'ieee80',
  label: t('IEEE 80 topraklama ağı (adım / dokunma)'),
  render() {
    const H = getHost(), { h } = H;
    const st = egState();
    const res = h('div', { class: 'result', 'data-eg': 'result' });
    const upd = () => { persist(); res.replaceChildren(...resultNodes(egCalc(st))); };
    const draw = h('button', { class: 'btn small', title: t('Çizimde bir dikdörtgen seçin veya iki köşe gösterin'), onclick: () => H.editor.run('TOPRAKAG') },t('Ağı çizime yerleştir (TOPRAKAG)'));
    const wrap = h('div', {}, formView(st, { onChange: upd }), res, h('div', { class: 'row', style: 'margin-top:8px' }, draw), h('p', { class: 'note' }, NOTE));
    upd();
    return wrap;
  },
});

// ---------------- TOPRAKAG komutu ----------------
/** UCS etkinse ağın x yönü UCS +X'e en yakın kenar olur */
const ucsRef = (ed) => (ed.ucs ? [Math.cos(ed.ucs.a), Math.sin(ed.ucs.a)] : [1, 0]);
const isRectPoly = (e, ed) => entityRectFrame(e, ucsRef(ed));
function selectedRect(ed) {
  const rects = [...ed.sel].map((id) => isRectPoly(ed.doc.items.get(id)?.e, ed)).filter(Boolean);
  return rects.length === 1 ? rects[0] : null;
}
const drawingOpen = () => { const em = globalThis.document?.getElementById?.('empty'); return !em || em.classList.contains('hidden'); };

registerCommand(['TOPRAKAG', 'TOPRAKLAMAAGI', 'EARTHGRID'], 'earthgrid');
registerAction('earthgrid', (ed, app) => {
  if (app.inLayout) { app.message(t('TOPRAKAG paftada kullanılamaz — Model sekmesine geçin'), true); return; }
  if (!drawingOpen()) { app.message(t('Önce bir çizim açın ya da "Boş çizim" oluşturun'), true); return; }
  const fr = selectedRect(ed);
  if (fr) { openGridDialog(fr); return; }
  ed.run('earthgridpick');
});
registerTool('earthgridpick', (ed) => {
  const tl = {
    prompt: t('TOPRAKAG — Ağ sınırı dikdörtgenini (kapalı polyline) tıklayın veya ilk köşeyi belirleyin'),
    pts: [],
    base: () => tl.pts[0],
    corners(a, p) { const ua = ed.toU(a), up = ed.toU(p); return [[ua[0], ua[1]], [up[0], ua[1]], [up[0], up[1]], [ua[0], up[1]]].map((u) => ed.toW(u)); },
    onPoint(p) {
      if (!tl.pts.length) {
        const id = ed.hitTest(p[0], p[1], ed.tol(5), (it) => !!isRectPoly(it.e, ed));
        if (id != null) { const fr = isRectPoly(ed.doc.items.get(id).e, ed); ed.finishTool(); openGridDialog(fr); return; }
        tl.pts.push(p); ed.setPrompt(t('TOPRAKAG — Karşı köşe (@en,boy)')); return;
      }
      const fr = rectFrame(tl.corners(tl.pts[0], p).map(([x, y]) => ({ x, y })), ucsRef(ed));
      if (!fr) { ed.app.message(t('Geçersiz dikdörtgen (sıfır boyut)'), true); return; }
      ed.finishTool();
      openGridDialog(fr);
    },
    preview(ctx, r, c) { if (tl.pts.length) { const q = tl.corners(tl.pts[0], c); linePath(ctx, r, [...q, q[0]]); } },
  };
  return tl;
});
registerMenuItem({ label: t('Topraklama ağı (IEEE 80)…'), kbd: 'TOPRAKAG', run: () => getHost().editor.run('TOPRAKAG') });

/** Dikdörtgen seçildikten sonra: parametreler, özet ve çizim */
function openGridDialog(frame) {
  const H = getHost(), { h, fmt } = H;
  const toM = H.unitMm() / 1000;
  // taslak: pencere proje ayarını okur, Vazgeç hiçbir şeyi değiştirmez; ölçüler ve yöntem yalnız "Ağı çiz" ile projeye geçer
  const ext = H.project?.()?.ext || {}, st = { ...DEFAULTS, ...structuredClone(H.project?.() ? ext[KEY] || {} : egState()) };
  let es = ext[EARTH_KEY] ? structuredClone(ext[EARTH_KEY]) : null, esChanged = false;
  const earth = (create = false) => { if (create) { es ||= { method: null, profiles: {} }; esChanged = true; } return es; };
  st.Lx = +(frame.Lx * toM).toFixed(6);
  st.Ly = +(frame.Ly * toM).toFixed(6);
  const unit = H.editor.unitName?.() || t('birimsiz (mm kabul)');
  return H.openDlg((f, resolve, close) => {
    const sum = h('div', { class: 'result', 'data-eg': 'summary', style: 'max-height:24vh;overflow:auto' });
    let r = null;
    const upd = () => { r = egCalc(st, es); sum.replaceChildren(...resultNodes(r, { full: false })); };
    const place = () => {
      r = egCalc(st, es);
      if (!r.ok) { H.toast(r.errors[0], true); return; }
      const doc = H.doc;
      ensureSymbolBlock(doc, ROD_BLOCK);
      if (!doc.layers.has(LAYER)) doc.addLayer(LAYER, '#00ff00');
      if (!doc.layers.has(NOTE_LAYER)) doc.addLayer(NOTE_LAYER, '#00ff7f');
      const out = gridEntities(frame, r, { toM });
      doc.addEntities(t('Topraklama ağı: {lines} iletken, {rods} çubuk', { lines: out.lines, rods: out.rods }), out.ents);
      st.report = true;
      Object.assign(egState(), st);
      if (esChanged) { const x = earthSetting(true); if (x) x.method = es.method; }
      persist();
      H.renderLayers?.();
      H.toast(t('Topraklama ağı çizildi: {lines} iletken, {rods} çubuk — Em {Em} V {v} {Etouch} V, Es {Es} V {v2} {Estep} V', { lines: out.lines, rods: out.rods, Em: fmt(r.Em, 0), v: r.checks.touch ? '≤' : '>', Etouch: fmt(r.Etouch, 0), Es: fmt(r.Es, 0), v2: r.checks.step ? '≤' : '>', Estep: fmt(r.Estep, 0) }), !r.safe);
      resolve(true); close();
    };
    f.append(h('h2', {}, t('Topraklama ağı yerleştir (IEEE Std 80-2013)')),
      h('div', { class: 'muted', style: 'font-size:12px' }, t('Seçilen dikdörtgen: {Lx} × {Ly} m (çizim birimi: {unit}). İletkenler ve çubuklar {LAYER} katmanına, sonuç notu {NOTE_LAYER} katmanına çizilir.', { Lx: fmt(st.Lx, 3), Ly: fmt(st.Ly, 3), unit, LAYER, NOTE_LAYER })),
      h('div', { style: 'max-height:38vh;overflow:auto;padding-right:6px' }, formView(st, { lockDims: true, earth, onChange: upd })),
      sum,
      h('p', { class: 'note' }, t('Ayrıntılı bağıntılar ve ara değerler: Hesap sekmesi → "IEEE 80 topraklama ağı". ') + NOTE.split('. ').slice(-1)[0]),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('Vazgeç')),
        h('button', { class: 'btn primary', type: 'button', 'data-eg': 'place', onclick: place }, t('Ağı çiz'))));
    upd();
  });
}

// ---------------- Elektrik hesap raporu ----------------
const OK = '0.05 0.5 0.2', BAD = '0.78 0.1 0.1', WARNC = '0.55 0.4 0.05';
registerReportSection((D, ctx = {}) => {
  const st = getHost()?.project?.()?.ext?.[KEY];
  if (!st?.report) return;
  const f = ctx.f || ((v, d = 2) => (v == null || v === '' || !isFinite(v) ? '—' : (+v).toLocaleString(numLocale(getOutLang()), { maximumFractionDigits: d })));
  const r = egCalc(st);
  D.heading(tOut('Topraklama ağı — IEEE Std 80-2013 adım ve dokunma gerilimleri'), 2);
  if (!r.ok) {
    const msg = r.errors.map((e) => toOut(e)).join('; ');
    D.para(tOut('Hesap yapılamadı: ') + msg, 9, { color: BAD });
    sectionFailed(ctx, `${tOut('Topraklama ağı (IEEE 80): girdiler eksik/hatalı')} — ${msg}`);
    return;
  }
  D.kv([
    [tOut('Toprak özdirenci ρ'), tOut('{v} Ω·m (homojen toprak)', { v: f(r.rho, 1) })],
    [tOut('Yüzey tabakası'), r.surface ? `ρs = ${f(r.rhoS, 0)} Ω·m, hs = ${f(r.hs, 3)} m` : tOut('yok (Cs = 1)')],
    [tOut('Ağ'), tOut('{v} × {v2} m, {nX} + {nY} iletken (Dx = {v3} m, Dy = {v4} m), h = {v5} m, d = {v6} mm', { v: f(r.g.Lx, 2), v2: f(r.g.Ly, 2), nX: r.g.nX, nY: r.g.nY, v3: f(r.g.Dx, 2), v4: f(r.g.Dy, 2), v5: f(r.h, 2), v6: f(r.d * 1000, 1) })],
    [tOut('Çubuklar'), r.nR ? tOut('{nR} adet × {v} m, {v2}', { nR: r.nR, v: f(r.Lr, 2), v2: r.rodsPerimeter ? tOut('köşeler ve çevre boyunca') : tOut('yalnız iç bölgede') }) : tOut('yok')],
    [tOut('Ağ akımı'), r.Ig != null ? `If = ${f(r.If, 0)} A, Sf = ${f(r.Sf, 3)}, Df = ${f(r.Df, 4)} → IG = ${f(r.IG, 1)} A` : tOut('IG = {v} A (girdi)', { v: f(r.IG, 1) })],
    [tOut('Süreler'), `ts = ${f(r.ts, 3)} s${r.tf ? `, tf = ${f(r.tf, 3)} s` : ''}`],
    [tOut('Kontrol ölçütü'), tOut('{weight} kg vücut ağırlığı (proje kabulü)', { weight: r.weight })],
  ], 8.5, 40);
  const rows = [];
  for (const s of calcSteps(r, { out: true })) {
    if (s.group) { rows.push({ cells: ['', s.group, '', ''], bold: true, fill: '0.93 0.95 0.98' }); continue; }
    rows.push([s.sym, s.formula, s.v == null ? '' : `${f(s.v, s.dg)}${s.unit ? ' ' + s.unit : ''}`, s.eq ? `(${s.eq})` : '']);
  }
  D.table([{ t: tOut('Büyüklük'), w: 15 }, { t: tOut('Bağıntı'), w: 60 }, { t: tOut('Değer'), w: 17, align: 'right' }, { t: tOut('Denk.'), w: 8, align: 'center' }], rows, { pt: 7.2, zebra: false });
  const w = r.weight, karar = (v) => (v == null ? tOut('Kontrol edilemedi') : v ? tOut('UYGUN') : tOut('UYGUN DEĞİL')), renk = (v) => (v == null ? WARNC : v ? OK : BAD);
  D.para(tOut('Em = {v} V {v2} Edokunma,{w} = {v3} V — {v4}', { v: f(r.Em, 1), v2: r.checks.touch ? '≤' : '>', w, v3: f(r.Etouch, 1), v4: karar(r.verdict.touch) }), 9, { bold: true, color: renk(r.verdict.touch), gap: 0.6 });
  D.para(tOut('Es = {v} V {v2} Eadım,{w} = {v3} V — {v4}', { v: f(r.Es, 1), v2: r.checks.step ? '≤' : '>', w, v3: f(r.Estep, 1), v4: karar(r.verdict.step) }), 9, { bold: true, color: renk(r.verdict.step), gap: 0.6 });
  D.para(tOut('GPR = IG·Rg = {v} V {v2} Edokunma,{w}', { v: f(r.GPR, 0), v2: r.checks.gpr ? '≤' : '>', w }), 8.5, { gap: 1 });
  if (r.UTp != null) {
    D.para(tOut('UTp kaynağı: {text}', { text: r.utp?.textOut || '—' }), 8.2, { gap: 0.4 });
    D.para(`${utpTag(r, true)}: Em = ${f(r.Em, 1)} V ${r.checks.etty ? '≤' : '>'} UTp = ${f(r.UTp, 0)} V — ${karar(r.verdict.etty)}; GPR ${r.checks.ettyGpr ? '≤' : '>'} UTp`, 9, { bold: true, color: renk(r.verdict.etty), gap: 0.6 });
    if (r.UE != null) D.para(`UE = r·IE·ZE = ${f(r.rFactor, 3)}·${f(r.IE, 0)} A·${f(r.Rg, 3)} Ω = ${f(r.UE, 0)} V ${r.checks.ue ? '≤' : '>'} UTp (EN 50522)`, 8.5, { gap: 0.6 });
    if (r.utpDoubt === 'unverified' || r.utpDoubt === 'broken') reportFinding(ctx, { code: 'TOPRAK.VERI', severity: 'unchecked', message: r.utpDoubt === 'broken' ? tOut('Topraklama ağı: UTp eğrisinde hatalı nokta var, dokunma gerilimi kontrol edilemedi') : tOut('Topraklama ağı: UTp eğrisi doğrulanmadı, dokunma gerilimi kontrol edilemedi'), clause: '', fix: null });
    if (!r.checks.etty) ctx.issues?.push(tOut('Topraklama ağı ({v}): Em = {v2} V > UTp = {v3} V', { v: utpTag(r, true), v2: f(r.Em, 1), v3: f(r.UTp, 0) }));
  } else {
    if (r.utp?.method) reportFinding(ctx, { code: 'TOPRAK.VERI', severity: 'unchecked', message: tOut('Topraklama ağı: izin verilen dokunma gerilimi (UTp) belirlenemedi, yönetmeliğe uygunluk kontrol edilemedi'), clause: '', fix: null });
    else ctx.optional?.push(`${tOut('Topraklama ağı')}: UTp (EN 50522)`); // bölüm "kontrolü yapılmamıştır" yazar: sonuçta da adıyla
    D.para(tOut('İzin verilen dokunma gerilimi (UTp) belirlenemedi ({text}) — EN 50522 / Topraklamalar Yönetmeliği kontrolü bu raporda yapılmamıştır.', { text: r.utp?.textOut || tOut('girilmedi') }), 8.5, { color: WARNC, gap: 0.6 });
  }
  for (const tl of r.warningsOut || r.warnings) D.para(tOut('Uyarı: ') + toOut(tl), 8, { color: WARNC, gap: 0.4 });
  D.para(tOut(NOTE_SRC), 7.8, { color: '0.3 0.3 0.35' });
  const note = noteIssue(r, { out: true });
  if (note) { D.para(note.text, 8.5, { color: WARNC, gap: 0.6 }); reportFinding(ctx, { code: 'TOPRAK.NOT', severity: note.severity, message: note.text, clause: '', fix: null }); }
  if (r.undetermined && !r.utpOnly) {
    const m = r.utpBeyond ? tOut('Topraklama ağı: kontrol edilemedi, UTp eğrisi tf = {tf} s arıza süresini kapsamıyor (eğri daha kısa sürede bitiyor)', { tf: f(r.tUTp, 3) }) : r.dfUnknown ? tOut('Topraklama ağı (IEEE 80): kontrol edilemedi, Df ya da X/R girilmedi (ağ akımı daha büyük olabilir)') : tOut('Topraklama ağı (IEEE 80): girdiler denklemlerin geçerlilik aralığı dışında — sonuç güvenlik kanıtı sayılmaz');
    D.para(m, 9, { bold: true, color: WARNC, gap: 1 }); reportFinding(ctx, { code: 'TOPRAK.GIRDI', severity: 'unchecked', message: m, clause: '', fix: null });
  }
  if (!r.checks.touch) ctx.issues?.push(tOut('Topraklama ağı (IEEE 80): Em = {v} V > Edokunma,{w} = {v2} V', { v: f(r.Em, 1), w, v2: f(r.Etouch, 1) }));
  if (!r.checks.step) ctx.issues?.push(tOut('Topraklama ağı (IEEE 80): Es = {v} V > Eadım,{w} = {v2} V', { v: f(r.Es, 1), w, v2: f(r.Estep, 1) }));
});
