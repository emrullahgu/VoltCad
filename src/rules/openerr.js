// MESAJLAR'daki açık hatalardan elektrik hesap raporunun kapsamına girmeyenler: raporun "4. Sonuç" bölümü bunların sayısını yazar.
// Saf mantık, DOM yok. Pano ve koruma kuralları raporda her zaman denetlenir; öbür hesaplar yalnız rapor kutusu işaretliyse.
const any = (o, f = (x) => x?.report) => Object.values(o && typeof o === 'object' ? o : {}).some(f);
const net = (x) => !!x && x.report !== false; // ağ çalışmaları: kutusu kapatılmamış kayıt
/** Tasarım listesi: bütün tasarımlar raporda ya da iletide adı geçen tasarım raporda ("FV dizi 1" adı "FV dizi 10" iletisinde de geçer: en uzun ad esastır) */
const designs = (all, inRep, f) => {
  const l = (Array.isArray(all) ? all : []).filter(Boolean), on = l.filter(inRep), name = (d) => String(d.name || d.id), hit = l.filter((d) => String(f.message).includes(name(d))), n = Math.max(0, ...hit.map((d) => name(d).length));
  return on.length > 0 && (on.length === l.length || hit.some((d) => name(d).length === n && on.includes(d)));
};

/** Kural paketi → bulgunun hesabı rapora yazılıyor mu (x: project.ext) */
const IN_REPORT = {
  panel: () => true, protection: () => true,
  en1838: () => true, // hesap yapıldıysa bölümü kendiliğinden yazılır
  plc: (x, f) => f.code === 'PLC.DUPADDR' || f.code === 'PLC.OVERLAP',
  arc: (x) => x.arcflash?.settings?.report, harm: (x) => x.harmonics?.report, prot: (x) => x.mvprot?.report, lps: (x) => x.lightning?.report, thermeq: (x) => x.thermeq?.report,
  earthlp: (x, f) => (/^LPR/.test(f.code) ? x.lightning?.risk?.report : x.earthgrid?.report),
  busbar: (x, f) => (/^BARA\.KANAL/.test(f.code) ? x.busway?.report : f.refs?.panel ? x.busbar?.panels?.[f.refs.panel]?.report : any(x.busbar?.panels)),
  cabinet: (x, f) => (f.refs?.panel ? x.cabinet?.panels?.[f.refs.panel]?.report : any(x.cabinet?.panels)),
  gridconn: (x) => net(x.gridconn), harmflow: (x) => net(x.harmflow), motorstart: (x) => net(x.motorstart), unbal: (x) => net(x.unbal), motordyn: (x) => net(x.motordyn),
  pv: (x, f) => designs(x.pvstrings?.designs, (d) => d.report, f),
  'gesyerles-fark': (x, f) => { const l = (x.pvlayout?.layouts || []).filter((L) => String(f.message).startsWith(`${L?.name}: `)); return l.length > 0 && l.every((L) => L.report); },
  'gesverim-guncel': () => true, // kayıtlı özetin bölümü kendiliğinden yazılır
  'aydinlatma-enerji': () => true, // sürücü ani akımı hatası varsa devre tablosu da yazılır
  dimension: (x) => x.dimension?.dim?.report,
  pvprot: (x, f) => designs(x.pvstrings?.designs, (d) => x.pvelec?.items?.[d.id]?.report, f),
};

/**
 * @param {object[]} findings MESAJLAR bulguları (src/rules.js evaluate)
 * @param {object|null} project pano projesi
 * @returns {object[]} "Hata" düzeyindeki açık bulgulardan rapora girmeyenler
 */
export function errorsOutsideReport(findings, project) {
  const x = project?.ext || {};
  return (findings || []).filter((f) => f.severity === 'error' && f.state === 'open' && !(Object.hasOwn(IN_REPORT, f.pack) && IN_REPORT[f.pack](x, f)));
}
