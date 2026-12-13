// DWG R2000 (AC1015) başlık değişkenleri bölümü — alan sırası ve varsayılanlar.
// Sıra ODA Open Design Specification v5.4.1 §9 "HEADER VARIABLES" içindeki R2000 dalından yeniden çıkarılmıştır
// (R13–R14'e özgü ve R2004+ alanları atlanır). Tür kodları: B, BS, BL, BD, RD2 (2RD), BD3 (3BD), TV, CMC, H (kod, değer).
// Değer kaynağı: VoltCAD DXF 2004 çıktısının $değişkenleri (adlar DXF ile aynı) + yazıcının ürettiği tutamaçlar.
// Saf modül.

/** [tür, ad, varsayılan] — tutamaçlar için ad 'h:<anahtar>' ve tür 'H' (kod 5 sert işaretçi, 3 sert sahip) */
export const HEADER_R2000 = [
  ['BD', '_unk1', 412148564080.0], ['BD', '_unk2', 1], ['BD', '_unk3', 1], ['BD', '_unk4', 1],
  ['TV', '_unk5', ''], ['TV', '_unk6', ''], ['TV', '_unk7', ''], ['TV', '_unk8', ''],
  ['BL', '_unk9', 24], ['BL', '_unk10', 0],
  ['H5', 'h:VPORT_ENTITY_HEADER', 0],
  ['B', 'DIMASO', 1], ['B', 'DIMSHO', 1],
  ['B', 'PLINEGEN', 0], ['B', 'ORTHOMODE', 0], ['B', 'REGENMODE', 1], ['B', 'FILLMODE', 1], ['B', 'QTEXTMODE', 0],
  ['B', 'PSLTSCALE', 1], ['B', 'LIMCHECK', 0],
  ['B', 'USRTIMER', 1], ['B', 'SKPOLY', 0], ['B', 'ANGDIR', 0], ['B', 'SPLFRAME', 0],
  ['B', 'MIRRTEXT', 0], ['B', 'WORLDVIEW', 1],
  ['B', 'TILEMODE', 1], ['B', 'PLIMCHECK', 0], ['B', 'VISRETAIN', 1],
  ['B', 'DISPSILH', 0], ['B', 'PELLIPSE', 0],
  ['BS', 'PROXYGRAPHICS', 1],
  ['BS', 'TREEDEPTH', 3020], ['BS', 'LUNITS', 2], ['BS', 'LUPREC', 4], ['BS', 'AUNITS', 0], ['BS', 'AUPREC', 0],
  ['BS', 'ATTMODE', 1], ['BS', 'PDMODE', 0],
  ['BS', 'USERI1', 0], ['BS', 'USERI2', 0], ['BS', 'USERI3', 0], ['BS', 'USERI4', 0], ['BS', 'USERI5', 0],
  ['BS', 'SPLINESEGS', 8], ['BS', 'SURFU', 6], ['BS', 'SURFV', 6], ['BS', 'SURFTYPE', 6],
  ['BS', 'SURFTAB1', 6], ['BS', 'SURFTAB2', 6], ['BS', 'SPLINETYPE', 6], ['BS', 'SHADEDGE', 3], ['BS', 'SHADEDIF', 70],
  ['BS', 'UNITMODE', 0], ['BS', 'MAXACTVP', 64], ['BS', 'ISOLINES', 4], ['BS', 'CMLJUST', 0], ['BS', 'TEXTQLTY', 50],
  ['BD', 'LTSCALE', 1], ['BD', 'TEXTSIZE', 2.5], ['BD', 'TRACEWID', 1], ['BD', 'SKETCHINC', 1], ['BD', 'FILLETRAD', 0],
  ['BD', 'THICKNESS', 0], ['BD', 'ANGBASE', 0], ['BD', 'PDSIZE', 0], ['BD', 'PLINEWID', 0],
  ['BD', 'USERR1', 0], ['BD', 'USERR2', 0], ['BD', 'USERR3', 0], ['BD', 'USERR4', 0], ['BD', 'USERR5', 0],
  ['BD', 'CHAMFERA', 0], ['BD', 'CHAMFERB', 0], ['BD', 'CHAMFERC', 0], ['BD', 'CHAMFERD', 0],
  ['BD', 'FACETRES', 0.5], ['BD', 'CMLSCALE', 1], ['BD', 'CELTSCALE', 1],
  ['TV', 'MENUNAME', 'acad'],
  ['BL', 'TDCREATE_D', 0], ['BL', 'TDCREATE_MS', 0], ['BL', 'TDUPDATE_D', 0], ['BL', 'TDUPDATE_MS', 0],
  ['BL', 'TDINDWG_D', 0], ['BL', 'TDINDWG_MS', 0], ['BL', 'TDUSRTIMER_D', 0], ['BL', 'TDUSRTIMER_MS', 0],
  ['CMC', 'CECOLOR', 256],
  ['HS', 'HANDSEED', 0],
  ['H5', 'h:CLAYER', 0], ['H5', 'h:TEXTSTYLE', 0], ['H5', 'h:CELTYPE', 0], ['H5', 'h:DIMSTYLE', 0], ['H5', 'h:CMLSTYLE', 0],
  ['BD', 'PSVPSCALE', 0],
  ['BD3', 'PINSBASE', null], ['BD3', 'PEXTMIN', null], ['BD3', 'PEXTMAX', null], ['RD2', 'PLIMMIN', null], ['RD2', 'PLIMMAX', { x: 420, y: 297 }],
  ['BD', 'PELEVATION', 0], ['BD3', 'PUCSORG', null], ['BD3', 'PUCSXDIR', { x: 1, y: 0, z: 0 }], ['BD3', 'PUCSYDIR', { x: 0, y: 1, z: 0 }],
  ['H5', 'h:PUCSNAME', 0], ['H5', 'h:PUCSORTHOREF', 0], ['BS', 'PUCSORTHOVIEW', 0], ['H5', 'h:PUCSBASE', 0],
  ['BD3', 'PUCSORGTOP', null], ['BD3', 'PUCSORGBOTTOM', null], ['BD3', 'PUCSORGLEFT', null],
  ['BD3', 'PUCSORGRIGHT', null], ['BD3', 'PUCSORGFRONT', null], ['BD3', 'PUCSORGBACK', null],
  ['BD3', 'INSBASE', null], ['BD3', 'EXTMIN', null], ['BD3', 'EXTMAX', null], ['RD2', 'LIMMIN', null], ['RD2', 'LIMMAX', { x: 420, y: 297 }],
  ['BD', 'ELEVATION', 0], ['BD3', 'UCSORG', null], ['BD3', 'UCSXDIR', { x: 1, y: 0, z: 0 }], ['BD3', 'UCSYDIR', { x: 0, y: 1, z: 0 }],
  ['H5', 'h:UCSNAME', 0], ['H5', 'h:UCSORTHOREF', 0], ['BS', 'UCSORTHOVIEW', 0], ['H5', 'h:UCSBASE', 0],
  ['BD3', 'UCSORGTOP', null], ['BD3', 'UCSORGBOTTOM', null], ['BD3', 'UCSORGLEFT', null],
  ['BD3', 'UCSORGRIGHT', null], ['BD3', 'UCSORGFRONT', null], ['BD3', 'UCSORGBACK', null],
  ['TV', 'DIMPOST', ''], ['TV', 'DIMAPOST', ''],
  ['BD', 'DIMSCALE', 1], ['BD', 'DIMASZ', 2.5], ['BD', 'DIMEXO', 0.625], ['BD', 'DIMDLI', 3.75], ['BD', 'DIMEXE', 1.25],
  ['BD', 'DIMRND', 0], ['BD', 'DIMDLE', 0], ['BD', 'DIMTP', 0], ['BD', 'DIMTM', 0],
  ['B', 'DIMTOL', 0], ['B', 'DIMLIM', 0], ['B', 'DIMTIH', 0], ['B', 'DIMTOH', 0], ['B', 'DIMSE1', 0], ['B', 'DIMSE2', 0],
  ['BS', 'DIMTAD', 1], ['BS', 'DIMZIN', 8], ['BS', 'DIMAZIN', 0],
  ['BD', 'DIMTXT', 2.5], ['BD', 'DIMCEN', 2.5], ['BD', 'DIMTSZ', 0], ['BD', 'DIMALTF', 0.03937007874], ['BD', 'DIMLFAC', 1],
  ['BD', 'DIMTVP', 0], ['BD', 'DIMTFAC', 1], ['BD', 'DIMGAP', 0.625], ['BD', 'DIMALTRND', 0],
  ['B', 'DIMALT', 0], ['BS', 'DIMALTD', 3], ['B', 'DIMTOFL', 1], ['B', 'DIMSAH', 0], ['B', 'DIMTIX', 0], ['B', 'DIMSOXD', 0],
  ['CMC', 'DIMCLRD', 0], ['CMC', 'DIMCLRE', 0], ['CMC', 'DIMCLRT', 0],
  ['BS', 'DIMADEC', 0], ['BS', 'DIMDEC', 2], ['BS', 'DIMTDEC', 2], ['BS', 'DIMALTU', 2], ['BS', 'DIMALTTD', 3],
  ['BS', 'DIMAUNIT', 0], ['BS', 'DIMFRAC', 0], ['BS', 'DIMLUNIT', 2], ['BS', 'DIMDSEP', 44], ['BS', 'DIMTMOVE', 0],
  ['BS', 'DIMJUST', 0], ['B', 'DIMSD1', 0], ['B', 'DIMSD2', 0], ['BS', 'DIMTOLJ', 0], ['BS', 'DIMTZIN', 8],
  ['BS', 'DIMALTZ', 0], ['BS', 'DIMALTTZ', 0], ['B', 'DIMUPT', 0], ['BS', 'DIMATFIT', 3],
  ['H5', 'h:DIMTXSTY', 0], ['H5', 'h:DIMLDRBLK', 0], ['H5', 'h:DIMBLK', 0], ['H5', 'h:DIMBLK1', 0], ['H5', 'h:DIMBLK2', 0],
  ['BS', 'DIMLWD', -2], ['BS', 'DIMLWE', -2],
  ['H3', 'h:BLOCK_CONTROL', 0], ['H3', 'h:LAYER_CONTROL', 0], ['H3', 'h:STYLE_CONTROL', 0], ['H3', 'h:LTYPE_CONTROL', 0],
  ['H3', 'h:VIEW_CONTROL', 0], ['H3', 'h:UCS_CONTROL', 0], ['H3', 'h:VPORT_CONTROL', 0], ['H3', 'h:APPID_CONTROL', 0],
  ['H3', 'h:DIMSTYLE_CONTROL', 0], ['H3', 'h:VX_CONTROL', 0],
  ['H5', 'h:DICT_GROUP', 0], ['H5', 'h:DICT_MLINESTYLE', 0], ['H3', 'h:DICT_NAMED', 0],
  ['BS', 'TSTACKALIGN', 1], ['BS', 'TSTACKSIZE', 70], ['TV', 'HYPERLINKBASE', ''], ['TV', 'STYLESHEET', ''],
  ['H5', 'h:DICT_LAYOUT', 0], ['H5', 'h:DICT_PLOTSETTINGS', 0], ['H5', 'h:DICT_PLOTSTYLENAME', 0],
  ['BL', '_FLAGS', 0x2A1D], ['BS', 'INSUNITS', 4], ['BS', 'CEPSNTYPE', 0],
  ['TV', 'FINGERPRINTGUID', ''], ['TV', 'VERSIONGUID', ''],
  ['H5', 'h:PAPER_SPACE', 0], ['H5', 'h:MODEL_SPACE', 0], ['H5', 'h:LTYPE_BYLAYER', 0], ['H5', 'h:LTYPE_BYBLOCK', 0], ['H5', 'h:LTYPE_CONTINUOUS', 0],
  ['BS', '_unk54', 4], ['BS', '_unk55', 0x251], ['BS', '_unk56', 0], ['BS', '_unk57', 0],
];

/** R2000 başlık değişkenlerini bit akışına yazar. vals: {AD: değer}, handles: {anahtar: tutamaç} */
export function writeHeaderVars(w, vals, handles) {
  for (const [t, name, def] of HEADER_R2000) {
    const v = vals[name] !== undefined ? vals[name] : def;
    switch (t) {
      case 'B': w.B(v); break;
      case 'BS': w.BS(v); break;
      case 'BL': w.BL(v); break;
      case 'BD': w.BD(v); break;
      case 'TV': w.TV(v); break;
      case 'CMC': w.CMC(v); break;
      case 'BD3': w.P3BD(v || { x: 0, y: 0, z: 0 }); break;
      case 'RD2': w.P2RD(v || { x: 0, y: 0 }); break;
      case 'HS': w.H(0, handles.HANDSEED || 0); break;
      case 'H5': case 'H3': w.H(t === 'H3' ? 3 : 5, handles[name.slice(2)] || 0); break;
      default: throw new Error('Bilinmeyen başlık türü ' + t);
    }
  }
}

/** Okuyucu (sınama/teşhis için): başlık bölümünü ad → değer nesnesine çözer */
export function readHeaderVars(r) {
  const out = {};
  for (const [t, name] of HEADER_R2000) {
    switch (t) {
      case 'B': out[name] = r.B(); break;
      case 'BS': out[name] = r.BS(); break;
      case 'BL': out[name] = r.BL(); break;
      case 'BD': out[name] = r.BD(); break;
      case 'TV': out[name] = r.TV(); break;
      case 'CMC': out[name] = r.CMC(); break;
      case 'BD3': out[name] = { x: r.BD(), y: r.BD(), z: r.BD() }; break;
      case 'RD2': out[name] = { x: r.RD(), y: r.RD() }; break;
      case 'HS': case 'H5': case 'H3': out[name] = r.H(); break;
      default: break;
    }
  }
  return out;
}
