// DXF uyumluluğu: VOLTCAD XDATA, yerel ARC_DIMENSION, tablo → anonim blok + INSERT (mantık: src/dxfcompat.js).
// Komutlar: XDLIST / XVERI (seçili nesnelerin DXF verisi), DXFUYUM (çizim geneli özet; Araçlar menüsünde de var).
import { t, tn } from '../i18n.js';
import { registerCommand, registerAction, registerMenuItem, registerDxfWriter, registerDxfFinalizer, registerLoadHook, registerXdataField, getHost, registry, registerDocState } from '../ext-api.js';
import { dxfWriters, dxfFinalize, restoreFromDxf, entityXdataItems, dynamicIndex, dxfFormOf, foreignAppNames, compatSummary, arcLenGeom, APPID } from '../dxfcompat.js';
import { splineFields } from '../splinedata.js'; // Ü3.4
import { PLACED_FLAG, MEMBER_FLAG, parsePlaced, parseMember } from '../panelmark.js';

for (const fn of dxfWriters) registerDxfWriter(fn);
registerDxfFinalizer(dxfFinalize);
// tablo kökenli INSERT + *U bloğu: işaret DXF gidiş-dönüşünde de kalır (Bul/Değiştir tablo hücresi sayar)
registerXdataField({ key: '_table', label: t('Tablo işareti'), get: (e) => (e._table === true && e.type === 'INSERT') || e.type === 'ACAD_TABLE' ? '1' : '', set: (e, v) => { if (e.type === 'INSERT' && v === '1') e._table = true; } });
// programın çizdiği tek hat şemasının sembolü (src/diagsym.js): yeniden açılan çizimde de malzeme sayılmaz
registerXdataField({ key: '_sema', label: t('Tek hat şeması'), get: (e) => (e.type === 'INSERT' && e._sema ? '1' : ''), set: (e, v) => { if (e.type === 'INSERT' && v === '1') e._sema = '1'; } });
// yerleştirilen tek hat / kolon şemasının başlığı (src/panelmark.js): cetvel sonradan değişince bildirilir
registerXdataField({ key: PLACED_FLAG, label: t('Yerleştirilmiş pano cetveli'), get: (e) => (e.type === 'TEXT' && parsePlaced(e[PLACED_FLAG]) ? e[PLACED_FLAG] : ''), set: (e, v) => { if (e.type === 'TEXT' && parsePlaced(v)) e[PLACED_FLAG] = v; } });
registerXdataField({ key: MEMBER_FLAG, label: t('Yerleştirilmiş çizimin parçası'), get: (e) => (parseMember(e[MEMBER_FLAG]) ? e[MEMBER_FLAG] : ''), set: (e, v) => { if (parseMember(v)) e[MEMBER_FLAG] = v; } });
// dinamik bloğun etkin olmayan durumlarındaki öznitelik değerleri (src/block/attribs.js setBlockState): ASCII JSON, 240 karakterlik parçalar
registerXdataField({
  key: '_attv', label: t('Öteki durumların öznitelik değerleri'),
  items: (e) => { if (e.type !== 'INSERT' || !e._attv) return []; const s = JSON.stringify(e._attv).replace(/[ \u007f-\uffff]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0')), o = []; for (let i = 0; i * 240 < s.length; i++) o.push([`_attv${i}`, s.slice(i * 240, (i + 1) * 240)]); return o; },
  load: (e, d) => { let s = ''; for (let i = 0; d.has(`_attv${i}`); i++) s += d.get(`_attv${i}`); if (!s || e.type !== 'INSERT') return false; try { const v = Object.entries(JSON.parse(s)).filter(([, q]) => typeof q === 'string'); if (v.length) e._attv = Object.fromEntries(v); } catch { /* bozuk veri yok sayılır */ } return false; },
});
for (const f of splineFields) registerXdataField({ ...f, label: t('Spline ağırlıkları') });

let lastRestore = null;
registerDocState({ key: 'dxfcompat', save: () => lastRestore, restore: (doc, st) => { lastRestore = st || null; } }); // Ü5.9
const restoreText = (r) => [r.fields && tn('{n} VoltCAD alanı', r.fields), r.dynamic && tn('{n} dinamik blok', r.dynamic), r.arcDims && tn('{n} yay uzunluğu ölçüsü', r.arcDims), r.tables && tn('{n} tablo', r.tables)].filter(Boolean).join(', ');
registerLoadHook((db, doc) => {
  const r = restoreFromDxf(db, doc);
  lastRestore = { name: doc.name, ...r };
  const H = getHost();
  if (H?.app?.message && (r.fields || r.arcDims || r.tables)) setTimeout(() => H.app.message(/\.dwg$/i.test(doc.name) ? t('DWG\'den geri yüklenen VoltCAD verisi: {v}', { v: restoreText(r) }) : t('DXF uyumluluğu — geri yüklendi: {v}', { v: restoreText(r) })), 0);
});

const LABEL = { _circuit: t('Linye güzergâhı → devre'), _circuitLabel: t('Devre etiketi'), _state: t('Dinamik blok durumu'), block: t('Dinamik blok'), _autoScale: t('Antet otomatik ölçeği') };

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
      h('td', {}, form || h('span', { class: 'muted' }, t('olduğu gibi')), g ? h('div', { class: 'muted' }, `L = r·θ = ${H.fmt(g.r, 3)} × ${H.fmt(g.sweep, 5)} rad = ${H.fmt(g.length, 3)}`) : null),
      h('td', {}, foreign.length ? foreign.join(', ') : h('span', { class: 'muted' }, '—')));
  }).filter(Boolean);
  H.openDlg((f, resolve, close) => {
    f.append(h('h2', {}, tn('DXF verisi — {n} nesne', ids.length)),
      h('div', { style: 'overflow:auto;max-height:55vh' }, h('table', { class: 'count-table' },
        h('thead', {}, h('tr', {}, ...[t('Nesne'), t('{APPID} XDATA (DXF\'e yazılır)', { APPID }), t('DXF 2004 yazımı'), t('Kaynak dosyadaki diğer XDATA')].map((tl) => h('th', {}, tl)))), h('tbody', {}, ...rows))),
      h('p', { class: 'muted' }, t('{APPID} XDATA, DXF 2004 kaydında nesnenin sonuna eklenir ve VoltCAD\'de dosya açılırken geri yüklenir. Diğer uygulamaların XDATA\'sı (ACAD vb.) DXF 2004 kaydında korunur (DXFPASS).', { APPID })),
      h('div', { class: 'actions' }, h('button', { class: 'btn primary', type: 'button', onclick: () => { resolve(true); close(); } }, t('Kapat'))));
  });
}, { needsSel: true });

function showSummary() {
  const H = getHost(), { h } = H;
  const s = compatSummary(H.modelDoc);
  const row = (a, b, sub = false) => h('tr', {}, h('td', sub ? { style: 'padding-left:18px' } : {}, a), h('td', { style: 'text-align:right' }, String(b)));
  const r = lastRestore && (lastRestore.fields || lastRestore.arcDims || lastRestore.tables) ? lastRestore : null;
  H.openDlg((f, resolve, close) => {
    f.append(h('h2', {}, t('DXF uyumluluğu')),
      h('table', { class: 'count-table' }, h('thead', {}, h('tr', {}, h('th', {}, t('DXF 2004 kaydında')), h('th', {}, t('Adet')))), h('tbody', {},
        row(t('{APPID} XDATA\'lı nesne', { APPID }), s.objects),
        row(t('Linye güzergâhı → devre'), s._circuit, true),
        row(t('Devre etiketi'), s._circuitLabel, true),
        row(t('Dinamik blok durumu (_state)'), s._state, true),
        row(t('Antet otomatik ölçeği (_autoScale)'), s._autoScale, true),
        row(t('Yay uzunluğu ölçüsü → yerel ARC_DIMENSION'), s.arcDims),
        ...(s.arcInvalid ? [row(t('Yay uzunluğu ölçüsü (geçersiz tanım, parçalanır)'), s.arcInvalid)] : []),
        row(t('ACAD_TABLE → INSERT + anonim blok'), s.tables),
        ...(s.tablesLost ? [row(t('ACAD_TABLE (bloğu çözülemedi, yazılamaz)'), s.tablesLost)] : []),
        row(t('Diğer uygulama XDATA\'lı nesne (yeniden yazılmaz)'), s.foreign))),
      ...(r ? [h('p', {}, t('Son açılan dosyada ({name}) geri yüklenen: {v}.', { name: r.name, v: restoreText(r) }))] : []),
      h('p', { class: 'muted' }, t('Yay uzunluğu ölçüsü ARC_DIMENSION (DXF R2004, dimtype 5) olarak yazılır; ölçü L = r·θ. libredwg-web bu nesneyi okumadığından ölçü bloğundaki Defpoints işaretinden geri kurulur — AutoCAD ölçüyü yeniden oluşturursa işaret silinir ve ölçü VoltCAD\'de açılmaz. Tablolar düzenlenebilir ACAD_TABLE değil, tek seçilebilir blok olarak taşınır.')),
      h('div', { class: 'actions' }, h('button', { class: 'btn primary', type: 'button', onclick: () => { resolve(true); close(); } }, t('Kapat'))));
  });
}
registerCommand(['DXFUYUM', 'DXFCOMPAT'], 'dxfcompat');
registerAction('dxfcompat', () => showSummary());
registerMenuItem({ label: t('DXF uyumluluğu (XDATA, yay ölçüsü, tablo)'), cmd: 'DXFUYUM', run: () => showSummary() });
