// Ü5.3 — Araç paletindeki tarama öğesinin aracı: hazır desen, ölçek ve açıyla, tıklanan kapalı alanı hemen tarar
// (AutoCAD Tool Palettes tarama aracı: iletişim kutusu açılmaz). Öğe ve sürükle-bırak: src/ext/palettes.js.
import { registerTool, getHost, getSysvar } from '../ext-api.js';
import { pendingHatch } from './palettes.js';
import { findRegionAt } from '../hatchassoc.js';
import { currentHatchSettings, buildHatches } from './hatch2.js';
import { addHatchesOrdered, boundaryIdsFor } from './hatch3.js';
import { t } from '../i18n.js';

/** Öğe → tarama ayarları (ada algılama, ilişkilendirme geçerli HP* değişkenlerinden) */
export function hatchSettings(it) {
  const S = currentHatchSettings();
  const kind = it.pattern === 'SOLID' ? 'solid' : it.pattern === '_USER' ? 'user' : 'pattern';
  return { ...S, kind, patternName: kind === 'pattern' ? it.pattern : S.patternName, patternObj: null, scale: it.scale, spacing: kind === 'user' ? it.scale : S.spacing, angle: it.angle, originMode: 'current', separate: false };
}
/** (x, y)'deki kapalı alanı tarar → eklenen kimlikler | null (sınır yok) */
export function hatchAt(ed, it, [x, y]) {
  const doc = ed.doc, reg = findRegionAt(doc, x, y, { gapTol: getSysvar('HPGAPTOL', 0) || 0, islands: true, nested: true, view: ed.r?.viewRect?.() || null });
  if (!reg?.outer) return null;
  const was = [ed.currentLayer, ed.currentColor];
  let ents;
  try {
    if (it.layer) { if (!doc.layers.has(it.layer)) doc.addLayer(it.layer); ed.currentLayer = it.layer; }
    if (it.color != null) ed.currentColor = it.color;
    ents = buildHatches(ed, { rings: [Object.assign(Array.from(reg.outer), { seed: [x, y], bv: reg.outer.bv, sources: reg.outer.sources, islands: reg.islands, texts: reg.texts })], res: hatchSettings(it), keep: true });
  } finally { [ed.currentLayer, ed.currentColor] = was; }
  if (!ents?.length) return null;
  const mode = getSysvar('HPDRAWORDER', 3);
  return addHatchesOrdered(doc, t('Tarama {pattern}', { pattern: it.pattern }), ents, mode === 3 || mode === 4 ? boundaryIdsFor(doc, ents, []) : [], mode);
}
registerTool('palhatch', (ed) => {
  const it = pendingHatch();
  if (!it) { setTimeout(() => ed.finishTool(t('Araç paletinden bir tarama öğesi seçin')), 0); return { prompt: '', onPoint() {}, finish() { ed.finishTool(); } }; }
  let n = 0;
  return {
    picking: true,
    prompt: t('TARAMA {pattern} — taranacak alanın içine tıklayın (Enter: bitir)', { pattern: it.pattern }),
    onPoint(p) {
      if (!hatchAt(ed, it, p)) { ed.app.message(t('Kapalı sınır bulunamadı (açıklık varsa HPGAPTOL ile boşluk toleransı verin)'), true); return; }
      n++; getHost()?.renderLayers?.();
    },
    finish() { ed.finishTool(n ? t('Tarama eklendi: {pattern}', { pattern: it.pattern }) : null); },
  };
});
