// STEP (ISO 10303-21) bileşik işlemleri — OCCT konağında (işçi ya da satır içi yedek) çalışır (step-io, Dalga 4C).
// XCAF belge nesneleri iletiyle taşınamadığı için okuma ve yazma burada tek bir eşzamanlı (atomik) işlemde yapılır; dışarıya
// yalnız düz veri (ad, renk, 3×4 matris, ikili BRep baytları) çıkar. İşlem sırasında üretilen bütün çekirdek tutamaçları işlem
// sonunda bırakılır (çekirdek tek iş parçacıklıdır, işlem kesintisizdir; araya başka çağrı giremez).
// DOM, i18n ve three içe aktarılmaz (işçi paketini küçük tutmak için). Biçim mantığı ve akışlar: src/brep/step.js.
// Belge: docs/features/stepio.md

const IDENT = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0];

/** 3×4 satır öncelikli afin matrislerin bileşkesi: önce B, sonra A (A·B) */
export function mulM(A, B) {
  const r = new Array(12);
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 4; j++) {
      let v = A[i * 4] * B[j] + A[i * 4 + 1] * B[4 + j] + A[i * 4 + 2] * B[8 + j];
      if (j === 3) v += A[i * 4 + 3];
      r[i * 4 + j] = v;
    }
  }
  return r;
}

/** XCAF ad önerisi: OCCT'nin otomatik etiket adları ("=>[0:1:1:2]", "SOLID", "COMPOUND") ad sayılmaz */
export function isAutoName(n) {
  return !n || /^=>\[[\d:]+\]$/.test(n) || /^(SOLID|SHELL|COMPOUND|COMPSOLID|FACE|Open CASCADE STEP translator.*)$/i.test(n);
}

/**
 * XCAF ağacını gezer.
 * @returns {{protos: {brep: Uint8Array[], name: string, nonSolid: number}[], instances: {proto: number, name: string,
 *   color: number[]|null, matrix: number[], path: string[]}[], roots: number, subShapeColors: number}}
 */
export function readXcaf(kernel, doc) {
  const protoIndex = new Map(); // XCAF etiket kimliği → protos dizini
  const protos = [], instances = [];
  let subShapeColors = 0;
  const protoOf = (lab, info) => {
    if (protoIndex.has(lab)) return protoIndex.get(lab);
    const h = info.shapeHandle;
    const solids = h != null ? kernel.getSubShapes(h, 'solid') : [];
    const brep = solids.map((s) => kernel.toBREPBinary(s));
    const faces = h != null ? kernel.subShapeCount(h, 'face') : 0;
    let solidFaces = 0;
    for (const s of solids) solidFaces += kernel.subShapeCount(s, 'face');
    try { subShapeColors += doc.getSubShapes(lab).length; } catch { /* yok say */ }
    const idx = protos.length;
    protos.push({ brep, name: isAutoName(info.name) ? '' : info.name, nonSolid: Math.max(0, faces - solidFaces) });
    protoIndex.set(lab, idx);
    return idx;
  };
  const visit = (lab, W, color, path, compName, depth) => {
    if (depth > 64) return; // döngüsel / aşırı derin başvuru koruması
    const info = doc.getLabelInfo(lab);
    if (info.isComponent) {
      const ref = doc.getReferredLabel(lab);
      if (ref == null) return;
      const loc = doc.getLocation(lab) || IDENT;
      const c = info.hasColor ? info.color.slice(0, 3) : color;
      visit(ref, mulM(W, loc), c, path, isAutoName(info.name) ? compName : info.name, depth + 1);
      return;
    }
    const c = info.hasColor ? info.color.slice(0, 3) : color;
    const own = isAutoName(info.name) ? '' : info.name;
    const kids = info.isAssembly ? doc.getChildren(lab) : [];
    if (kids.length) {
      const p = [...path, compName || own || ''];
      for (const k of kids) visit(k, W, c, p, '', depth + 1);
      return;
    }
    const proto = protoOf(lab, info);
    instances.push({ proto, name: compName || own || '', color: c ? c.map(Number) : null, matrix: W.map(Number), path });
  };
  const roots = doc.getRoots();
  for (const r of roots) visit(r, IDENT, null, [], '', 0);
  return { protos, instances, roots: roots.length, subShapeColors };
}

/**
 * Konak işlemleri (src/brep/host.js createDispatcher `ops` tablosuna eklenir).
 *   stepRead  {text}  → readXcaf sonucu (+ lengthUnit: 'mm' — OCCT okuyucusu bütün boyları mm'ye çevirir)
 *   stepWrite {protos: [{brep: Uint8Array, name, color}], instances: [{proto, name, color, matrix}], rootName,
 *              docUnit, unit, schema} → STEP metni (OCCT başlığıyla; başlık ve dizgi kodlaması step.js'te düzeltilir)
 */
export function stepHostOps(kernel) {
  const atomic = (fn) => (payload) => {
    const mark = kernel.checkpoint();
    let doc = null;
    try { return fn(payload || {}, (d) => (doc = d)); } finally {
      if (doc) { try { doc.close(); } catch { /* yok say */ } }
      try { kernel.releaseSince(mark); } catch { /* yok say */ }
    }
  };
  return {
    stepRead: atomic(({ text }, keep) => {
      if (typeof text !== 'string' || !text) throw Object.assign(new Error('empty'), { name: 'BrepRuntimeError', code: 'OCCT', params: { detail: 'empty' } });
      const doc = keep(kernel.importXCAFFromSTEP(text));
      return { ...readXcaf(kernel, doc), lengthUnit: 'mm' };
    }),
    stepWrite: atomic(({ protos = [], instances = [], rootName = '', docUnit = 'mm', unit = 'mm', schema = 'AP214' }, keep) => {
      if (!instances.length) throw Object.assign(new Error('empty'), { name: 'BrepRuntimeError', code: 'OCCT', params: { detail: 'empty' } });
      // her prototip bir kez kurulur; örnekler onu `located` ile paylaşır (XCAF aynı TShape'i tek prototip yapar)
      const shapes = protos.map((p) => {
        const hs = p.brep.map((b) => kernel.fromBREPBinary(b instanceof Uint8Array ? b : new Uint8Array(b)));
        return hs.length === 1 ? hs[0] : kernel.makeCompound(hs);
      });
      const placed = instances.map((it) => kernel.located(shapes[it.proto], it.matrix || IDENT));
      const doc = keep(kernel.createXCAFDocument());
      doc.setLengthUnit(docUnit);
      const root = doc.addShape(kernel.makeCompound(placed), { assembly: true, name: rootName || 'VoltCAD' });
      const kids = doc.getChildren(root);
      // Renk: bir prototipin bütün örnekleri aynı renkteyse renk PROTOTİPE yazılır (okuyucuların çoğu parça rengini okur);
      // örnek renkleri farklıysa yalnız BİLEŞENLERE yazılır (OCCT 8.0 yazıcısı prototip rengi varken sonraki bileşen
      // renklerini düşürüyor — sınamada görüldü).
      const same = new Map(); // proto → ortak renk anahtarı | null (farklı)
      const ck = (c) => (c ? c.map((v) => Math.round(v * 255)).join(',') : '-');
      instances.forEach((it) => { const k = ck(it.color); same.set(it.proto, !same.has(it.proto) ? k : same.get(it.proto) === k ? k : null); });
      const named = new Set();
      kids.forEach((c, i) => {
        const it = instances[i];
        if (!it) return;
        if (it.name) doc.setName(c, it.name);
        const uniform = same.get(it.proto) != null;
        if (it.color && !uniform) doc.setColor(c, it.color);
        const ref = doc.getReferredLabel(c);
        if (ref != null && !named.has(ref)) {
          named.add(ref);
          const pn = protos[it.proto]?.name || it.name;
          if (pn) doc.setName(ref, pn);
          if (it.color && uniform) doc.setColor(ref, it.color);
        }
      });
      return doc.exportSTEP({ unit, schema });
    }),
  };
}
