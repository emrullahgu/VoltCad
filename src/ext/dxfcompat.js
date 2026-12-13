// DXF uyumluluğu: VOLTCAD XDATA, yerel ARC_DIMENSION, tablo → anonim blok + INSERT (mantık: src/dxfcompat.js).
// Komutlar: XDLIST / XVERI (seçili nesnelerin DXF verisi), DXFUYUM (çizim geneli özet; Araçlar menüsünde de var).
import { t } from '../i18n.js';
import { registerCommand, registerAction, registerMenuItem, registerDxfWriter, registerDxfFinalizer, registerLoadHook, getHost, registry } from '../ext-api.js';
import { dxfWriters, dxfFinalize, restoreFromDxf, entityXdataItems, dynamicIndex, dxfFormOf, foreignAppNames, compatSummary, arcLenGeom, APPID } from '../dxfcompat.js';

for (const fn of dxfWriters) registerDxfWriter(fn);
registerDxfFinalizer(dxfFinalize);

let lastRestore = null;
const restoreText = (r) => [r.fields && `${r.fields} VoltCAD alanı`, r.dynamic && `${r.dynamic} dinamik blok`, r.arcDims && `${r.arcDims} yay uzunluğu ölçüsü`, r.tables && `${r.tables} tablo`].filter(Boolean).join(', ');
registerLoadHook((db, doc) => {
  const r = restoreFromDxf(db, doc);
  lastRestore = { name: doc.name, ...r };
  const H = getHost();
  if (H?.app?.message && (r.fields || r.arcDims || r.tables)) setTimeout(() => H.app.message(`DXF uyumluluğu — geri yüklendi: ${restoreText(r)}`), 0);
});

const LABEL = { _circuit: 'Linye güzergâhı → devre', _circuitLabel: 'Devre etiketi', _state: 'Dinamik blok durumu', block: 'Dinamik blok', _autoScale: 'Antet otomatik ölçeği' };

registerCommand(['XDLIST', 'XVERI'], 'dxfxdlist');
registerAction('dxfxdlist', (ed) => {
  const H = getHost(), { h } = H, doc = ed.doc;
  const index = dynamicIndex(doc);
  const ids = [...ed.sel];
  const rows = ids.slice(0, 200).map((id) => {
    const e = doc.items.get(id)?.e;
    if (!e) return null;
    const items = entityXdataItems(doc, e, index);
    const xd = [];
    for (let i = 0; i + 1 < items.length; i += 2) xd.push(`${LABEL[items[i][1]] || (((l) => (l ? t(l) : ''))(registry.xdataFields?.find((f) => f.key === items[i][1])?.label)) || items[i][1]}: ${items[i + 1][1]}`);
    const g = e.type === 'DIMENSION' && e._kind === 'arclen' ? arcLenGeom(e) : null;
    const form = dxfFormOf(doc, e);
    const foreign = foreignAppNames(e);
    return h('tr', {},
      h('td', {}, e.type + (e.name && e.type === 'INSERT' ? ` (${e.name})` : '')),
      h('td', {}, ...(xd.length ? xd.map((s) => h('div', {}, s)) : [h('span', { class: 'muted' }, '—')])),
      h('td', {}, form || h('span', { class: 'muted' }, 'olduğu gibi'), g ? h('div', { class: 'muted' }, `L = r·θ = ${H.fmt(g.r, 3)} × ${H.fmt(g.sweep, 5)} rad = ${H.fmt(g.length, 3)}`) : null),
      h('td', {}, foreign.length ? foreign.join(', ') : h('span', { class: 'muted' }, '—')));
  }).filter(Boolean);
  H.openDlg((f, resolve, close) => {
    f.append(h('h2', {}, `DXF verisi — ${ids.length} nesne`),
      h('div', { style: 'overflow:auto;max-height:55vh' }, h('table', { class: 'count-table' },
        h('thead', {}, h('tr', {}, ...['Nesne', `${APPID} XDATA (DXF'e yazılır)`, 'DXF 2004 yazımı', 'Kaynak dosyadaki diğer XDATA'].map((t) => h('th', {}, t)))), h('tbody', {}, ...rows))),
      h('p', { class: 'muted' }, `${APPID} XDATA, DXF 2004 kaydında nesnenin sonuna eklenir ve VoltCAD'de dosya açılırken geri yüklenir. Diğer uygulamaların XDATA'sı (ACAD vb.) DXF 2004 kaydında korunur (DXFPASS).`),
      h('div', { class: 'actions' }, h('button', { class: 'btn primary', type: 'button', onclick: () => { resolve(true); close(); } }, 'Kapat')));
  });
}, { needsSel: true });

function showSummary() {
  const H = getHost(), { h } = H;
  const s = compatSummary(H.modelDoc);
  const row = (a, b, sub = false) => h('tr', {}, h('td', sub ? { style: 'padding-left:18px' } : {}, a), h('td', { style: 'text-align:right' }, String(b)));
  const r = lastRestore && (lastRestore.fields || lastRestore.arcDims || lastRestore.tables) ? lastRestore : null;
  H.openDlg((f, resolve, close) => {
    f.append(h('h2', {}, 'DXF uyumluluğu'),
      h('table', { class: 'count-table' }, h('thead', {}, h('tr', {}, h('th', {}, 'DXF 2004 kaydında'), h('th', {}, 'Adet'))), h('tbody', {},
        row(`${APPID} XDATA'lı nesne`, s.objects),
        row('Linye güzergâhı → devre (_circuit)', s._circuit, true),
        row('Devre etiketi (_circuitLabel)', s._circuitLabel, true),
        row('Dinamik blok durumu (_state)', s._state, true),
        row('Antet otomatik ölçeği (_autoScale)', s._autoScale, true),
        row('Yay uzunluğu ölçüsü → yerel ARC_DIMENSION', s.arcDims),
        ...(s.arcInvalid ? [row('Yay uzunluğu ölçüsü (geçersiz tanım, patlatılır)', s.arcInvalid)] : []),
        row('ACAD_TABLE → INSERT + anonim blok', s.tables),
        ...(s.tablesLost ? [row('ACAD_TABLE (bloğu çözülemedi, yazılamaz)', s.tablesLost)] : []),
        row('Diğer uygulama XDATA\'lı nesne (yeniden yazılmaz)', s.foreign))),
      ...(r ? [h('p', {}, `Son açılan dosyada (${r.name}) geri yüklenen: ${restoreText(r)}.`)] : []),
      h('p', { class: 'muted' }, 'Yay uzunluğu ölçüsü ARC_DIMENSION (DXF R2004, dimtype 5) olarak yazılır; ölçü L = r·θ. libredwg-web bu nesneyi okumadığından ölçü bloğundaki Defpoints işaretinden geri kurulur — AutoCAD ölçüyü yeniden oluşturursa işaret silinir ve ölçü VoltCAD\'de açılmaz. Tablolar düzenlenebilir ACAD_TABLE değil, tek seçilebilir blok olarak taşınır.'),
      h('div', { class: 'actions' }, h('button', { class: 'btn primary', type: 'button', onclick: () => { resolve(true); close(); } }, 'Kapat')));
  });
}
registerCommand(['DXFUYUM', 'DXFCOMPAT'], 'dxfcompat');
registerAction('dxfcompat', () => showSummary());
registerMenuItem({ label: 'DXF uyumluluğu (XDATA, yay ölçüsü, tablo)', run: () => showSummary() });
