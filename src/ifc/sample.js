// IFC içe aktarma (Dalga 3, ifcin): KURGUSAL örnek IFC üreticisi (sınama ve tanıtım). Gerçek bir yapıya, ürüne ya da
// üçüncü taraf kitaplığına dayanmaz; tüm ölçüler uydurmadır. Belge: docs/features/ifcin.md §6
//
// İki katlı 12 × 8 m ofis: dış duvarlar (dikdörtgen profil ekstrüzyonu), döndürülmüş iç duvar (RefDirection), kapı ve pencere
// (IfcOpeningElement + IfcRelVoidsElement, gövde IfcFacetedBrep), dairesel kolon, döşeme (IfcArbitraryClosedProfileDef),
// eşlenmiş öğe (IfcMappedItem) ile 2. kat duvarları ve mahaller: dikdörtgen profil, L biçimli çokgen profil, faceted brep,
// IFC4'te IfcIndexedPolyCurve ve IfcTriangulatedFaceSet. Her mahalde IfcElementQuantity (NetFloorArea, Height) vardır.

const B64 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz_$';
/** Belirlenimci 22 karakterlik IFC GlobalId (kurgusal) */
export function sampleGid(n, salt = 7) {
  let x = (n * 2654435761 + salt * 97) >>> 0, s = '';
  for (let i = 0; i < 22; i++) { s += B64[(x + i * 31 + n) & 63]; x = (Math.imul(x, 1103515245) + 12345) >>> 0; }
  return s.replace(/^[^0-3]/, '1');
}

/** STEP dizgisi: ASCII dışı karakterler \X2\…\X0\ ile, tek tırnak '' ile kaçırılır */
export function stepString(s) {
  let out = '';
  for (const ch of String(s)) {
    const c = ch.codePointAt(0);
    if (ch === "'") out += "''";
    else if (ch === '\\') out += '\\\\';
    else if (c >= 32 && c < 127) out += ch;
    else out += `\\X2\\${c.toString(16).toUpperCase().padStart(4, '0')}\\X0\\`;
  }
  return `'${out}'`;
}
const R = (x) => { const v = +(+x).toFixed(6); const s = String(v); return /[.eE]/.test(s) ? s : s + '.'; };

class StepWriter {
  constructor() { this.lines = []; this.n = 0; this.cache = new Map(); }
  add(type, args) { const id = ++this.n; this.lines.push(`#${id}=${type}(${args});`); return id; }
  once(key, type, args) { let id = this.cache.get(key); if (!id) { id = this.add(type, args); this.cache.set(key, id); } return id; }
  text({ schema, name }) {
    return ['ISO-10303-21;', 'HEADER;', "FILE_DESCRIPTION(('ViewDefinition [CoordinationView]'),'2;1');",
      `FILE_NAME(${stepString(name)},'2026-12-12T00:00:00',('VoltCAD'),('VoltCAD'),'','VoltCAD ornek uretici','');`,
      `FILE_SCHEMA(('${schema}'));`, 'ENDSEC;', 'DATA;', ...this.lines, 'ENDSEC;', 'END-ISO-10303-21;', ''].join('\n');
  }
}

/**
 * Örnek IFC metni.
 * @param {{schema?: 'IFC4'|'IFC2X3', unit?: 'mm'|'m', name?: string}} o
 * @returns {{text: string, expect: object}} expect: sınamalar için beklenen değerler (mahal alanları m², kat kotları m …)
 */
export function sampleIfc({ schema = 'IFC4', unit = 'mm', name = 'ornek-ofis.ifc' } = {}) {
  const ifc4 = schema !== 'IFC2X3';
  const u = unit === 'mm' ? 1000 : 1;
  const L = (m) => R(m * u);
  const w = new StepWriter();
  let g = 0;
  const gid = () => stepString(sampleGid(++g));
  const own = w.add('IFCOWNERHISTORY', ifc4 ? '$,$,$,.NOCHANGE.,$,$,$,0' : '$,$,$,.NOCHANGE.,$,$,$,0');
  const pt = (x, y, z) => w.once(`p${x},${y},${z}`, 'IFCCARTESIANPOINT', z == null ? `(${L(x)},${L(y)})` : `(${L(x)},${L(y)},${L(z)})`);
  const dir = (x, y, z) => w.once(`d${x},${y},${z}`, 'IFCDIRECTION', z == null ? `(${R(x)},${R(y)})` : `(${R(x)},${R(y)},${R(z)})`);
  const ax3 = (x, y, z, ref = null) => w.add('IFCAXIS2PLACEMENT3D', `#${pt(x, y, z)},${ref ? `#${dir(0, 0, 1)},#${dir(...ref)}` : '$,$'}`);
  const ax2 = (x, y) => w.add('IFCAXIS2PLACEMENT2D', `#${pt(x, y)},$`);
  const lp = (rel, x, y, z, ref = null) => w.add('IFCLOCALPLACEMENT', `${rel ? `#${rel}` : '$'},#${ax3(x, y, z, ref)}`);
  // birimler
  const lenU = unit === 'mm' ? w.add('IFCSIUNIT', '*,.LENGTHUNIT.,.MILLI.,.METRE.') : w.add('IFCSIUNIT', '*,.LENGTHUNIT.,$,.METRE.');
  const areaU = w.add('IFCSIUNIT', '*,.AREAUNIT.,$,.SQUARE_METRE.');
  const volU = w.add('IFCSIUNIT', '*,.VOLUMEUNIT.,$,.CUBIC_METRE.');
  const radU = w.add('IFCSIUNIT', '*,.PLANEANGLEUNIT.,$,.RADIAN.');
  const dimA = w.add('IFCDIMENSIONALEXPONENTS', '0,0,0,0,0,0,0');
  const degMw = w.add('IFCMEASUREWITHUNIT', `IFCPLANEANGLEMEASURE(0.0174532925199433),#${radU}`);
  const degU = w.add('IFCCONVERSIONBASEDUNIT', `#${dimA},.PLANEANGLEUNIT.,'DEGREE',#${degMw}`);
  const units = w.add('IFCUNITASSIGNMENT', `(#${lenU},#${areaU},#${volU},#${degU})`);
  const ctx = w.add('IFCGEOMETRICREPRESENTATIONCONTEXT', `$,'Model',3,1.E-05,#${ax3(0, 0, 0)},$`);
  const body = ifc4 ? w.add('IFCGEOMETRICREPRESENTATIONSUBCONTEXT', `'Body','Model',*,*,*,*,#${ctx},$,.MODEL_VIEW.,$`) : ctx;
  const project = w.add('IFCPROJECT', `${gid()},#${own},'Ornek Ofis (kurgusal)',$,$,$,$,(#${ctx}),#${units}`);
  const sitePl = lp(null, 0, 0, 0);
  const site = w.add('IFCSITE', `${gid()},#${own},'Saha',$,$,#${sitePl},$,$,.ELEMENT.,$,$,$,$,$`);
  const bldPl = lp(sitePl, 0, 0, 0);
  const bld = w.add('IFCBUILDING', `${gid()},#${own},'Bina A',$,$,#${bldPl},$,$,.ELEMENT.,$,$,$`);
  w.add('IFCRELAGGREGATES', `${gid()},#${own},$,$,#${project},(#${site})`);
  w.add('IFCRELAGGREGATES', `${gid()},#${own},$,$,#${site},(#${bld})`);

  const shape = (ident, type, items) => w.add('IFCPRODUCTDEFINITIONSHAPE', `$,$,(#${w.add('IFCSHAPEREPRESENTATION', `#${body},'${ident}','${type}',(${items.map((i) => `#${i}`).join(',')})`)})`);
  const rectProf = (cx, cy, dx, dy) => w.add('IFCRECTANGLEPROFILEDEF', `.AREA.,$,#${ax2(cx, cy)},${L(dx)},${L(dy)}`);
  const polyProf = (pts) => w.add('IFCARBITRARYCLOSEDPROFILEDEF', `.AREA.,$,#${w.add('IFCPOLYLINE', `(${[...pts, pts[0]].map(([x, y]) => `#${pt(x, y)}`).join(',')})`)}`);
  const extr = (prof, h, at = [0, 0, 0]) => w.add('IFCEXTRUDEDAREASOLID', `#${prof},#${ax3(...at)},#${dir(0, 0, 1)},${L(h)}`);
  /** Kutu (faceted brep): 6 yüz, ortak noktalar */
  const boxBrep = (x0, y0, z0, x1, y1, z1) => {
    const P = [[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]].map((p) => w.add('IFCCARTESIANPOINT', `(${p.map(L).join(',')})`));
    const F = [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]].map((f) => {
      const loop = w.add('IFCPOLYLOOP', `(${f.map((i) => `#${P[i]}`).join(',')})`);
      return w.add('IFCFACE', `(#${w.add('IFCFACEOUTERBOUND', `#${loop},.T.`)})`);
    });
    return w.add('IFCFACETEDBREP', `#${w.add('IFCCLOSEDSHELL', `(${F.map((f) => `#${f}`).join(',')})`)}`);
  };
  const tessBox = (x0, y0, z0, x1, y1, z1) => {
    const P = [[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]];
    const T = [[1, 4, 3], [1, 3, 2], [5, 6, 7], [5, 7, 8], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 4, 8], [3, 8, 7], [4, 1, 5], [4, 5, 8]];
    const pl = w.add('IFCCARTESIANPOINTLIST3D', `(${P.map((p) => `(${p.map(L).join(',')})`).join(',')})`);
    return w.add('IFCTRIANGULATEDFACESET', `#${pl},$,.T.,(${T.map((t) => `(${t.join(',')})`).join(',')}),$`);
  };
  const qset = (obj, q) => {
    const qs = Object.entries(q).map(([k, v]) => (k === 'Height'
      ? w.add('IFCQUANTITYLENGTH', `'${k}',$,$,${L(v)}${ifc4 ? ',$' : ''}`)
      : w.add('IFCQUANTITYAREA', `'${k}',$,$,${R(v)}${ifc4 ? ',$' : ''}`)));
    const eq = w.add('IFCELEMENTQUANTITY', `${gid()},#${own},'Qto_SpaceBaseQuantities',$,$,(${qs.map((x) => `#${x}`).join(',')})`);
    w.add('IFCRELDEFINESBYPROPERTIES', `${gid()},#${own},$,$,(#${obj}),#${eq}`);
  };
  const H = 3.0, SH = 2.8;
  const expect = { schema, unit, storeys: [], spaces: [], walls: 0, doors: 0, windows: 0, columns: 0 };
  // eşlenmiş duvar gövdesi (2. kat): 1 m × 0,2 m × 3 m kutunun eşlenmiş öğe ile ölçeklenmesi yerine aynı duvar profili kullanılır
  const mappedWallRep = w.add('IFCSHAPEREPRESENTATION', `#${body},'Body','SweptSolid',(#${extr(rectProf(6, 0.1, 12, 0.2), H)})`);
  const wallMap = w.add('IFCREPRESENTATIONMAP', `#${ax3(0, 0, 0)},#${mappedWallRep}`);

  const storeyDefs = [{ name: 'Zemin Kat', elev: 0 }, { name: '1. Kat', elev: 3.2 }];
  const storeyIds = [];
  storeyDefs.forEach((sd, si) => {
    const spl = lp(bldPl, 0, 0, sd.elev);
    const st = w.add('IFCBUILDINGSTOREY', `${gid()},#${own},${stepString(sd.name)},$,$,#${spl},$,$,.ELEMENT.,${L(sd.elev)}`);
    storeyIds.push(st);
    expect.storeys.push({ name: sd.name, elevation: sd.elev });
    const contained = [];
    const el = (type, nm, plc, shp, extra = '') => { const id = w.add(type, `${gid()},#${own},${stepString(nm)},$,$,#${plc},#${shp},$${extra}`); contained.push(id); return id; };
    const wallT = ifc4 ? 'IFCWALL' : 'IFCWALLSTANDARDCASE';
    const wallX = ifc4 ? ',.STANDARD.' : '';
    // dış duvarlar
    let south;
    if (si === 0) south = el(wallT, 'Dis duvar G', lp(spl, 0, 0, 0), shape('Body', 'SweptSolid', [extr(rectProf(6, 0.1, 12, 0.2), H)]), wallX);
    else south = el(wallT, 'Dis duvar G', lp(spl, 0, 0, 0), shape('Body', 'MappedRepresentation', [w.add('IFCMAPPEDITEM', `#${wallMap},#${w.add('IFCCARTESIANTRANSFORMATIONOPERATOR3D', `$,$,#${pt(0, 0, 0)},$,$`)}`)]), wallX);
    el(wallT, 'Dis duvar K', lp(spl, 0, 0, 0), shape('Body', 'SweptSolid', [extr(rectProf(6, 7.9, 12, 0.2), H)]), wallX);
    el(wallT, 'Dis duvar B', lp(spl, 0, 0, 0), shape('Body', 'SweptSolid', [extr(rectProf(0.1, 4, 0.2, 7.6), H)]), wallX);
    el(wallT, 'Dis duvar D', lp(spl, 0, 0, 0), shape('Body', 'SweptSolid', [extr(rectProf(11.9, 4, 0.2, 7.6), H)]), wallX);
    // iç duvar: yerel x ekseni +y (RefDirection), profil 7,6 × 0,2; yerleşim (6, 0.2) → duvar x = 5,9 … 6,1
    const inner = el(wallT, 'Ic duvar', lp(spl, 6, 0.2, 0, [0, 1, 0]), shape('Body', 'SweptSolid', [extr(rectProf(3.8, 0, 7.6, 0.2), H)]), wallX);
    expect.walls += 5;
    // kolon (oda A içinde, r = 0,15 m)
    const colProf = w.add('IFCCIRCLEPROFILEDEF', `.AREA.,$,#${ax2(0, 0)},${L(0.15)}`);
    el(ifc4 ? 'IFCCOLUMN' : 'IFCCOLUMN', 'Kolon K1', lp(spl, 3, 4, 0), shape('Body', 'SweptSolid', [extr(colProf, H)]), ifc4 ? ',.COLUMN.' : '');
    expect.columns++;
    // döşeme
    el(ifc4 ? 'IFCSLAB' : 'IFCSLAB', 'Doseme', lp(spl, 0, 0, -0.2), shape('Body', 'SweptSolid', [extr(polyProf([[0, 0], [12, 0], [12, 8], [0, 8]]), 0.2)]), ',.FLOOR.');
    // kapı: iç duvarda y = 3,0 … 3,9; boşluk 5,85 … 6,15
    const dOpen = w.add('IFCOPENINGELEMENT', `${gid()},#${own},'Kapi boslugu',$,$,#${lp(spl, 0, 0, 0)},#${shape('Body', 'Brep', [boxBrep(5.85, 3.0, 0, 6.15, 3.9, 2.1)])},$${ifc4 ? ',.OPENING.' : ''}`);
    w.add('IFCRELVOIDSELEMENT', `${gid()},#${own},$,$,#${inner},#${dOpen}`);
    const door = el(ifc4 ? 'IFCDOOR' : 'IFCDOOR', 'Kapi D1', lp(spl, 0, 0, 0), shape('Body', 'Brep', [boxBrep(5.98, 3.0, 0, 6.02, 3.9, 2.1)]), ifc4 ? `,${L(2.1)},${L(0.9)},.DOOR.,.SINGLE_SWING_LEFT.,$` : `,${L(2.1)},${L(0.9)}`);
    w.add('IFCRELFILLSELEMENT', `${gid()},#${own},$,$,#${dOpen},#${door}`);
    expect.doors++;
    // pencere: güney duvarda x = 2,0 … 3,5; denizlik 0,9, lento 2,1
    const wOpen = w.add('IFCOPENINGELEMENT', `${gid()},#${own},'Pencere boslugu',$,$,#${lp(spl, 0, 0, 0)},#${shape('Body', 'Brep', [boxBrep(2.0, -0.05, 0.9, 3.5, 0.25, 2.1)])},$${ifc4 ? ',.OPENING.' : ''}`);
    w.add('IFCRELVOIDSELEMENT', `${gid()},#${own},$,$,#${south},#${wOpen}`);
    const win = el('IFCWINDOW', 'Pencere W1', lp(spl, 0, 0, 0), shape('Body', 'Brep', [boxBrep(2.0, 0.08, 0.9, 3.5, 0.12, 2.1)]), ifc4 ? `,${L(1.2)},${L(1.5)},.WINDOW.,.SINGLE_PANEL.,$` : `,${L(1.2)},${L(1.5)}`);
    w.add('IFCRELFILLSELEMENT', `${gid()},#${own},$,$,#${wOpen},#${win}`);
    expect.windows++;
    w.add('IFCRELCONTAINEDINSPATIALSTRUCTURE', `${gid()},#${own},$,$,(${contained.map((x) => `#${x}`).join(',')}),#${st}`);
    // mahaller
    const spaceIds = [];
    const space = (nm, longName, shp, area, h, src) => {
      const id = w.add('IFCSPACE', `${gid()},#${own},${stepString(nm)},$,$,#${lp(spl, 0, 0, 0)},#${shp},${stepString(longName)},.ELEMENT.,${ifc4 ? '.INTERNAL.' : '.INTERNAL.'},$`);
      qset(id, { NetFloorArea: area, GrossFloorArea: area, Height: h });
      spaceIds.push(id);
      expect.spaces.push({ storey: sd.name, name: nm, longName, area, height: h, src, zmin: sd.elev });
      return id;
    };
    if (si === 0) {
      space('Z01', 'Ofis A', shape('Body', 'SweptSolid', [extr(rectProf(3.05, 4.0, 5.7, 7.6), SH)]), 5.7 * 7.6, SH, 'profile');
      space('Z02', 'Açık Ofis', shape('Body', 'SweptSolid', [extr(polyProf([[6.1, 0.2], [11.8, 0.2], [11.8, 5], [9, 5], [9, 7.8], [6.1, 7.8]]), SH)]), 5.7 * 7.6 - 2.8 * 2.8, SH, 'profile');
      space('Z03', 'Toplantı Odası', shape('Body', 'Brep', [boxBrep(9, 5, 0, 11.8, 7.8, SH)]), 2.8 * 2.8, SH, 'mesh');
    } else if (ifc4) {
      const ipl = w.add('IFCCARTESIANPOINTLIST2D', `((${L(0.2)},${L(0.2)}),(${L(5.9)},${L(0.2)}),(${L(5.9)},${L(7.8)}),(${L(0.2)},${L(7.8)}))`);
      const ipc = w.add('IFCINDEXEDPOLYCURVE', `#${ipl},(IFCLINEINDEX((1,2,3,4,1))),.F.`);
      space('K01', 'Yönetici', shape('Body', 'SweptSolid', [extr(w.add('IFCARBITRARYCLOSEDPROFILEDEF', `.AREA.,$,#${ipc}`), SH)]), 5.7 * 7.6, SH, 'profile');
      space('K02', 'Arşiv', shape('Body', 'Tessellation', [tessBox(6.1, 0.2, 0, 11.8, 7.8, SH)]), 5.7 * 7.6, SH, 'mesh');
    } else {
      space('K01', 'Yönetici', shape('Body', 'SweptSolid', [extr(rectProf(3.05, 4.0, 5.7, 7.6), SH)]), 5.7 * 7.6, SH, 'profile');
      space('K02', 'Arşiv', shape('Body', 'Brep', [boxBrep(6.1, 0.2, 0, 11.8, 7.8, SH)]), 5.7 * 7.6, SH, 'mesh');
    }
    w.add('IFCRELAGGREGATES', `${gid()},#${own},$,$,#${st},(${spaceIds.map((x) => `#${x}`).join(',')})`);
  });
  w.add('IFCRELAGGREGATES', `${gid()},#${own},$,$,#${bld},(${storeyIds.map((x) => `#${x}`).join(',')})`);
  return { text: w.text({ schema, name }), expect };
}

/**
 * Büyük örnek (UI donmama sınaması): n × n ızgarada duvar kutuları (her biri ayrı yerleşim + profil). Yaklaşık
 * 700 bayt / duvar; n = 120 → ≈ 10 MB.
 */
export function largeIfc(n = 60, { unit = 'mm' } = {}) {
  const u = unit === 'mm' ? 1000 : 1;
  const w = new StepWriter();
  let g = 0;
  const gid = () => stepString(sampleGid(++g, 11));
  const own = w.add('IFCOWNERHISTORY', '$,$,$,.NOCHANGE.,$,$,$,0');
  const lenU = w.add('IFCSIUNIT', unit === 'mm' ? '*,.LENGTHUNIT.,.MILLI.,.METRE.' : '*,.LENGTHUNIT.,$,.METRE.');
  const units = w.add('IFCUNITASSIGNMENT', `(#${lenU})`);
  const o = w.add('IFCCARTESIANPOINT', '(0.,0.,0.)');
  const ctx = w.add('IFCGEOMETRICREPRESENTATIONCONTEXT', `$,'Model',3,1.E-05,#${w.add('IFCAXIS2PLACEMENT3D', `#${o},$,$`)},$`);
  const project = w.add('IFCPROJECT', `${gid()},#${own},'Buyuk ornek (kurgusal)',$,$,$,$,(#${ctx}),#${units}`);
  const spl = w.add('IFCLOCALPLACEMENT', `$,#${w.add('IFCAXIS2PLACEMENT3D', `#${o},$,$`)}`);
  const st = w.add('IFCBUILDINGSTOREY', `${gid()},#${own},'Kat',$,$,#${spl},$,$,.ELEMENT.,0.`);
  w.add('IFCRELAGGREGATES', `${gid()},#${own},$,$,#${project},(#${st})`);
  const zdir = w.add('IFCDIRECTION', '(0.,0.,1.)');
  const els = [];
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
    const p = w.add('IFCCARTESIANPOINT', `(${R(i * 3 * u)},${R(j * 3 * u)},0.)`);
    const pl = w.add('IFCLOCALPLACEMENT', `#${spl},#${w.add('IFCAXIS2PLACEMENT3D', `#${p},$,$`)}`);
    const pp = w.add('IFCCARTESIANPOINT', `(${R(1.25 * u)},${R(0.1 * u)})`);
    const prof = w.add('IFCRECTANGLEPROFILEDEF', `.AREA.,$,#${w.add('IFCAXIS2PLACEMENT2D', `#${pp},$`)},${R(2.5 * u)},${R(0.2 * u)}`);
    const ex = w.add('IFCEXTRUDEDAREASOLID', `#${prof},#${w.add('IFCAXIS2PLACEMENT3D', `#${o},$,$`)},#${zdir},${R(3 * u)}`);
    const rep = w.add('IFCSHAPEREPRESENTATION', `#${ctx},'Body','SweptSolid',(#${ex})`);
    const ps = w.add('IFCPRODUCTDEFINITIONSHAPE', `$,$,(#${rep})`);
    els.push(w.add('IFCWALL', `${gid()},#${own},'D${i}-${j}',$,$,#${pl},#${ps},$,.STANDARD.`));
  }
  w.add('IFCRELCONTAINEDINSPATIALSTRUCTURE', `${gid()},#${own},$,$,(${els.map((x) => `#${x}`).join(',')}),#${st}`);
  return w.text({ schema: 'IFC4', name: 'buyuk-ornek.ifc' });
}
