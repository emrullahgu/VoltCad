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
import { t, tOut } from '../i18n.js';

registerSysvar('ACISTESS', {
  type: 'real', init: 5, scope: 'drawing',
  desc: t('ACIS katı yüz üçgenleme açı adımı, derece (1–30; küçük değer daha düzgün ve daha çok üçgen)'),
  normalize: (v) => { const n = Number(v); if (!(n >= 1 && n <= 30)) throw new Error(t('ACISTESS 1 … 30 derece olmalı')); return n; },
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
    const msg = t('3B: {acis} ACIS katısı, {polyfaces} POLYFACE/ağ çizildi{v}', { acis: s.acis || 0, polyfaces: s.polyfaces || 0, v: s.acisUnsupported ? t(' — {acisUnsupported} yüz çizilemedi (spline vb.; ayrıntı: ACISRAPOR)', { acisUnsupported: s.acisUnsupported }) : '' });
    setTimeout(() => getHost()?.toast?.(msg, !!s.acisUnsupported), 2500);
  },
}));

// ---------------------------------------------------------------- plan görünüşü
const PLAN_TYPES = [...ACIS_TYPES].filter((tv) => tv !== 'REGION');
for (const tv of PLAN_TYPES) registerEntityTess(tv, (e, api) => { planTess(e, api); });
for (const tv of ['POLYLINE', 'MESH']) registerEntityTess(tv, (e, api) => { planTess(e, api); });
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
registerLoadHook((db, doc) => rebuildAcisPrims(doc));
/** ACIS katılarının / çokgen ağlarının boş plan ilkellerini kurar (yalnız doc'a dokunur; PUBLISH ek çizimleri de kullanır) */
export function rebuildAcisPrims(doc) {
  wrapRegionTess();
  if (!doc?.items) return;
  for (const it of doc.items.values()) {
    const e = it.e;
    if ((isAcisEntity(e) || isPolyMeshEntity(e)) && !(it.prims && it.prims.length)) { try { doc._build(it); } catch { /* çizilemedi */ } }
  }
}

// ---------------------------------------------------------------- rapor
const FIELDS = [
  { key: 'where', get label() { return tOut('Yer'); } }, { key: 'type', get label() { return tOut('Tür'); } }, { key: 'handle', get label() { return tOut('Tutamaç'); } }, { key: 'layer', get label() { return tOut('Katman'); } },
  { key: 'format', get label() { return tOut('Biçim'); } }, { key: 'version', get label() { return tOut('ACIS sürümü'); } }, { key: 'faces', get label() { return tOut('Yüz'); } }, { key: 'drawn', get label() { return tOut('Çizilen'); } },
  { key: 'unsupported', get label() { return tOut('Desteklenmeyen'); } }, { key: 'unsupportedKinds', get label() { return tOut('Desteklenmeyen türler'); } }, { key: 'failed', get label() { return tOut('Üçgenlenemeyen'); } },
  { key: 'approxEdges', get label() { return tOut('Yaklaşık kenar'); } }, { key: 'tris', get label() { return tOut('Üçgen'); } }, { key: 'area', get label() { return tOut('Alan'); } }, { key: 'status', get label() { return tOut('Durum'); } },
];
registerReportSource('acis', {
  label: t('ACIS katıları ve POLYFACE ağları'),
  fields: FIELDS,
  rows: (ctx) => scanDocAcis(ctx?.doc || getHost()?.modelDoc || getHost()?.doc, tessOpts()).rows,
  note: t('Spline/NURBS yüzeyler çizilmez, "Desteklenmeyen" sütununda sayılır (docs/features/acis3d.md).'),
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
    const td = (x, bad) => h('td', { style: `padding:2px 5px;white-space:nowrap${bad ? ';color:var(--warn)' : ''}` }, String(x ?? ''));
    const table = h('table', { style: 'border-collapse:collapse;font-size:12px;width:100%' },
      h('thead', {}, h('tr', {}, ...cols.map((c) => h('th', { style: 'text-align:left;padding:2px 5px' }, lab[c])))),
      h('tbody', {}, ...rows.map((r) => h('tr', {}, ...cols.map((c) => td(r[c], (c === 'unsupported' || c === 'failed') && r[c] > 0))))));
    f.append(h('h2', {}, t('ACIS / POLYFACE raporu (ACISRAPOR)')),
      h('p', {}, text),
      h('p', { class: 'muted' }, t('Üçgenleme açı adımı ACISTESS = {v}°. Düzlem, silindir/koni, küre ve tor yüzeyleri çizilir; spline/NURBS ve diğer yüzeyler sayılır, çizilmez. ACIS verisi değiştirilmez, DXF\'e aynen yazılır.', { v: tessOpts().angle })),
      h('div', { style: 'max-height:55vh;overflow:auto' }, rows.length ? table : h('p', { class: 'muted' }, t('Kayıt yok.'))),
      h('div', { class: 'actions' }, h('button', { class: 'btn primary', type: 'button', autofocus: true, onclick: () => { resolve(null); close(); } }, t('Kapat'))));
  });
  return { rows, total };
}
registerCommand(['ACISRAPOR', 'ACISREPORT', 'ACISRAPORU'], 'acisReport');
registerAction('acisReport', () => showReport());
registerMenuItem({ label: t('ACIS / POLYFACE raporu'), kbd: 'ACISRAPOR', run: () => showReport() });
