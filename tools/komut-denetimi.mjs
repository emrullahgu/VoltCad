// Komut eşliği denetimi: AutoCAD'in 2B ve ortak komutlarını, takma adlarını ve sistem değişkenlerini VoltCAD'in kendi komut
// motorunda ÇALIŞTIRIR (ad karşılaştırması değil) ve docs/arastirma/2026-12-24-komut-denetimi.md tablosunu üretir.
//   node tools/komut-denetimi.mjs            özet ve bilinmeyenler
//   node tools/komut-denetimi.mjs --write    belgeyi yeniden yazar
// Ölçüm: her komut nesne içeren yeni bir çizimde (önce seçimsiz, gerekirse seçimli) komut satırından başlatılır.
//   istem: araç başladı ve istem gösterdi · eylem: iş ya da bildirim yaptı · pencere: arayüz açmaya çalıştı (DOM yok) · yok: bilinmeyen komut
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';

const ROOT = new URL('../', import.meta.url);
/** Bölüm → "KOMUT[=not]" listesi. '~' ile başlayan not: kısmi; başka şerit: '@şerit' */
export const COMMANDS_2D = {
  'Çizim': `LINE PLINE CIRCLE ARC ELLIPSE RECTANG RECTANGLE POLYGON SPLINE XLINE RAY POINT DIVIDE MEASURE DONUT REVCLOUD SKETCH=~bağlantılı_kaldır/sil_alt_kipleri_yok
    SOLID HATCH BOUNDARY REGION ADDSELECTED=~tablo,_görüntü,_altlık_ve_3B_katı_eklenmez;_gradyan_renkleri_taşınmaz WIPEOUT=~istem_harfleri_AutoCAD'inkiyle_aynı;_yalnız_görünür_ve_yazdırılmayan_çerçeve_kipi_yok MLINE TRACE HELIX TABLE 3DPOLY`,
  'Değiştirme': `ERASE OOPS COPY MIRROR OFFSET ARRAY ARRAYRECT ARRAYPATH ARRAYPOLAR ARRAYEDIT ARRAYCLOSE -ARRAY MOVE ROTATE SCALE STRETCH LENGTHEN TRIM EXTEND BREAK BREAKATPOINT JOIN CHAMFER FILLET BLEND EXPLODE ALIGN
    PEDIT SPLINEDIT=~derece_yükseltme_ve_köprüleme_(kink)_yok REVERSE OVERKILL -OVERKILL MATCHPROP DRAWORDER TEXTTOFRONT HATCHTOBACK HATCHEDIT DDEDIT TEXTEDIT CHANGE CHPROP PROPERTIES PROPERTIESCLOSE QUICKPROPERTIES U UNDO REDO MREDO MULTIPLE`,
  'Seçim ve gruplar': `SELECT QSELECT SELECTSIMILAR AI_DESELECT FILTER GROUP -GROUP UNGROUP GROUPEDIT CLASSICGROUP ISOLATEOBJECTS=~yalıtım_dosyaya_yazılmaz_(OBJECTISOLATIONMODE_1_yok) HIDEOBJECTS UNISOLATEOBJECTS COPYCLIP CUTCLIP PASTECLIP COPYBASE PASTEBLOCK PASTEORIG PASTESPEC MINSERT DDINSERT DDATTE`,
  'Yazı ve ölçü': `TEXT DTEXT MTEXT -MTEXT STYLE -STYLE FIND SPELL SCALETEXT JUSTIFYTEXT TEXTALIGN FIELD UPDATEFIELD DIM QDIM DIMLINEAR DIMALIGNED DIMANGULAR DIMRADIUS DIMDIAMETER DIMARC DIMORDINATE DIMBASELINE DIMCONTINUE DIMSPACE DIMBREAK
    DIMEDIT DIMTEDIT DIMCENTER CENTERMARK CENTERLINE DIMJOGGED DIMJOGLINE DIMINSPECT DIMSTYLE -DIMSTYLE DIMOVERRIDE DIMREASSOCIATE DIMDISASSOCIATE DIMREGEN TOLERANCE LEADER QLEADER MLEADER MLEADEREDIT MLEADERALIGN MLEADERCOLLECT MLEADERSTYLE TABLESTYLE TABLEDIT`,
  'Katman ve özellik': `LAYER -LAYER LAYISO LAYUNISO LAYOFF LAYON LAYFRZ LAYTHW LAYLCK LAYULK LAYMCH LAYMCUR LAYCUR LAYMRG LAYDEL LAYWALK LAYVPI COPYTOLAYER LAYERP LAYERPMODE LAYERSTATE LAYTRANS SETBYLAYER COLOR LINETYPE -LINETYPE LTSCALE LWEIGHT TRANSPARENCY RENAME -RENAME`,
  'Blok, dış başvuru, veri': `BLOCK -BLOCK INSERT -INSERT WBLOCK -WBLOCK BEDIT BSAVE BCLOSE REFEDIT REFCLOSE ATTDEF -ATTDEF ATTEDIT EATTEDIT ATTDISP ATTSYNC BATTMAN ATTEXT DATAEXTRACTION=~sihirbaz_yok;_Veri_tablosu_penceresi_(XLSX/CSV)_açılır EATTEXT=~Veri_tablosu_penceresini_açar DATALINK COUNT COUNTLIST XREF XATTACH ATTACH XBIND XCLIP XOPEN IMAGEATTACH IMAGE IMAGECLIP IMAGEADJUST IMAGEFRAME PDFATTACH PDFIMPORT CLIP ADCENTER TOOLPALETTES BASE BLOCKREPLACE`,
  'Sorgu ve yardımcılar': `DIST AREA LIST ID MEASUREGEOM MASSPROP TIME STATUS CAL QUICKCALC DWGPROPS UNITS -UNITS LIMITS PURGE -PURGE AUDIT RECOVER RECOVERALL DRAWINGRECOVERY HYPERLINK SHOWURLS SETVAR SYSVARMONITOR PTYPE DDPTYPE DDUNITS DDGRIPS DDSELECT DDVIEW RTPAN QUICKCALCCLOSE OPTIONS DSETTINGS OSNAP -OSNAP SNAP GRID ORTHO
    ISODRAFT=@r6-secim-yakalama_(birleştirilmeyi_bekliyor) ISOPLANE=@r6-secim-yakalama_(birleştirilmeyi_bekliyor) UCS UCSICON UCSMAN PLAN CUI ALIASEDIT STANDARDS CHECKSTANDARDS COMPARE DWGCOMPARE GEOMCONSTRAINT DIMCONSTRAINT AUTOCONSTRAIN PARAMETERS DELCONSTRAINT`,
  'Görünüm': `ZOOM PAN REDRAW REDRAWALL REGEN REGENALL FILL QTEXT REGENAUTO=~çizim_zaten_her_zaman_güncel;_yalnız_değer VIEW=~UCS,_katman_durumu,_görsel_stil_ve_3B_yön_saklanmaz -VIEW VIEWGO VIEWRES DSVIEWER VPORTS -VPORTS CLEANSCREENON CLEANSCREENOFF TEXTSCR GRAPHSCR COMMANDLINE COMMANDLINEHIDE HIDE VISUALSTYLES VSCURRENT VPOINT 3DORBIT NAVVCUBE`,
  'Dosya ve çıktı': `NEW QNEW OPEN SAVE QSAVE SAVEAS CLOSE CLOSEALL QUIT EXIT PLOT -PLOT PREVIEW PAGESETUP PUBLISH PLOTSTYLE STYLESMANAGER EXPORT EXPORTPDF IMPORT DXFIN DXFOUT DWGCONVERT ETRANSMIT PNGOUT JPGOUT WMFOUT LAYOUT LAYOUTWIZARD MODEL MSPACE PSPACE MVIEW VPLAYER VPCLIP VPMAX VPMIN PSETUPIN SHEETSET
    CHSPACE EXPORTLAYOUT`,
  'Otomasyon ve ek açıklama ölçeği': `APPLOAD SCRIPT RSCRIPT DELAY RESUME ACTRECORD ACTSTOP ACTMANAGER OBJECTSCALE SCALELISTEDIT ANNOUPDATE ANNORESET HELP ABOUT`,
  'Express araçları': `BREAKLINE=~özel_blok_seçeneği_yok TCIRCLE=~sabit_genişlik/yükseklik_ayrı_seçilemez ARCTEXT=~harfler_ayrı_TEXT_nesnesidir,_sonradan_topluca_düzenlenmez TCOUNT=~bul-değiştir_yerleşimi_yok BURST COPYM=~Array_seçeneği_yok MOCORO EXTRIM NCOPY FLATTEN=~blok_içeriği_ve_eğik_düzlemdeki_nesneler_atlanır TXT2MTXT TORIENT TEXTFIT TEXTMASK SUPERHATCH CLIPIT XLIST XDLIST SSX DIMEX DIMIM BLOCK? LSP REPURLS GETSEL MKLTYPE MKSHAPE FASTSEL FS SYSVDLG TXTEXP ATTREDEF BEXTEND BTRIM TFRAMES`,
};
const ALIASES = 'L PL C A EL REC POL SPL XL PO DIV ME DO H BH BO REG WI? E CO CP M MI O AR RO SC S LEN TR EX BR J CHA F X AL PE SPE MA DR HE ED CH MO PR OP DS OS SN UN T MT DT ST D DLI DAL DAN DRA DDI DOR DBA DCO DCE MLD LE LA LT LTS LW COL REN I B W ATT ATE XA XR IM IAT XB XC DC TP DI AA LI LS PU Z P R RA RE REA V UC PRINT MS PS MV G ADC TB TO TOL SO HI RR IO CLI SCR AP EXP IMP GD GR VP VS'.split(' ').filter((x) => !x.endsWith('?'));
const VARS = `ACADVER ACISTESS ANGBASE ANGDIR ANNOALLVISIBLE ANNOAUTOSCALE APBOX APERTURE AREA ATTDIA ATTMODE ATTREQ AUDITCTL AUNITS AUPREC AUTOSNAP BLIPMODE CANNOSCALE CDATE CECOLOR CELTSCALE CELTYPE CELWEIGHT CETRANSPARENCY CHAMFERA CHAMFERB CHAMFERC CHAMFERD CHAMMODE
  CIRCLERAD CLAYER CLIPROMPTLINES CMDACTIVE CMDDIA CMDECHO CMDNAMES COPYMODE CTAB CURSORSIZE CURSORTYPE CVPORT DATE DBLCLKEDIT DBMOD DCTCUST DELOBJ DIMASSOC DIMASZ DIMBLK DIMCEN DIMDEC DIMEXE DIMEXO DIMGAP DIMLFAC DIMLUNIT DIMSCALE DIMSE1 DIMSTYLE DIMTAD DIMTIH DIMTOH DIMTXSTY DIMTXT DISTANCE
  DONUTID DONUTOD DRAGMODE DWGCHECK DWGNAME DWGPREFIX DWGTITLED DYNMODE DYNPROMPT EDGEMODE ELEVATION EXPERT EXTMAX EXTMIN FIELDEVAL FILEDIA FILLETRAD FILLMODE FONTALT FRAME GRIDMODE GRIDUNIT GRIPS GRIPSIZE GROUPDISPLAYMODE HANDLES HIGHLIGHT HPANG HPASSOC HPDRAWORDER HPGAPTOL HPISLANDDETECTION HPNAME HPSCALE HPSEPARATE HPTRANSPARENCY
  IMAGEFRAME INSBASE INSNAME INSUNITS INSUNITSDEFSOURCE INSUNITSDEFTARGET ISAVEBAK ISAVEPERCENT LASTANGLE LASTPOINT LAYLOCKFADECTL LAYOUTTAB LIMCHECK LIMMAX LIMMIN LOCALE LOGFILEMODE LTSCALE LUNITS LUPREC LWDEFAULT LWDISPLAY MAXACTVP MBUTTONPAN MEASUREMENT MENUBAR MENUECHO MIRRHATCH MIRRTEXT MLEADERSCALE MSLTSCALE NOMUTT
  OBJECTISOLATIONMODE OFFSETDIST OFFSETGAPTYPE ORTHOMODE OSMODE OSNAPCOORD PDFFRAME PDMODE PDSIZE PEDITACCEPT PELLIPSE PERIMETER PICKADD PICKAUTO PICKBOX PICKDRAG PICKFIRST PICKSTYLE PLATFORM PLINEGEN PLINETYPE PLINEWID POLARADDANG POLARANG POLARDIST POLARMODE POLYSIDES PRODUCT PROJMODE PSLTSCALE PSTYLEMODE QPMODE QTEXTMODE
  REGENMODE REVCLOUDAPPROXARCLEN REVCLOUDCREATEMODE RIBBONSTATE SAVEFILE SAVEFILEPATH SAVENAME SAVETIME SCREENSIZE SELECTIONAREA SELECTIONCYCLING SELECTIONPREVIEW SHORTCUTMENU SKETCHINC SKPOLY SKTOLERANCE SNAPANG SNAPBASE SNAPISOPAIR SNAPMODE SNAPSTYL SNAPTYPE SNAPUNIT SPLFRAME SPLINESEGS SPLINETYPE SURFTAB1 TABLETOOLBAR
  TDCREATE TDINDWG TDUPDATE TDUSRTIMER TEXTFILL TEXTSIZE TEXTSTYLE THICKNESS TILEMODE TOOLTIPS TRACKPATH TRIMMODE TRIMEXTENDMODE UCSFOLLOW UCSICON UCSNAME UCSORG UNITMODE USERI1 USERR1 USERS1 VIEWCTR VIEWSIZE VISRETAIN VSMAX VSMIN WHIPARC WIPEOUTFRAME WORLDUCS WSCURRENT XCLIPFRAME XREFNOTIFY FSMODE TEXTEVAL SORTENTS INDEXCTL TREEDEPTH RASTERPREVIEW DEMANDLOAD XLOADCTL COORDS ACADLSPASDOC ZOOMFACTOR ZOOMWHEEL`.trim().split(/\s+/);
/** Uyumluluk için saklanan, davranışı değiştirmeyen değişkenler */
const INERT = new Set(['CMDECHO', 'CMDDIA', 'EXPERT', 'ATTREQ', 'ATTDIA', 'HIGHLIGHT', 'BLIPMODE', 'NOMUTT', 'DRAGMODE', 'MENUECHO', 'REGENMODE', 'OBJECTISOLATIONMODE', 'PLINETYPE', 'SPLFRAME', 'SORTENTS', 'UCSFOLLOW', 'TEXTEVAL', 'ISAVEPERCENT', 'WHIPARC', 'ACADLSPASDOC', 'COORDS', 'AUDITCTL', 'DWGCHECK', 'XLOADCTL', 'DEMANDLOAD', 'RASTERPREVIEW', 'TREEDEPTH', 'INDEXCTL']);
/** Eksiğin sahibi olan paralel iş kolu (yoksa bu denetimin açık listesinde) */
const OWNER = [
  [/^(MLINE|LEADER|QLEADER|TOLERANCE|DIM.*|CENTER.*|SPELL|TEXTALIGN|-?MTEXT|TXT2MTXT|TORIENT|TEXTFIT|TEXTMASK|TEXTSTYLE|-STYLE|SCALETEXT|JUSTIFYTEXT|DCE|LE|TOL?)$/, 'ölçü ve yazı'], [/^(TABLE.*|DATALINK|TB)$/, 'tablo'],
  [/^(-?BLOCK|-?INSERT|-?WBLOCK|ATT.*|-ATTDEF|EATTEXT|REF.*|BLOCKREPLACE|NCOPY|INSBASE|INSNAME|BASE|BSAVE|BCLOSE)$/, 'blok'], [/^(X.*|ATTACH|PDF.*|CLIP|IMAGE.*|CLIPIT|FRAME|XB|XC)$/, 'dış başvuru / altlık'],
  [/^(COLOR|COL|LWEIGHT|LW|LTS?|LTSCALE|-?LINETYPE|TRANSPARENCY|CHANGE|CHPROP|CH|-CH|LAY.*|-LAYER|COPYTOLAYER|SETBYLAYER)$/, 'katman ve özellik'], [/^(SELECT|FILTER|FI|-?GROUP.*|CLASSICGROUP|SNAP(ANG|BASE|STYL|ISOPAIR)|SSX|GETSEL)$/, 'seçim ve yakalama'],
  [/^(.*VPORTS|MODEL|LAYOUT.*|MSPACE|PSPACE|MS|PS|VP.*|PSETUPIN|SHEETSET|CHSPACE|EXPORTLAYOUT|TILEMODE|CTAB|CVPORT|MAXACTVP|LAYOUTTAB)$/, 'pafta'], [/^(PLOTSTYLE|-PLOT|EXPORT|EXPORTPDF|EXP|WMFOUT|JPGOUT|DWGCONVERT|ETRANSMIT|PSTYLEMODE)$/, 'çizdirme / çıktı'],
  [/^(HIDE|HI|VISUALSTYLES|VPOINT|3DPOLY|HELIX|PLAN|UCSMAN|UC|SURFTAB1|FLATTEN|VS|VSMAX|VSMIN)$/, '3B'], [/^(-?UNITS|LUNITS|LUPREC|AUNITS|AUPREC|ANGBASE|ANGDIR|UNITMODE|MEASUREMENT)$/, 'birimler'], [/^(DELAY|RESUME|RSCRIPT|LSP|RR|XLIST|XDLIST)$/, 'LISP ve betik'],
  [/^(ANNO.*|MSLTSCALE)$/, 'ek açıklama ölçeği'], [/^(SUPERHATCH|HP.*|MIRRHATCH|HATCH.*|TEXTFILL)$/, 'tarama'],
];
/** Paralel iş kollarında 2026-12-24'te kodu görülen, bu dalda henüz olmayan komutlar */
const INCOMING = new Map(Object.entries({ 'r5-tablo': 'TABLEDIT TABLESTYLE', 'r5-xref': 'XBIND XOPEN REFEDIT REFCLOSE', 'r5-birimler': 'ANGBASE', 'r6-blok': '-INSERT -BLOCK BASE ATTDISP -PURGE RENAME -RENAME REN ATTMODE INSBASE', 'r6-bozuk-dosya': 'RECOVER',
  'r6-katman-ozellik': 'FILTER LAYERP COPYTOLAYER LAYVPI -LINETYPE COLOR COL LWEIGHT LW CHPROP CHANGE SETBYLAYER', 'r6-pafta': 'VPORTS -VPORTS VPCLIP MSPACE MS PSPACE PS MODEL VPMAX VPMIN CHSPACE', 'r6-pdf-altlik': 'PDFATTACH',
  'r6-secim-yakalama': 'ISODRAFT ISOPLANE SELECT SNAPSTYL SNAPISOPAIR SNAPANG SNAPBASE', 'r6-uc-boyut': '3DPOLY VPOINT DDVPOINT HIDE HI VISUALSTYLES', 'r6-yardim-ornek': 'HELP' }).flatMap(([k, v]) => v.split(' ').map((c) => [c, k])));
const owner = (n) => (INCOMING.has(n) ? `${INCOMING.get(n)} dalında yapıldı, birleştirme bekliyor` : ownerOf(n));
const ownerOf = (n) => OWNER.find(([re]) => re.test(n))?.[1] || null;

export async function loadAll() {
  const dir = new URL('src/ext/', ROOT);
  const warn = console.warn; console.warn = () => {};
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.js')).sort()) await import(new URL(f, dir));
  console.warn = warn;
  const [{ CadDocument }, E, { SYSVARS }, X] = await Promise.all(['document.js', 'editor.js', 'sysvars.js', 'ext-api.js'].map((f) => import(new URL('src/' + f, ROOT))));
  return { CadDocument, E, SYSVARS, X };
}

const B = { layer: '0', colorIndex: 256 };
const seed = () => [
  { type: 'LINE', ...B, startPoint: { x: 0, y: 0, z: 0 }, endPoint: { x: 50, y: 0, z: 0 } }, { type: 'CIRCLE', ...B, center: { x: 20, y: 20, z: 0 }, radius: 5 },
  { type: 'LWPOLYLINE', ...B, flag: 1, constantWidth: 0, vertices: [[0, 0], [30, 0], [30, 30], [0, 30]].map(([x, y]) => ({ x, y, bulge: 0 })) }, { type: 'TEXT', ...B, text: 'A', startPoint: { x: 1, y: 1 }, textHeight: 2, rotation: 0, xScale: 1, styleName: 'STANDARD' },
];
const UNKNOWN = /^Bilinmeyen komut/;
/** Bir komutu boş olmayan yeni çizimde çalıştırır → {kind, detail} */
export async function runOne(M, cmd, selected = false) {
  const doc = new M.CadDocument(), ids = doc.addEntities('x', seed()), msgs = [], calls = []; let prompt = '';
  const renderer = { canvas: { addEventListener() {}, getBoundingClientRect: () => ({ left: 0, top: 0 }) }, selection: new Set(), view: { s: 10, cx: 0, cy: 0 }, W: 800, H: 600, viewRect: () => [-100, -100, 100, 100], toScreen: (x, y) => [x, y], toWorld: (x, y) => [x, y], request() {}, requestOverlay() {}, zoomExtents() { calls.push('zoomExtents'); }, zoomBox() { calls.push('zoomBox'); } };
  const base = { renderer, doc, aliases: {}, message: (m) => msgs.push(String(m)), prompt: (p) => { prompt = String(p ?? ''); }, onTool() {}, lispCommand: (n) => /^(APPLOAD|VLIDE|LISP|SCRIPT|SCR|PUBLISH|PDFIMPORT)$/i.test(n) && !!calls.push('pencere'), /* main.js app.lispCommand yönlendirmesi */ showText: (a) => { calls.push('metin: ' + a); return true; } };
  const app = new Proxy(base, { get: (o, k) => (k in o || typeof k !== 'string' ? o[k] : /(Dialog|Assign|insert|show|toggle|open|save|layout[A-Z]|new[A-Z]|xattach)/.test(k) ? () => { calls.push(k); } : undefined), has: (o, k) => k in o });
  const ed = new M.E.Editor(app); if (selected) for (const id of ids) ed.sel.add(id);
  const h = () => { throw new Error('DOM yok'); };
  M.X.setHost({ app, editor: ed, renderer, doc, modelDoc: doc, h, $: () => null, openDlg: () => { calls.push('pencere'); return Promise.resolve(null); }, toast: (m) => msgs.push(String(m)), renderLayers() {}, project: () => ({}), confirm: async () => false, tabCore: {} });
  const n0 = doc.undoStack?.length ?? 0;
  try { ed.input ? ed.input(cmd) : ed.run(cmd); } catch (e) { return { kind: 'pencere', detail: String(e.message).slice(0, 80) }; }
  await new Promise((r) => setTimeout(r, 0));
  const tool = ed.tool, bad = msgs.find((m) => UNKNOWN.test(m));
  if (bad) return { kind: 'yok', detail: bad };
  if (tool || ed.pendingCommand) { const d = tool?.prompt || prompt; try { ed.cancel(true); } catch { /* */ } return { kind: 'istem', detail: d }; }
  if (calls.length) return { kind: calls.some((c) => !/^(metin|zoom)/.test(c)) ? 'pencere' : 'eylem', detail: calls[0] };
  return { kind: 'eylem', detail: msgs.at(-1) || ((doc.undoStack?.length ?? 0) > n0 ? 'çizim değişti' : '') };
}

const parse = (s) => s.trim().split(/\s+/).filter((x) => !x.endsWith('?')).map((x) => { const i = x.indexOf('='); return i < 0 ? [x, ''] : [x.slice(0, i), x.slice(i + 1).replaceAll('_', ' ')]; });
export async function audit() {
  const M = await loadAll(), out = { sections: [], aliases: [], vars: [] };
  process.on('unhandledRejection', () => {}); // DOM isteyen eşzamansız pencereler
  const run = async (c) => { const a = await runOne(M, c); return a; };
  for (const [name, list] of Object.entries(COMMANDS_2D)) {
    const rows = [];
    for (const [c, note] of parse(list)) { const r = await run(c); rows.push({ c, ...r, note, state: r.kind === 'yok' ? 'yok' : note.startsWith('~') ? 'kısmi' : r.kind === 'pencere' || !r.detail || /^Bu ortamda|dar ekranda/.test(r.detail) ? 'tanınıyor' : 'çalışıyor' }); }
    out.sections.push({ name, rows });
  }
  const { lookupDefault } = await import(new URL('src/cmdline/pgp.js', ROOT));
  for (const c of [...new Set(ALIASES)]) out.aliases.push({ c, to: M.E.COMMANDS[c] || lookupDefault(c) || '', ...(await run(c)) });
  const ctxDoc = new M.CadDocument(), ed = new M.E.Editor({ renderer: { canvas: { addEventListener() {} }, selection: new Set(), view: { s: 1, cx: 0, cy: 0 }, W: 100, H: 100, request() {}, requestOverlay() {} }, doc: ctxDoc, message() {}, prompt() {}, onTool() {} });
  for (const v of [...new Set(VARS)]) {
    if (!M.SYSVARS.has(v)) { out.vars.push({ v, state: 'yok' }); continue; }
    let val, err = null; try { val = M.SYSVARS.get(v, { editor: ed, app: ed.app, doc: ctxDoc }); const e = M.SYSVARS.entry(v); if (!e.readOnly && val !== undefined) M.SYSVARS.set(v, val, { ctx: { editor: ed, app: ed.app, doc: ctxDoc } }); } catch (e) { err = e.message; }
    out.vars.push({ v, state: err ? 'hata' : INERT.has(v) ? 'yalnız değer' : 'çalışıyor', detail: err || '' });
  }
  return out;
}

const esc = (s) => String(s || '').replace(/\|/g, '/').replace(/\s+/g, ' ').slice(0, 90);
export function toMarkdown(o) {
  const all = o.sections.flatMap((s) => s.rows), n = (st) => all.filter((r) => r.state === st).length, vn = (st) => o.vars.filter((r) => r.state === st).length;
  const L = ['# Komut ve sistem değişkeni denetimi (2026-12-24)', '', 'Bu tablo `node tools/komut-denetimi.mjs --write` ile üretilir: her ad gerçek düzenleyicinin komut satırına verilip çalıştırılır.', '',
    '- **Ölçülen**: komut tanınıyor mu ve başlıyor mu (istem / eylem / pencere). Seçeneklerin tek tek doğruluğu bu araçla ölçülmez; onu ilgili testler ve [komut-esligi.md](../features/komut-esligi.md) gösterir.',
    '- **çalışıyor**: istem gösterdi ya da görünür bir sonuç / bildirim verdi. **tanınıyor**: komut bağlı, ama sonucu bu araçta görülemedi (pencere açıyor, dosya / pafta ortamı istiyor ya da sessiz bitiyor); burada doğrulanmadı.',
    '- **kısmi** yargıları elle verilmiştir; "çalışıyor" ya da "tanınıyor" yazan bir komutun ele alınmamış bir seçeneği yine de eksik olabilir.', '- "İş kolu": eksiği üstlenen paralel çalışma. Boşsa bu denetimin açık işidir.', '',
    `**Komutlar**: ${all.length} ad — ${n('çalışıyor')} çalışıyor, ${n('tanınıyor')} tanınıyor (sonuç burada doğrulanmadı), ${n('kısmi')} kısmi, ${n('yok')} yok. **Takma adlar**: ${o.aliases.length} — ${o.aliases.filter((r) => r.kind === 'yok').length} çalışmıyor. **Sistem değişkenleri**: ${o.vars.length} — ${vn('çalışıyor')} çalışıyor, ${vn('yalnız değer')} yalnız değer, ${vn('yok')} yok${vn('hata') ? `, ${vn('hata')} hata` : ''}.`, ''];
  for (const s of o.sections) {
    L.push(`## ${s.name}`, '', '| Komut | Durum | Ölçüm | Not / iş kolu |', '|---|---|---|---|');
    for (const r of s.rows) L.push(`| ${r.c} | ${r.state} | ${r.kind === 'yok' ? '—' : `${r.kind}${r.detail && r.kind !== 'pencere' ? ': ' + esc(r.detail) : ''}`} | ${r.note ? esc(r.note.replace(/^[~@]/, '')) : r.state === 'yok' ? owner(r.c) || '' : ''} |`);
    L.push('');
  }
  L.push('## Takma adlar', '', 'Çalışmayanlar:', '', '| Kısa ad | Hedef | İş kolu |', '|---|---|---|');
  for (const r of o.aliases.filter((x) => x.kind === 'yok')) L.push(`| ${r.c} | ${esc(r.to)} | ${owner(r.to) || owner(r.c) || ''} |`);
  L.push('', `Çalışanlar: ${o.aliases.filter((x) => x.kind !== 'yok').map((x) => x.c).join(', ')}`, '', '## Sistem değişkenleri', '');
  const vl = (st) => o.vars.filter((r) => r.state === st).map((r) => r.v);
  L.push(`**Çalışıyor** (okundu ve kendi değeri geri atandı; etkisi tek tek ölçülmedi): ${vl('çalışıyor').join(', ')}`, '', `**Yalnız değer** (LISP / betik uyumluluğu için saklanır, davranışı değiştirmez): ${vl('yalnız değer').join(', ')}`, '');
  if (vn('hata')) L.push(`**Hata**: ${o.vars.filter((r) => r.state === 'hata').map((r) => `${r.v} (${esc(r.detail)})`).join(', ')}`, '');
  L.push('**Yok**:', '', '| Değişken | İş kolu |', '|---|---|', ...vl('yok').map((v) => `| ${v} | ${owner(v) || ''} |`), '');
  return L.join('\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const o = await audit(), md = toMarkdown(o);
  if (process.argv.includes('--write')) fs.writeFileSync(new URL('docs/arastirma/2026-12-24-komut-denetimi.md', ROOT), md);
  console.log(md.split('\n').find((l) => l.startsWith('**Komutlar')));
  console.log('Yok:', o.sections.flatMap((s) => s.rows).filter((r) => r.state === 'yok').map((r) => r.c).join(' '));
  console.log('Takma ad yok:', o.aliases.filter((r) => r.kind === 'yok').map((r) => `${r.c}→${r.to}`).join(' '));
  console.log('Değişken yok:', o.vars.filter((r) => r.state === 'yok').map((r) => r.v).join(' '), '· hata:', o.vars.filter((r) => r.state === 'hata').map((r) => r.v + ': ' + r.detail).join('; '));
  process.exit(0);
}
