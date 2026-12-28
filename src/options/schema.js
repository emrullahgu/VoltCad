// Ü5.5 — OPTIONS (OP) penceresinin saf modeli: sekmeler, arama, taslak (Uygula / İptal / Sıfırla) ve profiller. DOM yok.
// Her seçenek bir sistem değişkenine bağlıdır; bu derlemede olmayan değişken / komut (ör. görüntüleyici) kendiliğinden düşer.
import { SYSVARS } from '../sysvars.js';
import { LINEWEIGHTS } from './sysvars.js';
import { UNIT_NAMES } from '../palettes.js';
import { t, tc } from '../i18n.js';
import { FORMATS, formatLabel } from '../savefmt.js';

const chk = (sv, label, o = {}) => ({ kind: 'check', sv, label, ...o });
const bit = (sv, mask, label, o = {}) => ({ kind: 'bit', sv, mask, label, ...o });
const num = (sv, label, o = {}) => ({ kind: 'num', sv, label, ...o });
const range = (sv, label, min, max, o = {}) => ({ kind: 'range', sv, label, min, max, ...o });
const sel = (sv, label, options, o = {}) => ({ kind: 'select', sv, label, options, ...o });
const col = (sv, label) => ({ kind: 'color', sv, label });
const aci = (sv, label) => ({ kind: 'aci', sv, label });
const text = (sv, label, o = {}) => ({ kind: 'text', sv, label, ...o });
const info = (sv, label) => ({ kind: 'info', sv, label });
/** Başka bir pencereyi açan düğme. cmd: komut adı; call: app üzerindeki işlev */
const link = (label, cmd, o = {}) => ({ kind: 'link', label, cmd, ...o });

const UNITS = () => Object.entries(UNIT_NAMES).map(([k, v]) => [+k, v]);

/** local: profile / içe aktarmaya girmez (kayıt güvenliği ve günlük yalnız kullanıcının kendi seçimidir) */
export const OPTION_TABS = [
  { id: 'files', label: t('Dosyalar'), groups: [
    [t('Klasörler'), [info('SAVEFILEPATH', t('Otomatik kayıt (.sv$) klasörü')), info('SAVEFILE', t('Geçerli otomatik kayıt dosyası')), info('LOGFILEPATH', t('Komut günlüğü klasörü'))]],
    [t('Yazı tipleri'), [text('FONTALT', t('Bulunamayan SHX yerine kullanılacak yazı tipi')), link(t('Eksik yazı tipleri…'), 'MISSINGFONTS'), link(t('SHX yazı tipi yükle…'), 'SHXLOAD')]],
    [t('Destek dosyaları'), [link(t('Güvenilir yollar…'), 'TRUSTEDPATHS'), link(t('Eklentiler…'), 'PLUGINS'), link(t('Çizim stili tabloları (CTB/STB)…'), 'STYLESMANAGER'), link(t('Komut takma adları (PGP)…'), 'ALIASEDIT')]],
  ] },
  { id: 'display', label: tc('ekran', 'Görünüm'), groups: [
    [t('Pencere öğeleri'), [sel('COLORTHEME', t('Renk teması'), [[0, tc('tema', 'Koyu')], [1, tc('tema', 'Açık')]]), sel('VCLIGHTBG', t('Çizim alanı zemini'), [[0, tc('tema', 'Koyu')], [1, tc('tema', 'Beyaz')]]), range('VCUIFONT', t('Arayüz yazı boyutu (%)'), 80, 150, { step: 5 }), num('VCCMDFONT', t('Komut satırı yazı boyutu (piksel; 0: varsayılan)')), num('CLIPROMPTLINES', t('Komut satırında gösterilen geçmiş satırı'))]],
    [t('Renkler'), [col('VCMODELBG', t('Model alanı arka planı')), col('VCPAPERBG', t('Pafta kâğıdı')), col('VCLAYOUTBG', t('Pafta çevresi')), col('VCCURSORCOLOR', t('Artı imleç')), col('VCGRIDCOLOR', t('Izgara'))]],
    [t('Artı imleç boyu'), [range('CURSORSIZE', t('Ekranın yüzdesi'), 1, 100), chk('CURSORTYPE', t('Artı yerine işletim sistemi oku'))]],
    [t('Görüntü'), [range('LAYLOCKFADECTL', t('Kilitli katman soldurması (%)'), -90, 90), chk('LWDISPLAY', t('Çizgi kalınlıklarını göster')), chk('VCSHXDRAW', t('SHX yazıları tek çizgili glifle çiz')), chk('GRIDMODE', t('Izgarayı göster (F7)'))]],
  ] },
  { id: 'save', label: t('Aç ve kaydet'), groups: [
    [t('Dosya güvenliği'), [num('SAVETIME', t('Otomatik kayıt aralığı (dakika; 0: kapalı)'), { local: true }), chk('ISAVEBAK', t('Her kayıtta yedek (.bak) oluştur'), { local: true }), chk('LOGFILEMODE', t('Komut geçmişini günlük dosyasına yaz'), { local: true }), link(t('Çizim Kurtarma Yöneticisi…'), 'DRAWINGRECOVERY')]],
    [t('Yeni çizimler'), [sel('SAVEFORMAT', t('Farklı kaydet için varsayılan biçim'), FORMATS.filter((f) => f.def).map((f) => [f.id.toUpperCase(), formatLabel(f.id)])), info('QNEWTEMPLATE', t('QNEW için varsayılan şablon')), link(t('Çizim şablonları…'), 'TEMPLATES')]],
    [t('DWG kaydı'), [chk('DWGINPLACE', t('DWG çizimi özgün sürümüyle yerinde kaydet'), { local: true }), chk('DWGCTRLS', t('Ctrl+S özgün DWG dosyasına kaydetsin'), { local: true })]],
    [t('Dış referanslar'), [sel('XREFTYPE', t('Yeni referans türü'), [[0, t('Ekli')], [1, t('Bindirme')]]), chk('VISRETAIN', t('Referans katman değişikliklerini koru'))]],
    [t('Dosya açma'), [chk('PROXYNOTICE', t('Görüntülenemeyen nesneler için bilgi göster'))]],
  ] },
  { id: 'plot', label: t('Yazdır ve yayınla'), groups: [
    [tc('sayfa', 'Çizdirme'), [link(t('Sayfa ayarı…'), 'PAGESETUP'), link(t('Çizim stili tabloları (CTB/STB)…'), 'STYLESMANAGER'), link(t('Toplu yayınla…'), 'PUBLISH'), link(t('Yazdırma önizlemesi…'), 'PREVIEW')]],
  ] },
  { id: 'system', label: t('Sistem'), groups: [
    [t('Grafik ve başarım'), [sel('GEOMWORKER', t('Geometriyi arka planda hazırla'), [[0, tc('ayar', 'Kapalı')], [1, t('Uyarlamalı')], [2, t('Tüm model beklenir')]]), sel('MOBILBELLEK', t('Büyük dosya koruması'), [[0, tc('ayar', 'Kapalı')], [1, t('Otomatik')], [2, t('Her zaman düşük bellek')]])]],
    [t('Başlangıç'), [chk('STARTMODE', t('Açılışta başlangıç ekranını göster')), link(t('Dil…'), 'LANGUAGE'), link(t('Uygulama güncellemesi…'), 'APPUPDATE')]],
    [t('Dokunmatik ve güvenlik'), [sel('VCTOUCHUI', t('Dokunmatik arayüz'), [[0, t('Otomatik')], [1, t('Her zaman')], [2, t('Hiçbir zaman')]]), link(t('Yürütülebilir dosya güvenliği (SECURELOAD)…'), 'SECURELOAD'), link(t('Gizlilik…'), 'PRIVACY')]],
  ] },
  { id: 'user', label: t('Kullanıcı tercihleri'), groups: [
    [t('Windows standart davranışı'), [chk('DBLCLKEDIT', t('Çift tıklayınca düzenle')), chk('SHORTCUTMENU', t('Çizim alanında kısayol menüleri'), { rmb: true }), link(t('Sağ tık özelleştirme…'), '', { call: 'openRmbOptions' }), link(t('Klavye, fare ve menüleri özelleştir (CUI)…'), 'CUI')]],
    [t('Tekerlek ve orta düğme'), [range('ZOOMFACTOR', t('Yakınlaştırma hızı'), 3, 100), chk('ZOOMWHEEL', t('Tekerlek yönünü ters çevir')), chk('MBUTTONPAN', t('Orta düğmeyle kaydır'))]],
    [t('Ekleme ölçeği'), [sel('INSUNITSDEFSOURCE', t('Birimsiz kaynak birimi'), UNITS), sel('INSUNITSDEFTARGET', t('Birimsiz hedef çizim birimi'), UNITS), sel('INSUNITS', t('Bu çizimin birimi'), UNITS)]],
    [t('Çizgi kalınlığı'), [sel('LWDEFAULT', t('Varsayılan kalınlık'), () => LINEWEIGHTS.map((v) => [v, `${(v / 100).toFixed(2)} mm`])), range('VCLWSCALE', t('Ekran ölçeği (%)'), 25, 400, { step: 25 })]],
    [t('Komut satırı'), [bit('AUTOCOMPLETEMODE', 1, t('Otomatik tamamlama')), num('AUTOCOMPLETEDELAY', t('Öneri gecikmesi (saniye)')), num('CMDINPUTHISTORYMAX', t('Saklanan önceki girdi sayısı'))]],
  ] },
  { id: 'drafting', label: t('Çizim yardımı'), groups: [
    [t('AutoSnap ayarları'), [bit('AUTOSNAP', 1, t('İşaretçi')), bit('AUTOSNAP', 4, t('Mıknatıs')), bit('AUTOSNAP', 2, t('Yakalama ipucu')), chk('APBOX', t('Açıklık kutusunu göster'))]],
    [t('AutoSnap işaretçisi'), [range('VCSNAPSIZE', t('İşaretçi boyu'), 1, 20), col('VCSNAPCOLOR', t('İşaretçi rengi'))]],
    [t('Açıklık'), [range('APERTURE', t('Açıklık boyu (piksel)'), 1, 50)]],
    [t('AutoTrack ayarları'), [sel('TRACKPATH', t('Hizalama yolları'), [[0, t('Tam ekran')], [1, t('İzleme yolu yalnız imlece kadar')], [2, t('Polar yolu gizli')], [3, t('Kısa izleme yolu, polar yolu gizli')]]), bit('AUTOSNAP', 32, t('AutoTrack ipucunu göster')), col('VCTRACKCOLOR', t('İzleme yolu rengi'))]],
    [t('Diğer'), [link(t('Çizim ayarları (yakalama, ızgara, polar, dinamik giriş)…'), 'DSETTINGS')]],
  ] },
  { id: 'selection', label: t('Seçim'), groups: [
    [t('Seçim kutusu'), [range('PICKBOX', t('Seçim kutusu boyu (piksel)'), 0, 50)]],
    [t('Seçim kipleri'), [chk('PICKFIRST', t('Önce nesne, sonra komut')), chk('PICKADD', t('Tıklanan nesne seçime eklensin'), { on: 2 }), bit('PICKAUTO', 1, t('Boş yere tıklayınca seçim penceresi açılsın')), bit('PICKAUTO', 2, t('Nesne üzerinden sürükleyince de pencere açılsın')), bit('PICKAUTO', 4, t('Basılı tutup sürükleyince kement')), sel('PICKDRAG', t('Pencere çizimi'), [[0, t('İki tık')], [1, t('Basılı tut ve sürükle')], [2, t('İkisi de')]]), chk('PICKSTYLE', t('Grubu birlikte seç'))]],
    [t('Önizleme'), [bit('SELECTIONPREVIEW', 1, t('Komut yokken vurgula')), bit('SELECTIONPREVIEW', 2, t('Komut seçim isterken vurgula')), aci('SELECTIONEFFECTCOLOR', t('Seçim vurgusu rengi (ACI; 0: varsayılan)')), chk('SELECTIONAREA', t('Seçim alanını renkli göster')), range('SELECTIONAREAOPACITY', t('Seçim alanı opaklığı (%)'), 0, 100), aci('WINDOWAREACOLOR', t('Pencere seçimi rengi')), aci('CROSSINGAREACOLOR', t('Kesişen seçim rengi'))]],
    [t('Tutamaçlar'), [sel('GRIPS', t('Tutamaçları göster'), [[0, tc('ayar', 'Kapalı')], [1, t('Açık')], [2, t('Açık, parça ortaları da')]]), range('GRIPSIZE', t('Tutamaç boyu'), 1, 20), aci('GRIPCOLOR', t('Seçilmemiş tutamaç')), aci('GRIPHOT', t('Seçili tutamaç')), aci('GRIPHOVER', t('Üzerine gelinen tutamaç')), aci('GRIPCONTOUR', t('Tutamaç çerçevesi')), num('GRIPOBJLIMIT', t('Tutamaç gösterilecek en çok nesne'))]],
    [t('Hızlı özellikler'), [chk('QPMODE', t('Seçimde Hızlı Özellikler panelini aç'))]],
  ] },
];

export const optionChoices = (o) => (typeof o.options === 'function' ? o.options() : o.options);

/** Bu derlemede var olan sekmeler. hasCommand(ad): bağlantı düğmesinin komutu kayıtlı mı */
export function availableTabs({ sysvars = SYSVARS, hasCommand = () => true, hasCall = () => true, tabs = OPTION_TABS } = {}) {
  const ok = (o) => (o.kind === 'link' ? (o.call ? hasCall(o.call) : hasCommand(o.cmd)) : sysvars.has(o.sv));
  return tabs.map((x) => ({ ...x, groups: x.groups.map(([l, items]) => [l, items.filter(ok)]).filter(([, items]) => items.length) })).filter((x) => x.groups.length);
}

export const fold = (s) => String(s ?? '').toLocaleLowerCase('tr-TR').replace(/ı/g, 'i').normalize('NFD').replace(/[\u0300-\u036f]/g, '');

/** Arama: etiket, grup, sekme ya da değişken adı; boş sorgu → [] */
export function searchOptions(tabs, q) {
  const words = fold(q).split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const out = [];
  for (const tb of tabs) for (const [group, items] of tb.groups) for (const o of items) {
    const hay = fold(`${o.label} ${group} ${tb.label} ${o.sv || ''} ${o.cmd || ''}`);
    if (words.every((w) => hay.includes(w))) out.push({ tab: tb.id, tabLabel: tb.label, group, o });
  }
  return out;
}

const eq = (a, b) => (Array.isArray(a) && Array.isArray(b) ? a.length === b.length && a.every((x, i) => x === b[i]) : a === b);

/** Taslak: değişiklikler Uygula'ya kadar yalnız burada durur */
export class OptionDraft {
  constructor({ sysvars = SYSVARS, ctx = null } = {}) { this.sv = sysvars; this.ctx = ctx; this.map = new Map(); }
  get dirty() { return this.map.size > 0; }
  get(name) { return this.map.has(name) ? this.map.get(name) : this.sv.get(name, this.ctx); }
  /** Doğrular (geçersizde Error); güncel değere dönerse taslaktan düşer */
  set(name, v) {
    const n = this.sv.normalize(name, v);
    if (eq(n, this.sv.get(name, this.ctx))) this.map.delete(name); else this.map.set(name, n);
    return n;
  }
  /** Verilen değişkenleri varsayılana getirir (taslakta) */
  reset(names) { for (const n of names) { const e = this.sv.entry(n); if (e && !e.readOnly && e.default !== undefined) this.set(n, e.default); } }
  clear() { this.map.clear(); }
  /** Taslağı uygular → değişen adlar. Biri uygulanamazsa öncekiler geri alınır ve hata fırlatılır */
  apply(source = 'options') {
    const done = [];
    try {
      for (const [k, v] of this.map) { const old = this.sv.get(k, this.ctx); this.sv.set(k, v, { ctx: this.ctx, source }); done.push([k, old]); }
    } catch (err) {
      for (const [k, old] of done.reverse()) { try { this.sv.set(k, old, { ctx: this.ctx, source }); } catch { /* yok say */ } }
      throw err;
    }
    this.map.clear();
    return done.map(([k]) => k);
  }
}

/** Sekmedeki değiştirilebilir değişken adları (yinelenmeden) */
export const tabVars = (tb) => [...new Set(tb.groups.flatMap(([, items]) => items.filter((o) => o.sv && o.kind !== 'info').map((o) => o.sv)))];

// ---------------------------------------------------------------- profiller
export const PROFILES_KEY = 'voltcad.profiles';
export const OPT_FORMAT = 'voltcad-options';
export const OPT_MAX_BYTES = 256 * 1024;
export const DEFAULT_PROFILE = t('Varsayılan');
const MAX_PROFILES = 50;

/** Profile giren değişkenler: çizimde saklananlar ve kayıt güvenliği (local) hariç */
export function profileVars(sysvars = SYSVARS, tabs = OPTION_TABS) {
  const s = new Set();
  for (const tb of tabs) for (const [, items] of tb.groups) for (const o of items) {
    const e = o.sv && o.kind !== 'info' && !o.local ? sysvars.entry(o.sv) : null;
    if (e && !e.readOnly && e.scope !== 'drawing') s.add(o.sv);
  }
  return [...s];
}
export function snapshotOptions(sysvars = SYSVARS, ctx = null) {
  const out = {};
  for (const n of profileVars(sysvars)) { const v = sysvars.get(n, ctx); if (v !== undefined) out[n] = v; }
  return out;
}
/** Güvenilmeyen değerler → yalnız bilinen seçenekler, doğrulanmış. {values, skipped} */
export function cleanValues(raw, sysvars = SYSVARS) {
  const values = {}; let skipped = 0;
  const allow = new Set(profileVars(sysvars));
  if (raw && Object.hasOwn(raw, 'COLORTHEME') && !Object.hasOwn(raw, 'VCLIGHTBG')) raw = { ...raw, COLORTHEME: 0, VCLIGHTBG: raw.COLORTHEME }; // r5 öncesi profil: COLORTHEME çizim zeminiydi
  for (const [k, v] of Object.entries(raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {})) {
    if (!allow.has(k) || !['number', 'string'].includes(typeof v) || String(v).length > 500) { skipped++; continue; }
    try { values[k] = sysvars.normalize(k, v); } catch { skipped++; }
  }
  return { values, skipped };
}
export const cleanName = (s) => String(s ?? '').normalize('NFC').replace(/[\u0000-\u001f<>"\\/|*?:]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
const same = (a, b) => fold(a) === fold(b);

/** Depodan (bozuk olabilir) geçerli profil deposu */
export function normalizeProfiles(raw) {
  const items = [];
  for (const p of Array.isArray(raw?.items) ? raw.items.slice(0, MAX_PROFILES) : []) {
    const name = cleanName(p?.name);
    if (name && !items.some((x) => same(x.name, name))) items.push({ name, values: p.values && typeof p.values === 'object' ? p.values : {} });
  }
  if (!items.length) items.push({ name: DEFAULT_PROFILE, values: {} });
  const cur = items.find((x) => same(x.name, raw?.current));
  return { v: 1, current: (cur || items[0]).name, items };
}
export const findProfile = (S, name) => S.items.find((x) => same(x.name, name)) || null;
export function addProfile(S, name, values) {
  const n = cleanName(name);
  if (!n) throw new Error(t('Profil adı boş olamaz'));
  if (findProfile(S, n)) throw new Error(t('"{n}" adlı profil zaten var', { n }));
  if (S.items.length >= MAX_PROFILES) throw new Error(t('En çok {n} profil saklanabilir', { n: MAX_PROFILES }));
  const p = { name: n, values: { ...values } };
  S.items.push(p);
  return p;
}
export function renameProfile(S, old, name) {
  const p = findProfile(S, old), n = cleanName(name), q = findProfile(S, n);
  if (!p) return;
  if (!n) throw new Error(t('Profil adı boş olamaz'));
  if (q && q !== p) throw new Error(t('"{n}" adlı profil zaten var', { n }));
  if (S.current === p.name) S.current = n;
  p.name = n;
}
export function removeProfile(S, name) {
  const p = findProfile(S, name);
  if (!p) return;
  if (p.name === S.current) throw new Error(t('Geçerli profil silinemez'));
  S.items = S.items.filter((x) => x !== p);
}
export const exportProfileText = (p) => JSON.stringify({ format: OPT_FORMAT, version: 1, name: p.name, values: cleanValues(p.values).values }, null, 2);
/** @returns {{name: string, values: object, skipped: number}} */
export function parseProfileText(txt, sysvars = SYSVARS) {
  if (String(txt).length > OPT_MAX_BYTES) throw new Error(t('Profil dosyası çok büyük'));
  let j; try { j = JSON.parse(String(txt).replace(/^\ufeff/, '')); } catch { throw new Error(t('Profil dosyası okunamadı')); }
  if (j?.format !== OPT_FORMAT) throw new Error(t('Bu bir VoltCAD seçenek profili değil'));
  if (j.version !== 1) throw new Error(t('Profil daha yeni bir sürümle yazılmış'));
  const { values, skipped } = cleanValues(j.values, sysvars);
  return { name: cleanName(j.name) || t('İçe aktarılan'), values, skipped };
}
