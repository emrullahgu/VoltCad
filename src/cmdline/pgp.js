// Ü1.3 — acad.pgp eşdeğeri komut takma adı tablosu (saf mantık, DOM yok). Ayrıntı: docs/features/pgp.md
//
//   DEFAULT_PGP            AutoCAD'in varsayılan takma adları (≈ 340): [takma ad, AutoCAD komutu]
//   parsePgp(text)         gerçek acad.pgp metnini okur → { aliases: {AD: 'KOMUT'}, external: [...], errors: [...] }
//   formatPgp(map, o)      acad.pgp metni yazar (içe aktarılabilir; AutoCAD'e de kopyalanabilir)
//   lookupDefault(up)      varsayılan tabloda takma ad (kullanıcının sildikleri hariç) → AutoCAD komut adı | null
//   parseCommandWord(raw)  komut önekleri: "_" (İngilizce ad), "." (yerleşik; yeniden tanımı atlar), "-" (komut satırı
//                          sürümü, adın parçası), "'" (şeffaf) → { word, global, builtin, transparent, dash }
//   undefine/redefine      UNDEFINE / REDEFINE (yerleşik komut gizlenir; "." önekiyle yine çalışır; kaydedilmez)
//   pgpState               kullanıcı tablosu: user (eklenen/değiştirilen), off (silinen varsayılanlar), undefined
//
// Çözüm sırası (Editor.run): kullanıcı takma adı (ALIASEDIT) → çekirdek/eklenti komut tablosu → varsayılan acad.pgp.
// Varsayılan tablo, VoltCAD'in kendi tablosunda olmayan adları tamamlar; böylece eski davranış değişmez.

/** AutoCAD varsayılan acad.pgp takma adları (komut adları İngilizce/evrensel; "-" önekli olanlar komut satırı sürümü) */
export const DEFAULT_PGP = Object.freeze([
  // 3B
  ['3A', '3DARRAY'], ['3DMIRROR', 'MIRROR3D'], ['3DNAVIGATE', '3DWALK'], ['3DO', '3DORBIT'], ['3DP', '3DPRINT'], ['3DPLOT', '3DPRINT'],
  ['3DW', '3DWALK'], ['3F', '3DFACE'], ['3M', '3DMOVE'], ['3P', '3DPOLY'], ['3R', '3DROTATE'], ['3S', '3DSCALE'], ['3AL', '3DALIGN'], ['AECTOACAD', '-EXPORTTOAUTOCAD'],
  // A
  ['A', 'ARC'], ['AC', 'BACTION'], ['ADC', 'ADCENTER'], ['AA', 'AREA'], ['AL', 'ALIGN'], ['AP', 'APPLOAD'], ['APLAY', 'ALLPLAY'],
  ['AR', 'ARRAY'], ['-AR', '-ARRAY'], ['ARR', 'ACTRECORD'], ['ARM', 'ACTUSERMESSAGE'], ['-ARM', '-ACTUSERMESSAGE'], ['ARU', 'ACTUSERINPUT'],
  ['ARS', 'ACTSTOP'], ['-ARS', '-ACTSTOP'], ['ATI', 'ATTIPEDIT'], ['ATT', 'ATTDEF'], ['-ATT', '-ATTDEF'], ['ATE', 'ATTEDIT'], ['-ATE', '-ATTEDIT'],
  ['ATTE', '-ATTEDIT'],
  // B
  ['B', 'BLOCK'], ['-B', '-BLOCK'], ['BC', 'BCLOSE'], ['BE', 'BEDIT'], ['BH', 'HATCH'], ['BLENDSRF', 'SURFBLEND'], ['BO', 'BOUNDARY'],
  ['-BO', '-BOUNDARY'], ['BR', 'BREAK'], ['BS', 'BSAVE'], ['BVS', 'BVSTATE'],
  // C
  ['C', 'CIRCLE'], ['CAM', 'CAMERA'], ['CBAR', 'CONSTRAINTBAR'], ['CH', 'PROPERTIES'], ['-CH', 'CHANGE'], ['CHA', 'CHAMFER'],
  ['CHK', 'CHECKSTANDARDS'], ['CLI', 'COMMANDLINE'], ['COL', 'COLOR'], ['COLOUR', 'COLOR'], ['CO', 'COPY'], ['CP', 'COPY'],
  ['CPARAM', 'BCPARAMETER'], ['CREASE', 'MESHCREASE'], ['CT', 'CTABLESTYLE'], ['CUBE', 'NAVVCUBE'], ['CURVATUREANALYSIS', 'ANALYSISCURVATURE'],
  ['CYL', 'CYLINDER'], ['CONVTOMESH', 'MESHSMOOTH'], ['CREATESOLID', 'SURFSCULPT'], ['CSETTINGS', 'CONSTRAINTSETTINGS'],
  // D
  ['D', 'DIMSTYLE'], ['DAL', 'DIMALIGNED'], ['DAN', 'DIMANGULAR'], ['DAR', 'DIMARC'], ['JOG', 'DIMJOGGED'], ['DBA', 'DIMBASELINE'],
  ['DBC', 'DBCONNECT'], ['DC', 'ADCENTER'], ['DCE', 'DIMCENTER'], ['DCENTER', 'ADCENTER'], ['DCO', 'DIMCONTINUE'], ['DCON', 'DIMCONSTRAINT'],
  ['DDA', 'DIMDISASSOCIATE'], ['DDI', 'DIMDIAMETER'], ['DED', 'DIMEDIT'], ['DELCON', 'DELCONSTRAINT'], ['DI', 'DIST'], ['DIV', 'DIVIDE'],
  ['DJL', 'DIMJOGLINE'], ['DJO', 'DIMJOGGED'], ['DL', 'DATALINK'], ['DLI', 'DIMLINEAR'], ['DLU', 'DATALINKUPDATE'], ['DO', 'DONUT'],
  ['DOR', 'DIMORDINATE'], ['DOV', 'DIMOVERRIDE'], ['DR', 'DRAWORDER'], ['DRA', 'DIMRADIUS'], ['DRE', 'DIMREASSOCIATE'], ['DRM', 'DRAWINGRECOVERY'],
  ['DS', 'DSETTINGS'], ['DST', 'DIMSTYLE'], ['DT', 'TEXT'], ['DV', 'DVIEW'], ['DX', 'DATAEXTRACTION'],
  // ölçü komutlarının eski kısaltmaları (acad.pgp "Dimensioning Commands")
  ['DIMALI', 'DIMALIGNED'], ['DIMANG', 'DIMANGULAR'], ['DIMBASE', 'DIMBASELINE'], ['DIMCONT', 'DIMCONTINUE'], ['DIMDIA', 'DIMDIAMETER'],
  ['DIMED', 'DIMEDIT'], ['DIMLIN', 'DIMLINEAR'], ['DIMORD', 'DIMORDINATE'], ['DIMOVER', 'DIMOVERRIDE'], ['DIMRAD', 'DIMRADIUS'],
  ['DIMSTY', 'DIMSTYLE'], ['DIMTED', 'DIMTEDIT'], ['LEAD', 'LEADER'],
  // E
  ['E', 'ERASE'], ['ED', 'TEXTEDIT'], ['EL', 'ELLIPSE'], ['EPDF', 'EXPORTPDF'], ['ER', 'EXTERNALREFERENCES'], ['ESHOT', 'EDITSHOT'],
  ['EX', 'EXTEND'], ['EXIT', 'QUIT'], ['EXP', 'EXPORT'], ['EXT', 'EXTRUDE'], ['EXTENDSRF', 'SURFEXTEND'],
  // F–G
  ['F', 'FILLET'], ['FI', 'FILTER'], ['FILLETSRF', 'SURFFILLET'], ['FREEPOINT', 'POINTLIGHT'], ['FSHOT', 'FLATSHOT'], ['G', 'GROUP'], ['-G', '-GROUP'], ['GCON', 'GEOMCONSTRAINT'], ['GD', 'GRADIENT'],
  ['GENERATESECTION', 'SECTIONPLANETOBLOCK'], ['GEO', 'GEOGRAPHICLOCATION'],
  // H–I
  ['H', 'HATCH'], ['-H', '-HATCH'], ['HE', 'HATCHEDIT'], ['HB', 'HATCHTOBACK'], ['HI', 'HIDE'], ['I', 'INSERT'], ['-I', '-INSERT'],
  ['IAD', 'IMAGEADJUST'], ['IAT', 'IMAGEATTACH'], ['ICL', 'IMAGECLIP'], ['IM', 'IMAGE'], ['-IM', '-IMAGE'], ['IMP', 'IMPORT'],
  ['IN', 'INTERSECT'], ['INF', 'INTERFERE'], ['IO', 'INSERTOBJ'], ['ISOLATE', 'ISOLATEOBJECTS'],
  // J–L
  ['J', 'JOIN'], ['JOGSECTION', 'SECTIONPLANEJOG'], ['L', 'LINE'], ['LA', 'LAYER'], ['-LA', '-LAYER'], ['LAS', 'LAYERSTATE'],
  ['LE', 'QLEADER'], ['LEN', 'LENGTHEN'], ['LESS', 'MESHSMOOTHLESS'], ['LI', 'LIST'], ['LINEWEIGHT', 'LWEIGHT'], ['LMAN', 'LAYERSTATE'],
  ['LO', '-LAYOUT'], ['LS', 'LIST'], ['LT', 'LINETYPE'], ['-LT', '-LINETYPE'], ['LTYPE', 'LINETYPE'], ['-LTYPE', '-LINETYPE'],
  ['LTS', 'LTSCALE'], ['LW', 'LWEIGHT'],
  // M
  ['M', 'MOVE'], ['MA', 'MATCHPROP'], ['MAT', 'MATBROWSEROPEN'], ['ME', 'MEASURE'], ['MEA', 'MEASUREGEOM'], ['MI', 'MIRROR'],
  ['ML', 'MLINE'], ['MLA', 'MLEADERALIGN'], ['MLC', 'MLEADERCOLLECT'], ['MLD', 'MLEADER'], ['MLE', 'MLEADEREDIT'], ['MLS', 'MLEADERSTYLE'],
  ['MO', 'PROPERTIES'], ['MORE', 'MESHSMOOTHMORE'], ['MOTION', 'NAVSMOTION'], ['MOTIONCLS', 'NAVSMOTIONCLOSE'], ['MS', 'MSPACE'],
  ['MSM', 'MARKUP'], ['MT', 'MTEXT'], ['MV', 'MVIEW'],
  // N–O
  ['NETWORKSRF', 'SURFNETWORK'], ['NORTH', 'GEOGRAPHICLOCATION'], ['NORTHDIR', 'GEOGRAPHICLOCATION'], ['NSHOT', 'NEWSHOT'],
  ['NVIEW', 'NEWVIEW'], ['O', 'OFFSET'], ['OFFSETSRF', 'SURFOFFSET'], ['OP', 'OPTIONS'], ['ORBIT', '3DORBIT'], ['OS', 'OSNAP'],
  ['-OS', '-OSNAP'],
  // P
  ['P', 'PAN'], ['-P', '-PAN'], ['PA', 'PASTESPEC'], ['PAR', 'PARAMETERS'], ['-PAR', '-PARAMETERS'], ['PARAM', 'BPARAMETER'], ['PARTIALOPEN', '-PARTIALOPEN'],
  ['PATCH', 'SURFPATCH'], ['PC', 'POINTCLOUD'], ['PCATTACH', 'POINTCLOUDATTACH'], ['PCINDEX', 'POINTCLOUDINDEX'], ['PE', 'PEDIT'],
  ['PL', 'PLINE'], ['PO', 'POINT'], ['POFF', 'HIDEPALETTES'], ['POL', 'POLYGON'], ['PON', 'SHOWPALETTES'], ['PR', 'PROPERTIES'],
  ['PRCLOSE', 'PROPERTIESCLOSE'], ['PROPS', 'PROPERTIES'], ['PRE', 'PREVIEW'], ['PRINT', 'PLOT'], ['PS', 'PSPACE'], ['PSOLID', 'POLYSOLID'],
  ['PTW', 'PUBLISHTOWEB'], ['PU', 'PURGE'], ['-PU', '-PURGE'], ['PYR', 'PYRAMID'],
  // Q–R
  ['QC', 'QUICKCALC'], ['QCUI', 'QUICKCUI'], ['QVD', 'QVDRAWING'], ['QVDC', 'QVDRAWINGCLOSE'], ['QVL', 'QVLAYOUT'], ['QVLC', 'QVLAYOUTCLOSE'],
  ['R', 'REDRAW'], ['RA', 'REDRAWALL'], ['RAPIDPROTOTYPE', '3DPRINT'], ['RC', 'RENDERCROP'], ['RE', 'REGEN'], ['REA', 'REGENALL'],
  ['REBUILD', 'CVREBUILD'], ['REC', 'RECTANG'], ['REFINE', 'MESHREFINE'], ['REG', 'REGION'], ['REN', 'RENAME'], ['-REN', '-RENAME'], ['REV', 'REVOLVE'], ['RO', 'ROTATE'],
  ['RP', 'RENDERPRESETS'], ['RPR', 'RPREF'], ['RR', 'RENDER'], ['RW', 'RENDERWIN'],
  // S
  ['S', 'STRETCH'], ['SC', 'SCALE'], ['SCR', 'SCRIPT'], ['SE', 'DSETTINGS'], ['SEC', 'SECTION'], ['SET', 'SETVAR'], ['SHA', 'SHADEMODE'],
  ['SL', 'SLICE'], ['SMOOTH', 'MESHSMOOTH'], ['SN', 'SNAP'], ['SO', 'SOLID'], ['SP', 'SPELL'], ['SPE', 'SPLINEDIT'], ['SPL', 'SPLINE'], ['SPLANE', 'SECTIONPLANE'],
  ['SPLAY', 'SEQUENCEPLAY'], ['SPLIT', 'MESHSPLIT'], ['SSM', 'SHEETSET'], ['ST', 'STYLE'], ['STA', 'STANDARDS'], ['SU', 'SUBTRACT'],
  // T
  ['T', 'MTEXT'], ['-T', '-MTEXT'], ['TA', 'TEXTALIGN'], ['TB', 'TABLE'], ['TEDIT', 'TEXTEDIT'], ['TH', 'THICKNESS'], ['TI', 'TILEMODE'],
  ['TM', 'TILEMODE'], ['TO', 'TOOLBAR'], ['TOL', 'TOLERANCE'], ['TOR', 'TORUS'], ['TP', 'TOOLPALETTES'], ['TR', 'TRIM'], ['TS', 'TABLESTYLE'],
  // U–V
  ['UC', 'UCSMAN'], ['UN', 'UNITS'], ['-UN', '-UNITS'], ['UNCREASE', 'MESHUNCREASE'], ['UNHIDE', 'UNISOLATEOBJECTS'], ['UNI', 'UNION'], ['UNISOLATE', 'UNISOLATEOBJECTS'], ['V', 'VIEW'], ['-V', '-VIEW'],
  ['VGO', 'VIEWGO'], ['VP', 'DDVPOINT'], ['-VP', 'VPOINT'], ['VPLAY', 'VIEWPLAY'], ['VS', 'VSCURRENT'], ['VSM', 'VISUALSTYLES'], ['-VSM', '-VISUALSTYLES'],
  // W–Z
  ['W', 'WBLOCK'], ['-W', '-WBLOCK'], ['WE', 'WEDGE'], ['WHEEL', 'NAVSWHEEL'], ['X', 'EXPLODE'], ['XA', 'XATTACH'], ['XB', 'XBIND'],
  ['-XB', '-XBIND'], ['XC', 'XCLIP'], ['XL', 'XLINE'], ['XR', 'XREF'], ['-XR', '-XREF'], ['Z', 'ZOOM'], ['ZEBRA', 'ANALYSISZEBRA'],
  // acad.pgp "Aliases for Hyperlink/URL Release 14 compatibility"
  ['SAVEURL', 'SAVE'], ['OPENURL', 'OPEN'], ['INSERTURL', 'INSERT'],
  // acad.pgp "Aliases for commands discontinued in AutoCAD 2000"
  ['AAD', 'DBCONNECT'], ['AEX', 'DBCONNECT'], ['ALI', 'DBCONNECT'], ['ASQ', 'DBCONNECT'], ['ARO', 'DBCONNECT'], ['ASE', 'DBCONNECT'],
  ['DDATTDEF', 'ATTDEF'], ['DDATTEXT', 'ATTEXT'], ['DDCHPROP', 'PROPERTIES'], ['DDCOLOR', 'COLOR'], ['DDLMODES', 'LAYER'],
  ['DDLTYPE', 'LINETYPE'], ['DDMODIFY', 'PROPERTIES'], ['DDOSNAP', 'OSNAP'], ['DDUCS', 'UCS'],
]);

const DEFAULT_MAP = new Map(DEFAULT_PGP);

/** Takma ad / komut adı biçimi: harf, rakam, "-" (başta), "_" ve "$" (AutoCAD izin verdiği ölçüde); Türkçe harfler de olur */
const NAME_RE = /^-?[0-9A-Za-z_$ÇĞİÖŞÜçğıöşü][0-9A-Za-z_$\-ÇĞİÖŞÜçğıöşü]*$/;
/** Komut adlarını katlama: Türkçe büyük harf (i → İ değil, I: komut adları ASCII sayılır) */
export const upName = (s) => String(s ?? '').trim().replace(/[ıi]/g, 'I').toUpperCase();

export const pgpState = {
  /** kullanıcının eklediği / değiştirdiği takma adlar {AD: 'KOMUT'} (Editor.run'da önce bakılır; app.aliases ile aynı nesne) */
  user: {},
  /** kullanıcının sildiği varsayılan takma adlar */
  off: new Set(),
  /** UNDEFINE ile gizlenen komut adları (büyük harf; "." önekiyle yine çalışır). Yalnız bellekte: AutoCAD'de de oturumluk */
  undefined: new Set(),
};

/** Varsayılan tablodaki karşılık (silinmişse null). up: büyük harfli takma ad */
export function lookupDefault(up) {
  const k = upName(up);
  if (pgpState.off.has(k)) return null;
  return DEFAULT_MAP.get(k) || null;
}
export const isDefaultAlias = (up) => DEFAULT_MAP.has(upName(up));
export const defaultTarget = (up) => DEFAULT_MAP.get(upName(up)) || null;

/** Geçerli (etkin) tablo: varsayılan − silinen + kullanıcı. Dönüş {AD: 'KOMUT'} (sıralı) */
export function effectiveAliases(state = pgpState) {
  const out = {};
  for (const [a, c] of DEFAULT_PGP) if (!state.off.has(a)) out[a] = c;
  for (const [a, c] of Object.entries(state.user || {})) out[upName(a)] = upName(c);
  return Object.fromEntries(Object.entries(out).sort(([a], [b]) => cmpAlias(a, b)));
}
const cmpAlias = (a, b) => a.replace(/^-/, '').localeCompare(b.replace(/^-/, ''), 'en') || (a.startsWith('-') ? 1 : -1);

/**
 * Etkin tablodan kullanıcı katmanını çıkarır (ALIASEDIT kaydı): varsayılandan farklı ya da yeni olanlar → user,
 * tabloda olmayan varsayılanlar → off.
 */
export function diffFromDefaults(table) {
  const user = {}, off = [];
  const t = {};
  for (const [a, c] of Object.entries(table || {})) t[upName(a)] = upName(c);
  for (const [a, c] of Object.entries(t)) if (DEFAULT_MAP.get(a) !== c) user[a] = c;
  for (const [a] of DEFAULT_PGP) if (!(a in t)) off.push(a);
  return { user, off };
}

/**
 * acad.pgp metnini okur. Satırlar: "AD,*KOMUT" (takma ad), "AD, program, bayrak, *istem," (dış komut; VoltCAD
 * çalıştırmaz, yalnız korunur), ";" ile başlayan satır ve satır sonu yorumu. Hatalı satırlar errors'a girer.
 * @returns {{aliases: Record<string,string>, external: Array<{name:string, line:string}>, errors: Array<{line:number, text:string}>}}
 */
export function parsePgp(text) {
  const aliases = {}, external = [], errors = [];
  const lines = String(text ?? '').replace(/^\uFEFF/, '').split(/\r\n|\r|\n/);
  lines.forEach((raw, i) => {
    const line = raw.replace(/;.*$/, '').trim();
    if (!line) return;
    const parts = line.split(',').map((s) => s.trim());
    if (parts.length < 2 || !parts[0]) { errors.push({ line: i + 1, text: raw.trim() }); return; }
    const name = upName(parts[0]);
    if (!NAME_RE.test(name)) { errors.push({ line: i + 1, text: raw.trim() }); return; }
    if (parts[1].startsWith('*')) {
      const cmd = upName(parts[1].slice(1));
      if (!cmd || !NAME_RE.test(cmd.replace(/^[._]+/, ''))) { errors.push({ line: i + 1, text: raw.trim() }); return; }
      aliases[name] = cmd.replace(/^[._]+/, '');
      return;
    }
    if (parts.length >= 3) { external.push({ name, line: raw.trim() }); return; } // dış komut (CATALOG, DIR /W, 8, …)
    errors.push({ line: i + 1, text: raw.trim() });
  });
  return { aliases, external, errors };
}

/** acad.pgp metni. map: {AD: 'KOMUT'}; header: üst yorum satırları */
export function formatPgp(map, { header = [] } = {}) {
  const rows = Object.entries(map || {}).sort(([a], [b]) => cmpAlias(a, b));
  const w = Math.max(8, ...rows.map(([a]) => a.length + 1));
  return [...header.map((h) => `; ${h}`), ...(header.length ? [''] : []), ...rows.map(([a, c]) => `${(a + ',').padEnd(w)}*${c}`), ''].join('\r\n');
}

/**
 * Komut önekleri (AutoCAD): "_LINE" İngilizce (evrensel) ad · ".LINE" yerleşik komut (UNDEFINE/yeniden tanım atlanır) ·
 * "-LAYER" komut satırı sürümü (ad parçası) · "'Z" şeffaf. Önekler birleşebilir: "._-LAYER", "_.LINE", "'_ZOOM".
 * @returns {{word:string, up:string, global:boolean, builtin:boolean, transparent:boolean, dash:boolean}}
 */
export function parseCommandWord(raw) {
  let s = String(raw ?? '').trim();
  let global = false, builtin = false, transparent = false;
  for (;;) {
    const c = s[0];
    if (c === '_') { global = true; s = s.slice(1); continue; }
    if (c === '.') { builtin = true; s = s.slice(1); continue; }
    if (c === "'") { transparent = true; s = s.slice(1); continue; }
    break;
  }
  let dash = false;
  if (s.startsWith('-')) {
    dash = true;
    let rest = s.slice(1);
    while (rest[0] === '_' || rest[0] === '.') { if (rest[0] === '_') global = true; else builtin = true; rest = rest.slice(1); }
    s = '-' + rest;
  }
  return { word: s, up: upName(s), global, builtin, transparent, dash };
}

/** Önek taşıyan girdi mi (komut satırında; sayı/koordinat değil) */
export const hasPrefix = (raw) => /^['_.]/.test(String(raw ?? '').trim()) && !/^\.\d/.test(String(raw ?? '').trim());

// ------------------------------------------------------------------ UNDEFINE / REDEFINE
export function undefine(name) { const k = upName(name).replace(/^[._]+/, ''); if (!k) return false; pgpState.undefined.add(k); return true; }
export function redefine(name) { return pgpState.undefined.delete(upName(name).replace(/^[._]+/, '')); }
export const isUndefined = (up) => pgpState.undefined.has(upName(up));

// ------------------------------------------------------------------ kalıcılık (localStorage)
export const STORE_KEY = 'voltcad.aliases';     // eski ALIASEDIT anahtarı: kullanıcı takma adları {AD: 'KOMUT'}
export const STORE_OFF = 'voltcad.pgp.off';     // silinen varsayılanlar
/** Eski sürümün UNDEFINE kaydı: artık okunmaz, yüklemede silinir (UNDEFINE AutoCAD'deki gibi yalnız oturumluk) */
export const STORE_UNDEF = 'voltcad.pgp.undefined';

/** Kayıttan yükler; app.aliases ile pgpState.user aynı nesne olur. UNDEFINE listesine dokunmaz (oturumluk; REINIT de korur) */
export function loadPgp(storage = globalThis.localStorage) {
  const get = (k, d) => { try { const v = storage?.getItem(k); return v ? JSON.parse(v) : d; } catch { return d; } };
  const user = get(STORE_KEY, {});
  pgpState.user = user && typeof user === 'object' && !Array.isArray(user) ? Object.fromEntries(Object.entries(user).map(([a, c]) => [upName(a), upName(c)])) : {};
  pgpState.off = new Set((get(STORE_OFF, []) || []).map(upName));
  try { storage?.removeItem?.(STORE_UNDEF); } catch { /* yok say */ }
  return pgpState;
}
export function savePgp(storage = globalThis.localStorage) {
  try {
    storage?.setItem(STORE_KEY, JSON.stringify(pgpState.user));
    storage?.setItem(STORE_OFF, JSON.stringify([...pgpState.off]));
    return true;
  } catch { return false; }
}
/** Etkin tabloyu (ALIASEDIT diyaloğu / içe aktarma) kullanıcı katmanına yazar. Dönüş: {user, off} */
export function applyTable(table) {
  const { user, off } = diffFromDefaults(table);
  for (const k of Object.keys(pgpState.user)) delete pgpState.user[k]; // app.aliases aynı nesneyi tutar
  Object.assign(pgpState.user, user);
  pgpState.off = new Set(off);
  return { user, off };
}
/** Varsayılana dön */
export function resetPgp() { for (const k of Object.keys(pgpState.user)) delete pgpState.user[k]; pgpState.off = new Set(); }
