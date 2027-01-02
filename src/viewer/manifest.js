// Ü6.6 ücretsiz web görüntüleyici: hangi eklenti modülleri pakete GİRMEZ (saf mantık, DOM yok).
// Ayrıntı: docs/features/web-goruntuleyici.md. Testler: tests/web-viewer.test.js. Derleme: vite.config.viewer.js.
//
// Görüntüleyici aynı uygulama kabuğunu (src/main.js) kullanır, ancak src/main.js eklentileri
// import.meta.glob('./ext/*.js', { eager: true }) ile yükler. Görüntüleyici derlemesi bu satırı derleme anında,
// dosyayı değiştirmeden, aşağıdaki modülleri dışlayan olumsuz desenli bir glob'a çevirir (rewriteExtGlob).
//
// Dışlama ölçütü (test her biri için ayrı ayrı denetler):
//   1. modülün kaydettiği HER komut / eylem / araç inceleme modunda yasaktır (src/review/mode.js 'deny'); izinli
//      (görüntüleme / ölçüm) komut kaydeden modül dışlanamaz. Tek istisna VIEWER_DROPPED_ALLOWED: tam düzenleyicinin
//      inceleme modunda zararsız olduğu için izinli, ama ücretsiz görüntüleyicinin konusu olmayan komutlar (hesap,
//      lisans, bulut, güncelleme, hesap raporları). Görüntüleyicide bu adlar tanınmaz ve komut süzgecince reddedilir;
//   2. modül yalnız "düşürülebilir" kancalar kaydeder (DROPPABLE_HOOKS: hesap / rapor / dışa aktarma / DXF yazma /
//      işlem kancaları). Çizimin AÇILMASINI ya da GÖRÜNTÜLENMESİNİ etkileyen kanca (yükleme, varlık çizimi,
//      patlatma, tarama kurucu, 3B ekleri, dosya içe aktarıcı, katman paneli…) kaydeden modül pakette kalır (gerekçeli
//      istisna: EXCLUDED_SAFE_HOOKS, yalnız kendi kayıt / bulut durumunu tutan yükleme kancaları): o modüldeki
//      düzenleme komutları çalışma anında kilitli inceleme modu ve belge korumasıyla engellenir;
//   3. pakette kalan hiçbir modül dışlanan modülü (statik ya da dinamik) içe aktarmaz; derleme sonunda paket
//      içeriği yeniden denetlenir (bundleViolations) ve ihlal derlemeyi durdurur.
// Çekirdek düzenleyici (src/editor.js) uygulama kabuğunun parçası olduğu için pakette kalır; çizim komutları
// çalışma anında reddedilir (kilitli inceleme modu: komut süzgeci + belge koruması).

import { REVIEW_PALETTES } from '../review/mode.js';

/** Görüntüleyici paketine girmeyen eklenti modülleri (src/ext/ altındaki dosya adları, alfabetik). */
export const VIEWER_EXCLUDED_EXT = Object.freeze([
  // yapay zekâ ajanı ve araçları (çizim verisini sağlayıcıya gönderebilir; görüntüleyicide CSP de engeller)
  'agent-help.js', 'agent-providers.js', 'agent-settings.js', 'agent-tools-cad.js', 'agent-tools-elec.js', 'agent.js',
  // hesap, lisans, bulut deposu, uygulama güncellemesi ve bunların veri çıkışı / sözleşme pencereleri: görüntüleyici ağa
  // çıkmaz; gizlilik ve Hakkında pencereleri kendisinindir (src/viewer/dialogs.js; komut adları src/viewer/app.js)
  'appupdate.js', 'cloud.js', 'legal.js', 'license.js', 'privacy.js',
  // elektrik / aydınlatma / güneş hesapları ve raporları (sonucu çizime yazar ya da hesap sekmesi ekler)
  'arcflash.js', 'autocircuit.js', 'boqcost.js', 'budget.js', 'busbar.js', 'cabcheck.js', 'datagrid.js', 'dcsys.js',
  'demand.js', 'earthgrid.js', 'earthlp.js', 'faultsim.js', 'gridconn.js', 'harmflow.js', 'harmonics.js', 'impact.js',
  'lightenergy.js', 'lightning.js', 'lightreport.js', 'loadflow.js', 'losses.js', 'maint.js', 'motordyn.js',
  'motorstart.js', 'mvprot.js', 'outdoor.js', 'progress.js', 'pvcomm.js', 'pvelec.js', 'pvyield.js', 'reactivepenalty.js',
  'tccview.js', 'thermal.js', 'thermeq.js', 'ugr.js', 'unbal.js', 'vfdload.js',
  // proje denetimi ve proje dosyası paketi (hesap / rapor çıktısı)
  'precheck.js', 'crosscheckui.js', 'readpanels.js', 'projpack.js', 'revimpact.js', 'panelpick.js',
  // kural denetimi (KURALDENETIM, MESAJLAR; pano ve ısı hesabını da çeker) ve hesap kuralı paketleri
  'findings.js', 'rules.js',
  // çizim / düzenleme araçları
  'geomap.js', 'siteplan.js',
  'arrays.js', 'hatch3.js', 'hatch4.js', 'hygiene.js', 'linetypes.js', 'mleadertools.js', 'dimtools.js', 'texttools.js', 'offset2d.js', 'propcmds.js', 'smartdim.js', 'textedit.js', 'textltype.js',
  'trimmodes.js', 'undo.js',
  // komut satırı sürümleri (-ATTDEF, -HATCH, -MTEXT, -ARRAY, SOLID): yalnız düzenleme
  'attdefcli.js', 'hatchcli.js', 'klasikcli.js', 'mtextcli.js',
  // 3B katı oluşturma / düzenleme komutları (katıların görünümü solid3d.js'tedir, pakette) ve resimden çizgi çıkarma
  'solid3dcmds.js', 'solid3dmore.js', 'solidface.js', 'imagevector.js',
  // Tasarım Merkezi (başka çizimden içerik alma) ve araç paletinden tarama (Ü5.3)
  'designcenter.js', 'palhatch.js',
  // menü çubuğu, şerit ve uygulama menüsü: görüntüleyicinin kendi sade kabuğu vardır (src/viewer/app.js)
  'menus.js',
  // yayın listesi: listeyi projeye yazar; görüntüleyicide bütün paftaların PDF'i REVIEWPUBLISH iledir (reviewprint.js)
  'publish.js',
  // yardım penceresi, örnek çizimler ve hızlı tur: düzenleyiciyi anlatır; görüntüleyicinin kendi yardımı vardır
  'help.js', 'welcome.js',
  // dışa aktarma ve kayıt (DWG yazıcı, DWG'yi yerinde kaydetme, 3B), ölçü motoru seçimi, ağ çözücü ve 3B katı modelleme çalışma zamanı
  'brepruntime.js', 'dimension.js', 'dwginplace.js', 'dwgout.js', 'export3d.js', 'netsolver.js',
  // otomatik kayıt (.sv$) ve çizim kurtarma: görüntüleyicide düzenleme yok, çizim tarayıcıda saklanmamalı
  'savesafe.js',
  'templates.js', // çizim şablonları (NEW / QNEW)
  'sampleproject.js', // örnek proje (.vcad açar; görüntüleyici .vcad açmaz)
  // fotometri, acil aydınlatma, render, ağ modeli, FV yerleşimi ve atmosfer dosyaları: sonuçları .vcad verisindedir (görüntüleyici
  // .vcad açmaz) ya da hesapla üretilir; DWG / DXF / PDF çizimini etkilemez
  'agtasarim.js', 'atex.js', 'emergency.js', 'gldf.js', 'lightauto.js', 'lightviz.js', 'materials.js', 'netmodel.js',
  'photometry.js', 'pvlayout.js', 'pvstrings.js', 'pvterrain.js', 'pvweather.js', 'radiosity.js', 'renderscene.js', 'sc2.js', 'scenes.js',
  // pano, PLC, şema, katalog, cihaz etiketi, makro ve raporlar (yalnız düzenleme / üretim komutları)
  'cabinet.js', 'cabviews.js', 'catalog.js', 'devices.js', 'eplanrules.js', 'formula.js', 'macros.js', 'messages.js', 'placed.js', 'plc.js',
  'plcpages.js', 'refdes.js', 'reports.js', 'schemgen.js', 'schemnet.js', 'vwire.js',
  // IFC alma / verme, bloklaştırma, canlı sayım tablosu, katman araçları, dosya kilidi, CAD standart denetimi
  'blockify.js', 'checkout.js', 'count.js', 'editcmds.js', 'ifc.js', 'ifcout.js', 'laytools.js', 'standards.js',
  // üçüncü taraf eklenti çalıştırıcısı, LISP uzantısı, eylem kaydı, takma ad düzenleyici: görüntüleyicide kod yüklenmez
  'actrec.js', 'pgpedit.js', 'pluginhost.js', 'vlisp.js',
  'recover.js',
  // çizim sekmeleri (Ü5.9): görüntüleyici tek çizim gösterir; kurtarma kaydı ve son oturum listesi de tutulmaz
  'filetabs.js',
]);

/**
 * İnceleme modunda (tam düzenleyici) izinli olduğu hâlde görüntüleyicide bilerek bulunmayan komutlar. Buraya yalnız
 * görüntüleme / ölçüm / çıktı OLMAYAN komut eklenir; test, dışlanan bir modüldeki izinli komutun burada olmasını ister.
 */
export const VIEWER_DROPPED_ALLOWED = Object.freeze([
  'helpsearch', // tam ürünün yardım dizini yerine görüntüleyiciye özgü yardım (dialogs.js)
  'help', 'acadguide', // düzenleyici yardımı (help.js)
  'appupdate', // masaüstü güncellemesi (görüntüleyiciyi service worker günceller)
  'licensestatus', 'cloudConfig', 'cloudLock',
  'filetabshow', 'filetabhide', 'filetabnext', 'filetabprev', 'restoresession', // çizim sekmeleri (tek çizimlik görüntüleyicide yok)
  'ribbon', 'ribbonclose', 'ribbonminimize', 'menubartoggle', 'keytips', 'toolbar', 'selall', 'dwginfo', ...REVIEW_PALETTES, // menü ve şerit (menus.js)
  'pluginnetlog', // eklenti çalıştırıcısı yok (pluginhost.js)
  'crefGo', // yalnız .vcad'de saklanan çapraz referans listesi (devices.js)
  'checkoutwhohas', // dosya kilidi klasör erişimi ister (checkout.js)
  'precheck', 'precheckpdf', 'crosscheck', 'revimpact', 'revimpactpdf', 'reactivepenaltypdf', // hesap / denetim raporları
]);

/** Dışlanan modülün, düşürülebilir olmayan türden ama görüntülemeyi etkilemeyen kancaları (modül → kanca alanları). */
export const EXCLUDED_SAFE_HOOKS = Object.freeze({
  'arcflash.js': ['xdataFields'], // etiketin bara bağı (etiket yazısı çizimdedir)
  'cloud.js': ['loadHooks', 'nativeHooks'], // çizimin bulut bağını unutur / .vcad'e yazar
  'dwginplace.js': ['loadHooks', 'dwgSameRest'], // yerinde kayıt için özgün DWG baytlarını saklar (görüntüleyicide gereksiz bellek); dwgSameRest seçmeli çağrılır (src/ext/xref.js)
  // xdataFields: VoltCAD'in kendi nesne etiketlerini okur / DXF'e yazar (çizim onlarsız aynı görünür); nativeHooks: yalnız .vcad
  'actrec.js': ['loadHooks', 'nativeHooks'], // önceki belgenin "çizimle sakla" makrolarını unutur
  'agtasarim.js': ['xdataFields'],
  'atex.js': ['xdataFields'],
  'panelpick.js': ['panelPicker'], // karşılaştırmada pano alma listesi (salt okunur görüntüleyicide pano alınmaz)
  'blockify.js': ['nativeHooks'],
  'autocircuit.js': ['xdataFields'], // etiketteki kablo adını programın yazdığını söyleyen gizli işaret
  'cabinet.js': ['xdataFields'],
  'cabviews.js': ['xdataFields', 'view3dProviders'], // 3B pano önizlemesi yalnız .vcad proje panolarından
  'catalog.js': ['xdataFields'],
  'checkout.js': ['fileReady', 'changedOnDisk'], // dosya kilidi denetimi; diskte değişti işareti (seçmeli çağrılır)
  'count.js': ['loadHooks'], // sayım tablosunun canlı güncellenmesi (tablo çizimde olduğu gibi görünür)
  'devices.js': ['loadHooks', 'xdataFields', 'nativeHooks'], // önceki belgenin durumunu siler
  'emergency.js': ['xdataFields', 'nativeHooks'],
  'eplanrules.js': ['loadHooks', 'xdataFields', 'nativeHooks'], // önceki belgenin durumunu siler
  'gldf.js': ['view3dAddons', 'fileImporters'], // armatür gövdesi .vcad proje kütüphanesinden; .gldf görüntüleyicide açılmaz
  'ifc.js': ['xdataFields', 'nativeHooks', 'fileImporters', 'roomProviders', 'view3dProviders', 'ifcSources'], // ağ yalnız .ifc alınınca / .vcad
  'ifcout.js': ['nativeHooks'],
  'lightauto.js': ['xdataFields', 'nativeHooks'],
  'lightning.js': ['xdataFields'], // analiz çıktısının hangi çatıya ait olduğu (yalnız yeniden hesapta kullanılır)
  'lightviz.js': ['view3dAddons'], // hesap sonucu yüzeyleri (hesap görüntüleyicide yok)
  'macros.js': ['loadHooks', 'xdataFields', 'nativeHooks', 'fileImporters'], // .vmac görüntüleyicide açılmaz
  'materials.js': ['layerRename'],
  'netmodel.js': ['nativeHooks'],
  'photometry.js': ['xdataFields'],
  'plc.js': ['loadHooks', 'nativeHooks'], // PLC modeli (çizimde görünmez)
  'plcpages.js': ['loadHooks', 'xdataFields', 'nativeHooks'],
  'pluginhost.js': ['lispAutoloadGuards', 'lispOpenGuards'], // yerine src/viewer/app.js her LISP / betik yüklemesini reddeder
  'pvlayout.js': ['xdataFields'],
  'geomap.js': ['xdataFields'],
  'siteplan.js': ['xdataFields'],
  'pvstrings.js': ['fileImporters'],
  'pvterrain.js': ['xdataFields', 'fileImporters', 'layerRename'], // renkli ağın etiketi; .ncn / .xyz / .xml görüntüleyicide açılmaz, katman adı değişmez
  'pvweather.js': ['fileImporters'],
  'radiosity.js': ['nativeHooks'],
  'refdes.js': ['loadHooks', 'xdataFields', 'nativeHooks'], // etiket kuralları (etiket yazısı çizimdedir)
  'renderscene.js': ['nativeHooks'],
  'rules.js': ['xdataFields', 'nativeHooks', 'rulesProject', 'rulesSchedule', 'openErrors'], // yok sayma listesi ve yeniden denetim (çizimde görünmez)
  'sc2.js': ['nativeHooks'],
  'scenes.js': ['xdataFields', 'nativeHooks'],
  'schemgen.js': ['loadHooks', 'xdataFields', 'nativeHooks'],
  'schemnet.js': ['loadHooks', 'xdataFields', 'nativeHooks'],
  'standards.js': ['loadHooks'], // ölçü stili tablosu yalnız standart denetimi ve PURGE içindir
  'vlisp.js': ['loadHooks', 'nativeHooks'], // LISP sözlükleri (ldata / dictadd): çizimde görünmez
  'vwire.js': ['xdataFields'],
  'recover.js': ['loadHooks', 'nativeHooks', 'fileImporters'], // açılış sayacı; .bak / .sv$ açma (görüntüleyici zaten kabul etmez)
});

/** Pakete hiç girmemesi gereken kaynak klasörleri (src/ altında): hesap, lisans, bulut, güncelleme, sözleşme metinleri. */
export const VIEWER_FORBIDDEN_DIRS = Object.freeze(['agent/providers', 'cloud', 'legal', 'license', 'update']);

/**
 * public/ altından görüntüleyici çıktısına kopyalanmayan klasörler. legal/: ücretli ürünün satış sözleşmesi ve KVKK
 * metinleri (docs/legal/, taslak); görüntüleyicinin gizlilik ve Hakkında metinleri kendisinindir (src/viewer/dialogs.js).
 */
export const VIEWER_EXCLUDED_PUBLIC = Object.freeze([
  'legal', 'ornekler', 'wasm/occt', 'wasm/libredwg-write.mjs', 'wasm/libredwg-write.wasm', 'wasm/libredwg-write.SOURCE.txt',
  'icon-512.png', // Linux masaüstü penceresinin simgesi (electron/platform.cjs); web bildirimi aynı resmi icons/ altından kullanır
]);

/** public/ köküne göreli yol görüntüleyici çıktısının dışında mı. */
export function isExcludedPublic(rel) {
  const s = String(rel ?? '').replace(/\\/g, '/').replace(/^(?:\.?\/)+/, '');
  return VIEWER_EXCLUDED_PUBLIC.some((d) => s === d || s.startsWith(d + '/'));
}

/**
 * Dışlanan modülün kaydedebileceği kanca alanları (ext-api registry anahtarları). Bunların hiçbiri çizimin açılmasını
 * ya da ekranda görünmesini etkilemez: hesap sekmeleri ve raporlar, dışa aktarma menüsü, DXF yazıcıları, commit /
 * işlem kancaları (görüntüleyicide commit zaten yok), LISP kurucuları ve hesap sağlayıcıları.
 */
export const DROPPABLE_HOOKS = Object.freeze([
  'tabs', 'calcs', 'reportSections', 'reportSources', 'exportItems', 'lispInstallers', 'commitHooks', 'txHooks',
  'dxfWriters', 'dxfFinalizers', 'dxfHeaderHooks', 'savePathHooks', 'plotHooks', 'boqSections', 'harmonicSources',
  'lossLoadSources', 'loadFlowProviders', 'gridConnSources', 'demandSummarySources', 'shortCircuitSources',
  'motorStartProviders', 'motorDynProviders', 'harmFlowProviders', 'unbalProviders', 'pvYieldProviders',
  'weatherSources', 'lightResultHooks', 'lightReportParts', 'indirectSources', 'ugrBackgrounds',
  'formulaFunctionListeners', 'mfAssist', 'scriptHooks',
  'results', 'lightLabel', 'lightPrev', // hesap sonucunu çizime yazma (src/written.js) ve AYD özet yazısının kaynağı (lightauto.js): görüntüleyicide yazma yok
  // Ctrl+S kayıt işleyicisi (dwginplace.js) ve proje dosyası paketi parçaları (projpack.js, reactivepenalty.js)
  'saveHandlers', 'packParts', 'dwgSaveBack', 'docStates', 'saveAllDrawings', 'templates',
  // dışlanan özelliğin kendi sistem değişkenleri (SAVETIME, DWGYAZICI…): başka modül yalnız varsayılanlı getSysvar
  // ile okur; görüntüleyicide SETVAR zaten yasak (test, dışlanan modülün değişkenini başka modülün okumadığını denetler)
  'sysvars',
  'sideState', // nesne dışı değişikliklerin geri alınması (undo.js): görüntüleyicide değişiklik yok
  'staleDrawing', // yazdırmadan önce eskiyen sonuç uyarısı (placed.js): kuralları çalıştırır, proje görüntüleyicide yoktur
  'layoutRename', // yayın listesindeki pafta adı (publish.js)
  // komut tablosu alanları (içerikleri ayrıca 'deny' diye denetlenir)
  'commands', 'actions', 'tools', 'needsSel', 'emptySel', 'menu', 'toolOptions', 'inits',
]);

/** Görüntüleyicide açılabilen dosya türleri (sürükle-bırak ve dosya seçici). */
export const VIEWER_OPEN_EXT = Object.freeze(['dwg', 'dxf', 'pdf']);

/** src/main.js içindeki eklenti glob'u (birebir). Bulunamazsa derleme durur: sessizce bütün eklentiler girmesin. */
export const EXT_GLOB_SOURCE = "import.meta.glob('./ext/*.js', { eager: true })";

/** Görüntüleyici glob desenleri: bütün eklentiler, dışlananlar hariç (Vite olumsuz desen sözdizimi). */
export function viewerGlobPatterns(excluded = VIEWER_EXCLUDED_EXT) {
  return ['./ext/*.js', ...excluded.map((f) => '!./ext/' + f)];
}

/**
 * src/main.js kaynağındaki eklenti glob'unu görüntüleyici glob'una çevirir. Glob tam olarak bir kez bulunmalıdır.
 * @param {string} code
 * @returns {string}
 */
export function rewriteExtGlob(code, excluded = VIEWER_EXCLUDED_EXT) {
  const src = String(code ?? '');
  const first = src.indexOf(EXT_GLOB_SOURCE);
  if (first < 0) throw new Error('web görüntüleyici: src/main.js eklenti glob\'u bulunamadı (' + EXT_GLOB_SOURCE + ')');
  if (src.indexOf(EXT_GLOB_SOURCE, first + 1) >= 0) throw new Error('web görüntüleyici: eklenti glob\'u birden çok kez geçiyor');
  const repl = `import.meta.glob(${JSON.stringify(viewerGlobPatterns(excluded))}, { eager: true })`;
  return src.slice(0, first) + repl + src.slice(first + EXT_GLOB_SOURCE.length);
}

/**
 * Görüntüleyicinin ilk yüklemesine girmeyen içe aktarmalar: kaynak dosya → { içe aktarma yolu: karşılığı }. Kaynak dosyalar
 * değişmez, tam program etkilenmez; satır bulunamazsa derleme durur (viewerImports).
 *   to:   aynı adları veren geç yükleyici modül (ilk kullanımda iner: src/viewer/late*.js)
 *   drop: yalnız görüntüleyicide yasak komutların kullandığı modül; adları, çağrılınca hata veren işlevlere döner (sessiz
 *         kalmaz). Değer verilen adlar açılışta gerçekten çağrılır; değer zararsız karşılıktır.
 * Dosyaya özgü içe aktarmayı (import('…')) düşürmek için yolun başına 'import:' yazılır.
 */
const DROP = Object.freeze({ drop: Object.freeze({}) });
export const VIEWER_IMPORTS = Object.freeze({
  'src/main.js': {
    './lisp.js': { to: './viewer/latelisp.js' }, './cmdengine.js': { to: './viewer/latelisp.js' }, './dcl.js': { to: './viewer/latelisp.js' },
    './lisp-samples.js': { to: './viewer/latelisp.js' },
    './dxfwriter.js': DROP, './dxf2004.js': DROP, './boq.js': DROP, './autocircuit.js': DROP, 'import:./docx.js': DROP,
    './ui/calc-panel.js': { drop: { renderCalc: '() => {}' } }, // gizli hesap sekmesi kayıtlı bir panel düzeninden etkinleşebilir
    './panel.js': { drop: { newPanel: "() => ({ name: 'TP-1', circuits: [], feeder: {} })" } }, // açılışta boş pano projesi kurulur
  },
  'src/ext/compare.js': { '../compare.js': { to: '../viewer/latecompare.js' }, '../boqcost.js': { to: '../viewer/latecompare.js' }, '../comparereport.js': { to: '../viewer/latecompare.js' } },
  'src/ext/lossreport.js': { '../dxf/patchwriter.js': { to: '../viewer/latepatch.js' } },
  'src/ext/dxfpatch.js': { '../dxf/patchwriter.js': { to: '../viewer/latepatch.js' } },
  'src/savedrawing.js': { './dxf/patchwriter.js': { to: './viewer/latepatch.js' }, 'import:./copypaths.js': DROP }, // kaydetme kapalı
  'src/ext/layouts.js': { '../dxf2004.js': DROP }, // paftayı şablona kaydet
  'src/ext/blocks.js': { '../block/wblock.js': DROP, '../block/purge.js': DROP, '../block/audit.js': DROP },
  'src/ext/blockcmds.js': { '../block/purge.js': DROP },
  'src/ext/blockedit.js': { '../block/wblock.js': DROP, '../autocircuit.js': DROP },
  'src/ext/mleaderui.js': { '../standards.js': DROP, 'import:../text/editorui.js': DROP, 'import:../text/editoropts.js': DROP },
  'src/ext/vplayer.js': { '../standards.js': DROP },
  'src/commands/express2.js': { '../trimmodes.js': DROP },
  'src/ext/annot.js': { '../rules.js': { drop: { registerPack: '() => {}', getPack: '() => null' } } }, // kural denetimi pakette yok
  'src/ext/sweeptray.js': { '../rules/tray3d.js': { drop: { registerTray3dPack: '() => {}', TRAY3D_PACK: 'null' } } },
  'src/workspace/store.js': { '../ui/menu/model.js': { drop: { ribbonPrefs: "(r) => ({ rib: 'full', last: 'full', tab: 'home', hiddenTabs: [], hiddenPanels: [], ...r })" } } }, // şerit yok
});

/**
 * VIEWER_IMPORTS satırlarını uygular. Her satır kaynakta tam bir kez bulunmalıdır.
 * @param {string} code @param {string} file 'src/…' yolu
 */
export function viewerImports(code, file, table = VIEWER_IMPORTS) {
  let out = String(code ?? '');
  for (const [key, how] of Object.entries(table[file] || {})) {
    const dyn = key.startsWith('import:'), spec = dyn ? key.slice(7) : key, base = spec.split('/').pop();
    const q = spec.replace(/[.*+?^$()|[\]\\{}]/g, '\\$&');
    const re = new RegExp(dyn ? `\\bimport\\('${q}'\\)` : `^import \\{([^{}]*)\\} from '${q}';`, 'gm');
    if ((out.match(re) || []).length !== 1) throw new Error(`web görüntüleyici: ${file} içindeki '${spec}' içe aktarması bulunamadı (src/viewer/manifest.js VIEWER_IMPORTS)`);
    out = out.replace(re, (all, names) => {
      if (how.to) return `import {${names}} from '${how.to}';`;
      if (dyn) return `Promise.reject(new Error('${base} yok'))`;
      const local = names.split(',').map((s) => s.trim()).filter(Boolean).map((s) => s.split(/\s+as\s+/));
      for (const k of Object.keys(how.drop)) if (!local.some(([n]) => n === k)) throw new Error(`web görüntüleyici: ${file} '${spec}' içinden ${k} almıyor; bulunamadı`);
      return 'const ' + local.map(([n, as = n]) => `${as} = ${how.drop[n] ?? `() => { throw new Error('${base} yok'); }`}`).join(', ') + ';';
    });
  }
  return out;
}

/**
 * İlk yüklemeye girmemesi gereken kaynak modüller (src/ altındaki yol). Açılıştan erişilen bir parçada bulunurlarsa derleme durur.
 * Yeni bir modül eklemek serbest; buradan silmek ilk yüklemeyi büyütür.
 */
export const VIEWER_LATE_MODULES = Object.freeze([
  // LISP ve komut motoru: komut satırına "(…)" yazılınca
  'lisp.js', 'lispent.js', 'lispext.js', 'lispfmt.js', 'lisp-samples.js', 'cmdengine.js', 'cmdscript.js', 'cmdscript2.js', 'cmdscript3.js', 'dcl.js',
  // karşılaştırma ve onun çektiği pano / metraj hesabı: KARŞILAŞTIR komutunda
  'compare.js', 'comparereport.js', 'boqcost.js', 'boq.js', 'panel.js', 'autocircuit.js',
  // DXF / Word yazıcıları: yazma yok, yama yazıcısı DOSYARAPORU'nda
  'dxf/patchwriter.js', 'dxf/x2write.js', 'dxf2004.js', 'dxfwriter.js', 'dxf-template.js', 'docx.js', 'block/wblock.js', 'copypaths.js',
  // düzenleme araçları, çizim denetimi, kural paketleri, menü tanımları, yazı düzenleyici
  'hygiene.js', 'standards.js', 'trimmodes.js', 'block/purge.js', 'block/audit.js', 'rules.js', 'rules/tray3d.js', 'ui/calc-panel.js',
  'ui/menu/model.js', 'ui/menu/spec.js', 'text/editorui.js',
  // 3B görünüm ve katı hesabı
  'view3d.js', 'hlr.js',
]);

/**
 * Açılışta statik olarak yüklenen parçalar: giriş parçaları ve boot.js'in beklediği app.js / main.js, içe aktardıklarıyla.
 * @param {Record<string, {type: string, isEntry?: boolean, imports?: string[], moduleIds?: string[]}>} bundle
 * @returns {Set<string>} dosya adları
 */
export function startupChunks(bundle) {
  const seen = new Set();
  const visit = (f) => { const o = bundle[f]; if (!o || o.type !== 'chunk' || seen.has(f)) return; seen.add(f); (o.imports || []).forEach(visit); };
  for (const [f, o] of Object.entries(bundle)) {
    if (o.type === 'chunk' && (o.isEntry || (o.moduleIds || []).some((id) => /\/src\/(?:main|viewer\/app)\.js$/.test(String(id).replace(/\\/g, '/'))))) visit(f);
  }
  return seen;
}
/** İlk yüklemeye geri dönmüş geç modüller (boş: ihlal yok) */
export function lateViolations(bundle, late = VIEWER_LATE_MODULES) {
  const set = new Set(late), out = new Set();
  for (const f of startupChunks(bundle)) for (const id of bundle[f].moduleIds || []) {
    const rel = /^(?!.*\/node_modules\/).*\/src\/(.+)$/.exec(String(id).replace(/\\/g, '/').replace(/[?#].*$/, ''))?.[1];
    if (set.has(rel)) out.add(rel);
  }
  return [...out].sort();
}

/** src/main.js içindeki elektrik hesap raporu içe aktarması (birebir). */
export const ELREPORT_IMPORT = "import { electricalReport } from './elreport.js';";
/** Aynı raporun Word yazıcısı: yalnız rapor penceresi (REPORT, yasak) çağırır (birebir). */
export const DOCX_IMPORT = "import('./docx.js')";

/**
 * Elektrik hesap raporu (RAPOR) görüntüleyicide yasaktır: rapor kodu ilk yüklemeye girmez. Çağrılırsa sessiz kalmaz, hata verir.
 * Satır bulunamazsa derleme durur.
 * @param {string} code src/main.js kaynağı
 */
export function dropElReport(code) {
  const parts = String(code ?? '').split(ELREPORT_IMPORT);
  if (parts.length !== 2) throw new Error('web görüntüleyici: elektrik hesap raporu içe aktarması bulunamadı (src/main.js)');
  const out = parts.join("const electricalReport = () => Promise.reject(new Error('elreport.js yok'));").split(DOCX_IMPORT);
  if (out.length !== 2) throw new Error('web görüntüleyici: Word raporu içe aktarması bulunamadı (src/main.js)');
  return out.join("Promise.reject(new Error('docx.js yok'))");
}

/** src/main.js içindeki pano ve metraj penceresi içe aktarması (birebir). */
export const PANELUI_IMPORT = "import { initPanelUI, boqDialog, panelDialog } from './ui/panel-ui.js';";
/** Metraj hesabı ve tablosu: src/main.js'te yalnız çizime yerleştirme (placePanel, panelplace) kullanır, o da yasaktır (birebir). */
export const BOQ_IMPORT = "import { projectBoq, boqEntities } from './boq.js';";
/** Hesap sekmesi görüntüleyicide gizlidir ve paleti açılmaz; routeLength yalnız pano penceresinden çağrılır (birebir). */
export const CALCUI_IMPORT = "import { renderCalc, routeLength } from './ui/calc-panel.js';";

/**
 * PANO ve METRAJ görüntüleyicide yasaktır, Hesap sekmesi gizlidir: pencereleri ilk yüklemeye girmez. Çağrılırsa sessiz kalmaz, hata verir.
 * @param {string} code src/main.js kaynağı
 */
export function dropPanelUi(code) {
  const parts = String(code ?? '').split(PANELUI_IMPORT);
  if (parts.length !== 2) throw new Error('web görüntüleyici: pano penceresi içe aktarması bulunamadı (src/main.js)');
  const out = parts.join("const initPanelUI = () => {}, boqDialog = () => { throw new Error('panel-ui.js yok'); }, panelDialog = boqDialog, projectBoq = boqDialog, boqEntities = boqDialog;").split(BOQ_IMPORT);
  if (out.length !== 2) throw new Error('web görüntüleyici: metraj içe aktarması bulunamadı (src/main.js)');
  const calc = out.join('').split(CALCUI_IMPORT);
  if (calc.length !== 2) throw new Error('web görüntüleyici: hesap sekmesi içe aktarması bulunamadı (src/main.js)');
  return calc.join("const renderCalc = () => {}, routeLength = () => Promise.reject(new Error('calc-panel.js yok'));");
}

/**
 * Kural denetimi (KURALDENETIM, MESAJLAR) görüntüleyicide yoktur; yerleşik kural paketleri yalnız ölçü ve kablo rafı eklentilerinin
 * registerPack içe aktarmasıyla pakete geliyordu. evaluate pakette olmamalıdır (boş paketle "bulgu yok" derdi): tests/web-viewer-build.test.js.
 * @param {string} code src/rules/index.js kaynağı
 */
export function dropRulePacks(code) {
  if (!String(code ?? '').includes('export const BUILTIN_PACKS = ')) throw new Error('web görüntüleyici: yerleşik kural paketleri bulunamadı (src/rules/index.js)');
  return 'export const BUILTIN_PACKS = [];';
}

/** Çalışma alanı deposunun şerit ayarı içe aktarması (birebir): bütün menü ve şerit tablosunu (src/ui/menu/spec.js) çeker. */
export const RIBBON_IMPORT = "import { ribbonPrefs } from '../ui/menu/model.js';";

/**
 * Şerit görüntüleyicide yoktur (menus.js dışlanır): çalışma alanındaki şerit ayarı olduğu gibi taşınır, menü tablosu pakete girmez.
 * @param {string} code src/workspace/store.js kaynağı
 */
export function dropRibbonSpec(code) {
  const parts = String(code ?? '').split(RIBBON_IMPORT);
  if (parts.length !== 2) throw new Error('web görüntüleyici: şerit ayarı içe aktarması bulunamadı (src/workspace/store.js)');
  return parts.join('const ribbonPrefs = (r) => r || {};');
}

/**
 * Hiçbir parçanın ve sayfanın başvurmadığı işçi dosyaları. Vite, `new Worker(new URL(…))` satırı taşıyan modülü görünce
 * işçiyi yayar; o satır sonradan ağaç budamayla atılsa bile dosya kalır ve çevrimdışı çekirdeğe girerdi.
 * @param {Record<string, {type: string, code?: string, source?: any}>} bundle
 * @returns {string[]} silinecek dosya adları
 */
export function orphanWorkers(bundle) {
  const text = Object.entries(bundle).filter(([f, o]) => o.type === 'chunk' || /\.(?:m?js|html)$/.test(f))
    .map(([f, o]) => [f, o.type === 'chunk' ? o.code : typeof o.source === 'string' ? o.source : Buffer.from(o.source || []).toString('utf8')]);
  return Object.keys(bundle).filter((f) => /worker-[\w-]+\.js$/.test(f)
    && !text.some(([g, s]) => g !== f && s.includes(f.split('/').pop())));
}

/** Modül kimliği (mutlak yol, ?sorgu olabilir) src/ext/<dosya> ise dosya adını döndürür. */
export function extFileOf(id) {
  const s = String(id ?? '').replace(/\\/g, '/').replace(/[?#].*$/, '');
  const m = s.match(/\/src\/ext\/([^/]+\.js)$/);
  return m ? m[1] : null;
}

/**
 * Derlenen paketteki modül kimliklerinden dışlanması gerekip pakete girmiş olanlar.
 * @param {Iterable<string>} moduleIds
 * @returns {string[]} dosya adları; yasak klasördeki modüller src/ altındaki yoluyla (boş: ihlal yok)
 */
export function bundleViolations(moduleIds, excluded = VIEWER_EXCLUDED_EXT) {
  const ex = new Set(excluded);
  const out = new Set();
  for (const id of moduleIds || []) {
    const f = extFileOf(id);
    if (f && ex.has(f)) out.add(f);
    const rel = String(id ?? '').replace(/\\/g, '/').replace(/[?#].*$/, '').match(/^(?!.*\/node_modules\/).*\/src\/(.+)$/)?.[1];
    if (rel && VIEWER_FORBIDDEN_DIRS.some((d) => rel.startsWith(d + '/'))) out.add(rel);
  }
  return [...out].sort();
}

/**
 * public/manifest.webmanifest'ten görüntüleyici PWA bildirimi: ad / açıklama "görüntüleyici"dir ve dosya
 * ilişkilendirmesi ile paylaşım hedefi .vcad (düzenleyici projesi) içermez.
 * @param {string} json
 * @returns {string}
 */
export function viewerWebManifest(json) {
  const m = JSON.parse(json);
  m.name = 'VoltCAD — Ücretsiz DWG / DXF / PDF Görüntüleyici';
  m.short_name = 'VoltCAD Viewer';
  m.description = 'DWG, DXF ve PDF çizimlerini görüntüleyin, ölçün, yazdırın. Dosyalar cihazınızdan çıkmaz. Çevrimdışı çalışır.';
  for (const fh of m.file_handlers || []) fh.accept = { 'application/acad': ['.dwg'], 'application/dxf': ['.dxf'], 'application/pdf': ['.pdf'] };
  // octet-stream: Android'de birçok uygulama .dwg'yi bu türle paylaşır; dosyanın kendisi açılırken yine denetlenir
  for (const f of m.share_target?.params?.files || []) f.accept = [...f.accept.filter((a) => a !== '.vcad' && a !== 'application/x-voltcad'), '.pdf', 'application/pdf', 'application/octet-stream'];
  return JSON.stringify(m, null, 2);
}
