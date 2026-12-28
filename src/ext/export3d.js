// 3B dışa aktarma eklentisi: glTF/GLB, STL (ikili/ASCII), OBJ+MTL, 3MF.
//   3DEXPORT (EXPORT3D, 3BDISAKTAR)  diyalog: biçim, birim, orijin, yalnız seçim, çizgiler, OBJ ekseni/MTL
//   -3DEXPORT                         komut satırı sürümü (betik/LISP): Biçim [GLB/GLTF/STL/STLA/OBJ/3MF]
//   STLOUT                            AutoCAD STLOUT: "İkili STL dosyası oluşturulsun mu? [Evet/Hayır] <Evet>"
// Saf dönüştürme kodu: src/export3d.js (three.js ile birlikte ilk kullanımda yüklenir).
import { registerCommand, registerAction, registerTool, registerMenuItem, registerExportItem, getHost } from '../ext-api.js';
import { t, tn, numLocale } from '../i18n.js';
import { materialsStateOf } from './materials.js';

const PREF_KEY = 'voltcad.export3d';
const DEF = { format: 'glb', unit: 'mm', origin: 'wcs', lines: true, yUp: true, mtl: true, selOnly: true };
const FOLD = { İ: 'I', Ç: 'C', Ş: 'S', Ğ: 'G', Ü: 'U', Ö: 'O' };
const up = (s) => String(s).trim().toLocaleUpperCase('tr-TR').replace(/[İÇŞĞÜÖ]/g, (c) => FOLD[c]);

function loadPrefs() {
  const o = { ...DEF };
  try { const p = JSON.parse(globalThis.localStorage?.getItem(PREF_KEY) || 'null'); if (p && typeof p === 'object') for (const k of Object.keys(DEF)) if (typeof p[k] === typeof DEF[k]) o[k] = p[k]; } catch { /* yok say */ }
  return o;
}
function savePrefs(o) { try { globalThis.localStorage?.setItem(PREF_KEY, JSON.stringify(o)); } catch { /* yok say */ } }

let modP = null;
const mod = () => (modP ||= import('../export3d.js'));

/** Model'de seçili nesneler (paftadayken seçim Model'e ait değildir) */
function modelSelection(H) {
  const ed = H.editor;
  if (H.doc !== H.modelDoc || !ed.sel?.size) return null;
  return [...ed.sel].filter((id) => H.modelDoc.items.has(id));
}

const fmtN = (v) => Number(v).toLocaleString(numLocale());

/** Dışa aktarır ve kaydeder; sonuç mesajını döndürür */
async function runExport(format, o) {
  const H = getHost();
  const M = await mod();
  const F = M.FORMATS[format];
  const sel = o.selOnly ? modelSelection(H) : null;
  const name = String(H.app.fileName || 'cizim').replace(/\.(dwg|dxf|vcad)$/i, '');
  const materials = format === 'glb' || format === 'gltf' ? materialsStateOf(H.modelDoc) : null;
  const r = M.export3D(H.modelDoc, format, { ids: sel, materials, lines: o.lines, origin: o.origin, unit: o.unit, yUp: o.yUp, mtl: o.mtl, name, date: new Date().toISOString().slice(0, 10) });
  if (r.error) { H.toast(`3DEXPORT: ${r.error}${r.warnings.length ? ' — ' + r.warnings.join('; ') : ''}`, true); return null; }
  let saved = 0;
  for (const f of r.files) {
    const ext = f.name.split('.').pop();
    const p = await H.saveBlob(f.name, f.data, f.mime, [{ name: ext === 'mtl' ? t('MTL malzeme') : F.label, extensions: [ext] }]);
    if (p) saved++;
    else if (!saved) return null; // ilk (ana) dosya iptal edildi
  }
  const s = r.stats;
  const msg = t('3DEXPORT {label}: {tris} üçgen{segs}, {layers} katman, {colors} renk', { label: F.label, tris: fmtN(s.tris), segs: s.segs ? tn(', {segs} çizgi', s.segs, { segs: fmtN(s.segs) }) : '', layers: s.layers, colors: s.colors })
    + (sel ? tn(' (seçim: {n} nesne)', sel.length) : '')
    + (o.origin === 'center' ? t('; birim {unit}, orijin model merkezi', { unit: s.unit }) : t('; birim {unit}', { unit: s.unit }))
    + (r.warnings.length ? ' — ' + r.warnings.join('; ') : '');
  H.toast(msg, r.warnings.length > 0);
  return msg;
}

// ---------------------------------------------------------------- diyalog
async function exportDialog(preset = null) {
  const H = getHost();
  const { h } = H;
  const M = await mod();
  const o = loadPrefs();
  if (preset) o.format = preset;
  const sel = modelSelection(H);
  const res = await H.openDlg((f, resolve, close) => {
    const fmtSel = h('select', { autofocus: true }, ...Object.entries(M.FORMATS).map(([k, F]) => h('option', { value: k, selected: k === o.format }, F.label)));
    const unitSel = h('select', {}, ...Object.entries(M.OUT_UNITS).map(([k, U]) => h('option', { value: k, selected: k === o.unit }, U.label)));
    const orgSel = h('select', {},
      h('option', { value: 'wcs', selected: o.origin !== 'center' }, t('Çizim orijini (WCS 0,0,0)')),
      h('option', { value: 'center', selected: o.origin === 'center' }, t('Model merkezi — XY ortası, taban Z = 0')));
    const selChk = h('input', { type: 'checkbox', checked: !!(sel && o.selOnly), disabled: !sel });
    const lineChk = h('input', { type: 'checkbox', checked: o.lines });
    const yChk = h('input', { type: 'checkbox', checked: o.yUp });
    const mtlChk = h('input', { type: 'checkbox', checked: o.mtl });
    const info = h('p', { class: 'muted' });
    const lineLbl = h('label', { class: 'chk', title: t('Kalınlıksız çizgi, yay, polyline, yazı vb. tel geometri (glTF: LINES, OBJ: "l")') }, lineChk, t('Serbest çizgileri (tel geometri) dahil et'));
    const yLbl = h('label', { class: 'chk', title: t('Blender, three.js, Unity vb. Y ekseni yukarı kabul eder; CAD/Rhino için kapatın (Z yukarı)') }, yChk, t('OBJ: Y ekseni yukarı'));
    const mtlLbl = h('label', { class: 'chk' }, mtlChk, t('OBJ: renkler için .mtl dosyasını da kaydet'));
    const update = () => {
      const F = M.FORMATS[fmtSel.value];
      unitSel.disabled = !!F.fixedUnit;
      unitSel.value = F.fixedUnit ? F.unit : (M.OUT_UNITS[lastUnit] ? lastUnit : F.unit);
      lineLbl.style.display = F.lines ? '' : 'none';
      yLbl.style.display = mtlLbl.style.display = fmtSel.value === 'obj' ? '' : 'none';
      const notes = {
        glb: t('glTF 2.0 ikili: harici/bulut render, web görüntüleyiciler, BIM paylaşımı. Birim metre, Y yukarı; katman → düğüm, renk → malzeme.'),
        gltf: t('glTF 2.0 JSON (tampon dosyaya gömülü, tek dosya). Birim metre, Y yukarı; katman → düğüm, renk → malzeme.'),
        stl: t('3B baskı / dilimleyici. Yalnız yüzler; renk ve katman taşınmaz. Z yukarı.'),
        stla: t('Metin STL (büyük dosya); bazı eski programlar için. Yalnız yüzler. Z yukarı.'),
        obj: t('Wavefront OBJ: katman → nesne (o), renk → malzeme (usemtl, .mtl).'),
        '3mf': t('3MF: 3B baskı (PrusaSlicer, Cura, Bambu Studio). Katman → nesne, renk → temel malzeme. Z yukarı.'),
      };
      const pbr = fmtSel.value === 'glb' || fmtSel.value === 'gltf';
      info.textContent = notes[fmtSel.value] + (pbr ? t(' Atanmış render malzemeleri yüzlerde çizim renginin yerine geçer.') : '') + (sel ? '' : t(' Seçim yok: tüm Model (kapalı/dondurulmuş katmanlar hariç) aktarılır.'));
    };
    let lastUnit = o.unit;
    unitSel.addEventListener('change', () => { if (!unitSel.disabled) lastUnit = unitSel.value; });
    fmtSel.addEventListener('change', update);
    const ok = () => {
      resolve({ format: fmtSel.value, unit: lastUnit, origin: orgSel.value, lines: lineChk.checked, yUp: yChk.checked, mtl: mtlChk.checked, selOnly: sel ? selChk.checked : o.selOnly });
      close();
    };
    f.append(
      h('h2', {}, t('3B dışa aktar (3DEXPORT)')),
      h('div', { class: 'row' }, h('label', {}, t('Biçim'), fmtSel), h('label', {}, t('Çıktı birimi'), unitSel)),
      h('div', { class: 'row' }, h('label', {}, t('Orijin'), orgSel), h('span')),
      h('label', { class: 'chk' }, selChk, sel ? t('Yalnız seçili nesneler ({n})', { n: sel.length }) : t('Yalnız seçili nesneler (seçim yok)')),
      lineLbl, yLbl, mtlLbl,
      info,
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('İptal')),
        h('button', { class: 'btn primary', type: 'button', onclick: ok }, t('Dışa aktar'))));
    update();
  });
  if (!res) return;
  savePrefs(res);
  try { await runExport(res.format, res); } catch (err) { console.error(err); H.toast(t('3DEXPORT başarısız: ') + err.message, true); }
}

// ---------------------------------------------------------------- komutlar
registerCommand(['3DEXPORT', 'EXPORT3D', '3BDISAKTAR', '3BDIŞAKTAR', '3BDİŞAKTAR', '3BAKTAR'], 'export3d');
registerCommand(['-3DEXPORT', '-EXPORT3D'], 'export3dcmd');
registerCommand(['STLOUT', 'STLAKTAR'], 'stlout');
registerAction('export3d', () => { exportDialog(); });

const FMT_KEYS = { GLB: 'glb', GLTF: 'gltf', STL: 'stl', STLA: 'stla', ASCII: 'stla', OBJ: 'obj', '3MF': '3mf' };
// -3DEXPORT: tek istem (betik/LISP için); diğer ayarlar diyalogda son kullanılanlar
registerTool('export3dcmd', (ed) => {
  const o = loadPrefs();
  const tl = {
    prompt: t('-3DEXPORT — Biçim [GLB/GLTF/STL/STLA/OBJ/3MF] <{format}>', { format: o.format.toUpperCase() }),
    onValue(s) {
      const k = FMT_KEYS[up(s)];
      if (!k) { ed.app.message(t('Geçersiz biçim: ') + s, true); return true; }
      tl.go(k); return true;
    },
    finish() { tl.go(o.format); },
    go(k) {
      ed.finishTool();
      runExport(k, { ...o, format: k }).catch((err) => { console.error(err); getHost().toast(t('3DEXPORT başarısız: ') + err.message, true); });
    },
  };
  return tl;
});

// STLOUT (AutoCAD): seçim varsa yalnız seçim, yoksa tüm Model
registerTool('stlout', (ed) => {
  const o = loadPrefs();
  const tl = {
    prompt: t('STLOUT — İkili STL dosyası oluşturulsun mu? [Evet/Hayır] <Evet>'),
    onValue(s) {
      const u = up(s);
      if (/^(E|EVET|Y|YES)$/.test(u)) { tl.go('stl'); return true; }
      if (/^(H|HAYIR|N|NO)$/.test(u)) { tl.go('stla'); return true; }
      return false;
    },
    finish() { tl.go('stl'); },
    go(k) {
      ed.finishTool();
      runExport(k, { ...o, selOnly: true }).catch((err) => { console.error(err); getHost().toast(t('STLOUT başarısız: ') + err.message, true); });
    },
  };
  return tl;
});

registerMenuItem({ label: t('3B dışa aktar — glTF / STL / OBJ / 3MF (3DEXPORT)…'), kbd: '3DEXPORT', run: () => exportDialog() });
registerExportItem({ label: t('3B model — glTF / GLB…'), kbd: '3DEXPORT', run: () => exportDialog('glb') });
registerExportItem({ label: t('3B baskı — STL / 3MF…'), kbd: 'STLOUT', run: () => exportDialog('3mf') });
registerExportItem({ label: t('3B model — OBJ + MTL…'), kbd: 'OBJOUT', run: () => exportDialog('obj') });
registerCommand(['OBJOUT', 'OBJVER'], 'objout'); // Ü5.4: menüden çalışan komut
registerAction('objout', () => exportDialog('obj'));
