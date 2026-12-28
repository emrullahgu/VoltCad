// Çizimle saklanan VoltCAD verisi (.vcad docExt: ağ modeli, revizyonlar, aydınlatma sonuçları…) DXF'te taşınmaz. Kaydetmeden önce adıyla
// söylenir (src/savedrawing.js build → lossLines). Saf mantık, DOM yok. Belge: docs/features/kayit-akisi.md
//
// Her registerNativeHook anahtarı burada bir kez sınıflanır; sınıflanmamış anahtar kendi adıyla "taşınmıyor" sayılır (sessiz kalmaz) ve
// tests/bulgu-kayit-alan.test.js düşer.
import { getLang, t, N_ } from './i18n.js';
import { allEntities } from './lossreport.js';

/** DXF'in kendi kaydıyla ya da VOLTCAD XRECORD / XDATA'sıyla taşıdığı, kendi kayıp satırı olan ya da saklanmayan (oturum) anahtarlar */
export const DXF_HAS = new Set([
  'annoscale', 'mleader', 'dimstyle', 'time', 'raster', 'constraints2', 'srcHdr', 'dxfpass', 'dxfnative', 'pagesetups', 'limits', 'refdes', 'plc', 'x2', 'views', 'lispdict',
  'tablestyles', // src/lossreport.js styleLoss
  'openguard', 'dxfpatch', 'rasterui', 'fieldsopen', 'layerp', 'recover', 'xref', 'proxyloss', 'vpoff', // çizim verisi değil
  'bedit', // açık BEDIT oturumu
]);

const full = (o) => !!o && typeof o === 'object' && Object.keys(o).length > 0;
/** anahtar → {label, set?: yalnız ayar (kayıttan önce sorulmaz, kayıt iletisinde söylenir), has?(veri): taşınmayan bölümü var mı} */
export const DXF_LACKS = {
  net: { label: N_('ağ modeli ve işletme modları') },
  revisions: { label: N_('revizyon kayıtları') },
  version: { set: true, label: N_('sürüm adı ve onay bilgisi') },
  rules: { label: N_('kural yok saymaları ve kural paketi seçimleri'), has: (d) => !!(d.disabledPacks?.length || d.disabledRules?.length || d.userPacks?.length) || Object.values(d.ignored || {}).some((v) => !v?.uids?.length) }, // nesneye bağlı yok sayma XDATA'dadır
  lightcalc: { label: N_('aydınlatma hesap sonuçları') },
  radiosity: { label: N_('ışınım (radyozite) çözümleri') },
  scenes: { label: N_('aydınlatma sahneleri') },
  renderscene: { label: N_('görselleştirme sahnesi') },
  emergency: { label: N_('acil aydınlatma verisi') },
  lightauto: { label: N_('aydınlatma yerleşimi ve acil aydınlatma test kayıtları') },
  ifc: { label: N_('IFC altlık modeli') },
  vmac: { label: N_('şema makroları') },
  tray3d: { label: N_('kablo tavası doluluk verisi') },
  sc2: { set: true, label: N_('kısa devre hesabı ayarları') },
  erc: { set: true, label: N_('bağlantı kuralı matrisi') },
  schemgen: { set: true, label: N_('şema üretim kayıtları') },
  plcpages: { set: true, label: N_('PLC sayfa kayıtları') },
  schemnet: { set: true, label: N_('şema ağı ayarları') },
  crossref: { set: true, label: N_('çapraz referans ayarları') },
  blockify: { set: true, label: N_('bloklaştırma ayarları') },
  compare: { set: true, label: N_('karşılaştırma ayarları') },
  ifcout: { set: true, label: N_('IFC çıktı ayarları') },
  section3d: { set: true, label: N_('3B kesit düzlemi') },
  plotstyle: { set: true, label: N_('çizim stili tablosu ve katman çizim stilleri') },
  scalelist: { set: true, label: N_('özel ölçek listesi') },
  layerstates: { set: true, label: N_('katman filtreleri'), has: (d) => !!d.filters?.length }, // durumlar ACAD_LAYERSTATES'tedir
  layereval: { set: true, label: N_('yeni katman bildirimi (LAYEREVAL)') },
  pdfframe: { set: true, label: N_('PDF çerçevesi (PDFFRAME)') },
  actrec: { set: true, label: N_('çizimle saklanan makrolar'), has: (d) => !!d.macros?.length },
  i18n: { set: true, label: N_('çıktı dili'), has: (d) => d.out !== getLang() },
  cloud: { set: true, label: N_('bulut proje bağı') },
};

/** DXF'te görünürlük durumlu bloğun yalnız kullanılan durumları yazılır (kullanılmıyorsa ilki): geri kalanlar ['BLOK: durum'] */
function unusedStates(doc) {
  const dyn = [...(doc?.blocks?.values?.() || [])].filter((b) => b?._vis?.states?.length > 1);
  if (!dyn.length) return [];
  const used = new Map(dyn.map((b) => [b.name, new Set()]));
  for (const e of allEntities(doc)) if (e?.type === 'INSERT' && used.has(e.name)) used.get(e.name).add(e._state);
  return dyn.flatMap((b) => {
    const S = b._vis.states.map((s) => s.name), u = new Set([...used.get(b.name)].map((n) => (S.includes(n) ? n : S[0])));
    if (!u.size) u.add(S[0]);
    return S.filter((n) => !u.has(n)).map((n) => `${b.name}: ${n}`);
  });
}

/** Bu çizimde olup DXF'e yazılmayacak veri: {lost: [ad], settings: [ad], states: ['BLOK: durum']} (arayüz dilinde). project: pano projesinin bölümleri {lost, settings} (kanca değildir, çağıran bildirir: src/tabs/projects.js projectParts); true: bölümleri bilinmiyor */
export function dxfDataLoss(doc, hooks, { project = false } = {}) {
  const r = { lost: project?.lost ? [...project.lost] : project ? [t('pano cetvelleri, devreler ve pano hesap ayarları')] : [], settings: [...(project?.settings || [])], states: unusedStates(doc) };
  for (const k of hooks || []) {
    if (DXF_HAS.has(k.key)) continue;
    let d;
    try { d = k.save(doc); } catch { continue; }
    if (d === undefined || d === null || (typeof d === 'object' && !full(d))) continue;
    const c = DXF_LACKS[k.key];
    if (c?.has && !c.has(d)) continue;
    (c?.set ? r.settings : r.lost).push(c ? t(c.label) : k.key);
  }
  return r;
}
