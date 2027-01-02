// Salt okunur inceleme modu: saf mantık (DOM yok). Ayrıntı: docs/features/review-mode.md
// Arayüz src/ext/review.js'te; testler tests/review-mode.test.js.
//
// İçerik:
//   REVIEW_ALLOW / REVIEW_DENY      her komutun (iç araç / eylem adı) sınıfı. Sınıflanmamış komut testi kırar
//                                   (tests/review-mode.test.js bütün çekirdek + eklenti komutlarını, başlatma
//                                   sırasında kaydedilen sv_* değişken komutları dâhil, sayar).
//   classifyCommand(name)           'allow' | 'deny' | null (null: sınıflanmamış; çalışma anında RET sayılır)
//   isAllowedInReview(name)         yalnız 'allow' → true (varsayılan RET)
//   resolveForReview(raw, ctx)      yazılan komutu iç ada çevirir (kullanıcı takma adı → çekirdek → eklenti)
//   installCommitGuard(proto, o)    belge sınıfının commit / undo / redo yöntemlerini sarar: mod açıkken yerel
//                                   değişiklik belgeye HİÇ uygulanmaz (yığınlar, dirty, kancalar dâhil); önceden
//                                   uygulanmış yan değişiklik (hooks.undo) hemen geri alınır
//   snapshotLayers / restoreLayers  katman görünürlüğü (off / frozen) inceleme sırasında geçicidir: çıkışta eski
//                                   hâline döner; başka alanlara ve eklenen katmanlara dokunulmaz
//   keepDocClean(doc, isClean)      kilitli görüntüleyicide doc.dirty hiç true olmaz (otomatik kurtarma kaydı yazılmaz)
//   layerPanelDecision(o)           katman panelinde hangi denetim inceleme modunda çalışır (göz, geçerli katman,
//                                   arama, Tümünü aç, İzole et); gerisi engellenir
//   detectDevice(env)               'phone' | 'tablet' | 'desktop' (kaba işaretçi + kısa kenar)
//   shouldAutoStart(o)              dosya açılınca mod kendiliğinden başlasın mı (VCREVIEWAUTO)
//
// Tasarım ilkesi: inceleme modu iki katmanlıdır (arayüz kapıları için bkz. src/ext/review.js). (1) Komut süzgeci kullanıcıya erken ve açık bir ret iletisi verir;
// (2) belge düzeyindeki commit koruması asıl güvencedir: süzgeçten kaçan (araç çubuğu, jest, eklenti, LISP) her yerel
// değişiklik de reddedilir. Ortak çalışmada başka eşten gelen değişiklikler ({remote:true}) uygulanmaya devam eder:
// inceleyen kişi canlı çizimi izleyebilir.

/** Ü5.4: inceleme modunda açılabilen paletlerin komut adları (palet:<sekme>) */
export const REVIEW_PALETTES = Object.freeze([
  'props', 'layers', 'find', 'calc', 'lisp', 'x-modules', 'x-blocks', 'x-xref', 'x-quickcalc', 'x-sc2', 'x-loadflow', 'x-unbal', 'x-harmflow', 'x-motorstart',
  'x-motordyn', 'x-flicker', 'x-vfdload', 'x-arc', 'x-demand', 'x-gridconn', 'x-boqcost', 'x-progress', 'x-catalog', 'x-devices', 'x-refdes', 'x-count', 'x-oda',
  'x-blockify', 'x-compare', 'x-precheck', 'x-crosscheck', 'x-gecmis', 'x-messages', 'x-sahne', 'x-plugins', 'x-privacy', 'x-vmac',
].map((k) => 'palet:' + k));

/** İnceleme modunda izinli iç komut adları: yalnız görüntüleme, gezinme, ölçüm, sorgu, seçim ve uygulama ayarı. */
export const REVIEW_ALLOW = Object.freeze([
  // çekirdek: görünüm, gezinme, ölçüm, sorgu
  'mspace', 'pspace', 'gomodel', 'vpmax', 'vpmin', // pafta penceresine giriş (görünüm yazımı belge korumasıyla geri alınır), seçim
  'zoom', 'zoomext', 'pan', 'view3d', 'cshow', 'dist', 'area', 'areapick', 'idpoint', 'list', 'bcount', 'qselect', 'cancel',
  'listinfo', 'dblist', 'filter', // R6: listcmd.js, filtercmd.js (sorgu ve seçim)
  // durum / bilgi pencereleri (belgeyi değiştirmez, ağa veri göndermez)
  'membudget', 'fileplatform', 'recentfiles',
  // eklenti ağ günlüğü (yalnız bu cihazdaki kaydı gösterir / temizler; belgeyi değiştirmez, ağa veri göndermez)
  'pluginnetlog',
  // görünüm / 3B gezinme (eklenti)
  'navvcube', 'm3dVs', 'vpoint3d', 'hide3d', 'zoomin', 'zoomout', 'loupe', 'touchgest', 'touchpalette', 'touchui', 'touchaudit',
  // ölçüm ve sorgu (belgeye yazmaz)
  'measuregeom', 'massprop', 'uidlist', 'uidselect', 'dxfxdlist', 'gcstatus', 'acisReport', 'filereport', 'proxyinfo', 'crefGo',
  'checkoutwhohas',
  // karşılaştırma görünümü (kabul / bulut ekleme yasak)
  'compare', 'comparecl', 'compareclose', 'compareexport',
  // Ü8A: revizyon etki raporu ve ön kontrol (yalnız okur, rapor dosyası yazar; çizime ve proje verisine yazmaz)
  'revimpact', 'revimpactpdf', 'precheck', 'precheckpdf', 'crosscheck',
  // Ü8A: reaktif ceza PDF'i (projede kayıtlı fatura verisini yalnız okur, rapor dosyası yazar)
  'reactivepenaltypdf',
  // nesne yakalama (ölçümde gerekli; kullanıcı tercihi)
  'osnapdlg', 'osnapcmd', 'dsettingsdlg', // Ü1.7: DSETTINGS çizim yardımcısı ayarı (belgeyi değiştirmez)
  'isodraftcmd', 'isoplanecmd', 'selectcmd', // r6: izometrik imleç çerçevesi ve SELECT (belgeyi değiştirmez)
  'snapcmd', 'gridcmd', 'orthocmd', // Ü1.8: SNAP / GRID / ORTHO — imleç yardımcısı (geometriye dokunmaz)
  // Ü1.4: komut satırı ayarı, geçmiş penceresi, panoya kopyalama, yerel komut günlüğü (belgeyi değiştirmez, ağa göndermez)
  'inputsearchoptions', 'textscr', 'graphscr', 'copyhist', 'logfileon', 'logfileoff',
  // Ü2.9: yazı tipi eşleme / SHX yükleme — uygulama tercihi ve yerel yazı tipi deposu (belgeyi değiştirmez, ağa çıkmaz)
  'missingfonts', 'shxload',
  // uygulama (belge dışı)
  'vcversion', 'shortcuts', 'helpsearch', 'help', 'acadguide', 'privacy', 'language', 'perfworkerinfo', 'pwastatus', 'pwainstall', 'pwaupdate',
  'optionstab', 'cui', 'cuiexport', // Ü5.5: yalnız kullanıcı tercihi; içe aktarma (cuiimport) da belgeyi değiştirmez
  'cuiimport',
  'options', // Ü1.9: OPTIONS — kullanıcı tercihleri (sağ tık özelleştirme; belgeyi değiştirmez)
  // Ü1.3 cmdwrap.js: paneller, gezinme, hesap (belgeyi değiştirmez; panelde yapılan değişiklik commit korumasına takılır)
  'layer', 'properties', 'pancl', 'redraw', 'cal', 'quickcalc', 'fileopen',
  // çizim sekmeleri (Ü5.9): yalnız geçiş / çubuk
  'filetabshow', 'filetabhide', 'filetabnext', 'filetabprev', 'restoresession',
  'opencl', 'quit', // Ü2.5 filecmds.js: komut satırından açma ve çıkış (çizime yazmaz; kaydedilmemiş değişiklik sorulur)
  // Ü6 hesap-yetki: Hakkında (GPL bildirimi, kaynak bağlantısı) ve lisans durumu yalnız gösterir, ağa çıkmaz
  'about', 'licensestatus',
  // Ü6.6 görünüm çıktısı (src/ext/reviewprint.js): PDF / yazdır / bütün paftalar PDF — ayarsız, belgeye yazmaz
  'reviewpdf', 'reviewprint', 'reviewpublish',
  // Ü6.8 yasal metinler ve çerez paneli (yalnız bu cihazdaki kabul / tercih kaydına yazar; belgeye dokunmaz, ağa gönderim yok)
  'legal', 'cookies',
  // Ü7 imzalı güncelleme penceresi (belgeye dokunmaz; ağ yalnız rıza ile, çizim verisi gönderilmez)
  'appupdate',
  // Ü5.1 dock.js: palet düzeni, temiz ekran (yalnız arayüz; belgeyi değiştirmez)
  'cleanscreenon', 'cleanscreenoff', 'cleanscreen', 'commandline', 'commandlinehide', 'hidepalettes', 'showpalettes', 'propertiesclose',
  'layerclose', 'toolpalettesclose', 'adcclose', 'qcclose', 'blockspaletteclose', 'modules', 'dockreset', 'palettetransparency',
  // Ü5.2 workspace.js: çalışma alanı (yalnız arayüz düzeni; profil dosyası çizim verisi içermez)
  'workspace', 'wssave', 'wssavecl', 'wssettings', 'wsreset', 'wsexport', 'wsimport', 'sv_wscurrent', 'sv_wsautosave',
  // Ü5.4 menus.js: menü çubuğu, şerit ve palet açma (yalnız arayüz; palet içindeki düzenleme belge korumasıyla engellenir)
  'ribbon', 'ribbonclose', 'ribbonminimize', 'menubartoggle', 'keytips', 'toolbar', 'selall', 'dwginfo', ...REVIEW_PALETTES,
  // Ü3.5: panoya kopyalama (belgeyi değiştirmez); kesme ve yapıştırma yasak listesinde
  'copyclip', 'copybase',
  // Ü3.6: seçim komutları (yalnız seçim kümesi değişir)
  'selectsimilar', 'selectsimilarpick',
  // komut denetimi: yalnız ekran (geçici gizleme, kayıtlı görünüme gitme) ve bilgi
  'viewgo', 'timecmd', 'statuscmd', 'regenauto', 'ucsicon', 'fastsel', 'deselect', 'qcclose_alias',
  // kısa adlar: asıl komutu çalıştırır, izin orada denetlenir
  'alias_rectangle', 'alias_ddview', 'alias_ddinsert', 'alias_ddatte', 'alias_rtpan', 'alias_ddunits', 'alias_ddgrips', 'alias_ddselect',
  // bu birim (VCREVIEW değişken adı yazılarak da moddan çıkılabilsin: VCREVIEW → 0)
  'reviewmode', 'sv_vcreview',
  // Ü6.9 cloud.js: kasayı kilitle (anahtarları bellekten siler), depo adresi ayarı (uygulama ayarı; veri göndermez)
  'cloudLock', 'cloudConfig',
]);

/**
 * İnceleme modunda yasak iç komut adları. Ölçüt: belgeyi değiştirebilen (commit ya da extData / katman / sistem
 * değişkeni yazan), belge ayarı değiştiren, dış dosya bağlayan, hesap sonucunu çizime yazan ya da çizim verisini
 * ağa gönderebilen her komut. Kuşkulu durumda yasak (izin listesi bilinçli olarak dar tutuldu).
 */
export const REVIEW_DENY = Object.freeze([
  // yapay zekâ ayarları / elektrik araçları ve paylaşım: çizim verisini dışarı gönderebilir ya da öneri uygular
  'agentPrivacy', 'agentelec', 'sharefile',
  // agent.js (ajan paneli: sohbet çizim özetini sağlayıcıya gönderebilir, öneri uygular)
  'agentChat',
  // Ü8A ön kontrol ayarı: proje verisine (project.ext.precheck) yazar
  'precheckset',
  // çapraz kontrol: elle gösterilen alan proje verisine yazılır
  'crosscheckarea',
  // çizimden pano: okunan değerleri proje verisine alır
  'readpanels', 'readpanelsarea', 'palet:x-readpanels',
  // Ü8A: proje dosyası paketi çizimi DXF / .vcad olarak içerir (kayıt sayılır); reaktif ceza penceresi proje verisine yazar (project.ext.reactive)
  'projpack', 'sharecopy', 'reactivepenalty',
  // Ü5.4 menus.js: dosya çıktıları ve içe aktarma; ajan ve araç paletleri (yukarıdaki komutlarıyla aynı karar)
  'vcadout', 'vcadin', 'coordin', 'pngout', 'pngview', 'svgout', 'dxfr12out', 'qprint', 'voltagedrop', 'palet:x-agent', 'palet:x-palettes', 'palet:x-dc', 'palet:symbols',
  // çekirdek (editor.js)
  'line', 'pline', 'rect', 'circle', 'text', 'cloud', 'note', 'move', 'copy', 'rotate', 'erase', 'arc', 'scale',
  'mirror', 'offset', 'trim', 'extend', 'fillet', 'explode', 'dimlin', 'dimal', 'matchprop', 'array', 'hatch',
  'block', 'insert', 'plot', 'panel', 'boq', 'circuit', 'elreport', 'titleblock', 'image', 'light', 'draworder',
  'stretch', 'ellipse', 'arraypolar', 'delcon', 'dynblock', 'mview', 'vpscale', 'layoutnew', 'ucs', 'lengthen',
  'align', 'divide', 'measure', 'reverse', 'pedit', 'xline', 'ray', 'donut', 'laymrg', 'dimarc', 'dimord', 'spline',
  'polygon', 'chamfer', 'dimrad', 'dimdia', 'dimang', 'dimjogged', 'dimedit', 'dimtedit', 'dimspace', 'dimbreak', 'diminspect', 'dimjogline', 'dimcenter', 'tcase', 'txt2mtxt', 'justifytext', 'scaletext', 'textmask', 'textunmask', 'dimstyle', 'table', 'xattach', 'aliasedit', 'break', 'join',
  'overkill', 'purge', 'undo', 'redo',
  // çekirdek iç araçları
  'plotwin', 'imageplace', 'panelplace',
  // table.js (r5/tablo)
  'tableplace', 'tabledit', 'tablestyle', 'tableconvert', 'tableexport',
  // actrec.js
  'setvar', 'hpgaptol', 'surum', 'surumcl', 'gecmis', 'gunluk', 'gunlukcl', 'palettes', 'actrecord', 'actstop',
  'actbasepoint', 'actuserinput', 'actusermessage', 'actplay', 'actmanager', 'sysvarmonitor',
  // agent-providers.js
  'agentProviders',
  // agent-tools-cad.js
  'agenttools',
  // agtasarim.js
  'catalog', 'catimport', 'catexport', 'catassign', 'catinfo', 'catplace', 'catsync', 'catcheck', 'agtasarim',
  'aggorunum', 'agbelge',
  // annoscale.js
  'scaleListEdit', 'sv_annoautoscale', 'sv_annoallvisible', 'sv_vcannonew', 'sv_selectionannodisplay', 'cannoscale', 'annotative',
  'objectscale', 'annoupdate', 'annoreset',
  // annot.js
  'sv_dimassoc', 'sv_mleaderdxf', 'sv_notemleader', 'sv_cmleaderstyle', 'dimreassoc', 'dimdisassoc', 'dimassoclist',
  'mleader', 'devrebalon', 'mleaderedit', 'mleaderstyle',
  // Ü3.8 ölçü / MLEADER (dimstyle.js, mleadertools.js): stil tablosu, ölçü ve MLEADER değiştirir
  'dimstylemgr', 'dimstylecl', 'dimoverride', 'mleaderalign', 'mleadercollect', 'mleaderremove',
  // arcflash.js
  'arcflash', 'arclabel', 'arclabelpdf', 'arccsv',
  // arrays.js
  'arrayrect', 'arrayrectdlg', 'arraypath', 'arrayedit',
  // commands/ (Ü1.10)
  'point', 'sketch', 'breakline', 'tcircle', 'arctext', 'tcount', 'flatten', 'geomconstraint', 'dimconstraint', 'ptype', 'viewmgr', 'viewcl', 'copym', 'mocoro', 'extrim', 'multiple', 'dxfout', 'importcmd', 'addselected', 'fillcmd', 'qtextcmd',
  'isolateobjects', 'hideobjects', 'unisolateobjects', // geri alma adımı yazarlar
  // atex.js
  'atex_zone', 'atex_list', 'atex_mark', 'atex_est',
  // autocircuit.js
  'autocircuit', 'installaudit',
  // blockify.js
  'blockify', 'blockifyall', 'blockifyapply', 'blockifyclose',
  // boqcost.js
  'boqcost', 'pricelist', 'costmatch', 'costexport', 'costxlsx', 'costpdf', 'costword',
  // brepruntime.js
  'occtruntime',
  // budget.js
  'reportsManager', 'reportsBook', 'reportsXlsx', 'reportsLayout', 'reportsTableImport', 'specgen', 'priceimport',
  'pricesample',
  // busbar.js
  'busbarforce', 'busway', 'firerule',
  // bvhcommon.js
  'bvhtest',
  // cabcheck.js
  'cabinet', 'cabinetview', 'vwire', 'vwireList', 'cabcheck',
  // cabviews.js
  'cabviews', 'cab3d', 'cabnc',
  // checkout.js
  'checkoutdlg', 'checkoutrevert', 'checkoutdiff',
  // compare.js
  'comparecloud', 'compareaccept',
  // constraints2.js
  'autoconstrain', 'delconstraint', 'parameters',
  // count.js
  'count', 'countarea', 'countboundary', 'counttable', 'countupdate', 'countclose', 'countlist',
  // datagrid.js
  'formulaCalc', 'dataGrid', 'dataAttOut', 'dataAttIn',
  // dcsys.js
  'dcshortcircuit', 'dcshortcircuitcsv', 'batterysize',
  // demand.js
  'demand', 'demandcsv', 'demandprofile',
  // devices.js
  'crefDialog', 'crefUpdate', 'fnAssign', 'pinNum', 'deviceList',
  // dimension.js
  'dimdialog', 'dimcsv',
  // dwgout.js
  'dwgout',
  // dwginplace.js (Ü2.6: özgün DWG sürümüyle yerinde kayıt — dosya yazar)
  'dwgsaveback',
  // dxfcompat.js
  'dxfcompat',
  // dxfpass.js
  'dxfpass',
  // earthgrid.js
  'earthgrid',
  // earthlp.js
  'lps_hub', 'lps_rod', 'lps_plan', 'lps_secrod', 'lps_section', 'lps_mesh', 'lps_down', 'lps_sep', 'lps_boq',
  'earthmethod', 'lprisk',
  // emergency.js
  'rulecheck', 'messages', 'ruleslive', 'rulepacks', 'ruleload', 'messagescsv', 'ruleignorereset', 'em_route',
  'em_antipanic', 'em_highrisk', 'em_point', 'em_signs', 'em_check', 'em_untag', 'em_type', 'em_rules',
  // eplanrules.js
  'updatefield', 'fieldtotext', 'fielddisplay', 'fieldeval', 'regen', 'dwgprops', 'field', 'eplanDevSelect',
  'eplanDevSelectCl', 'eplanErcMatrix', 'eplanRevision', 'eplanRevReport',
  // export3d.js
  'export3d', 'export3dcmd', 'stlout', 'objout',
  // faultsim.js
  'faultsim', 'faultscan', 'faultscancsv', 'faultclear',
  // editcmds.js (Ü3.4)
  'breakatpoint', 'blend', 'burst', 'splinedit',
  // geomtools.js
  'boundary', 'wipeout', 'matchpropset',
  // gldf.js
  'gldfImport', 'l3dAttach', 'gldfInfo',
  // gridconn.js
  'loadflow', 'loadflowcsv', 'gridconn', 'gridconncsv', 'gridconnregs',
  // gripsqp.js
  'group', 'ungroup', 'groupmgr', 'pickstyle', 'qprops',
  // harmflow.js
  'harmflow', 'harmflowcsv',
  // harmonics.js
  'harmonics',
  // hatch2.js
  'sv_hpname', 'sv_hpscale', 'sv_hpang', 'sv_hpassoc', 'sv_hpdouble', 'sv_hpspace', 'sv_hpislanddetection',
  'sv_hpseparate', 'sv_gfname', 'sv_gfang', 'sv_gfshift', 'sv_gfclrstate', 'sv_gfclr1', 'sv_gfclr2', 'sv_gfclrlum',
  'gradient', 'hatchedit', 'hatchpath', 'patload', 'patsave',
  // hatch3.js (Ü4.7: palet HPNAME yazar; çizim sırası belgeyi değiştirir)
  'sv_hpdraworder', 'sv_hpquickpreview', 'sv_hpinherit', 'hppalette', 'draworder2', 'texttofront', 'hatchtoback', 'hatchpaper',
  // hatch4.js (r6)
  'sv_hporigin', 'hatchgenboundary', 'hatchsetorigin', 'hatchsetboundary',
  // hygiene.js
  'checkstandards', 'standards', 'standardsviolation', 'laytrans', 'overkillcl', 'hygiene', 'hygienecl',
  // ifc.js
  'ifcImport', 'ifcStorey', 'ifcManager', 'ifcRelink', 'ifcRemove', 'ifcSample',
  // ifcout.js
  'ifcExport', 'ifcIds',
  // impact.js
  'impact', 'breakeropen', 'breakerclose', 'impactlist', 'impactclear', 'netcheck',
  // layerstates.js
  'layerstate', 'layerstatecl', 'layerfilter', 'lspreset:kuvvetli', 'lspreset:zayif', 'lspreset:aydinlatma',
  'lspreset:altlik', 'lspreset:normal',
  // lightauto.js
  'la_layout', 'la_emerg', 'la_doc', 'la_testlog',
  // lightcalc.js
  'calcsurf', 'taskarea', 'calcsurfrun', 'lightrules',
  // lightenergy.js
  'lscene', 'lscenegroup', 'lscenerecalc', 'dalicheck', 'lightenergy', 'lumpowerwrite', 'inrushcheck', 'lpdlist',
  // lightreport.js
  'lightreport',
  // lightviz.js
  'falsecolor', 'isolux', 'lvk', 'photosolid',
  // losses.js
  'lossreport', 'trafosize', 'gensize', 'trafotoc',
  // macros.js
  'vmacsave', 'vmacinsert', 'vmaclib',
  // maint.js
  'maintfactor',
  // materials.js
  'renderscene', 'rendercam', 'rendermaterials',
  // model3d.js
  'm3dElev', 'm3dExtrude', 'm3dFace',
  // motordyn.js
  'motorstart', 'motorstartcsv', 'motordyn', 'motordyncsv', 'flicker', 'flickercsv',
  // mvprot.js
  'mvprot',
  // netmodel.js
  'netopmodes', 'netmodel', 'netearthcheck',
  // netsolver.js
  'netexport', 'netsolver',
  // offset2d.js
  'offsetgaptype',
  // outdoor.js
  'outdoorarea', 'obtrusive', 'outdoorrules',
  // pdfimport2.js
  'pdfimport2',
  // perfworker.js
  'geomworker',
  // photometry.js
  'photometry', 'lumtype',
  // plc.js
  'plcPages', 'plcPageLock', 'plcReconcile', 'plcAlarm', 'plcMimic', 'plcMain', 'plcList', 'plcAssign', 'plcAddr',
  'plcdraw', 'plcExport', 'ioCount',
  // pluginhost.js
  'pluginmgr', 'pluginload', 'secureload', 'trustedpaths', 'trustedkeys', 'lisptrust',
  // progress.js
  'progress', 'progresscontract', 'progressperiod', 'progressmeasure', 'progressxlsx', 'progresspdf', 'progressword', 'progresscsv',
  'qtydiff',
  // pvcomm.js
  'pvstring', 'pvimport', 'pvelec', 'pvsld', 'pvtrreport', 'pvearth', 'pvcomm',
  // pvlayout.js
  'pvlayout', 'pvpitch', 'pvsun',
  // pvterrain.js
  'pvterrain', 'pvterrainin', 'pvterrainlen',
  // geomap.js, siteplan.js
  'geomap', 'siteplan',
  // pvweather.js
  'pvweather', 'pvhorizon',
  // pvyield.js
  'pvyield', 'pvselfuse',
  // radiosity.js
  'radiosity',
  // refdes.js
  'refdesTree', 'refdesSheet', 'refdesNumber', 'refdesTag', 'refdesCheck',
  // region.js
  'region', 'regunion', 'regsubtract', 'regintersect',
  // room.js
  'room', 'roomopening', 'roomobstacle', 'roomsurf', 'roomuf',
  // savesafe.js
  'drawingrecovery', 'drawingrecoveryhide', 'recover',
  // sc2.js
  'sc2dialog', 'sc2csv',
  // schemgen.js
  'schemgen', 'schemlock', 'semaguncelle',
  // schemnet.js
  'schemPotential', 'schemTerminals', 'schemCable', 'schemWireNum', 'schemWireProp', 'schemCheck',
  // section3d.js
  'sectionPlane', 'section2d', 'flatshot',
  // smartdim.js
  'smartdim', 'dimbaseline', 'dimcontinue', 'qdim', 'dimdli',
  // solid3d.js
  'solidExtrude', 'solidRevolve', 'solidUnion', 'solidSubtract', 'solidIntersect', 'solidBrepInfo',
  // solid3dcmds.js
  'solidBox', 'solidWedge', 'solidCylinder', 'solidCone', 'solidSphere', 'solidTorus', 'solidPyramid', 'solidSlice', 'solidLoft', 'solidInterfere',
  'move3d', 'rotate3d', 'scale3d', 'align3d', 'mirror3d', 'poly3d',
  // solid3dmore.js
  'polysolid', 'array3d',
  // solidface.js
  'solidPresspull', 'convToSolid',
  // sweeptray.js
  'sweep3d', 'trayDefine', 'tray3d', 'trayFill',
  // tccview.js
  'tccview',
  // textltype.js, linetypes.js
  'textstyle', 'ltypeinfo', 'psltscale', 'ltypecl',
  // propcmds.js, laytools2.js (R6): nesne özellikleri, geçerli özellikler, katman ayarı geçmişi
  'color', 'colorcl', 'lweight', 'lweightcl', 'chprop', 'change', 'setbylayer', 'layerp', 'copytolayer', 'layvpi',
  // thermal.js
  'panelheat',
  // thermeq.js
  'ogkablo', 'trafoyaslanma',
  // ugr.js
  'ugrpoint', 'ugrtable',
  // unbal.js
  'unbalflow', 'unbalflowcsv',
  // undo.js
  'undoprompt', 'undomem',
  // vcad2.js
  'dxfuid',
  // vfdload.js
  'vfdload', 'vfdloadcsv',
  // cmdwrap.js (Ü1.3): katman komut satırı, birimler, dosya yazma/kapatma, blok merkezi (ekleme), UNDEFINE/REDEFINE/REINIT
  'saveascl', 'saveall', 'export', // Ü2.5 filecmds.js: dosya yazar
  'layercl', 'units', 'unitscl', 'filenew', 'qnew', 'templates', 'savetemplate', 'sampleproject', 'qsave', 'saveas', 'fileclose', 'closeall', 'closeallother', 'adcenter', 'undefine', 'redefine', 'reinit',
  // Ü4.6 publish.js: yayın listesini projeye yazar, dosya kaydeder (plot ile aynı sınıf)
  'publish',
  // welcome.js: örnek yeni çizim olarak açılır; tur çizim yaptırır
  'sample', 'tour',
  // Ü6 hesap-yetki (src/ext/license.js): hesap sunucusuna ağ isteği gönderir (giriş, ekip daveti) ya da ayar yazar
  'account', 'teamadmin', 'teamjoin', 'accountdev',
  // clipboard.js (Ü3.5): kesme ve yapıştırma
  'cutclip', 'pasteclip', 'pasteblock', 'pasteorig',
  // laytools.js (Ü3.6): katman tablosu ve nesne katmanı değişir
  'laymcur', 'layiso', 'layuniso', 'layoff', 'layfrz', 'laylck', 'layulk', 'layon', 'laythw', 'laymch', 'laycur', 'laydel', 'layisopick', 'laycurpick',
  'laywalk', 'laywalkpick',
  // paper.js, layouts.js (r6-pafta): pencere ve pafta düzenleme
  'layout', 'vports', 'vpclip', 'vprotate', 'vpmaxpick', 'mvsetup', 'chspace',
  // vplayer.js (Ü2.10a): pencereye özgü katman ayarları
  'vplayer',
  // xref.js
  // Ü5.3: Bloklar paleti (yerleştirme), araç paletinden tarama
  'blockspalette', 'palhatch',
  'xrefpalette', 'xrefreload', 'xrefunload', 'xrefdetach', 'xrefbind', 'xrefcmd', 'xclip', 'xbind', 'xbindcl', 'xrename', 'xopen', 'refedit', 'refclose', // + xrefdlg.js
  'imageclip', 'imageadjust', 'imageattachref', 'imagerefplace', 'imagelist', // Ü2.4: images.js
  'pdfattach', 'pdfplace', 'pdfadjust', 'pdflayers', 'pdfunderimport', 'underscale', 'imagevector', // r6: pdfattach.js, imagevector.js
  // plotstyles.js (Ü4.4: çizimin etkin çizim stili tablosu ve katman stilleri belge ayarıdır)
  'plotStylesManager',
  // eklenti eylem/araçları (takma adsız)
  'eplanSchemRules', 'overkilldlg', 'undoopts', 'palblock', 'arclabelplace', 'blockifybase', 'cabinetplace',
  'vwireplace', 'cabviewsplace', 'countpick', 'earthgridpick', 'lps_rodplace', 'lps_secrodplace', 'lps_downpick',
  'fieldpick', 'fieldplace', 'faultsimpick', 'harmonicsplace', 'impactpick', 'calcsurf_pick', 'lscene_area',
  'lvk_place', 'vmacplace', 'mvprotplace', 'obtrusive_pick', 'photometry_area', 'pvsldplace', 'pvlayout_target',
  'room_pick', 'tccplace', 'ugrpoint_pick', 'xrefplace',
  // plot.js (Ü4 u4-plot): çekirdek 'plot' ile aynı sınıf (yazdırma / dosya çıktısı; PAGESETUP belgeye yazar)
  '-plot', 'pagesetup', 'plotpreview', 'plotwinpick', 'limits',
  // u3-7-yazi (textedit.js): yazı ekleme / düzenleme; BUL penceresi DEĞİŞTİR de içerir
  // hatchcli.js, mtextcli.js, klasikcli.js (komut satırı sürümleri)
  'hatchcl', 'mtextcl', 'arraycl', 'solid2d', 'mredo', 'oops',
  'dtext', 'mtextnew', 'textedit', 'attedit', 'findreplace', 'spell',
  // Ü3.9 bloklar (src/ext/blocks.js): tanım / ekleme / öznitelik / blok düzenleyici / temizleme / onarım belgeyi değiştirir;
  // WBLOCK dış dosya yazar
  'blockdlg', 'insertdlg', 'attdef', 'attdefcl', 'eattedit', 'battman', 'attsync', 'bedit', 'bsave', 'bclose', 'wblock', 'purgedlg', 'audit', 'blockprops',
  // r6-blok (src/ext/blockcmds.js); 'bcount' yalnız sayar, izinlidir
  '-insert', 'minsert', '-block', 'base', 'attdisp', '-purge', 'rename', '-rename',
  // src/ext/blockedit.js
  'insertfile', 'blockreplace', 'xplode', 'ncopy', '-attedit', 'gatte', '-wblock', 'refeditblk', 'refset',
  // Ü6.9 cloud.js (bulut depo: buluta veri gönderir, belgeyi değiştirir / başka çizim açar)
  'cloudPanel', 'cloudSave', 'cloudSaveAs', 'cloudSync', 'cloudVersions', 'cloudShare', 'cloudOpenLink', 'cloudPassphrase', 'cloudErase', 'cloudToken',
]);

/**
 * Ön ekle sınıflanan aileler: kısıtlamalar (gc:*) ve sembol yerleştirme (symbol:*) belgeyi değiştirir. sv_*: komut
 * satırına yazılan sistem değişkeni adları (src/ext/actrec.js registerSysvarCommand başlatmada her değişken için
 * kaydeder). Çoğu belge değişkeni yazar (CLAYER, LTSCALE, INSUNITS…): aile toptan yasak; tek istisna izin
 * listesindeki sv_vcreview. İzin listesi ön ekten önce denetlenir.
 */
export const REVIEW_DENY_PREFIXES = Object.freeze(['gc:', 'symbol:', 'sv_']);

const ALLOW_SET = new Set(REVIEW_ALLOW);
const DENY_SET = new Set(REVIEW_DENY);

/** @returns {'allow'|'deny'|null} */
export function classifyCommand(name) {
  const n = String(name ?? '').trim();
  if (!n) return null;
  if (ALLOW_SET.has(n)) return 'allow';
  if (DENY_SET.has(n)) return 'deny';
  if (REVIEW_DENY_PREFIXES.some((p) => n.startsWith(p))) return 'deny';
  return null;
}

/** Varsayılan RET: yalnız açıkça izinli olan çalışır (sınıflanmamış eklenti / LISP komutu dâhil yasak). */
export function isAllowedInReview(name) { return classifyCommand(name) === 'allow'; }

/** İzin ve ret listelerinin kesişimi (boş olmalı; test denetler). */
export function overlap() { return REVIEW_ALLOW.filter((n) => DENY_SET.has(n)); }

/**
 * Yazılan komutu iç ada çevirir. Editor.run ile aynı sıra: kullanıcı takma adı (ALIASEDIT) → resolve (çekirdek
 * COMMANDS, eklenti takma adları, iç ad). resolve verilmezse yalnız tablolara bakılır.
 * @param {string} raw
 * @param {{aliases?: Record<string,string>, resolve?: (raw: string, up: string) => string,
 *          core?: Record<string,string>, ext?: Record<string,string>}} [ctx]
 */
export function resolveForReview(raw, { aliases = {}, resolve = null, core = {}, ext = {} } = {}) {
  let s = String(raw ?? '').trim();
  let up = s.toUpperCase();
  const al = aliases?.[up];
  if (al) { s = String(al); up = s.toUpperCase(); }
  if (typeof resolve === 'function') return resolve(s, up);
  return core[up] || ext[up] || s;
}

/**
 * Komut çalıştırma kararı.
 * @returns {{ok: boolean, name: string, cls: 'allow'|'deny'|null}}
 */
export function decideRun(name, active) {
  const cls = classifyCommand(name);
  if (!active) return { ok: true, name, cls };
  return { ok: cls === 'allow', name, cls };
}

const GUARD = Symbol.for('voltcad.review.commitGuard');

/**
 * Belge sınıfının (CadDocument.prototype) değiştiren yöntemlerini sarar. isActive() true iken:
 *  - commit(label, changes, hooks, opts): opts.remote değilse hiçbir şey yapmaz (UID damgası, uygulama, kısıt çözümü,
 *    eklenti işlem kancaları, geri alma yığını, dirty, commit kancaları ve 'change' olayı ÇALIŞMAZ) → undefined.
 *    Ek olarak hooks.undo bir işlevse HEMEN çağrılır: yaygın kalıpta çağıran değişikliği commit'ten ÖNCE kendisi
 *    uygular ve commit'i yalnız geri alma adımı için yapar (ör. main.js vpChange, groups.js commitGroups,
 *    layerstates.js commitEdits, textltype.js: commit(label, [], {undo, redo})). Belgenin undo() yöntemi de
 *    changes'i geri sardıktan sonra hooks.undo'yu çağırır; changes burada hiç uygulanmadığı için yalnız
 *    hooks.undo çalışır ve önceden uygulanan yan değişiklik geri alınır.
 *  - undo() / redo(): hiçbir şey yapmaz → null (çağıran "geri alınacak işlem yok" gibi davranır).
 * addEntities / deleteIds gibi yardımcılar commit üzerinden geçtiği için onlar da korunur.
 * İkinci kurulum öncekini değiştirir (çift sarma yok). Dönen işlev özgün yöntemleri geri koyar.
 * @param {object} proto
 * @param {{isActive: () => boolean, onBlocked?: (info: {method: string, label?: string}) => void}} o
 */
export function installCommitGuard(proto, { isActive, onBlocked = () => {} } = {}) {
  if (!proto || typeof isActive !== 'function') throw new Error('installCommitGuard: proto ve isActive gerekli');
  if (proto[GUARD]) proto[GUARD].uninstall();
  const orig = { commit: proto.commit, undo: proto.undo, redo: proto.redo };
  const blocked = (info) => { try { onBlocked(info); } catch { /* yok say */ } };
  const guard = {
    commit(label, changes, hooks = null, opts = null) {
      if (!opts?.remote && isActive()) {
        let reverted = false;
        if (typeof hooks?.undo === 'function') {
          try { hooks.undo(); reverted = true; } catch (err) { console.warn('İnceleme modu: geri alma kancası', err); }
        }
        blocked({ method: 'commit', label, reverted });
        return undefined;
      }
      return orig.commit.call(this, label, changes, hooks, opts);
    },
    undo() {
      if (isActive()) { blocked({ method: 'undo' }); return null; }
      return orig.undo.call(this);
    },
    redo() {
      if (isActive()) { blocked({ method: 'redo' }); return null; }
      return orig.redo.call(this);
    },
  };
  for (const k of Object.keys(guard)) if (typeof orig[k] === 'function') proto[k] = guard[k];
  const rec = {
    uninstall() {
      for (const k of Object.keys(orig)) if (proto[k] === guard[k]) proto[k] = orig[k];
      if (proto[GUARD] === rec) delete proto[GUARD];
    },
  };
  Object.defineProperty(proto, GUARD, { value: rec, configurable: true, enumerable: false, writable: true });
  return () => rec.uninstall();
}

/**
 * Belgeyi "temiz" tutar: isClean() true iken doc.dirty her zaman false okunur ve true yazılamaz. Kilitli modda (ücretsiz
 * web görüntüleyici) kaydetme yoktur; commit'ten geçmeden doc.dirty = true yazan arayüz yolları (durum çubuğu GÖR / OTO…)
 * main.js otomatik kurtarma kaydını (IndexedDB 'recovery'), "kaydedilmemiş değişiklik" sorusunu ve beforeunload
 * uyarısını tetiklemesin. Belge başına bir kez kurulur; isClean() false olunca olağan davranış geri gelir.
 * @returns {boolean} yeni kurulduysa true
 */
export function keepDocClean(doc, isClean) {
  if (!doc || typeof isClean !== 'function') return false;
  const d = Object.getOwnPropertyDescriptor(doc, 'dirty');
  if (d?.get?.__reviewClean || (d && !d.configurable)) return false;
  let v = !!doc.dirty;
  const get = () => { if (isClean()) v = false; return v; };
  get.__reviewClean = true;
  Object.defineProperty(doc, 'dirty', { configurable: true, enumerable: true, get, set: (x) => { v = isClean() ? false : x; } });
  return true;
}

/** Koruma kurulu mu (tanılama). */
export function hasCommitGuard(proto) { return !!proto?.[GUARD]; }

/** İnceleme modunda kullanıcının değiştirebildiği (ve çıkışta geri yüklenen) katman alanları. */
export const REVIEW_LAYER_FIELDS = Object.freeze(['off', 'frozen']);

/**
 * Katman görünürlüğünün anlık görüntüsü. layers: Map<ad, {name, color, off, frozen, locked, …}>.
 * Yalnız fields (varsayılan off / frozen) kopyalanır; alan hiç yoksa "yok" olarak kaydedilir.
 * @returns {Array<[string, Record<string, any>]>}
 */
export function snapshotLayers(layers, fields = REVIEW_LAYER_FIELDS) {
  const out = [];
  if (!layers || typeof layers.entries !== 'function') return out;
  for (const [key, L] of layers.entries()) {
    if (!L || typeof L !== 'object') continue;
    const rec = {};
    for (const f of fields) rec[f] = Object.prototype.hasOwnProperty.call(L, f) ? cloneValue(L[f]) : ABSENT;
    out.push([key, rec]);
  }
  return out;
}
const ABSENT = Symbol('absent');

/**
 * Anlık görüntüdeki alanları geri yükler. Yalnız anlık görüntüde OLAN ve hâlâ var olan katmanlara, yalnız kayıtlı
 * alanlara dokunulur: inceleme sırasında eklenen katmanlar (ör. ortak çalışmada başka eşin yeni katmandaki nesnesi,
 * document.js _ensureLayer) silinmez; renk, çizgi tipi, ad gibi alanlar (ör. eşten gelen katman tablosu değişikliği)
 * geri alınmaz. Katman nesnelerinin kimliği ve tablo sırası değişmez. Dönen: değişen katman sayısı.
 */
export function restoreLayers(layers, snap) {
  if (!layers || !Array.isArray(snap) || typeof layers.get !== 'function') return 0;
  let changed = 0;
  for (const [key, saved] of snap) {
    const live = layers.get(key);
    if (!live || typeof live !== 'object' || !saved) continue;
    let diff = false;
    for (const f of Object.keys(saved)) {
      const v = saved[f];
      if (v === ABSENT) { if (Object.prototype.hasOwnProperty.call(live, f)) { delete live[f]; diff = true; } continue; }
      if (!sameValue(live[f], v)) { live[f] = cloneValue(v); diff = true; }
    }
    if (diff) changed++;
  }
  return changed;
}

/**
 * Katman panelindeki bir olayın inceleme modunda çalışıp çalışmayacağı (DOM'suz karar; rolü src/ext/review.js
 * seçicilerle bulur). İzinli: göz düğmesi (görünürlük; katman kapalı / donuk), ada tek tık (geçerli katman), katman
 * arama kutusu, "Tümünü aç", "İzole et" (yalnız görünürlük) ve etkileşimsiz alan. Engellenen: kilit, renk, çift
 * tıkla katman ayarları (ad, renk, çizgi tipi, kalınlık, saydamlık), "+ Yeni", eklenti panelleri (katman durumu
 * uygula, filtre yöneticisi…) ve sınıflanmamış her denetim.
 * Rol satırdaki / düğmedeki data-lprole özniteliğinden okunur (src/ext/layerpalette.js); 'select': satır seçimi ve
 * geçerli katman yapma (çift tık), sıralama, süzgeç seçimi.
 * @param {{role: 'select'|'eye'|'name'|'search'|'showAll'|'isolate'|'none'|'other', type: string}} o
 * @returns {boolean}
 */
export function layerPanelDecision({ role = 'other', type = 'click' } = {}) {
  if (role === 'none') return true;
  if (role === 'search' || role === 'select') return true;
  if (role === 'eye' || role === 'showAll' || role === 'isolate') return type !== 'dblclick';
  if (role === 'name') return type !== 'dblclick';
  return false;
}

function cloneValue(v) {
  if (v == null || typeof v !== 'object') return v;
  try { return structuredClone(v); } catch { return JSON.parse(JSON.stringify(v)); }
}
function sameValue(a, b) {
  try { return JSON.stringify(a) === JSON.stringify(b); } catch { return false; }
}

/**
 * Telefon / tablet / masaüstü. Telefon: birincil işaretçi kaba (dokunmatik) ve kısa kenar ≤ 560 CSS px.
 * 560 px dokunmatik kabuğun telefon eşiğidir (src/touch/sheet.js layoutMode); burada genişlik yerine KISA kenar
 * kullanılır ki yatay tutulan telefon (ör. 844 × 390) da telefon sayılsın. Kaba işaretçi yoksa (fare) masaüstü:
 * dar tarayıcı penceresi telefon sayılmaz.
 * maxTouchPoints tek başına yetmez: dokunmatik ekranlı dizüstü bilgisayar çoğunlukla fareyle kullanılır.
 * @param {{width?: number, height?: number, coarse?: boolean}} env
 */
export function detectDevice({ width, height, coarse = false } = {}) {
  const w = Number.isFinite(+width) && +width > 0 ? +width : 1280;
  const h = Number.isFinite(+height) && +height > 0 ? +height : 800;
  if (!coarse) return 'desktop';
  return Math.min(w, h) <= PHONE_SHORT_SIDE_PX ? 'phone' : 'tablet';
}
export const PHONE_SHORT_SIDE_PX = 560;

/**
 * Dosya açılınca mod kendiliğinden başlasın mı.
 * policy (VCREVIEWAUTO): 0 hiçbir zaman, 1 yalnız telefonda (varsayılan), 2 her açılan dosyada.
 * Boş yeni çizim (nesne yok) "dosya açma" sayılmaz. Mod zaten açıksa yeniden başlatılmaz.
 */
export function shouldAutoStart({ policy = 1, device = 'desktop', entityCount = 0, active = false } = {}) {
  if (active) return false;
  if (!(Number(entityCount) > 0)) return false;
  const p = Number(policy);
  if (p === 2) return true;
  if (p === 1) return device === 'phone';
  return false;
}

/** Ret iletisini seyreltir: aynı anahtar ms içinde bir kez (dokunmatik jestlerde ileti yağmurunu önler). */
export function createThrottle(ms = 1500, now = () => Date.now()) {
  const last = new Map();
  return (key = '') => {
    const t = now();
    const p = last.get(key);
    if (p != null && t - p < ms) return false;
    last.set(key, t);
    return true;
  };
}
