// Ü3.9 bloklar eklentisi: başka çizim yüklenince BEDIT, oturumun .vcad'de sürmesi, pafta sekmesinden diyaloglar, son
// kullanılanlar. Diyaloglar sahte h() / openDlg ile (tarayıcı DOM'u olmadan) gerçekten kurulur ve onaylanır.
import { test } from 'node:test';
import assert from 'node:assert/strict';
const store = new Map([['voltcad.blocks.recent', '["ESKI","PRIZ"]']]);
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) } });
const { setHost, getHost, registry } = await import('../src/ext-api.js');
const { CadDocument } = await import('../src/document.js');
const { makeAttdef, planInsert } = await import('../src/block/core.js');
const { breakEntity } = await import('../src/modify.js');
const ext = await import('../src/ext/blocks.js');

const line = (x0, y0, x1, y1, layer = '0') => ({ type: 'LINE', layer, startPoint: { x: x0, y: y0, z: 0 }, endPoint: { x: x1, y: y1, z: 0 } });
const insertOf = (name) => ({ type: 'INSERT', layer: '0', name, insertionPoint: { x: 0, y: 0 }, xScale: 1, yScale: 1, rotation: 0 });
const native = (over = {}) => ({ format: 'voltcad', version: 2, units: 4, layers: [], blocks: [{ name: 'B', basePoint: { x: 0, y: 0 }, entities: [line(0, 0, 1, 0)] }], entities: [line(0, 0, 1, 0), line(0, 1, 1, 1), line(0, 2, 1, 2), insertOf('B')], layouts: [], ...over });

function el(tag, attrs, ...kids) {
  const n = { tag, attrs: attrs || {}, kids: [], append(...k) { this.kids.push(...k.flat().filter(Boolean)); }, replaceChildren(...k) { this.kids = []; this.append(...k); }, classList: { add() {}, remove() {} } };
  n.append(...kids);
  return n;
}
const walk = (n, f) => { if (!n || typeof n !== 'object') return; f(n); (n.kids || []).forEach((k) => walk(k, f)); };
const find = (n, test) => { const out = []; walk(n, (x) => { if (test(x)) out.push(x); }); return out; };
const text = (n) => (typeof n === 'string' ? n : (n?.kids || []).map(text).join(''));
const button = (root, label) => { const b = find(root, (x) => x.tag === 'button' && text(x).startsWith(label))[0]; assert.ok(b, `düğme yok: ${label}`); return b; };

function host(model, active = model, drive = () => null) {
  const msgs = [];
  const ed = { doc: active, sel: new Set(), currentLayer: '0', newEntityProps: () => ({ layer: '0', colorIndex: 256, lineType: '', isVisible: true }), selectionChanged() {}, run() {}, tol: () => 1 };
  setHost({ editor: ed, get doc() { return ed.doc; }, modelDoc: model, h: el, app: { message: (s) => msgs.push(s) }, toast: (s) => msgs.push(s), renderer: { request() {}, zoomBox() {} }, confirm: async (...a) => { msgs.push(a.join(' | ')); return true; },
    openDlg: (fn) => new Promise((resolve) => { const f = el('form'); fn(f, resolve, () => {}); drive(f); }) });
  return { ed, msgs };
}

test('Son kullanılanlar modül yüklenirken okunur', () => { assert.deepEqual(ext.recentBlocks(), ['ESKI', 'PRIZ']); });

test('BEDIT açıkken başka çizim yüklenince (.vcad / DXF) oturum biter: BSAVE nesne taşımaz, eklemeler görünür', () => {
  for (const kind of ['native', 'dxf']) {
    const d = new CadDocument(); d.loadNative(native(), 'a.vcad');
    const { ed, msgs } = host(d);
    assert.equal(ext._startBedit(ed, 'B'), true);
    if (kind === 'native') d.loadNative(native(), 'b.vcad');
    else d.load({ layers: [], blocks: native().blocks, entities: native().entities, header: {} }, 'b.dxf');
    assert.equal(ext.beditSession(), null, kind);
    assert.ok([...d.items.values()].every((it) => it.prims.length > 0), 'B eklemesi gizli değil');
    assert.equal(ext._bsave(ed), false);
    assert.equal(d.items.size, 4);
    assert.equal(d.blocks.get('B').entities.length, 1);
    assert.match(msgs.at(-1), /açık değil/);
    d.blocks.set('C', { name: 'C', entities: [line(0, 0, 1, 1)] });
    assert.equal(ext._startBedit(ed, 'C'), true, 'başka blok düzenlenebilir');
    ext._bsave(ed);
  }
});

test('Açık oturumla kaydedilen .vcad: oturum sürer; geçici belge yüklemesi oturumu bozmaz', () => {
  const d = new CadDocument(); d.loadNative(native(), 'a.vcad');
  const { ed } = host(d);
  ext._startBedit(ed, 'B');
  d.addEntities('yeni', [line(5, 5, 6, 6)]);
  const saved = JSON.parse(JSON.stringify(d.toNative()));
  new CadDocument().loadNative(JSON.parse(JSON.stringify(saved)), 'gecici.vcad');
  assert.equal(ext.beditSession()?.name, 'B', 'başka belge örneğinin yüklenmesi etkilemez');
  d.loadNative(saved, 'kurtarilan.vcad');
  assert.equal(ext.beditSession()?.name, 'B');
  const ins = [...d.items.values()].find((it) => it.e.type === 'INSERT');
  assert.equal(ins.prims.length, 0, 'düzenlenen bloğun eklemesi yine gizli');
  assert.equal(ext._bsave(ed), true);
  assert.equal(d.blocks.get('B').entities.length, 2);
  assert.equal(d.items.size, 4);
  assert.ok([...d.items.values()].every((it) => !it.e._bedit && it.prims.length > 0));
  assert.equal(d.toNative().docExt.bedit, undefined);
  // oturum bilgisi olmayan artık işaret temizlenir, nesne silinmez
  const n = native(); n.entities[0]._bedit = 'eski';
  d.loadNative(n, 'c.vcad');
  assert.equal(d.items.size, 4);
  assert.ok([...d.items.values()].every((it) => !it.e._bedit));
});

test('Paftada açılmış BEDIT oturumu dosyayla döner', () => {
  const d = new CadDocument(); d.loadNative(native({ layouts: [{ name: 'P1', viewports: [], entities: [insertOf('B')] }] }), 'a.vcad');
  const { ed } = host(d, d.paperDoc(d.layouts[0]));
  assert.equal(ext._startBedit(ed, 'B'), true);
  d.loadNative(JSON.parse(JSON.stringify(d.toNative())), 'b.vcad');
  assert.equal(ext.beditSession()?.name, 'B');
  ed.doc = d;
  assert.equal(ext._bsave(ed), false, 'model sekmesinden kaydedilmez');
  ed.doc = d.paperDoc(d.layouts[0]);
  assert.equal(ext._bsave(ed), true);
  assert.equal(ed.doc.items.size, 1);
  assert.equal(d.blocks.get('B').entities.length, 1);
});

test('BCLOSE > Kaydetme: oturumda bölünen model çizgisi silinmez', async () => {
  const d = new CadDocument(); d.loadNative(native(), 'a.vcad');
  const { ed } = host(d, d, (f) => button(f, 'Hayır, kaydetme').attrs.onclick());
  ext._startBedit(ed, 'B');
  const id = d.order[0], e = d.items.get(id).e;
  d.commit('Kopar', [{ id, before: structuredClone(e), after: null }, ...breakEntity(e, [0.4, 0], [0.6, 0]).map((x, i) => ({ id: 9e9 + i, before: null, after: x }))]);
  d.addEntities('oturumda çizilen', [line(7, 7, 8, 8)]);
  await ext._bclose(ed);
  assert.equal(ext.beditSession(), null);
  assert.equal(d.items.size, 5, '3 çizgi − 1 + 2 parça + ekleme');
});

test('PURGEDLG pafta sekmesinden: "Tümünü temizle" modelin kullandığını silmez; açık BEDIT bloğu korunur', async () => {
  const d = new CadDocument();
  d.loadNative(native({ layers: [{ name: 'DUVAR' }, { name: 'BOS' }], entities: [insertOf('B'), line(0, 0, 1, 1, 'DUVAR')], layouts: [{ name: 'P1', viewports: [], entities: [line(0, 0, 1, 0)] }] }), 'a.vcad');
  d.blocks.set('Z', { name: 'Z', entities: [line(0, 0, 1, 0)] });
  d.blocks.set('Q', { name: 'Q', entities: [line(0, 0, 1, 0)] });
  const pd = d.paperDoc(d.layouts[0]);
  const { ed, msgs } = host(d, pd, (f) => button(f, 'Tümünü temizle').attrs.onclick());
  ext._startBedit(ed, 'Z');
  await ext._purgeDialog(ed);
  assert.deepEqual([...d.blocks.keys()].sort(), ['B', 'Z'], msgs.join('\n'));
  assert.ok(d.layers.has('DUVAR') && !d.layers.has('BOS'));
  pd.undo();
  assert.ok(d.blocks.has('Q') && d.layers.has('BOS'));
  pd.redo();
  assert.equal(ext._bsave(ed), true, 'BSAVE çalışır');
});

test('BATTMAN diyaloğu: pafta sekmesinden etiket kaldır + yeniden adlandır bütün alanlara uygulanır', async () => {
  const d = new CadDocument();
  const blk = { name: 'S', basePoint: { x: 0, y: 0 }, entities: [makeAttdef({ tag: 'A', pt: [0, 0] }), makeAttdef({ tag: 'B', pt: [0, 1], height: 1500 })] };
  d.blocks.set('S', blk);
  const ins = () => planInsert(d, 'S', { pt: [0, 0], values: { A: 'oldA', B: 'valB' } }).insert;
  d.addEntities('m', [ins()]);
  d.layouts = [{ name: 'P1', viewports: [], entities: [ins()] }, { name: 'P2', viewports: [], entities: [ins()] }];
  const pd = d.paperDoc(d.layouts[0]);
  const { ed, msgs } = host(d, pd, (f) => {
    button(f, 'Kaldır').attrs.onclick();
    const inputs = () => find(f, (x) => x.tag === 'input' && x.attrs.type === 'text');
    assert.ok(inputs().some((x) => x.attrs.value === '1500'), 'yükseklik binlik ayırıcısız');
    inputs().find((x) => x.attrs.value === 'B').attrs.onchange({ target: { value: ' a ' } });
    button(f, 'Tamam').attrs.onclick();
  });
  await ext._battmanDialog(ed, 'S');
  for (const x of [d, d.layouts[0]._doc, d.layouts[1]._doc]) assert.deepEqual([...x.items.values()][0].e.attribs.map((a) => [a.tag, a.text]), [['A', 'valB']]);
  assert.match(msgs.at(-1), /3 ekleme/);
  pd.undo();
  assert.equal([...d.items.values()][0].e.attribs.length, 2);
});

test('BLOCKDLG: "s" adı var olan "S"yi onayla yeniden tanımlar; baz noktası kutusu 12600 okur', async () => {
  const d = new CadDocument();
  d.blocks.set('S', { name: 'S', basePoint: { x: 0, y: 0 }, entities: [line(0, 0, 1, 0)], _vis: { states: [{ name: 'a', idx: [0] }] } });
  const [id] = d.addEntities('m', [line(12500, 0, 12700, 0)]);
  const { ed, msgs } = host(d, d, (f) => {
    const inp = find(f, (x) => x.tag === 'input' && x.attrs.type === 'text');
    inp[0].attrs.oninput({ target: { value: 's' } });
    const x = inp.find((q) => q.attrs.value === '12500'); assert.ok(x);
    x.attrs.oninput({ target: { value: x.attrs.value.replace('125', '126') } });
    button(f, 'Tamam').attrs.onclick();
  });
  ed.sel.add(id);
  await ext._blockDialog(ed);
  assert.deepEqual([...d.blocks.keys()], ['S']);
  assert.ok(msgs.some((m) => /görünürlük durumları kaldırılır/.test(m)));
  assert.equal([...d.items.values()][0].e.insertionPoint.x, 12600);
  assert.equal(d.blocks.get('S').entities[0].startPoint.x, -100);
});

test('Son ekleme ayarları başka bloğa öznitelik değeri taşımaz', async () => {
  const d = new CadDocument();
  for (const n of ['PANO', 'KLEMENS']) d.blocks.set(n, { name: n, basePoint: { x: 0, y: 0 }, entities: [line(0, 0, 1, 0), makeAttdef({ tag: 'NO', value: '?', pt: [0, 1] })] });
  const { ed } = host(d, d, (f) => {
    find(f, (x) => x.tag === 'button' && x.attrs.title === 'PANO')[0].attrs.onclick();
    find(f, (x) => x.tag === 'input' && x.attrs.value === '?')[0].attrs.oninput({ target: { value: 'P1' } });
    find(f, (x) => x.tag === 'input' && x.attrs.type === 'checkbox')[0].attrs.onchange({ target: { checked: false } }); // ekranda belirt: kapalı
    find(f, (x) => x.tag === 'button' && text(x) === 'Ekle')[0].attrs.onclick();
  });
  registry.actions.insertdlg(ed);
  await new Promise((r) => setTimeout(r, 5));
  assert.equal([...d.items.values()][0].e.attribs[0].text, 'P1');
  assert.equal(ext._defaultIns(d).name, 'PANO');
  assert.deepEqual(ext._defaultIns(d).values, { NO: 'P1' });
  assert.deepEqual(ext._defaultIns(d, 'KLEMENS').values, {});
  assert.equal(ext._defaultIns(d, 'KLEMENS').name, 'KLEMENS');
});

test('WBLOCK: SAVEFORMAT 2018 iken 3B katı yazılınca uyarır; 2010 biçiminde uyarı yok', async () => {
  await import('../src/ext/filecmds.js'); await import('../src/ext/dxfpass.js');
  const { setSysvar } = await import('../src/ext-api.js'), { cube } = await import('./acis3d-fixtures.js');
  const d = new CadDocument(); d.loadNative(native(), 'a.vcad'); d.addEntities('k', [{ type: '3DSOLID', layer: '0', _pass: { sat: cube().B.sat(400) } }]);
  try {
    for (const [fmt, ver, warn] of [['DXF2018', 'AC1032', true], ['DXF2010', 'AC1024', false]]) {
      const { ed, msgs } = host(d, d, (f) => button(f, 'Kaydet…').attrs.onclick()), saved = [];
      getHost().saveBlob = async (n, data) => { saved.push(data); return n; };
      setSysvar('SAVEFORMAT', fmt); ed.sel = new Set(d.items.keys());
      registry.actions.wblock(ed); await new Promise((r) => setTimeout(r, 50));
      assert.ok(saved[0].includes(ver), fmt); assert.match(saved[0], /\n3DSOLID\r/);
      assert.match(msgs.at(-1), /^WBLOCK: /); assert.equal(/3B katılar açılmayabilir.*: 1/.test(msgs.at(-1)), warn, fmt);
    }
  } finally { setSysvar('SAVEFORMAT', 'DXF2004'); }
});

test('WBLOCK penceresi, "Çizimden sil": dosyaya yazılmayan pafta penceresi paftada kalır', async () => {
  const { restoreErased } = await import('../src/oops.js');
  const d = new CadDocument(); d.loadNative(native(), 'a.vcad'); d.layouts = [{ name: 'P1', viewports: [], entities: [] }];
  const pd = d.paperDoc(d.layouts[0]), [vp, ln] = pd.addEntities('p', [{ type: 'VIEWPORT', layer: '0', center: { x: 5, y: 5, z: 0 }, width: 10, height: 10 }, line(0, 0, 1, 0)]);
  const { ed } = host(d, pd, (f) => { find(f, (x) => x.tag === 'label' && text(x).endsWith('Çizimden sil'))[0].kids[0].attrs.onchange(); button(f, 'Kaydet…').attrs.onclick(); }), saved = [];
  getHost().saveBlob = async (n, data) => { saved.push(data); return n; };
  ed.sel = new Set([vp, ln]); registry.actions.wblock(ed); await new Promise((r) => setTimeout(r, 50));
  assert.equal(saved.length, 1); assert.ok(pd.items.has(vp), 'pencere silinmez'); assert.ok(!pd.items.has(ln));
  assert.deepEqual(restoreErased(pd).ids, [ln]);
});

test('WBLOCK "Tüm çizim": pencere ve ileti gerçekten yazılan sürümü söyler (DXF\'ten açılan çizim kendi sürümünde kalır)', async () => {
  await import('../src/ext/filecmds.js');
  const { setSysvar } = await import('../src/ext-api.js'), { open } = await import('./raster-fixture.js'), { writeDxf2004 } = await import('../src/dxf2004.js');
  const n = new CadDocument(); n.loadNative(native(), 'a.vcad');
  const d = open(writeDxf2004(n, { version: 'AC1024' })), labels = [], saved = [];
  const { ed, msgs } = host(d, d, (f) => {
    const opt = find(f, (x) => x.tag === 'option' && x.attrs.value === 'dxf')[0], src = find(f, (x) => x.attrs?.name === 'vcwsrc');
    labels.push(text(opt)); src.at(-1).attrs.onchange(); labels.push(opt.textContent); button(f, 'Kaydet…').attrs.onclick();
  });
  getHost().saveBlob = async (name, data) => { saved.push(data); return name; };
  try {
    setSysvar('SAVEFORMAT', 'DXF2018'); ed.sel = new Set(d.items.keys());
    registry.actions.wblock(ed); await new Promise((r) => setTimeout(r, 50));
    assert.deepEqual(labels, ['DXF 2018 (.dxf)', 'DXF 2010 (.dxf)']); assert.ok(saved[0].slice(0, 200).includes('AC1024')); assert.match(msgs.at(-1), /^WBLOCK: .* · DXF 2010$/);
  } finally { setSysvar('SAVEFORMAT', 'DXF2004'); }
});
