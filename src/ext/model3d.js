// 3B modelleme eklentisi: ELEV (yeni nesnelerin yüksekliği/kalınlığı), EXTRUDE (kapalı profil → kalınlık veya 3DFACE ağı),
// 3DFACE (x,y,z köşe girişi), VSCURRENT (3B görsel stil) ve Özellik panelinde seçili nesnelerin yükseklik/kalınlık düzenlemesi.
// Saf geometri: src/model3d.js
import { registerCommand, registerTool, registerMenuItem, getHost } from '../ext-api.js';
import { CadDocument } from '../document.js';
import { newId, linePath, drawLabel } from '../editor.js';
import {
  THICK_TYPES, VISUAL_STYLES, getElevation, setElevation, getThickness, setThickness, applyCurrent3D,
  isProfile, extrudeProfile, make3dFace,
} from '../model3d.js';

/** Geçerli yükseklik / kalınlık (AutoCAD ELEVATION / THICKNESS sistem değişkenleri karşılığı; oturum boyunca) */
const cur = { elevation: 0, thickness: 0 };
const f = (v, d = 3) => (+(+v).toFixed(d)).toLocaleString('tr-TR', { maximumFractionDigits: d });
const num = (s) => { const t = String(s ?? '').trim().replace(',', '.'); return /^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(t) ? +t : null; };
const refreshProps = () => { const H = getHost(); H?.editor.selectionChanged(); };

// ---------------------------------------------------------------- komutlar
registerCommand(['ELEV', 'ELEVATION', 'YUKSEKLIK', 'YÜKSEKLIK', 'YÜKSEKLİK'], 'm3dElev');
registerCommand(['EXTRUDE', 'EXT', 'EXTR'], 'm3dExtrude');
registerCommand(['3DFACE', '3F', '3BYUZ', '3BYÜZ'], 'm3dFace');
registerCommand(['VSCURRENT', 'VS', 'GORSELSTIL', 'GÖRSELSTIL', 'GÖRSELSTİL'], 'm3dVs');

registerMenuItem({ label: '3B: Yükseklik / kalınlık (ELEV)…', kbd: 'ELEV', run: () => getHost().editor.run('ELEV') });
registerMenuItem({ label: '3B: Kapalı profili yükselt (EXTRUDE)', kbd: 'EXTRUDE', run: () => getHost().editor.run('EXTRUDE') });
registerMenuItem({ label: '3B: 3DFACE yüz çiz', kbd: '3DFACE', run: () => getHost().editor.run('3DFACE') });
registerMenuItem({ label: '3B: Görsel stil (VSCURRENT)', kbd: 'VS', run: () => getHost().editor.run('VSCURRENT') });

// ELEV: varsayılan yükseklik, ardından varsayılan kalınlık (Enter: mevcut değeri koru)
registerTool('m3dElev', (ed) => {
  const t = {
    step: 0,
    prompt: `ELEV — Yeni varsayılan yükseklik (Z) <${f(cur.elevation)}> (Enter: koru)`,
    onValue(s) {
      const v = num(s);
      if (v == null) return false;
      if (t.step === 0) { cur.elevation = v; t.next(); } else { cur.thickness = v; t.done(); }
      return true;
    },
    next() { t.step = 1; ed.setPrompt(`ELEV — Yeni varsayılan 3B kalınlık (Z yönünde yükseltme) <${f(cur.thickness)}> (Enter: koru)`); },
    done() {
      ed.finishTool(`Geçerli yükseklik ${f(cur.elevation)}, 3B kalınlık ${f(cur.thickness)} ${ed.unitName()} — yeni çizilen nesnelere uygulanır`);
      refreshProps();
    },
    finish() { if (t.step === 0) t.next(); else t.done(); },
  };
  return t;
});

// EXTRUDE: seçili kapalı LWPOLYLINE / daire → kalınlık (DXF 39) veya 3DFACE ağı; isteğe bağlı alt/üst kapak
registerTool('m3dExtrude', (ed) => {
  const doc = ed.doc;
  const all = [...ed.sel];
  const ids = all.filter((id) => isProfile(doc.items.get(id)?.e));
  const skipped = all.length - ids.length;
  if (!ids.length) {
    queueMicrotask(() => { ed.finishTool(); ed.app.message('EXTRUDE: kapalı polyline veya daire seçilmedi', true); });
    return { prompt: 'EXTRUDE' };
  }
  const o = { mode: 'thickness', caps: false, segments: 64, p0: null };
  const text = () => `EXTRUDE (${ids.length} profil${skipped ? `, ${skipped} uygun olmayan atlandı` : ''}) — Yükseklik yazın veya iki nokta gösterin`
    + `  [K=Kalınlık (DXF 39) / A=3DFACE ağı / P=Kapak: ${o.caps ? 'Evet' : 'Hayır'} / B=Daire bölüm: ${o.segments}]  Yöntem: ${o.mode === 'mesh' ? '3DFACE ağı' : '3B kalınlık'}`;
  const t = {
    prompt: text(),
    base: () => o.p0,
    ask() { ed.setPrompt(text()); },
    onValue(s) {
      const u = s.trim().toLocaleUpperCase('tr-TR');
      if (u === 'K') { o.mode = 'thickness'; t.ask(); return true; }
      if (u === 'A') { o.mode = 'mesh'; t.ask(); return true; }
      if (u === 'P') { o.caps = !o.caps; t.ask(); return true; }
      const mb = u.match(/^B\s*=?\s*(\d+)$/);
      if (mb) { o.segments = Math.min(256, Math.max(8, Math.ceil(+mb[1] / 4) * 4)); t.ask(); return true; }
      // 2. nokta isteminde giriş noktadır ("x,y" = nokta; tek sayı: imleç yönünde doğrudan mesafe) — editor.parsePoint çözer
      if (o.p0) return false;
      const v = num(s); // yükseklik: virgül ondalık ayırıcı (2,5 = 2.5); nokta için x;y veya x,y,z
      if (v == null) return false;
      t.run(v);
      return true;
    },
    onPoint(p) {
      if (!o.p0) { o.p0 = p; ed.setPrompt('EXTRUDE — İkinci nokta (yükseklik = iki nokta arası mesafe)'); return; }
      t.run(Math.hypot(p[0] - o.p0[0], p[1] - o.p0[1], (p[2] || 0) - (o.p0[2] || 0)));
    },
    run(h) {
      if (!(Math.abs(h) > 1e-9)) { o.p0 = null; ed.app.message('EXTRUDE: yükseklik sıfır olamaz', true); t.ask(); return; }
      const changes = [], warns = new Set();
      let nf = 0, nm = 0;
      for (const id of ids) {
        const it = doc.items.get(id);
        if (!it) continue;
        const r = extrudeProfile(it.e, h, o);
        if (r.modified) { changes.push({ id, before: structuredClone(it.e), after: r.modified }); nm++; }
        for (const fc of r.faces) changes.push({ id: newId(), before: null, after: fc });
        nf += r.faces.length;
        if (r.warning) warns.add(r.warning);
      }
      if (changes.length) doc.commit(`EXTRUDE ${f(h)}`, changes);
      ed.sel.clear(); ed.selectionChanged();
      const u = ed.unitName();
      const msg = o.mode === 'mesh'
        ? `EXTRUDE: ${ids.length} profil → ${nf} 3DFACE (yan yüz${o.caps ? ' + alt/üst kapak' : ''}), h = ${f(h)} ${u}`
        : `EXTRUDE: ${nm} profilin 3B kalınlığı = ${f(h)} ${u}${nf ? ` + ${nf} kapak 3DFACE` : ''}`;
      ed.finishTool(warns.size ? `${msg} — Uyarı: ${[...warns].join('; ')}` : msg);
    },
    preview(ctx, r, c) {
      if (!o.p0) return;
      linePath(ctx, r, [o.p0, c]);
      drawLabel(ctx, r, c, `h = ${f(Math.hypot(c[0] - o.p0[0], c[1] - o.p0[1], (c[2] || 0) - (o.p0[2] || 0)))} ${ed.unitName()}`); // run() ile aynı (3B) mesafe
    },
  };
  return t;
}, { needsSel: true });

// 3DFACE: 3 veya 4 köşe (x,y,z); Z yazılmazsa geçerli yükseklik. G: sonraki kenar görünmez. 4. köşeden sonra
// AutoCAD gibi devam eder: önceki yüzün 3. ve 4. köşesi sırasıyla yeni yüzün 1. ve 2. köşesi olur (merdiven düzeni:
// P1 P2 P3 P4 → P3 P4 P5 P6); ortak kenar (P3→P4) görünmezse yeni yüzde de görünmez. Enter: (3 köşe varsa üçgen) bitir.
registerTool('m3dFace', (ed) => {
  const props = () => { const { layer, colorIndex, lineType } = ed.newEntityProps(); return { layer, colorIndex, lineType }; };
  const t = {
    pts: [], inv: [], pend: false, made: 0,
    prompt: '3DFACE — 1. köşe (x,y[,z]; Z yazılmazsa geçerli yükseklik) [G=Sonraki kenar görünmez]',
    base: () => { const p = t.pts.at(-1); return p ? [p.x, p.y, p.z] : null; },
    ask() {
      const n = t.pts.length, g = t.pend ? ' (sonraki kenar görünmez)' : '';
      ed.setPrompt(n === 3 ? `3DFACE — 4. köşe veya Enter (üçgen yüz)${g} [G]`
        : n === 2 && t.made ? `3DFACE — 3. köşe veya Enter (bitir)${g} [G]` : `3DFACE — ${n + 1}. köşe${g} [G=Görünmez kenar]`);
    },
    onValue(s) { if (/^[GgIi]$/.test(s.trim())) { t.pend = true; t.ask(); return true; } return false; },
    onPoint(p) {
      t.pts.push({ x: p[0], y: p[1], z: p.length > 2 && Number.isFinite(p[2]) ? p[2] : cur.elevation });
      t.inv.push(t.pend); t.pend = false;
      if (t.pts.length === 4) t.emit(4); else t.ask();
    },
    emit(n) {
      const [a, b, c] = t.inv;
      const d = t.inv[3];
      // kenar k, k. köşeden başlar; üçgende 3. kenar dejenere olduğundan 3. köşeden çıkan kenar 4. kenardır (c3→c1)
      const flag = (a ? 1 : 0) | (b ? 2 : 0) | (n === 4 ? (c ? 4 : 0) | (d ? 8 : 0) : (c ? 8 : 0));
      const face = make3dFace(t.pts.slice(0, n), props(), flag);
      if (face) { ed.doc.addEntities('3DFACE', [face]); t.made++; } else ed.app.message('3DFACE: köşeler doğrusal / çakışık (sıfır alan) — yüz oluşturulmadı', true);
      if (n === 4) { const [, , c3, c4] = t.pts; t.pts = [c3, c4]; t.inv = [!!c, false]; t.ask(); }
    },
    finish() {
      if (t.pts.length === 3) t.emit(3);
      ed.finishTool(t.made ? `3DFACE: ${t.made} yüz oluşturuldu` : '3DFACE: yüz oluşturulmadı');
    },
    preview(ctx, r, c) {
      if (!t.pts.length) return;
      const q = t.pts.map((p) => [p.x, p.y]);
      linePath(ctx, r, t.pts.length >= 2 ? [...q, c, q[0]] : [...q, c]);
    },
  };
  return t;
});

// VSCURRENT: 3B görünümü açar ve görsel stili / izdüşümü ayarlar
registerTool('m3dVs', (ed) => {
  const keys = { T: 'wire', G: 'shaded', K: 'shadedEdges', S: 'hidden' };
  const go = async (fn) => {
    ed.finishTool();
    await ed.app.toggle3D?.(true);
    const { Viewer3D } = await import('../view3d.js');
    if (Viewer3D.active) fn(Viewer3D.active);
  };
  return {
    prompt: `GÖRSEL STİL — ${Object.entries(keys).map(([k, v]) => `${k}=${VISUAL_STYLES[v]}`).join(' / ')}  [D=Dik / P=Perspektif]`,
    onValue(s) {
      const u = s.trim().toLocaleUpperCase('tr-TR');
      if (keys[u]) { go((v) => { v.setStyle(keys[u]); ed.app.message(`3B görsel stil: ${VISUAL_STYLES[keys[u]]}`); }); return true; }
      if (u === 'D' || u === 'P') { go((v) => { v.setProjection(u === 'D'); ed.app.message(u === 'D' ? '3B: dik izdüşüm' : '3B: perspektif'); }); return true; }
      return false;
    },
  };
});

// ---------------------------------------------------------------- yeni nesnelere ELEV uygulanması
// Çizim araçları özellikleri ed.newEntityProps() ile alır; geçerli yükseklik/kalınlık sıfırdan farklıysa bu nesneler
// bir sembolle işaretlenir ve belgeye eklenirken (addEntities) Z += yükseklik, kalınlık = kalınlık uygulanır.
// Sembol anahtarı structuredClone/JSON ile kopyalanmaz; belgeye ve dosyaya geçmez. Kopya/dizi/yapıştır gibi
// mevcut nesnelerden türeyenler işaretsiz olduğundan etkilenmez.
const NEW3D = Symbol('m3d-yeni-nesne');
function installNewEntityDefaults(H) {
  const ed = H.editor;
  const baseProps = ed.newEntityProps;
  ed.newEntityProps = function (...a) {
    const p = baseProps.apply(this, a);
    if (cur.elevation || cur.thickness) p[NEW3D] = true;
    return p;
  };
  const add = CadDocument.prototype.addEntities;
  CadDocument.prototype.addEntities = function (label, ents) {
    if (Array.isArray(ents) && ents.some((e) => e && e[NEW3D])) ents = ents.map((e) => (e && e[NEW3D] ? applyCurrent3D(structuredClone(e), cur) : e));
    return add.call(this, label, ents);
  };
}

// ---------------------------------------------------------------- Özellik paneli: 3B bölümü
function propsSection(box) {
  const H = getHost();
  if (!H || box.querySelector('.m3d-props')) return;
  const { h, editor: ed } = H;
  const doc = ed.doc;
  const grid = h('div', { class: 'prop-grid' });
  const add = (label, el) => grid.append(h('label', {}, label), el);
  const numIn = (val, onSet, title) => {
    const i = h('input', { type: 'number', step: 'any', title });
    if (val != null) i.value = String(+(+val).toFixed(6)); else i.placeholder = '*Farklı*';
    i.addEventListener('change', () => { const v = num(i.value); if (v != null) onSet(v); });
    return i;
  };
  const ids = [...ed.sel].filter((id) => doc.items.has(id));
  let note;
  if (!ids.length) {
    add('Yükseklik', numIn(cur.elevation, (v) => { cur.elevation = v; }, 'Yeni çizilen nesnelerin Z yüksekliği (ELEV)'));
    add('3B kalınlık', numIn(cur.thickness, (v) => { cur.thickness = v; }, 'Yeni çizgi / daire / yay / polyline için Z yönünde yükseltme (ELEV THICKNESS, DXF 39) — çizgi kalınlığından (lineweight) farklıdır'));
    note = 'Yeni çizilen nesnelere uygulanır (ELEV).';
  } else {
    const ents = ids.map((id) => [id, doc.items.get(id).e]);
    const ze = ents.filter(([, e]) => getElevation(e) != null), te = ents.filter(([, e]) => THICK_TYPES.has(e.type));
    if (!ze.length && !te.length) return;
    const same = (arr, fn) => { const v = fn(arr[0][1]); return arr.every(([, e]) => Math.abs(fn(e) - v) < 1e-9) ? v : null; };
    // yalnız değeri gerçekten değişen nesneler değiştirilir (aynı değer: geri al adımı oluşmaz)
    const apply = (label, list, get, set) => (v) => {
      const ch = list.map(([id]) => id).filter((id) => doc.items.has(id) && Math.abs(get(doc.items.get(id).e) - v) > 1e-12);
      if (ch.length) doc.modifyIds(label, ch, (e) => { set(e, v); });
    };
    if (ze.length) add('Yükseklik (Z)', numIn(same(ze, getElevation), apply('Yükseklik (Z)', ze, getElevation, setElevation), 'Z yüksekliği — 3B nesnelerde (3DFACE, 3B polyline) tüm noktalar birlikte kaydırılır'));
    if (te.length) add('3B kalınlık', numIn(same(te, getThickness), apply('3B kalınlık', te, getThickness, setThickness), '3B kalınlık (THICKNESS, DXF 39): nesneyi Z yönünde yükseltir — çizgi kalınlığından (lineweight) farklıdır'));
    if (te.length < ents.length && te.length) note = `3B kalınlık yalnız çizgi/daire/yay/polyline için (${te.length}/${ents.length}).`;
  }
  const sec = h('div', { class: 'm3d-props' }, h('div', { class: 'section-title' }, '3B'), grid);
  if (note) sec.append(h('p', { class: 'muted', style: 'margin:6px 0 0;font-size:12px' }, note));
  const last = box.lastElementChild;
  if (last && last.classList.contains('row')) box.insertBefore(sec, last); else box.append(sec);
}

function install() {
  const H = getHost();
  if (!H) return;
  installNewEntityDefaults(H);
  const box = document.getElementById('tab-props');
  if (box) {
    new MutationObserver(() => propsSection(box)).observe(box, { childList: true });
    propsSection(box);
  }
}
// eklenti modülleri main.js gövdesinden önce yüklenir; ana uygulama (setHost) kurulduktan sonra bağlan
if (typeof document !== 'undefined') setTimeout(install, 0);
