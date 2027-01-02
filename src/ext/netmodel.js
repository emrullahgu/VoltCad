// Ağ modeli + işletme modları arayüzü (ISLETMEMODU). Saf mantık: src/net/model.js, src/net/opmodes.js
// Belge: docs/features/netmodel.md
//   ISLETMEMODU, İŞLETMEMODU, ISLETMEMODLARI, OPMODE, OPMODES      işletme modu matrisi (şalter × mod), mod ekle / öner / sil
//   AGMODELI, AĞMODELİ, NETMODEL                                    kaynaklar (trafo, jeneratör, KGK…), kuplajlar, sistem tipi, CEP, kutup
//   TOPRAKLAMADENETIM, SISTEMTIPIDENETIM, EARTHINGCHECK             TN-S CEP / 4 kutup / PEN ve mod başına topoloji bulguları
// Kalıcılık: doc.net (model belgesi) → .vcad docExt.net (registerNativeHook). Değişiklikler tek geri alma adımıdır.
import { registerCommand, registerAction, registerMenuItem, registerNativeHook, registerLispInstaller, getHost, drawingName } from '../ext-api.js';
import { buildNetGraph } from '../netgraph.js';
import { sym } from '../lisp.js';
import {
  buildNetModel, normalizeNet, serializeNet, EARTHING, SOURCE_KINDS, SOURCE_DEFAULTS, SOURCE_ROLE, PARAM_LABELS, switchList, netLabel,
  sourceEquivalent, modelSummary, natural,
} from '../net/model.js';
import { analyze, suggestModes, modeMatrix, modesCsv, switchState, MODE_KINDS, NORMAL_MODE, feedPath } from '../net/opmodes.js';
import { keepFocus } from '../ui/keepfocus.js';
import { t, tn, numLocale, localeNum, tc } from '../i18n.js';

/** Şalterin ağdaki görevi (src/net/model.js switches[].role) */
const SWITCH_ROLE = { incomer: t('kaynak girişi'), main: t('ana şalter'), feeder: t('besleme çıkışı'), circuit: t('devre şalteri') };

// ---------------- kalıcılık ----------------
registerNativeHook({
  key: 'net',
  save: (doc) => serializeNet(doc.net),
  load: (doc, data) => { doc.net = data ? normalizeNet(data) : null; },
});

// ---------------- kayıtlar ----------------
registerCommand(['ISLETMEMODU', 'İŞLETMEMODU', 'ISLETMEMODLARI', 'İŞLETMEMODLARI', 'OPMODE', 'OPMODES', 'OPERATINGMODES'], 'netopmodes');
registerCommand(['AGMODELI', 'AĞMODELİ', 'AGMODEL', 'NETMODEL'], 'netmodel');
registerCommand(['TOPRAKLAMADENETIM', 'TOPRAKLAMADENETİM', 'SISTEMTIPIDENETIM', 'SİSTEMTİPİDENETİM', 'EARTHINGCHECK'], 'netearthcheck');
registerAction('netopmodes', () => guard(() => netDialog('modes')));
registerAction('netmodel', () => guard(() => netDialog('model')));
registerAction('netearthcheck', () => guard(() => netDialog('check')));
registerMenuItem({ label: t('İşletme modları — ISLETMEMODU'), kbd: 'ISLETMEMODU', run: () => getHost().editor.run('netopmodes') });
registerMenuItem({ label: t('Ağ modeli: kaynak, kuplaj, sistem tipi — AGMODELI'), run: () => getHost().editor.run('netmodel') });

// LISP: (vc:opmode-list) → ("id" …) · (vc:opmode-set "id") → T / nil · (vc:opmode) → etkin mod kimliği
registerLispInstaller((lisp) => {
  if (typeof lisp?.def !== 'function') return;
  const T = sym('T');
  lisp.def('VC:OPMODE-LIST', () => (netOf().modes || []).map((m) => m.id));
  lisp.def('VC:OPMODE', () => netOf().activeMode ?? null);
  lisp.def('VC:OPMODE-SET', ([a]) => { const N = netOf(); if (!N.modes.some((m) => m.id === String(a))) return null; commitNet({ ...N, activeMode: String(a) }, t('Etkin işletme modu')); return T; });
});

function guard(fn) {
  const H = getHost();
  Promise.resolve().then(fn).catch((err) => { console.error(err); H.toast(t('Ağ modeli: {message}', { message: err.message }), true); });
}

// ---------------- model erişimi (diğer birimler için) ----------------
const mdoc = () => getHost().modelDoc || getHost().doc;
/** Belgenin ağ verisi (normalize edilmiş kopya) */
export function netOf(doc = mdoc()) { return normalizeNet(doc?.net); }
/** Geçerli çizim + pano projesi + doc.net'ten model */
/** P: etkin proje yerine kullanılacak pano listesi ve kaynak (rapor kendi listesiyle hesaplar) */
export function currentModel(net = null, P = getHost().project()) {
  const H = getHost();
  const G = buildNetGraph(H.modelDoc, P);
  return buildNetModel({ project: P, graph: G, net: net ?? mdoc()?.net });
}
/** Etkin modun topolojisi (yük akışı / kısa devre birimleri için) */
export function activeTopology() {
  const M = currentModel();
  const A = analyze(M);
  const id = M.net.activeMode;
  return { M, A, T: A.topo.get(id) || A.topo.values().next().value };
}
/**
 * doc.net'i tek geri alma adımıyla değiştirir. Veri model belgesinde (modelDoc) durur; geri alma adımı ise ETKİN
 * belgeye (H.doc — yerleşim sekmesinde kâğıt belgesi) yazılır: UNDO / Ctrl+Z etkin belgenin yığınını geri alır.
 */
export function commitNet(next, label = t('Ağ modeli')) {
  const d = mdoc();
  const active = getHost().doc || d;
  const clone = (v) => (v == null ? null : JSON.parse(JSON.stringify(v)));
  const before = clone(d.net ?? null);
  const after = normalizeNet(next);
  const apply = (v) => { d.net = clone(v); getHost().renderer?.request?.(); };
  apply(after);
  active.commit(label, [], { undo: () => { apply(before); d.dirty = true; }, redo: () => { apply(after); d.dirty = true; } });
  d.dirty = true;
  return after;
}

// ---------------- diyalog ----------------
const nf = (v, d = 2) => (v == null || v === '' || !isFinite(+v) ? '—' : localeNum(+v, numLocale(), d));
const SEV = { error: [t('Hata'), 'var(--danger)'], dimfail: [t('Boyutlandırma'), 'var(--danger)'], warn: [t('Uyarı'), 'var(--warn)'], unchecked: [t('Kontrol edilemedi'), 'var(--unchecked)'], info: [t('Bilgi'), 'var(--muted)'] };
const fileBase = () => String(drawingName() || 'cizim').replace(/\.[^.]+$/, '') || 'cizim';
function sized(H, width, build) {
  const dlg = H.$('#dlg');
  const prev = dlg?.style?.width;
  if (dlg?.style) dlg.style.width = width;
  return H.openDlg(build).finally(() => { if (dlg?.style) dlg.style.width = prev; });
}
const newId = (N, prefix) => { const used = new Set([...N.sources.map((s) => s.id), ...N.couplings.map((c) => c.id)]); let i = 1; while (used.has(`${prefix}${i}`)) i++; return `${prefix}${i}`; };

/** Silinen kaynağın / kuplajın şalter durumu modlarda kalmasın: aynı kimliği (K1) alan yeni kuplaj eski modda kendiliğinden kapanırdı. Yalnız bu kuplaj için önerilmiş mod da silinir */
function dropSwitch(D, x) {
  if (!x) return;
  const q = `Q:${x.id}`, hit = D.modes.filter((m) => q in m.sw);
  for (const m of hit) delete m.sw[q];
  const cut = D.modes.filter((m) => m.id.startsWith(`CUT-${x.id}-`)), kept = hit.filter((m) => !cut.includes(m)), nm = (L) => L.map((m) => m.name).join(', ');
  D.modes = D.modes.filter((m) => !cut.includes(m));
  delete D.switches[q]; for (const k of [`K:${x.id}`, `I:${x.id}`]) delete D.lines[k];
  const said = [cut.length ? t('{name} için önerilmiş işletme modları da silindi: {modes}.', { name: x.name || x.id, modes: nm(cut) }) : '',
    kept.length ? t('{name} işletme modlarından da çıkarıldı ({modes}). Modları "İşletme modları" sekmesinde denetleyin.', { name: x.name || x.id, modes: nm(kept) }) : ''].filter(Boolean).join(' ');
  if (said) getHost().toast?.(said);
}

/**
 * Tek diyalog, üç görünüm: 'model' (kaynak / kuplaj / sistem), 'modes' (matris), 'check' (bulgular + mod özeti).
 * Düzenlemeler taslak üzerinde yapılır; "Kaydet" doc.net'e tek geri alma adımıyla yazar.
 */
export async function netDialog(view = 'modes') {
  const H = getHost(), { h } = H;
  const project = H.project();
  const G = buildNetGraph(H.modelDoc, project);
  let draft = netOf();
  let dirty = false;
  let showCircuits = false;
  const model = () => buildNetModel({ project, graph: G, net: draft });
  return sized(H, 'min(1100px, 98vw)', (f, resolve, close) => {
    const body = h('div', {});
    const end = () => { resolve(null); close(); };
    const edit = (fn) => { fn(draft); draft = normalizeNet(draft); dirty = true; render(); };
    const sel = (value, opts, onchange, attrs = {}) => h('select', { onchange: (e) => onchange(e.target.value), ...attrs }, ...opts.map(([v, l]) => h('option', { value: v, selected: String(v) === String(value ?? '') }, l)));
    const numIn = (value, onchange, w = '70px') => h('input', { type: 'number', step: 'any', value: value == null ? '' : String(value), style: `width:${w}`, onchange: (e) => onchange(e.target.value === '' ? null : +e.target.value) });
    const txtIn = (value, onchange, w = '90px') => h('input', { type: 'text', value: value ?? '', style: `width:${w}`, onchange: (e) => onchange(e.target.value) });
    const td = (...k) => h('td', {}, ...k);
    const th = (...k) => h('th', {}, ...k);
    const tabBtn = (k, l) => h('button', { class: 'btn small' + (view === k ? ' primary' : ''), type: 'button', onclick: () => { view = k; render(); } }, l);

    const keep = keepFocus(body);
    const render = () => keep(draw);
    function draw() {
      const M = model();
      const A = analyze(M);
      const S = modelSummary(M);
      body.replaceChildren(
        h('h2', {}, t('Ağ modeli ve işletme modları')),
        h('p', { class: 'muted', style: 'font-size:12px' }, t('{counts} · Bulgular: {findings}{dirty}', { counts: [tn('{n} kaynak', S.sources), tn('{n} bara', S.buses), tn('{n} kuplaj', S.couplings), tn('{n} devre ({kW} kW bağlı)', S.loads, { kW: nf(S.kW, 3) }), tn('{n} şalter', S.switches)].join(', '), findings: [tn('{n} hata', A.counts.error), tn('{n} uyarı', A.counts.warn), tn('{n} kontrol edilemedi', A.counts.unchecked)].join(', '), dirty: dirty ? t(' · kaydedilmemiş değişiklik var') : '' })),
        h('div', { class: 'actions', style: 'justify-content:flex-start;gap:6px;margin:0 0 8px' }, tabBtn('model', t('Kaynaklar ve sistem')), tabBtn('modes', t('İşletme modları')), tabBtn('check', t('Denetim ({n})', { n: A.counts.error + A.counts.warn }))),
        view === 'model' ? modelView(M) : view === 'modes' ? modesView(M, A) : checkView(M, A),
        h('div', { class: 'actions', style: 'flex-wrap:wrap' },
          h('button', { class: 'btn', type: 'button', onclick: () => H.saveBlob(`${fileBase()}_isletme_modlari.csv`, modesCsv(M, A), 'text/csv', [{ name: 'CSV (Excel)', extensions: ['csv'] }]) }, t('CSV')),
          h('span', { style: 'flex:1' }),
          h('button', { class: 'btn', type: 'button', onclick: end }, dirty ? t('Vazgeç') : t('Kapat')),
          h('button', { class: 'btn primary', type: 'button', disabled: !dirty, onclick: () => { commitNet(draft, t('Ağ modeli / işletme modları')); dirty = false; H.toast(t('Ağ modeli kaydedildi (.vcad ile saklanır)')); render(); } }, t('Kaydet'))));
    }

    // ---- kaynaklar, kuplajlar, sistem tipi, CEP
    function modelView(M) {
      const buses = [...M.nodes.values()].filter((n) => n.kind === 'bus').map((n) => n.name).sort(natural);
      const busOpts = [['', '—'], ...buses.map((b) => [b, b])];
      const earthOpts = (blank) => [['', blank], ...EARTHING.map((e) => [e, e])];
      const nEarthOpts = [['', '—'], ['cep', t('CEP\'te')], ['local', t('kaynakta (N-PE köprüsü)')]];
      const polesOpts = [['', '—'], ['3', '3P'], ['4', '4P']];
      const ds = M.nodes.get(M.defaultSource);
      const dsw = switchList(M).filter((s) => M.branches.get(s.branch)?.source === ds.id);
      const eq = (n) => { const e = sourceEquivalent(n); return !e ? '—' : e.R != null ? `Z ≈ ${nf(Math.hypot(e.R, e.X) * 1000, 2)} mΩ` : `Ilim ≈ ${nf(e.Ilim, 0)} A`; };
      const WIDE = { style: 'min-width:92px' }, STATE = { style: 'min-width:130px' }; // parametre sütunu geniş: seçim kutuları okunmayacak kadar daralmasın
      const srcRows = draft.sources.map((s, i) => {
        const n = M.nodes.get(`SRC:${s.id}`);
        const keys = Object.keys(SOURCE_DEFAULTS[s.kind]);
        return h('tr', {},
          td(h('b', {}, s.id), h('br'), txtIn(s.name, (v) => edit((D) => { D.sources[i].name = v; }), '80px')),
          td(sel(s.kind, Object.entries(SOURCE_KINDS), (v) => edit((D) => { D.sources[i].kind = v; D.sources[i].params = { ...SOURCE_DEFAULTS[v] }; D.sources[i].role = SOURCE_ROLE[v]; }), STATE)),
          td(sel(s.role, [['normal', t('asıl')], ['backup', t('yedek')]], (v) => edit((D) => { D.sources[i].role = v; }), WIDE)),
          td(sel(s.bus, busOpts, (v) => edit((D) => { D.sources[i].bus = v; }), WIDE)),
          td(sel(s.earthing, earthOpts(`(${draft.system || 'TN-S'})`), (v) => edit((D) => { D.sources[i].earthing = v; }), WIDE)),
          td(sel(s.nEarth, nEarthOpts, (v) => edit((D) => { D.sources[i].nEarth = v; }))),
          td(...keys.map((k) => h('label', { style: 'display:inline-block;margin:0 6px 2px 0;font-size:11px' }, PARAM_LABELS[k], ' ', numIn(s.params[k], (v) => edit((D) => { D.sources[i].params[k] = v; }), '62px')))),
          td(sel(s.sw.poles, polesOpts, (v) => edit((D) => { D.sources[i].sw.poles = v ? +v : null; })), ' ', sel(s.sw.normal, [['closed', t('normalde kapalı')], ['open', t('normalde açık')]], (v) => edit((D) => { D.sources[i].sw.normal = v; }), STATE), h('br'), h('span', { class: 'muted', style: 'font-size:11px' }, n ? `${[...M.switches.values()].find((w) => w.branch === `I:${s.id}`)?.id || ''} · ${eq(n)}` : t('bağlanmadı'))),
          td(h('button', { class: 'btn small danger', type: 'button', onclick: () => edit((D) => { dropSwitch(D, D.sources.splice(i, 1)[0]); }) }, t('Sil'))));
      });
      const cpRows = draft.couplings.map((c, i) => h('tr', {},
        td(h('b', {}, c.id), h('br'), txtIn(c.name, (v) => edit((D) => { D.couplings[i].name = v; }), '80px')),
        td(sel(c.a, busOpts, (v) => edit((D) => { D.couplings[i].a = v; }))),
        td(sel(c.b, busOpts, (v) => edit((D) => { D.couplings[i].b = v; }))),
        td(sel(c.dir, [['none', t('iki yönlü')], ['a2b', t('yönlü (A → B)')]], (v) => edit((D) => { D.couplings[i].dir = v; }))),
        td(sel(c.poles, polesOpts, (v) => edit((D) => { D.couplings[i].poles = v ? +v : null; }))),
        td(sel(c.normal, [['open', t('normalde açık')], ['closed', t('normalde kapalı')]], (v) => edit((D) => { D.couplings[i].normal = v; }), STATE)),
        td(h('label', {}, h('input', { type: 'checkbox', checked: c.locked, onchange: (e) => edit((D) => { D.couplings[i].locked = e.target.checked; }) }), ' ' + t('kilitli'))),
        td(h('button', { class: 'btn small danger', type: 'button', onclick: () => edit((D) => { dropSwitch(D, D.couplings.splice(i, 1)[0]); }) }, t('Sil')))));
      const swRows = switchList(M).filter((s) => s.role !== 'coupling' && !(s.role === 'incomer' && M.branches.get(s.branch)?.source !== M.defaultSource)).map((s) => h('tr', {},
        td(s.label), td(SWITCH_ROLE[s.role] || s.role),
        td(sel(draft.switches[s.id]?.poles ?? '', polesOpts, (v) => edit((D) => { D.switches[s.id] = { ...(D.switches[s.id] || {}), poles: v ? +v : null }; }))),
        td(sel(draft.switches[s.id]?.normal ?? '', [['', `(${s.normal === 'open' ? tc('şalter', 'açık') : tc('şalter', 'kapalı')})`], ['closed', t('normalde kapalı')], ['open', t('normalde açık')]], (v) => edit((D) => { D.switches[s.id] = { ...(D.switches[s.id] || {}), normal: v || null }; }), STATE))));
      const busRows = buses.map((b) => {
        const o = draft.buses.find((x) => x.name === b);
        return h('tr', {}, td(b), td(sel(o?.sys || '', earthOpts(t('(kaynaktan)')), (v) => edit((D) => { const x = D.buses.find((y) => y.name === b); if (x) x.sys = v; else D.buses.push({ name: b, sys: v }); }))));
      });
      return h('div', { style: 'max-height:62vh;overflow:auto' },
        h('div', { class: 'section-title' }, t('Sistem')),
        h('table', { class: 'count-table' }, h('tbody', {},
          h('tr', {}, td(t('Varsayılan sistem tipi (IEC 60364-1 312.2)')), td(sel(draft.system, earthOpts(t('(TN-S varsayılır)')), (v) => edit((D) => { D.system = v; })))),
          h('tr', {}, td(t('Proje kaynağı: {name} — sistem tipi / yıldız noktası', { name: ds.name })), td(sel(draft.grid.earthing, earthOpts(t('(varsayılan)')), (v) => edit((D) => { D.grid.earthing = v; })), ' ', sel(draft.grid.nEarth, nEarthOpts, (v) => edit((D) => { D.grid.nEarth = v; })), h('span', { class: 'muted', style: 'font-size:11px' }, t(' giriş: {ids} · {eq}', { ids: dsw.map((s) => s.id).join(', ') || '—', eq: eq(ds) })
))),
          h('tr', {}, td(t('Proje kaynağı S"kQ min (MVA) · RQ/XQ')), td(numIn(draft.grid.params.SkQmin ?? null, (v) => edit((D) => { D.grid.params.SkQmin = v; })), ' ', numIn(draft.grid.params.RX ?? null, (v) => edit((D) => { D.grid.params.RX = v; })), h('span', { class: 'muted', style: 'font-size:11px' }, t(' (S"kQ max, Sr, uk, Pk pano projesinin kaynak bilgisinden)')))),
          h('tr', {}, td(t('Merkezi topraklama noktası (CEP) barası')), td(sel(draft.cep.bus, busOpts, (v) => edit((D) => { D.cep.bus = v; })), ' ', txtIn(draft.cep.note, (v) => edit((D) => { D.cep.note = v; }), '220px'))))),
        h('div', { class: 'section-title' }, t('Ek kaynaklar')),
        h('table', { class: 'count-table' }, h('thead', {}, h('tr', {}, ...[t('Kimlik / ad'), t('Tür'), t('Rol'), t('Bara'), tc('topraklama', 'Sistem'), t('Yıldız noktası'), t('Parametreler (katalogsuz)'), t('Giriş şalteri'), ''].map((x) => th(x)))), h('tbody', {}, ...srcRows)),
        h('div', { class: 'actions', style: 'justify-content:flex-start;gap:6px' },
          ...[['mvtrafo', 'TR', t('+ Trafo')], ['gen', 'G', t('+ Jeneratör')], ['ups', 'UPS', t('+ KGK')], ['pv', 'PV', t('+ FV')], ['storage', 'BAT', t('+ Depolama')]].map(([k, p, l]) =>
            h('button', { class: 'btn small', type: 'button', onclick: () => edit((D) => { const id = newId(D, p); D.sources.push({ id, kind: k, name: id, bus: buses[0] || '', params: { ...SOURCE_DEFAULTS[k] }, sw: {} }); }) }, l))),
        h('div', { class: 'section-title' }, t('Kuplajlar')),
        h('table', { class: 'count-table' }, h('thead', {}, h('tr', {}, ...[t('Kimlik / ad'), t('Bara A'), t('Bara B'), tc('doğrultu', 'Yön'), t('Kutup'), t('Normal'), tc('şalter', 'Kilit'), ''].map((x) => th(x)))), h('tbody', {}, ...cpRows)),
        h('div', { class: 'actions', style: 'justify-content:flex-start' }, h('button', { class: 'btn small', type: 'button', onclick: () => edit((D) => { const id = newId(D, 'K'); D.couplings.push({ id, name: id, a: buses[0] || '', b: buses[1] || '', normal: 'open' }); }) }, t('+ Kuplaj'))),
        h('div', { class: 'section-title' }, t('Pano şalterleri (kutup / normal durum)')),
        h('table', { class: 'count-table' }, h('thead', {}, h('tr', {}, ...[t('Şalter'), t('Rol'), t('Kutup'), t('Normal durum')].map((x) => th(x)))), h('tbody', {}, ...swRows)),
        h('div', { class: 'section-title' }, t('Bara sistem tipi (boş: besleyen kaynaktan)')),
        h('table', { class: 'count-table' }, h('tbody', {}, ...busRows)),
        h('p', { class: 'note' }, t('Parametreler katalogsuz ve değiştirilebilir varsayılanlardır (ör. KGK kısa devre sınırı 1,5·Ir ürün varsayılanıdır, standart değeri değildir). Asıl (normal) rollü ek kaynak, proje kaynağına başka bir kök pano kalıyorsa bağlandığı kök panonun ana şalterini giriş şalteri olarak devralır (proje kaynağı o panoyu artık beslemez). Yedek kaynak ya da tek kök pano: kaynak kendi Q şalteriyle aynı baraya bağlanır, proje kaynağının girişi korunur.')));
    }

    // ---- mod matrisi
    function modesView(M, A) {
      const modes = draft.modes.length ? draft.modes : [];
      const rows = modes.length ? modeMatrix(M, modes, { circuits: showCircuits }) : [];
      const cycle = (mi, sid) => edit((D) => {
        const m = D.modes[mi], cur = m.sw[sid];
        const norm = M.switches.get(sid)?.normal;
        if (cur == null) m.sw[sid] = norm === 'open' ? 'closed' : 'open';
        else delete m.sw[sid];
      });
      const head = h('tr', {}, th(t('Şalter')), th(t('Kutup')), ...modes.map((m, mi) => th(
        h('input', { type: 'radio', name: 'actmode', checked: draft.activeMode === m.id, title: t('Etkin mod'), onchange: () => edit((D) => { D.activeMode = m.id; }) }), ' ',
        txtIn(m.name, (v) => edit((D) => { D.modes[mi].name = v; }), '210px'), h('br'),
        sel(m.kind, Object.entries(MODE_KINDS), (v) => edit((D) => { D.modes[mi].kind = v; })),
        h('label', { style: 'font-size:11px;display:block' }, h('input', { type: 'checkbox', checked: m.allowParallel, onchange: (e) => edit((D) => { D.modes[mi].allowParallel = e.target.checked; }) }), t(' paralele izin')),
        h('label', { style: 'font-size:11px;display:block' }, h('input', { type: 'checkbox', checked: m.active, onchange: (e) => edit((D) => { D.modes[mi].active = e.target.checked; }) }), t(' hesaba kat')),
        h('button', { class: 'btn small danger', type: 'button', onclick: () => edit((D) => { D.modes.splice(mi, 1); if (D.activeMode === m.id) D.activeMode = D.modes[0]?.id ?? null; }) }, t('Sil')))));
      const body2 = rows.map((r) => h('tr', {}, td(r.sw.label), td(r.sw.poles ? `${r.sw.poles}P` : '—'), ...r.cells.map((c, mi) => h('td', {
        style: `cursor:pointer;text-align:center;${c.state === 'open' ? 'color:var(--danger);font-weight:700' : 'color:var(--ok)'}${c.explicit ? '' : ';opacity:max(.55, var(--dim-min))'}`,
        title: t('Tıkla: normal durumdan farklı yap / normale döndür'), onclick: () => cycle(mi, r.sw.id),
      }, c.state === 'open' ? tc('şalter', 'AÇIK') : tc('şalter', 'kapalı')))));
      const sumRow = (label, fn) => h('tr', {}, td(h('b', {}, label)), td(''), ...modes.map((m) => td(fn(A.topo.get(m.id), m))));
      return h('div', {},
        h('div', { style: 'max-height:56vh;overflow:auto' }, modes.length
          ? h('table', { class: 'count-table' }, h('thead', {}, head), h('tbody', {}, ...body2,
            sumRow(t('Enerjili kW'), (T) => (T ? nf(T.kWOn, 3) : t('hesaba katılmıyor'))),
            sumRow(t('Enerjisiz devre'), (T) => (T ? `${T.loadsOff.length} (${nf(T.kWOff, 3)} kW)` : '')),
            sumRow(t('Kaynaklar'), (T) => (T ? [...new Set(T.islands.filter((I) => I.energized && I.buses.length).flatMap((I) => I.sources))].map((s) => M.nodes.get(s).name).join(', ') : '')),
            sumRow(t('Paralel'), (T) => (T ? (T.islands.some((I) => I.parallel) ? t('EVET') : t('hayır')) : '')),
            sumRow(t('Hata'), (T) => (T ? String(T.issues.filter((i) => i.severity === 'error').length) : ''))))
          : h('p', { class: 'muted' }, t('Kayıtlı işletme modu yok — hesaplar şalterlerin normal durumuyla yapılır. "Önerilen modları ekle" normal, kaynak devre dışı (kuplajla aktarma) ve jeneratör/KGK acil modlarını üretir.'))),
        h('div', { class: 'actions', style: 'justify-content:flex-start;gap:6px;flex-wrap:wrap' },
          h('button', { class: 'btn small', type: 'button', onclick: () => { const have = new Set((draft.modes || []).map((m) => m.id)), add = suggestModes(M).filter((m) => !have.has(m.id)); if (!add.length) { getHost().toast?.(t('Eklenecek önerilen mod yok: önerilenlerin hepsi listede. Başka bir durum için "+ Boş mod" ile ekleyip hücrelere tıklayın.')); return; } edit((D) => { D.modes.push(...add); }); } }, t('Önerilen modları ekle')),
          h('button', { class: 'btn small', type: 'button', onclick: () => edit((D) => { let i = D.modes.length + 1; while (D.modes.some((m) => m.id === `M${i}`)) i++; D.modes.push({ id: `M${i}`, name: t('Mod {i}', { i }), kind: 'other', sw: {}, active: true }); }) }, t('+ Boş mod')),
          h('label', { style: 'font-size:12px' }, h('input', { type: 'checkbox', checked: showCircuits, onchange: (e) => { showCircuits = e.target.checked; render(); } }), t(' devre şalterlerini göster'))),
        h('p', { class: 'note' }, t('Soluk hücre: şalterin normal durumu (modda yazılmamış). Hücreye tıklamak o modda durumu tersine çevirir; yeniden tıklamak normale döndürür. Etkin mod (radyo) yük akışı ve kısa devre hesaplarına geçer; "hesaba kat" işaretli modlar zarf (en kötü durum) hesabına girer.')));
    }

    // ---- denetim
    function checkView(M, A) {
      const modeName = (id) => A.modes.find((m) => m.id === id)?.name || id;
      const rows = A.issues.map((i) => h('tr', {},
        h('td', { style: `color:${SEV[i.severity]?.[1]};white-space:nowrap;width:1%` }, SEV[i.severity]?.[0] || i.severity),
        h('td', { style: 'white-space:nowrap;width:1%' }, i.mode ? modeName(i.mode) : '—'),
        h('td', { style: 'white-space:normal;font-family:inherit' }, i.text)));
      const T0 = A.topo.get(M.net.activeMode) || A.topo.values().next().value;
      const pathRows = [...M.nodes.values()].filter((n) => n.kind === 'bus').sort((a, b) => natural(a.name, b.name)).map((n) => {
        const p = feedPath(T0, n.id);
        return h('tr', {}, td(n.name), td(T0.busSys.get(n.id) || '—'), td(p.length ? p.map((x) => (x.branch ? `${M.branches.get(x.branch).switches.join('+')} → ` : '') + netLabel(M, x.node).replace(/ \(.*\)$/, '')).join(' ') : h('span', { style: 'color:var(--danger)' }, t('enerjisiz'))));
      });
      return h('div', { style: 'max-height:62vh;overflow:auto' },
        h('div', { class: 'section-title' }, t('Bulgular — {findings}', { findings: [tn('{n} hata', A.counts.error), tn('{n} uyarı', A.counts.warn), tn('{n} kontrol edilemedi', A.counts.unchecked), tn('{n} bilgi', A.counts.info)].join(', ') })),
        A.issues.length ? h('table', { class: 'count-table' }, h('tbody', {}, ...rows)) : h('p', { class: 'muted' }, pathRows.length ? t('Bulgu yok.') : t('Ağ modeli boş: denetim yapılmadı.')),
        h('div', { class: 'section-title' }, t('Besleme yolları ve bara sistem tipi — {name}', { name: T0.mode.name })),
        h('table', { class: 'count-table' }, h('thead', {}, h('tr', {}, th(t('Bara')), th(tc('topraklama', 'Sistem')), th(t('Besleme yolu (şalter → düğüm)')))), h('tbody', {}, ...pathRows)),
        h('p', { class: 'note' }, t('Kurallar: çok kaynaklı TN-S / TN-C-S sistemde tek merkezi topraklama noktası (IEC 60364-4-44 444.4.6; Ed.3.0: 444.4.7), kaynak giriş ve kuplaj şalterleri 4 kutup (444.4.7; Ed.3.0: 444.4.8), PEN ayrıldıktan sonra yeniden birleştirilemez (IEC 60364-5-54 543.4). Kontrol edilemedi: kutup sayısı ya da yıldız noktası bilgisi girilmemiş.')));
    }

    f.append(body);
    render();
  });
}

// iç test kancası (DOM'suz)
export const _internal = { switchState, NORMAL_MODE };
