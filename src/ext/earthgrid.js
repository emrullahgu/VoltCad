// Topraklama ağı (IEEE Std 80-2013): Hesap sekmesi, TOPRAKAG komutu ve elektrik raporu bölümü.
// Hesap mantığı src/earthgrid.js içindedir (DOM'suz, test edilir).
import { registerCommand, registerTool, registerAction, registerMenuItem, registerCalc, registerReportSection, extData, getHost } from '../ext-api.js';
import { ieee80, calcSteps, rectFrame, entityRectFrame, gridEntities, LAYER, NOTE_LAYER, ROD_BLOCK } from '../earthgrid.js';
import { ensureSymbolBlock } from '../symbols.js';
import { linePath } from '../editor.js';
import { withEarthMethod, METHODS, DEFAULT_METHOD, EXT_KEY as EARTH_KEY } from '../earthing/method.js';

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
/** ieee80 hesabı (projenin topraklama yöntemi ve UTp(tf) eğrisiyle) */
export const egCalc = (st) => ieee80(withEarthMethod(st, getHost()?.project?.()));
let saveTimer = null;
const persist = () => { clearTimeout(saveTimer); saveTimer = setTimeout(() => { try { getHost()?.saveProject?.(); } catch { /* yok say */ } }, 250); };

// ---------------- Form ----------------
/** Girdi formu; yapısal seçimler (aralık/sayı, akım girişi) değişince kendini yeniden kurar */
function formView(st, { lockDims = false, onChange }) {
  const { h } = getHost();
  const wrap = h('div');
  const build = () => {
    const g = h('div', { class: 'prop-grid', style: 'margin-top:8px' });
    const sec = (t) => g.append(h('div', { style: 'grid-column:1/-1;margin-top:6px;font-weight:700;font-size:12px' }, t));
    const add = (l, el, title = null) => g.append(h('label', { title }, l), el);
    const inp = (k, a = {}) => h('input', { type: 'number', step: 'any', value: st[k] === '' || st[k] == null ? '' : String(st[k]), 'data-k': k, ...a,
      oninput: (e) => { st[k] = e.target.value === '' ? '' : +e.target.value; onChange(); } });
    const sel = (k, opts, rebuild = false) => h('select', { 'data-k': k, onchange: (e) => { const v = e.target.value; st[k] = v !== '' && !isNaN(+v) ? +v : v; if (rebuild) build(); onChange(); } },
      ...opts.map(([v, l]) => h('option', { value: String(v), selected: String(st[k]) === String(v) }, l)));
    sec('Toprak ve yüzey tabakası');
    add('Toprak özdirenci ρ [Ω·m]', inp('rho'), 'Homojen toprak kabulü; yerinde ölçümle (ör. Wenner) belirlenmeli');
    add('Yüzey özdirenci ρs [Ω·m]', inp('rhoS'), 'Yüzey tabakası malzemesinin (ör. kırma taş) ıslak özdirenci — ölçüm/üretici verisi (proje kabulü)');
    add('Yüzey kalınlığı hs [m]', inp('hs', { min: '0' }), '0: yüzey tabakası yok (Cs = 1, ρs = ρ)');
    sec('Ağ geometrisi (dikdörtgen)');
    const lock = lockDims ? { disabled: true, style: 'opacity:.6', title: 'Seçilen dikdörtgenden alındı' } : {};
    add('Ağ boyu Lx [m]', inp('Lx', lock));
    add('Ağ eni Ly [m]', inp('Ly', lock));
    add('İletken düzeni', sel('mode', [['D', 'Aralık D ile'], ['N', 'İletken sayıları ile']], true));
    if (st.mode === 'N') {
      add("x'e paralel iletken nX", inp('nX', { step: '1', min: '2' }), 'Her biri Lx boyunda, y yönünde eşit aralıklı');
      add("y'ye paralel iletken nY", inp('nY', { step: '1', min: '2' }), 'Her biri Ly boyunda, x yönünde eşit aralıklı');
    } else add('İletken aralığı D [m]', inp('D'), 'İletken sayıları gerçek aralık ≤ D olacak şekilde yukarı yuvarlanır');
    add('Gömülme derinliği h [m]', inp('h'));
    add('İletken çapı d [m]', inp('d', { step: '0.001' }));
    sec('Topraklama çubukları');
    add('Çubuk sayısı nR', inp('nR', { step: '1', min: '0' }));
    add('Çubuk boyu Lr [m]', inp('Lr'));
    add('Çubuk yerleşimi', sel('rodPlace', [['perimeter', 'Köşeler + çevre (Kii = 1)'], ['interior', 'Yalnız iç bölge (köşe/çevrede yok)']]));
    sec('Arıza akımı ve süreler');
    add('Ağ akımı girişi', sel('igMode', [['direct', 'IG doğrudan'], ['fault', 'If, Sf, Df ile (IG = Df·Sf·If)']], true));
    if (st.igMode === 'fault') {
      add('If = 3I0 [A]', inp('If'), 'Simetrik toprak arıza akımı (etkin değer); gelecekteki sistem büyümesi payı dahil edilmeli');
      add('Sf (proje kabulü)', inp('Sf', { step: '0.01' }), 'Akım bölme katsayısı: ağdan toprağa akan / toplam arıza akımı');
      add('Df (boş: X/R ile)', inp('Df', { step: '0.001', placeholder: 'X/R ile hesapla' }), 'Azalma katsayısı; boş ve X/R de boşsa Df = 1 alınır');
      add('X/R (arıza yeri)', inp('XR', { placeholder: 'isteğe bağlı' }));
      add('Frekans f [Hz]', inp('f'));
    } else add('Ağ akımı IG [A]', inp('IG'), 'Ağ ile çevre toprak arasında akan en büyük akım');
    add('Arıza süresi tf [s]', inp('tf', { step: '0.01' }), 'Df hesabında kullanılır');
    add('Şok süresi ts [s]', inp('ts', { step: '0.01' }), 'İzin verilen vücut akımı/gerilimi için');
    add('Kontrol ölçütü', sel('weight', [[50, '50 kg vücut ağırlığı (proje kabulü)'], [70, '70 kg vücut ağırlığı (proje kabulü)']]));
    sec('İzin verilen dokunma gerilimi UTp(tf) — yöntem profili');
    const es = earthSetting();
    const curM = es?.method || '';
    add('Topraklama yöntemi (proje)', h('select', { 'data-k': 'earthMethod', onchange: (e) => { const x = earthSetting(true); if (x) x.method = e.target.value || null; onChange(); } },
      h('option', { value: '', selected: !curM }, '— seçilmedi (yalnız elle UTp) —'),
      ...METHODS.map((m) => h('option', { value: m.id, selected: m.id === curM }, m.label))), 'UTp(tf) eğrisinin tek seçim yeri (TOPRAKYONTEM ile eğri noktaları, kaynak ve doğrulama düzenlenir). Profil değişince UTp kaynağı raporda yazılır.');
    add('Azalma katsayısı r', inp('rFactor', { step: '0.01', placeholder: st.igMode === 'fault' ? 'boş: Sf' : 'boş: 1' }), 'EN 50522: UE = r·IE·ZE. Kablo ekranı / toprak iletkenleriyle dönen payın dışında toprağa akan oran (0 < r ≤ 1)');
    add('Elle UTp [V] (boş: eğriden)', inp('UTp', { placeholder: 'boş: profil eğrisinden' }), 'Girilirse profil eğrisi yerine bu değer kullanılır (eski projelerle uyumlu). Boşsa seçilen profilin UTp(tf) eğrisinden log-log enterpolasyonla okunur (tf boşsa ts).');
    const rep = h('input', { type: 'checkbox', checked: !!st.report, onchange: (e) => { st.report = e.target.checked; onChange(); } });
    wrap.replaceChildren(g, h('label', { class: 'chk' }, rep, 'Elektrik hesap raporuna ekle (3A. Ek hesaplar)'));
  };
  build();
  return wrap;
}

const WARN = 'color:#c98a00';
/** Ayrıntılı sonuç (Hesap sekmesi) */
function resultNodes(r, { full = true } = {}) {
  const { h, fmt } = getHost();
  if (!r.ok) return r.errors.map((e) => h('div', { class: 'bad' }, e));
  const out = [];
  if (full) {
    for (const s of calcSteps(r)) {
      if (s.group) { out.push(h('div', { style: 'margin-top:8px;font-weight:700' }, s.group)); continue; }
      if (s.v == null) { out.push(h('div', {}, `${s.sym}: ${s.formula}`)); continue; }
      out.push(h('div', {}, `${s.sym} = `, h('b', {}, `${fmt(s.v, s.dg)}${s.unit ? ' ' + s.unit : ''}`), s.eq ? h('span', { style: 'color:var(--muted)' }, `   [Denk. ${s.eq}]`) : null,
        h('div', { style: 'color:var(--muted);font-size:11px;padding-left:10px;line-height:1.35' }, s.formula)));
    }
  } else {
    out.push(h('div', {}, `${r.g.nX} + ${r.g.nY} iletken (Dx ${fmt(r.g.Dx, 2)} m, Dy ${fmt(r.g.Dy, 2)} m), LC = ${fmt(r.g.LC, 1)} m, ${r.nR} çubuk × ${fmt(r.Lr, 2)} m`));
    out.push(h('div', {}, `Cs = ${fmt(r.Cs, 4)}   Rg = ${fmt(r.Rg, 3)} Ω   IG = ${fmt(r.IG, 0)} A   GPR = ${fmt(r.GPR, 0)} V`));
  }
  out.push(...checkNodes(r));
  return out;
}
function checkNodes(r) {
  const { h, fmt } = getHost();
  const w = r.weight, out = [h('div', { style: 'margin-top:8px;font-weight:700' }, `Kontrol (${w} kg ölçütü)`)];
  const line = (lbl, v, lim, limLbl, ok) => h('div', {}, `${lbl} = ${fmt(v, 1)} V ${ok ? '≤' : '>'} ${limLbl} = ${fmt(lim, 1)} V  `, h('span', { class: ok ? 'ok' : 'bad' }, ok ? 'UYGUN' : 'UYGUN DEĞİL'));
  out.push(line('Em', r.Em, r.Etouch, `Edokunma,${w}`, r.checks.touch));
  out.push(line('Es', r.Es, r.Estep, `Eadım,${w}`, r.checks.step));
  if (r.UTp != null) {
    out.push(h('div', { style: 'color:var(--muted);font-size:11px' }, r.utp?.text || ''));
    out.push(line('Em', r.Em, r.UTp, `UTp (${utpTag(r)})`, r.checks.etty));
    if (r.UE != null) out.push(h('div', {}, `UE = r·IE·ZE = ${fmt(r.UE, 0)} V ${r.checks.ue ? '≤' : '>'} UTp = ${fmt(r.UTp, 0)} V${r.checks.ue ? ' — dokunma gerilimi ayrıca kanıtlanmasa da olur (EN 50522)' : ' — Em ≤ UTp ile kanıtlanmalı'}`));
    out.push(h('div', {}, `GPR = ${fmt(r.GPR, 0)} V ${r.checks.ettyGpr ? '≤' : '>'} UTp = ${fmt(r.UTp, 0)} V${r.checks.ettyGpr ? '' : ' — yönetmelikteki ek önlemler / ayrıntılı dokunma gerilimi ölçümü gerekir'}`));
  } else out.push(h('div', { style: WARN }, `⚠ İzin verilen dokunma gerilimi (UTp) belirlenemedi: ${r.utp?.text || 'girilmedi'} — TOPRAKYONTEM ile eğri girin ya da elle UTp yazın`));
  out.push(h('div', {}, r.checks.gpr
    ? `GPR = ${fmt(r.GPR, 0)} V ≤ Edokunma,${w}: ağ dokunma gerilimini aşacak potansiyele yükselmez (ayrıntılı analiz gerekmez)`
    : `GPR = ${fmt(r.GPR, 0)} V > Edokunma,${w}: ağ (Em) ve adım (Es) kontrolü belirleyicidir`));
  out.push(h('div', { style: 'margin-top:4px' }, h('span', { class: r.safe ? 'ok' : 'bad' }, r.safe
    ? `Tasarım IEEE 80 adım ve dokunma gerilimi ölçütlerini${r.UTp != null ? ` ve UTp sınırını (${utpTag(r)})` : ''} sağlıyor`
    : 'Tasarım ölçütleri sağlamıyor — aralığı küçültün, çubuk / iletken ekleyin, yüzey tabakası kullanın veya IG\'yi azaltın')));
  for (const t of r.warnings) out.push(h('div', { style: WARN }, '⚠ ' + t));
  return out;
}

/** UTp kaynağının kısa adı */
const utpTag = (r) => (r.utp?.source === 'curve' ? `${r.utp.method === 'tr' ? 'TR yönetmelik' : 'EN 50522'} eğrisi${r.utp.unverified ? ', doğrulanmadı' : ''}` : 'elle');
const NOTE = 'IEEE Std 80-2013 basitleştirilmiş denklemleri: homojen toprak, eşit aralıklı dikdörtgen ağ. Denklem numarası yalnız kesin bilinen bağıntılarda verilmiştir (27, 29, 30, 32, 33, 52); '
  + 'diğerleri numarasız yazılmıştır, standart metniyle karşılaştırın. ρ yerinde ölçümle belirlenmeli; çok katmanlı toprak, düzensiz ağ veya geçerlilik sınırları dışındaki durumlarda bilgisayar destekli analiz gerekir. '
  + 'ρs, hs, Sf, Df ve vücut ağırlığı (50/70 kg) proje kabulüdür; varsayılan değerler yalnız örnektir. İletken kesiti (ısıl dayanım) ve aktarılan potansiyeller bu hesapta yoktur. '
  + 'Türkiye\'deki projelerde izin verilen dokunma gerilimi için "Elektrik Tesislerinde Topraklamalar Yönetmeliği" (arıza süresine bağlı UTp eğrisi) esas alınır; IEEE 80 sınırları karşılaştırma amaçlıdır. '
  + 'UTp yönetmelikten okunup girildiğinde Em ve GPR bu değerle ayrıca karşılaştırılır; girilmemişse yönetmelik kontrolü yapılmamıştır.';

// ---------------- Hesap sekmesi ----------------
registerCalc({
  key: 'ieee80',
  label: 'IEEE 80 topraklama ağı (adım / dokunma)',
  render() {
    const H = getHost(), { h } = H;
    const st = egState();
    const res = h('div', { class: 'result', 'data-eg': 'result' });
    const upd = () => { persist(); res.replaceChildren(...resultNodes(egCalc(st))); };
    const draw = h('button', { class: 'btn small', title: 'Çizimde bir dikdörtgen seçin veya iki köşe gösterin', onclick: () => H.editor.run('TOPRAKAG') },'Ağı çizime yerleştir (TOPRAKAG)');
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
  if (app.inLayout) { app.message('TOPRAKAG paftada kullanılamaz — Model sekmesine geçin', true); return; }
  if (!drawingOpen()) { app.message('Önce bir çizim açın ya da "Boş çizim" oluşturun', true); return; }
  const fr = selectedRect(ed);
  if (fr) { openGridDialog(fr); return; }
  ed.run('earthgridpick');
});
registerTool('earthgridpick', (ed) => {
  const t = {
    prompt: 'TOPRAKAG — Ağ sınırı dikdörtgenini (kapalı polyline) tıklayın veya ilk köşeyi belirleyin',
    pts: [],
    base: () => t.pts[0],
    corners(a, p) { const ua = ed.toU(a), up = ed.toU(p); return [[ua[0], ua[1]], [up[0], ua[1]], [up[0], up[1]], [ua[0], up[1]]].map((u) => ed.toW(u)); },
    onPoint(p) {
      if (!t.pts.length) {
        const id = ed.hitTest(p[0], p[1], ed.tol(5), (it) => !!isRectPoly(it.e, ed));
        if (id != null) { const fr = isRectPoly(ed.doc.items.get(id).e, ed); ed.finishTool(); openGridDialog(fr); return; }
        t.pts.push(p); ed.setPrompt('TOPRAKAG — Karşı köşe (@en,boy)'); return;
      }
      const fr = rectFrame(t.corners(t.pts[0], p).map(([x, y]) => ({ x, y })), ucsRef(ed));
      if (!fr) { ed.app.message('Geçersiz dikdörtgen (sıfır boyut)', true); return; }
      ed.finishTool();
      openGridDialog(fr);
    },
    preview(ctx, r, c) { if (t.pts.length) { const q = t.corners(t.pts[0], c); linePath(ctx, r, [...q, q[0]]); } },
  };
  return t;
});
registerMenuItem({ label: 'Topraklama ağı (IEEE 80)…', kbd: 'TOPRAKAG', run: () => getHost().editor.run('TOPRAKAG') });

/** Dikdörtgen seçildikten sonra: parametreler, özet ve çizim */
function openGridDialog(frame) {
  const H = getHost(), { h, fmt } = H;
  const toM = H.unitMm() / 1000;
  const st = egState();
  st.Lx = +(frame.Lx * toM).toFixed(6);
  st.Ly = +(frame.Ly * toM).toFixed(6);
  persist();
  const unit = H.editor.unitName?.() || 'birimsiz (mm kabul)';
  return H.openDlg((f, resolve, close) => {
    const sum = h('div', { class: 'result', 'data-eg': 'summary', style: 'max-height:24vh;overflow:auto' });
    let r = null;
    const upd = () => { persist(); r = egCalc(st); sum.replaceChildren(...resultNodes(r, { full: false })); };
    const place = () => {
      r = egCalc(st);
      if (!r.ok) { H.toast(r.errors[0], true); return; }
      const doc = H.doc;
      ensureSymbolBlock(doc, ROD_BLOCK);
      if (!doc.layers.has(LAYER)) doc.addLayer(LAYER, '#00ff00');
      if (!doc.layers.has(NOTE_LAYER)) doc.addLayer(NOTE_LAYER, '#00ff7f');
      const out = gridEntities(frame, r, { toM, fmt: (v) => fmt(v, 2) });
      doc.addEntities(`Topraklama ağı: ${out.lines} iletken, ${out.rods} çubuk`, out.ents);
      st.report = true;
      persist();
      H.renderLayers?.();
      H.toast(`Topraklama ağı çizildi: ${out.lines} iletken, ${out.rods} çubuk — Em ${fmt(r.Em, 0)} V ${r.checks.touch ? '≤' : '>'} ${fmt(r.Etouch, 0)} V, Es ${fmt(r.Es, 0)} V ${r.checks.step ? '≤' : '>'} ${fmt(r.Estep, 0)} V`, !r.safe);
      resolve(true); close();
    };
    f.append(h('h2', {}, 'Topraklama ağı yerleştir (IEEE Std 80-2013)'),
      h('div', { class: 'muted', style: 'font-size:12px' }, `Seçilen dikdörtgen: ${fmt(st.Lx, 3)} × ${fmt(st.Ly, 3)} m (çizim birimi: ${unit}). İletkenler ve çubuklar ${LAYER} katmanına, sonuç notu ${NOTE_LAYER} katmanına çizilir.`),
      h('div', { style: 'max-height:38vh;overflow:auto;padding-right:6px' }, formView(st, { lockDims: true, onChange: upd })),
      sum,
      h('p', { class: 'note' }, 'Ayrıntılı bağıntılar ve ara değerler: Hesap sekmesi → "IEEE 80 topraklama ağı". ' + NOTE.split('. ').slice(-1)[0]),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, 'Vazgeç'),
        h('button', { class: 'btn primary', type: 'button', 'data-eg': 'place', onclick: place }, 'Ağı çiz')));
    upd();
  });
}

// ---------------- Elektrik hesap raporu ----------------
const OK = '0.05 0.5 0.2', BAD = '0.78 0.1 0.1', WARNC = '0.55 0.4 0.05';
registerReportSection((D, ctx = {}) => {
  const st = getHost()?.project?.()?.ext?.[KEY];
  if (!st?.report) return;
  const f = ctx.f || ((v, d = 2) => (v == null || !isFinite(v) ? '—' : (+v).toLocaleString('tr-TR', { maximumFractionDigits: d })));
  const r = egCalc(st);
  D.heading('Topraklama ağı — IEEE Std 80-2013 adım ve dokunma gerilimleri', 2);
  if (!r.ok) {
    D.para('Hesap yapılamadı: ' + r.errors.join('; '), 9, { color: BAD });
    ctx.issues?.push('Topraklama ağı (IEEE 80): girdiler eksik/hatalı');
    return;
  }
  D.kv([
    ['Toprak özdirenci ρ', `${f(r.rho, 1)} Ω·m (homojen toprak)`],
    ['Yüzey tabakası', r.surface ? `ρs = ${f(r.rhoS, 0)} Ω·m, hs = ${f(r.hs, 3)} m` : 'yok (Cs = 1)'],
    ['Ağ', `${f(r.g.Lx, 2)} × ${f(r.g.Ly, 2)} m, ${r.g.nX} + ${r.g.nY} iletken (Dx = ${f(r.g.Dx, 2)} m, Dy = ${f(r.g.Dy, 2)} m), h = ${f(r.h, 2)} m, d = ${f(r.d * 1000, 1)} mm`],
    ['Çubuklar', r.nR ? `${r.nR} adet × ${f(r.Lr, 2)} m, ${r.rodsPerimeter ? 'köşeler ve çevre boyunca' : 'yalnız iç bölgede'}` : 'yok'],
    ['Ağ akımı', r.Ig != null ? `If = ${f(r.If, 0)} A, Sf = ${f(r.Sf, 3)}, Df = ${f(r.Df, 4)} → IG = ${f(r.IG, 1)} A` : `IG = ${f(r.IG, 1)} A (girdi)`],
    ['Süreler', `ts = ${f(r.ts, 3)} s${r.tf ? `, tf = ${f(r.tf, 3)} s` : ''}`],
    ['Kontrol ölçütü', `${r.weight} kg vücut ağırlığı (proje kabulü)`],
  ], 8.5, 40);
  const rows = [];
  for (const s of calcSteps(r, { out: true })) {
    if (s.group) { rows.push({ cells: ['', s.group, '', ''], bold: true, fill: '0.93 0.95 0.98' }); continue; }
    rows.push([s.sym, s.formula, s.v == null ? '' : `${f(s.v, s.dg)}${s.unit ? ' ' + s.unit : ''}`, s.eq ? `(${s.eq})` : '']);
  }
  D.table([{ t: 'Büyüklük', w: 15 }, { t: 'Bağıntı', w: 60 }, { t: 'Değer', w: 17, align: 'right' }, { t: 'Denk.', w: 8, align: 'center' }], rows, { pt: 7.2, zebra: false });
  const w = r.weight;
  D.para(`Em = ${f(r.Em, 1)} V ${r.checks.touch ? '≤' : '>'} Edokunma,${w} = ${f(r.Etouch, 1)} V — ${r.checks.touch ? 'UYGUN' : 'UYGUN DEĞİL'}`, 9, { bold: true, color: r.checks.touch ? OK : BAD, gap: 0.6 });
  D.para(`Es = ${f(r.Es, 1)} V ${r.checks.step ? '≤' : '>'} Eadım,${w} = ${f(r.Estep, 1)} V — ${r.checks.step ? 'UYGUN' : 'UYGUN DEĞİL'}`, 9, { bold: true, color: r.checks.step ? OK : BAD, gap: 0.6 });
  D.para(`GPR = IG·Rg = ${f(r.GPR, 0)} V ${r.checks.gpr ? '≤' : '>'} Edokunma,${w}`, 8.5, { gap: 1 });
  if (r.UTp != null) {
    D.para(`UTp kaynağı: ${r.utp?.text || '—'}`, 8.2, { gap: 0.4 });
    D.para(`${utpTag(r)}: Em = ${f(r.Em, 1)} V ${r.checks.etty ? '≤' : '>'} UTp = ${f(r.UTp, 0)} V — ${r.checks.etty ? 'UYGUN' : 'UYGUN DEĞİL'}; GPR ${r.checks.ettyGpr ? '≤' : '>'} UTp`, 9, { bold: true, color: r.checks.etty ? OK : BAD, gap: 0.6 });
    if (r.UE != null) D.para(`UE = r·IE·ZE = ${f(r.rFactor, 3)}·${f(r.IE, 0)} A·${f(r.Rg, 3)} Ω = ${f(r.UE, 0)} V ${r.checks.ue ? '≤' : '>'} UTp (EN 50522)`, 8.5, { gap: 0.6 });
    if (!r.checks.etty) ctx.issues?.push(`Topraklama ağı (${utpTag(r)}): Em = ${f(r.Em, 1)} V > UTp = ${f(r.UTp, 0)} V`);
  } else {
    D.para(`İzin verilen dokunma gerilimi (UTp) belirlenemedi (${r.utp?.text || 'girilmedi'}) — EN 50522 / Topraklamalar Yönetmeliği kontrolü bu raporda yapılmamıştır.`, 8.5, { color: WARNC, gap: 0.6 });
  }
  for (const t of r.warnings) D.para('Uyarı: ' + t, 8, { color: WARNC, gap: 0.4 });
  D.para(NOTE, 7.8, { color: '0.3 0.3 0.35' });
  if (!r.checks.touch) ctx.issues?.push(`Topraklama ağı (IEEE 80): Em = ${f(r.Em, 1)} V > Edokunma,${w} = ${f(r.Etouch, 1)} V`);
  if (!r.checks.step) ctx.issues?.push(`Topraklama ağı (IEEE 80): Es = ${f(r.Es, 1)} V > Eadım,${w} = ${f(r.Estep, 1)} V`);
});
