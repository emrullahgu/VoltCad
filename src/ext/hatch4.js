// Tarama 4 (r6): komut satırı taraması ve sınır/orijin komutları. Belge: docs/features/tarama-sinir.md
//   BHATCH                  HATCH ile aynı
//   -HATCH / -TARA          hatchcli.js (AutoCAD istem sırası)
//   -BOUNDARY               BOUNDARY ile aynı (istemleri zaten komut satırındadır)
//   HATCHGENERATEBOUNDARY   taramanın sınırını kapalı polyline / daire olarak yeniden çizer (sınırı silinmiş taramalar)
//   HATCHSETBOUNDARY        taramayı yeni sınıra geçirir (kapalı nesne ya da iç nokta)
//   HATCHSETORIGIN          desen başlangıç noktasını tıklanan noktaya taşır · HPORIGIN: yeni taramaların orijini
import { registerCommand, registerTool, registerAction, registerMenuItem, registerSysvar, getSysvar, getHost } from '../ext-api.js';
import { pathVertices } from '../hatchgeom.js';
import { defLinesOf, gradientSpec, findPattern, patternToDefLines } from '../hatchpat.js';
import { boundaryPathOf, isClosedBoundary, findRegionAt, ringPath, makeAssoc, dropAssoc } from '../hatchassoc.js';
import { LIBRARY_PATTERNS } from '../hatchlib.js';
import { uniqueBounds } from '../hatchunique.js';
import { userPatterns } from './hatch2.js';
import { alreadyPicked } from './hatch3.js';
import { sysvarTool } from './gaptol.js';
import { t, tn, parseNum } from '../i18n.js';
import { sayi } from '../karar.js';

const clone = (o) => structuredClone(o);
const isHatch = (it) => it?.e?.type === 'HATCH';

registerSysvar('HPORIGIN', { init: [0, 0], type: 'point', desc: t('Yeni taramaların desen başlangıç noktası (X,Y)'), normalize: (v) => { const s = String(v).trim(), p = Array.isArray(v) ? v.map(Number) : s.includes(';') ? s.split(';').map((x) => parseNum(x)) : s.split(/\s*,\s*|\s+/).map((x) => sayi(x) ?? NaN); if (p.length < 2 || p.length > 3 || !p.every(Number.isFinite)) throw new Error(t('X,Y biçiminde iki sayı girin')); return [p[0], p[1]]; } });
registerCommand(['HPORIGIN'], 'sv_hporigin');
registerTool('sv_hporigin', (ed) => sysvarTool(ed, 'HPORIGIN'));

registerCommand(['BHATCH'], 'hatch');
registerCommand(['-BOUNDARY'], 'boundary');

/** Taramanın sınır yolları → kapalı nesneler (iki yarım yaydan oluşan yol: daire) */
export function boundaryEntities(e, props = {}) {
  const f = e.extrusionDirection?.z < -0.5 ? -1 : 1;
  return (e.boundaryPaths || []).map(pathVertices).filter((v) => v.length >= 2).map((v0) => {
    const v = f < 0 ? v0.map((p) => ({ x: -p.x, y: p.y, bulge: -p.bulge })) : v0;
    if (v.length === 2 && Math.abs(Math.abs(v[0].bulge) - 1) < 1e-9 && Math.abs(v[0].bulge - v[1].bulge) < 1e-9) return { type: 'CIRCLE', ...props, center: { x: (v[0].x + v[1].x) / 2, y: (v[0].y + v[1].y) / 2, z: 0 }, radius: Math.hypot(v[0].x - v[1].x, v[0].y - v[1].y) / 2 };
    return { type: 'LWPOLYLINE', ...props, flag: 1, constantWidth: 0, vertices: v };
  });
}

/**
 * Önce tarama(lar) seçilir: ön seçim varsa doğrudan, yoksa tıklanarak; sonra next(ids).
 * edit: tarama değişecek (kilitli katmandaki atlanır, bildirilir) · single: komut tek tarama değiştirir (çoklu ön seçimde sorulur)
 */
function withHatches(ed, title, tool, next, { edit = false, single = false } = {}) {
  let pre = [...ed.sel].filter((id) => isHatch(ed.doc.items.get(id)));
  if (edit) {
    const n = pre.length;
    pre = pre.filter((id) => !ed.doc.isLocked(ed.doc.items.get(id)));
    tool.locked = n - pre.length;
    if (tool.locked) ed.app.message(tn('{n} nesne kilitli katmanda', tool.locked), true);
  }
  if (single && pre.length > 1) pre = [];
  tool.prompt = t('{title} — Tarama nesnesini seçin', { title });
  if (pre.length) { tool.ids = pre; next(pre); }
  return (p) => {
    const id = ed.hitTest(p[0], p[1], ed.tol(8), isHatch);
    if (id == null) { ed.app.message(t('Tarama bulunamadı'), true); return; }
    tool.ids = [id]; next(tool.ids);
  };
}

registerCommand(['HATCHGENERATEBOUNDARY', 'TARAMASINIRI'], 'hatchgenboundary');
registerTool('hatchgenboundary', (ed) => {
  const tool = { prompt: '', onPoint: null, finish() { ed.finishTool(); } };
  const run = (ids) => {
    const ents = ids.flatMap((id) => boundaryEntities(ed.doc.items.get(id).e, ed.newEntityProps()));
    if (ents.length) ed.doc.addEntities(t('Tarama sınırı oluştur'), ents);
    ed.finishTool(tn('{n} sınır nesnesi oluşturuldu', ents.length));
  };
  let direct = false;
  tool.onPoint = withHatches(ed, t('TARAMA SINIRI OLUŞTUR'), tool, (ids) => { if (direct) run(ids); });
  direct = true;
  if (tool.ids) queueMicrotask(() => { if (ed.tool === tool) run(tool.ids); });
  return tool;
});

registerCommand(['HATCHSETORIGIN', 'TARAMAORIJIN'], 'hatchsetorigin');
/** Desen orijini değişmiş tarama (ölçek, açı, sınır ve ilişki korunur) */
export function hatchWithOrigin(e, [wx, y]) {
  const x = e.extrusionDirection?.z < -0.5 ? -wx : wx; // desen tabanları OCS'dedir (aynalanmış düzlemde x ters)
  if (e.solidFill === 1 || /^SOLID$/i.test(e.patternName || '') || gradientSpec(e)) return null;
  const after = clone(e), lines = clone(defLinesOf(e));
  if (!lines.length) return null;
  // Başka programdan gelen taramada orijin yalnız çizgi tabanlarında durur: ilk çizginin tabanı − desenin kendi tabanı
  let o = e._hatchOrigin;
  if (!o) {
    const lib = findPattern(e.patternName, userPatterns, LIBRARY_PATTERNS), b = lib && patternToDefLines(lib, { scale: +e.patternScale > 0 ? +e.patternScale : 1, angle: +e.patternAngle || 0 })[0]?.base;
    o = { x: (lines[0].base?.x || 0) - (b?.x || 0), y: (lines[0].base?.y || 0) - (b?.y || 0) };
  }
  for (const L of lines) L.base = { ...L.base, x: (L.base?.x || 0) + x - o.x, y: (L.base?.y || 0) + y - o.y };
  after.definitionLines = lines; after.numberOfDefinitionLines = lines.length;
  after._hatchOrigin = { x, y };
  return after;
}
registerTool('hatchsetorigin', (ed) => {
  const tool = { prompt: '', finish() { ed.finishTool(); } };
  const ask = () => { tool.prompt = t('TARAMA ORİJİNİ — Yeni desen başlangıç noktasını belirtin'); ed.setPrompt(tool.prompt); };
  const pick = withHatches(ed, t('TARAMA ORİJİNİ'), tool, () => ask(), { edit: true });
  tool.onPoint = (p) => {
    if (!tool.ids) { pick(p); return; }
    const ch = tool.ids.map((id) => { const e = ed.doc.items.get(id)?.e, after = e && hatchWithOrigin(e, p); return after && { id, before: clone(e), after }; }).filter(Boolean);
    if (ch.length) ed.doc.commit(t('Tarama orijini'), ch);
    const skip = [ch.length < tool.ids.length && t('Dolu ve gradyan taramada desen orijini yoktur'), tool.locked && tn('{n} nesne kilitli katmanda', tool.locked)];
    ed.finishTool([ch.length && tn('{n} taramanın orijini değişti', ch.length), ...skip].filter(Boolean).join(' · '));
  };
  return tool;
});

registerCommand(['HATCHSETBOUNDARY', 'TARAMASINIRDEGISTIR'], 'hatchsetboundary');
registerTool('hatchsetboundary', (ed) => {
  const ids = new Set(), regions = [];
  const tool = { prompt: '' };
  const ask = () => { tool.prompt = tn('TARAMA SINIRI DEĞİŞTİR — Yeni sınır: kapalı nesne seçin ya da iç noktaya tıklayın ({n} sınır) · Enter: uygula', ids.size + regions.length); ed.setPrompt(tool.prompt); };
  const pick = withHatches(ed, t('TARAMA SINIRI DEĞİŞTİR'), tool, () => ask(), { edit: true, single: true });
  tool.onPoint = (p) => {
    if (!tool.ids) { pick(p); return; }
    const id = ed.hitTest(p[0], p[1], ed.tol(5), (it) => isClosedBoundary(it?.e));
    if (id != null) { if (!ids.delete(id)) ids.add(id); ask(); return; }
    const st = +ed.doc.items.get(tool.ids[0])?.e.hatchStyle || 0;
    const info = {}, reg = findRegionAt(ed.doc, p[0], p[1], { info, gapTol: getSysvar('HPGAPTOL', 0) || 0, islands: st !== 2, nested: st === 0, exclude: tool.ids, view: ed.r?.viewRect?.() || null });
    if (!reg) { ed.app.message(info.tooMany ? t('Ekranda çok fazla nesne var — bölgeye yakınlaştırıp tekrar deneyin') : t('Kapalı sınır bulunamadı (açıklık varsa HPGAPTOL ile boşluk toleransı verin)'), true); return; }
    reg.seed = [p[0], p[1]];
    if (!alreadyPicked(regions, reg)) regions.push(reg);
    ask();
  };
  tool.finish = () => {
    if (!tool.ids || !(ids.size + regions.length)) { ed.finishTool(); return; }
    const doc = ed.doc, hid = tool.ids[0], e = doc.items.get(hid).e;
    if (e.extrusionDirection?.z < -0.5) { ed.finishTool(t('Aynalanmış düzlemdeki taramanın sınırı değiştirilemez')); return; }
    const u = uniqueBounds(doc, [...ids], regions); // aynı sınır hem nesne hem iç noktayla seçilmişse bir kez
    const paths = [...u.ids.map((id) => boundaryPathOf(doc.items.get(id).e)), ...u.rings.flatMap((r) => [ringPath(r.outer), ...r.islands.map(ringPath)])].filter(Boolean);
    const after = { ...dropAssoc(e), boundaryPaths: paths, numberOfBoundaryPaths: paths.length };
    const a = getSysvar('HPASSOC', 1) ? makeAssoc(doc, { ids: u.ids, regions: u.rings, gapTol: getSysvar('HPGAPTOL', 0) || 0, islands: +e.hatchStyle !== 2 }) : null;
    if (a) { after._hassoc = a; after.associativity = 1; }
    doc.commit(t('Tarama sınırı değiştir'), [{ id: hid, before: clone(e), after, _hatchBoundary: true }]);
    ed.finishTool(t('Tarama yeni sınıra geçirildi'));
  };
  return tool;
});

registerMenuItem({ label: t('Tarama sınırını yeniden oluştur'), kbd: 'HATCHGENERATEBOUNDARY', run: () => getHost().editor.run('HATCHGENERATEBOUNDARY') });
registerMenuItem({ label: t('Tarama sınırını değiştir'), kbd: 'HATCHSETBOUNDARY', run: () => getHost().editor.run('HATCHSETBOUNDARY') });
registerMenuItem({ label: t('Tarama orijinini taşı'), kbd: 'HATCHSETORIGIN', run: () => getHost().editor.run('HATCHSETORIGIN') });
