// Ü5.1 — Palet kataloğu: ad, grup, komut, arama sözcükleri; Modüller başlatıcısının süzgeci (saf; DOM yok).
// Palet kimliği = main.js sekme adı ('layers', 'props', 'x-<eklenti>'); 'cmd' komut satırıdır.
// Burada olmayan eklenti sekmeleri "Diğer" grubunda kendi etiketiyle görünür.
import { t, N_ } from '../../i18n.js';
import { foldTr } from '../../touch/palette.js';

export const GROUPS = Object.freeze([
  { id: 'core', label: N_('Çizim paletleri') },
  { id: 'elec', label: N_('Elektrik hesapları') },
  { id: 'ges', label: N_('Güneş enerjisi (GES)') },
  { id: 'proje', label: N_('Proje ve metraj') },
  { id: 'belge', label: N_('Belge ve denetim') },
  { id: 'sistem', label: N_('Sistem ve otomasyon') },
  { id: 'diger', label: N_('Diğer') },
]);

const d = (group, label, cmd = '', words = '') => ({ group, label, cmd, words });
/** words: arama için ek sözcükler (AutoCAD / İngilizce karşılıklar; gösterilmez) */
export const PALETTES = Object.freeze({
  props: d('core', N_('Özellikler'), 'PROPERTIES', 'PR CH MO props'),
  layers: d('core', N_('Katmanlar'), 'LAYER', 'LA layer'),
  'x-palettes': d('core', N_('Araç paletleri'), 'TOOLPALETTES', 'TP tool palettes'),
  'x-dc': d('core', N_('Tasarım Merkezi'), 'ADCENTER', 'ADC DC design center içerik blok katman stil pafta başka çizim'),
  'x-blocks': d('core', N_('Bloklar'), 'BLOCKSPALETTE', 'INSERT I block ekle kitaplık library'),
  symbols: d('core', N_('Elektrik sembolleri'), 'SEMBOLLER', 'sembol symbol priz armatür blok metraj'),
  'x-xref': d('core', N_('Dış referanslar'), 'XREF', 'XR external reference'),
  cmd: d('core', N_('Komut satırı'), 'COMMANDLINE', 'CLI command line'),
  find: d('core', N_('Bul ve değiştir'), 'FIND', 'yazı text replace'),
  'x-quickcalc': d('core', N_('Hızlı hesap'), 'QUICKCALC', 'QC CAL hesap makinesi calculator'),
  calc: d('elec', N_('Hesaplar (gerilim düşümü, kesit…)'), '', 'gerilim düşümü kesit voltage drop hesap'),
  'x-sc2': d('elec', N_('Kısa devre'), '', 'short circuit IEC 60909 Ik'),
  'x-loadflow': d('elec', N_('Yük akışı'), '', 'load flow'),
  'x-unbal': d('elec', N_('Dengesiz yük akışı'), '', 'unbalanced'),
  'x-harmflow': d('elec', N_('Harmonik ağ'), '', 'harmonic THD'),
  'x-motorstart': d('elec', N_('Motor kalkışı'), '', 'motor starting'),
  'x-motordyn': d('elec', N_('Dinamik motor kalkışı'), '', 'motor dynamic'),
  'x-flicker': d('elec', N_('Kırpışma (flicker)'), '', 'flicker Pst'),
  'x-vfdload': d('elec', N_('VFD yükleri'), '', 'inverter sürücü drive'),
  'x-arc': d('elec', N_('Ark parlaması'), '', 'arc flash IEEE 1584'),
  'x-demand': d('elec', N_('Talep gücü'), '', 'demand talep katsayısı'),
  'x-gridconn': d('ges', N_('GES şebeke bağlantısı'), '', 'PV solar grid güneş'),
  'x-boqcost': d('proje', N_('Keşif ve maliyet'), 'MALIYET', 'BOQ cost birim fiyat'),
  'x-progress': d('proje', N_('Hak ediş'), 'HAKEDIS', 'progress payment'),
  'x-catalog': d('proje', N_('Ürün kataloğu'), '', 'catalog'),
  'x-devices': d('proje', N_('Cihazlar'), '', 'devices kontak'),
  'x-refdes': d('proje', N_('Proje yapısı (referans işaretleri)'), '', 'reference designation IEC 81346'),
  'x-count': d('proje', N_('Sayım'), 'COUNT', 'count'),
  'x-oda': d('proje', N_('Odalar'), '', 'room mahal'),
  'x-blockify': d('proje', N_('Bloklaştır'), '', 'blockify'),
  'x-compare': d('belge', N_('Karşılaştır'), 'COMPARE', 'DWGCOMPARE'),
  'x-precheck': d('belge', N_('Ön kontrol'), 'PRECHECK', 'onay kontrol approval check'),
  'x-crosscheck': d('belge', N_('Çapraz kontrol'), 'CAPRAZKONTROL', 'çelişki cetvel tek hat plan cross check'),
  'x-readpanels': d('elec', N_('Çizimden pano (Deneme)'), 'CIZIMDENPANO', 'cetvel tek hat oku pano al read panel schedule'),
  'x-gecmis': d('belge', N_('Sürüm geçmişi'), '', 'history journal'),
  'x-messages': d('belge', N_('Denetim mesajları'), '', 'messages kural hata uyarı'),
  'x-sahne': d('belge', N_('Aydınlatma sahneleri'), '', 'scenes DALI'),
  'x-agent': d('sistem', N_('Yapay zekâ ajanı'), 'AJAN', 'AI agent asistan'),
  'x-plugins': d('sistem', N_('Eklentiler'), '', 'plugins'),
  'x-privacy': d('sistem', N_('Gizlilik'), '', 'privacy'),
  'x-vmac': d('sistem', N_('Makrolar'), '', 'macros'),
  lisp: d('sistem', N_('LISP konsolu'), 'APPLOAD', 'autolisp VLIDE'),
});
/** Simge rayındaki sabit paletler (planın çekirdek paletleri, elektrik sembolleri ve Tasarım Merkezi; komut geçmişi F2 ayrı düğmedir) */
export const RAIL = Object.freeze(['props', 'layers', 'x-palettes', 'x-blocks', 'symbols', 'x-dc', 'x-xref']);
/** Rayda ve sekmelerde kullanılan kısa adlar */
export const SHORT = Object.freeze({
  props: N_('Özellik'), layers: N_('Katman'), 'x-palettes': N_('Paletler'), symbols: N_('Semboller'), 'x-blocks': N_('Bloklar'), 'x-dc': N_('İçerik'), 'x-xref': N_('Dış ref.'), cmd: N_('Komut'),
  find: N_('Bul'), calc: N_('Hesaplar'), 'x-modules': N_('Modüller'), 'x-quickcalc': N_('Hızlı hesap'),
});

/** Palet listesi: kayıtlı sekmelerden { id, label, short, group, cmd, words } */
export function buildCatalog(tabs) {
  const out = new Map();
  for (const { id, label } of tabs) {
    const p = PALETTES[id];
    const full = p ? t(p.label) : id === 'x-modules' ? t('Modüller') : label || id;
    out.set(id, { id, label: full, short: SHORT[id] ? t(SHORT[id]) : p ? label || full : full, group: p?.group || (id === 'x-modules' ? null : 'diger'), cmd: p?.cmd || '', words: `${p?.words || ''} ${label || ''}` });
  }
  return out;
}

/** Arama: bütün sözcükler ad / komut / ek sözcüklerde geçmeli; adın başında eşleşen önce */
export function filterCatalog(catalog, query) {
  const list = [...catalog.values()].filter((p) => p.group);
  const q = foldTr(String(query || '').trim());
  if (!q) return list;
  const words = q.split(/\s+/);
  const score = (p) => {
    const label = foldTr(p.label), hay = `${label} ${foldTr(p.cmd)} ${foldTr(p.words)}`;
    if (!words.every((w) => hay.includes(w))) return 0;
    return label.startsWith(q) ? 3 : label.includes(q) ? 2 : 1;
  };
  return list.map((p, i) => ({ p, i, s: score(p) })).filter((x) => x.s).sort((a, b) => b.s - a.s || a.i - b.i).map((x) => x.p);
}
/** Gruplara ayırır (boş gruplar atlanır); grup içi sıra PALETTES sırasıdır */
export function groupCatalog(list) {
  const order = new Map(Object.keys(PALETTES).map((k, i) => [k, i]));
  return GROUPS.map((g) => ({ id: g.id, label: t(g.label), items: list.filter((p) => p.group === g.id).sort((a, b) => (order.get(a.id) ?? 999) - (order.get(b.id) ?? 999)) })).filter((g) => g.items.length);
}
