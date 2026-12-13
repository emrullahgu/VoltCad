// ACIS SAT/SAB okuma (düzlem, silindir/koni, küre, tor) + POLYFACE / M×N çokgen ağı görüntüleme (Dalga 3C, acis3d).
// Saf mantık: src/acis/{decrypt,sat,tess,polymesh,doc}.js · Belge: docs/features/acis3d.md
//   ACISRAPOR / ACISREPORT / ACISRAPORU   ACIS katıları ve POLYFACE ağları: yüz / çizilen / desteklenmeyen (spline …) sayıları
//   ACISTESS (sistem değişkeni)            yüz üçgenleme açı adımı, derece (1–30; varsayılan 5); çizimle saklanır (.vcad)
// 3B görüntü: registerView3dProvider (kernel3d) — 3DSOLID/REGION/BODY/yüzey varlıkları ACIS verisinden üçgenlenir; ham
// (dxfpass) POLYFACE ve M×N ağ POLYLINE'ları yüz + görünür kenar olarak çizilir. Plan görünüşü: registerEntityTess ile kenar
// izdüşümü (yerel REGION çizimi korunur). Rapor motoru kaynağı: registerReportSource('acis').
// ACIS verisi değiştirilmez: DXF'e src/dxfpass.js geçişiyle aynen yazılır; ACIS yazma yoktur.
import {
  registerCommand, registerAction, registerMenuItem, registerSysvar, getSysvar, registerView3dProvider, registerEntityTess,
  registerReportSource, registerLoadHook, registerInit, registerView3DAddon, getHost, registry,
} from '../ext-api.js';
import { ACIS_TYPES } from '../acis/decrypt.js';
import { view3dEntity, planTess, scanDocAcis, summaryText, isAcisEntity, isPolyMeshEntity } from '../acis/doc.js';

registerSysvar('ACISTESS', {
  type: 'real', init: 5, scope: 'drawing',
  desc: 'ACIS katı yüz üçgenleme açı adımı, derece (1–30; küçük değer daha düzgün ve daha çok üçgen)',
  normalize: (v) => { const n = Number(v); if (!(n >= 1 && n <= 30)) throw new Error('ACISTESS 1 … 30 derece olmalı'); return n; },
});
const tessOpts = () => { const a = Number(getSysvar('ACISTESS', 5)); return { angle: a >= 1 && a <= 30 ? a : 5 }; };

// ---------------------------------------------------------------- 3B görüntüleyici
export const acisView3dProvider = { entity: (e, api) => view3dEntity(e, api, tessOpts()) };
registerView3dProvider(acisView3dProvider);
// 3B açılış iletisinden sonra ACIS özeti (görüntüleyicinin stats'ı collect3D sayaçlarını taşır)
registerView3DAddon((viewer) => ({
  onBuild() {
    const s = viewer?.stats;
    if (!s || !(s.acis || s.polyfaces)) return;
    const msg = `3B: ${s.acis || 0} ACIS katısı, ${s.polyfaces || 0} POLYFACE/ağ çizildi${s.acisUnsupported ? ` — ${s.acisUnsupported} yüz çizilemedi (spline vb.; ayrıntı: ACISRAPOR)` : ''}`;
    setTimeout(() => getHost()?.toast?.(msg, !!s.acisUnsupported), 2500);
  },
}));

// ---------------------------------------------------------------- plan görünüşü
const PLAN_TYPES = [...ACIS_TYPES].filter((tv) => tv !== 'REGION');
for (const tv of PLAN_TYPES) registerEntityTess(tv, (e, api) => { planTess(e, api); });
registerEntityTess('POLYLINE', (e, api) => { planTess(e, api); });
/** Yerel REGION çizimini (src/ext/region.js) koruyarak ACIS REGION'larını ekler (yükleme sırasından bağımsız) */
function wrapRegionTess() {
  const T = registry.entityTess;
  const prev = T.REGION;
  if (prev && prev._acis3d) return;
  const fn = (e, api) => { if (isAcisEntity(e)) planTess(e, api); else if (prev) prev(e, api); };
  fn._acis3d = true;
  T.REGION = fn;
}
wrapRegionTess();
registerInit(() => wrapRegionTess());

// DWG: işçide (perfworker) eklentisiz hazırlanan plan ilkelleri ACIS katılarında boştur → yükleme sonunda yeniden kurulur
registerLoadHook((db, doc) => {
  wrapRegionTess();
  if (!doc?.items) return;
  for (const it of doc.items.values()) {
    const e = it.e;
    if ((isAcisEntity(e) || isPolyMeshEntity(e)) && !(it.prims && it.prims.length)) { try { doc._build(it); } catch { /* çizilemedi */ } }
  }
});

// ---------------------------------------------------------------- rapor
const FIELDS = [
  { key: 'where', label: 'Yer' }, { key: 'type', label: 'Tür' }, { key: 'handle', label: 'Tutamaç' }, { key: 'layer', label: 'Katman' },
  { key: 'format', label: 'Biçim' }, { key: 'version', label: 'ACIS sürümü' }, { key: 'faces', label: 'Yüz' }, { key: 'drawn', label: 'Çizilen' },
  { key: 'unsupported', label: 'Desteklenmeyen' }, { key: 'unsupportedKinds', label: 'Desteklenmeyen türler' }, { key: 'failed', label: 'Üçgenlenemeyen' },
  { key: 'approxEdges', label: 'Yaklaşık kenar' }, { key: 'tris', label: 'Üçgen' }, { key: 'area', label: 'Alan' }, { key: 'status', label: 'Durum' },
];
registerReportSource('acis', {
  label: 'ACIS katıları ve POLYFACE ağları',
  fields: FIELDS,
  rows: (ctx) => scanDocAcis(ctx?.doc || getHost()?.modelDoc || getHost()?.doc, tessOpts()).rows,
  note: 'Spline/NURBS yüzeyler çizilmez, "Desteklenmeyen" sütununda sayılır (docs/features/acis3d.md).',
});

function showReport() {
  const H = getHost();
  const doc = H?.modelDoc || H?.doc;
  const { rows, total } = scanDocAcis(doc, tessOpts());
  const text = summaryText(total);
  if (!H?.openDlg || !H.h) { H?.toast?.(text, !!(total.unsupported || total.failed || total.unread)); return { rows, total }; }
  const h = H.h;
  const cols = ['where', 'type', 'handle', 'layer', 'format', 'faces', 'drawn', 'unsupported', 'unsupportedKinds', 'failed', 'approxEdges', 'tris', 'status'];
  const lab = Object.fromEntries(FIELDS.map((f) => [f.key, f.label]));
  H.openDlg((f, resolve, close) => {
    const td = (x, bad) => h('td', { style: `padding:2px 5px;white-space:nowrap${bad ? ';color:#e0a030' : ''}` }, String(x ?? ''));
    const table = h('table', { style: 'border-collapse:collapse;font-size:12px;width:100%' },
      h('thead', {}, h('tr', {}, ...cols.map((c) => h('th', { style: 'text-align:left;padding:2px 5px' }, lab[c])))),
      h('tbody', {}, ...rows.map((r) => h('tr', {}, ...cols.map((c) => td(r[c], (c === 'unsupported' || c === 'failed') && r[c] > 0))))));
    f.append(h('h2', {}, 'ACIS / POLYFACE raporu (ACISRAPOR)'),
      h('p', {}, text),
      h('p', { class: 'muted' }, `Üçgenleme açı adımı ACISTESS = ${tessOpts().angle}°. Düzlem, silindir/koni, küre ve tor yüzeyleri çizilir; spline/NURBS ve diğer yüzeyler sayılır, çizilmez. ACIS verisi değiştirilmez, DXF'e aynen yazılır.`),
      h('div', { style: 'max-height:55vh;overflow:auto' }, rows.length ? table : h('p', { class: 'muted' }, 'Kayıt yok.')),
      h('div', { class: 'actions' }, h('button', { class: 'btn primary', type: 'button', autofocus: true, onclick: () => { resolve(null); close(); } }, 'Kapat')));
  });
  return { rows, total };
}
registerCommand(['ACISRAPOR', 'ACISREPORT', 'ACISRAPORU'], 'acisReport');
registerAction('acisReport', () => showReport());
registerMenuItem({ label: 'ACIS / POLYFACE raporu', kbd: 'ACISRAPOR', run: () => showReport() });
