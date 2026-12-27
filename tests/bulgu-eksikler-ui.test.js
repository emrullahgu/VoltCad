// eksikler.md bulguları (arayüz tarafı): her sınama düzeltmeden önce başarısızdı
import { test } from 'node:test';
import assert from 'node:assert/strict';

test('kapanış engellenince ana sürece yanıt gider: ikinci denemede de programın kendi sorusu gelir', async () => {
  const eskiW = globalThis.window, eskiD = globalThis.document;
  const dlg = { open: true }, ileti = [], cagri = []; let olay, yanit = 0, onay = 0;
  globalThis.document = { getElementById: (id) => (id === 'dlg' ? dlg : null) };
  globalThis.window = { desktop: { saveFile() {}, onExternalChange: (f) => { olay = f; }, call: async (...a) => { cagri.push(a.join('.')); } } };
  try {
    const { setHost, registry } = await import('../src/ext-api.js');
    await import('../src/ext/filecmds.js');
    registry.fileTabs = { confirmQuit: async () => { onay++; return false; }, anyDirty: () => true };
    setHost({ app: { message: (m) => ileti.push(m), fileOps: { refreshTitle: () => { yanit++; } } }, modelDoc: { dirty: true } });
    await olay({ kind: 'save-close', ask: true }); // açık pencere var: kapanış engellenir
    assert.equal(ileti.length, 1); assert.equal(onay, 0); assert.equal(yanit, 1, 'ana süreç "yanıt bekleniyor" durumunda kalmaz');
    dlg.open = false; await olay({ kind: 'save-close', ask: true });
    assert.equal(onay, 1); assert.deepEqual(cagri, []);
    // soru açıkken de yanıt verilmiş olmalı (kullanıcı bir kez daha X'e basarsa)
    registry.fileTabs.confirmQuit = () => new Promise(() => {}); const once = yanit; olay({ kind: 'save-close', ask: true }); assert.equal(yanit, once + 1);
  } finally { globalThis.window = eskiW; globalThis.document = eskiD; }
});

test('PLOT anteti: dikey A4\'te tarih ve uzun başlık komşu hücreye taşmaz', async () => {
  const { plotPage } = await import('../src/pdf.js'), { textWidth } = await import('../src/geometry.js'), { CadDocument } = await import('../src/document.js');
  const d = new CadDocument(); d.addEntities('x', [{ type: 'LINE', layer: '0', startPoint: { x: 0, y: 0 }, endPoint: { x: 100, y: 100 } }]);
  const title = { project: 'ORNEK SANAYI TESISI ELEKTRIK TESISATI UYGULAMA PROJESI', drawing: 'ZEMIN KAT AYDINLATMA', date: '26.12.2026', author: 'E. G.' };
  const hucre = async (landscape) => {
    const pg = await plotPage(d, { paper: 'A4', landscape, unitMm: 1, window: [0, 0, 100, 100], scaleN: 1, margin: 10, title }), PT = 72 / 25.4, out = {};
    for (const m of pg.content.matchAll(/BT ([\d.]+) ([\d.]+) Td (?:[\d.]+ Tz )?\/F1 ([\d.]+) Tf \(([^)]*)\) Tj/g)) out[m[4]] = { x: m[1] / PT, fs: +m[3], w: textWidth(m[4], m[3] * 0.718) / PT };
    return out;
  };
  const dik = await hucre(false), fw = 190; // 210 − 2 · 10
  const tarih = dik[title.date]; assert.ok(tarih, JSON.stringify(Object.keys(dik)));
  assert.ok(tarih.x + tarih.w <= 10 + fw * 0.88 - 0.5, `tarih ${tarih.x + tarih.w}`); assert.ok(tarih.w > 15, 'okunur boyda');
  const proje = dik[title.project]; assert.ok(proje.x + proje.w <= 10 + fw * 0.38 - 0.5);
  const yatay = await hucre(true); assert.ok(Math.abs(yatay[title.date].fs - (3.5 * 72 / 25.4) / 0.72) < 0.02, 'sığan yazı küçülmez');
});

test('"Seçimden al": seçim var ama ölçülebilir nesne yoksa ileti nedeni söyler', async () => {
  const { CadDocument } = await import('../src/document.js'), { setHost } = await import('../src/ext-api.js'), { routeLength } = await import('../src/ui/calc-panel.js');
  const d = new CadDocument(), ileti = []; d.units = 6;
  d.addEntities('x', [{ type: 'TEXT', layer: '0', text: 'A', startPoint: { x: 0, y: 0 }, endPoint: { x: 0, y: 0 }, textHeight: 1 }]);
  setHost({ modelDoc: d, toast: (m) => ileti.push(m), fmt: String, editor: { sel: new Set() } });
  assert.equal(await routeLength([...d.items.keys()], '', null), null); assert.match(ileti[0], /Seçimde boyu ölçülebilen nesne yok/);
  assert.equal(await routeLength([], '', null), null); assert.match(ileti[1], /^Önce kablo güzergâhını/);
});

test('PANO: listeden seçim satırları yenilese de klavye odağı aynı satır ve alanda kalır', async () => {
  const { kur, El, bekle } = await import('./_bosdeger.js'), { newPanel, exampleCircuits, computeProject } = await import('../src/panel.js'), { initPanelUI, panelDialog } = await import('../src/ui/panel-ui.js');
  const p = Object.assign(newPanel(), { name: 'P1', circuits: exampleCircuits().slice(0, 3) }), q = Object.assign(newPanel(), { name: 'P2', parent: 'P1' });
  const project = { list: [p, q], cur: 0, source: null, ext: {} }, H = kur({ project });
  const hepsi = H.openDlg, C = { project, current: p, save() {}, projectResult: (x) => computeProject(project.list).get(x.name), descendants: () => new Set() };
  initPanelUI(C); H.openDlg = hepsi; panelDialog(); await bekle();
  const satir = () => H.form.querySelector('tbody').children[1], secimler = () => satir().querySelectorAll('select');
  for (const [k, v] of [[0, 'motor'], [1, '3F'], [2, '16']]) { // tür, faz, kesit
    const s = secimler()[k]; s.focus(); s.value = v; s.fire('change');
    assert.notEqual(secimler()[k], s, 'satır yeniden kuruldu'); assert.equal(document.activeElement, secimler()[k], `liste ${k}`);
  }
  const alan = satir().querySelectorAll('input').find((x) => x.value === p.circuits[1].cable); // kablo adı → Sekme: odak sonraki alana
  alan.focus(); alan.value = 'NYM 3x4'; alan.fire('input'); alan.fire('keydown', { key: 'Tab' }); alan.fire('change'); assert.equal(document.activeElement, secimler()[3]);
  const pano = H.form.querySelectorAll('select').find((s) => s.querySelectorAll('option').some((o) => /P2 ←/.test(o.textContent)));
  pano.focus(); pano.value = '1'; pano.fire('change'); await new Promise((r) => setTimeout(r, 30));
  assert.equal(C.current, q); assert.ok(document.activeElement.querySelectorAll('option').some((o) => /P2 ←/.test(o.textContent)), 'pano listesi odakta');
});

test('yardım dizini döngüyle ve def([...]) ile kaydedilen komutları da tanır', async () => {
  const { scanCommands } = await import('../tools/build-help-index.mjs'), { fileURLToPath } = await import('node:url');
  const k = scanCommands(fileURLToPath(new URL('..', import.meta.url)));
  for (const [ad, dosya] of [['TCIRCLE', 'cmdparity'], ['EXTRIM', 'cmdparity3'], ['QTEXT', 'cmdparity4'], ['RECTANGLE', 'cmdparity4'], ['GEOMCONSTRAINT', 'cmdparity2'], ['GCTANGENT', 'constraints2'], ['DIMEDIT', 'dimtools'], ['CLEANSCREENON', 'dock'], ['NEXTDRAWING', 'filetabs'], ['KUVVETLI', 'layerstates'], ['WSSAVE', 'workspace'], ['CYLINDER', 'solid3dcmds'], ['TCASE', 'texttools']]) assert.equal(k.get(ad), dosya, ad);
  for (const ad of ['LEFT', 'FILLMODE', 'FILLCMD']) assert.equal(k.has(ad), false, ad);
});

test('belgeler programla aynı: cmin 0,90, dikey SHX yazısı ve Araçlar menüsü', async () => {
  const { readFileSync, readdirSync } = await import('node:fs'), { CMIN } = await import('../src/ampacity.js');
  const kok = new URL('../docs/features/', import.meta.url), oku = (f) => readFileSync(new URL(f, kok), 'utf8');
  assert.equal(CMIN, 0.9); assert.match(oku('dimension.md'), /cmin = 0,90 /); assert.doesNotMatch(oku('dimension.md'), /cmin = 0,95/);
  assert.doesNotMatch(oku('shx-fonts.md'), /Dikey yazı \(STYLE bayrak 4\) yatay çizilir/);
  // "Araçlar ▾" düğmesi yalnız menü çubuğu kapalıyken görünür: onu yalnız menuler.md anlatır
  assert.deepEqual(readdirSync(kok).filter((f) => f.endsWith('.md') && oku(f).includes('Araçlar ▾')), ['menuler.md']);
});
