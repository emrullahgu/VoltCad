// Çapraz kontrol — sonucun cümleleri. Aynı cümle pencerede arayüz dilinde, PDF / CSV'de çıktı dilinde kurulur. Saf mantık, DOM yok.
// Belge: docs/arastirma/2026-12-28-capraz-kontrol.md
import { t as tUi, tn as tnUi, fmtNum, tOut, tnOut, fmtNumOut } from '../i18n.js';
import { CERTAIN, UNREADABLE } from './values.js';

/** Okumanın kendisinden kuşkulanılan nedenler: "çelişki yok" cümlesi bunları gizlemez */
export const DOUBT = ['shifted', 'systematic', 'partial', 'doubtful', 'twins'];

/** Cümle takımı; t / tn: çeviri, fmt: sayı biçimi (arayüz ya da çıktı dili) */
function sentences(t, tn, fmt) {
  const num = (v) => fmt(+v, 3);
  const field = (x) => {
    if (x.feeder) return { section: t('besleme kablosu kesiti'), type: t('besleme kablosu tipi'), L: t('besleme uzunluğu') }[x.field];
    return {
      main: t('ana şalter akımı'), mainRcd: t('ana KAK'), In: t('koruma akımı'), curve: t('açma eğrisi'), section: t('kablo kesiti'), type: t('kablo tipi'), rcd: t('KAK'), phase: t('faz'), P: t('güç'), L: t('uzunluk'),
      nPriz: t('priz adedi'), nLight: t('armatür adedi'), sum: t('toplam güç'), demand: t('talep gücü'), parent: t('beslendiği pano'), name: t('pano adı'), no: t('linye numarası'), circuit: t('linye'), board: t('pano'),
    }[x.field];
  };
  /** Değer kısa ve ortak biçimde (özgün yazı values[].text içindedir) */
  function shown(x, o) {
    const v = o.v;
    switch (x.field) {
      case 'main': case 'In': return `${num(v)} A`;
      case 'P': case 'sum': case 'demand': return `${num(v)} kW`;
      case 'L': return `${num(v)} m`;
      case 'rcd': case 'mainRcd': return v.idn === 0 ? t('yok') : v.idn == null ? t('var (değeri yazmıyor)') : `${v.idn} mA${v.type ? ` ${v.type}` : ''}`;
      case 'phase': return v.n === 3 ? '3F' : v.ph || '1F';
      case 'section': return v.raw || `${v.n > 1 ? `${v.n}x` : ''}${v.n > 1 ? '(' : ''}${v.cores ? `${v.cores}x` : ''}${num(v.S)}${v.red.map((s) => `+${num(s)}`).join('')}${v.n > 1 ? ')' : ''} mm²`;
      case 'type': return v.join(' / ');
      case 'parent': return o.shown || o.text;
      case 'name': case 'no': return o.text.length <= 40 ? o.text : v;
      default: return String(v);
    }
  }
  function at(o, v) {
    if (o.computed) return t('satırların toplamı {v}', { v });
    const s = { schedule: t('pano cetvelinde {v}', { v }), diagram: t('tek hat şemasında {v}', { v }), riser: t('kolon şemasında {v}', { v }), plan: t('planda {v}', { v }), project: t('PANO verisinde {v}', { v }) }[o.source];
    return o.at ? t('{where} ({name} çıkışı)', { where: s, name: o.at }) : s;
  }
  const placeName = (s) => ({ schedule: t('pano cetveli'), diagram: t('tek hat şeması'), riser: t('kolon şeması'), plan: t('plan'), project: t('PANO verisi') }[s]);
  const names = (list) => [...new Set(list.map((o) => placeName(o.source)))].join(', ');

  const whereText = (x) => {
    const board = x.board || t('adı okunamayan pano');
    return x.child ? t('{board}, {name} çıkışı', { board, name: x.child }) : x.circuit ? t('{board}, linye {no}', { board, no: x.circuit }) : board;
  };
  /** Bir maddenin düz cümlesi */
  function message(x) {
    const where = whereText(x), f = field(x);
    if (x.outcome === 'conflict') {
      const gone = x.values.filter((o) => o.missing), have = x.values.filter((o) => !o.missing);
      let s = gone.length ? t('{where}: şurada var: {have}; şurada yok: {gone}.', { where, have: names(have), gone: names(gone) }) : null;
      if (!s) {
        const seen = new Set(), list = [];
        for (const o of have) { if (o.v == null || o.conf === 'unreadable') continue; const q = at(o, shown(x, o)); if (!seen.has(q)) { seen.add(q); list.push(q); } }
        s = t('{where}: {field} birbirini tutmuyor: {list}.', { where, field: f, list: list.join(', ') });
      }
      return x.conf === CERTAIN ? s : `${s} ${t('(Olası: okunan değerlerden biri kesin değil.)')}`;
    }
    if (x.outcome === 'same') return t('{where}: {field} aynı ({src}).', { where, field: f, src: names(x.values) });
    const why = reason(x.reason);
    return t('{where}: {field} karşılaştırılamadı ({src}): {why}.', { where, field: f, src: names(x.values), why });
  }
  /** Karşılaştırılamama nedeni */
  function reason(r) {
    return {
      single: t('yalnız bir yerde yazıyor'), unreadable: t('değer okunamadı'), notation: t('yazılışlar karşılaştırılabilir değil'), noname: t('belgenin pano adı okunamadı'),
      duplicate: t('aynı numara birden çok satırda geçiyor'), spare: t('yedek devre'), weak: t('plandaki numaranın linye olduğu kesin değil'), explained: t('güç çelişkisi giderilince yeniden bakılmalı'),
      systematic: t('sütun bütün linyelerde farklı: başka bir şeyi gösteriyor ya da yanlış okunmuş olabilir'), partial: t('belge bütünüyle okunmamış olabilir: birçok linyesi eksik görünüyor'),
      doubtful: t('okunan değerler kendi içinde tutarsız: sütun ya da birim yanlış anlaşılmış olabilir'), twins: t('aynı adı taşıyan iki belgenin içeriği büsbütün ayrı'), shifted: t('değerler komşu linyedekilerle aynı: numaralar bir belgede kaymış ya da yazılar yanlış linyeyle eşleşmiş olabilir'), absent: t('öteki belgelerde bu pano bulunamadı ya da adı okunamadı'),
    }[r];
  }
  function summaryText(q) {
    const k = DOUBT.reduce((a, r) => a + (q.reasons[r] || 0), 0), s = countText(q);
    return [s, k ? t('{k} maddede okuma kuşkulu: bunlara gözle bakın.', { k }) : '', q.unread ? tn('{n} belge okunamadı: içindekiler karşılaştırmaya girmedi.', q.unread) : ''].filter(Boolean).join(' ');
  }
  function countText({ compared, conflicts, unknown }) {
    if (!compared) return t('Karşılaştırılacak ortak bilgi bulunamadı; {m} madde karşılaştırılamadı.', { m: unknown });
    if (!conflicts) return t('Çelişki yok: {n} madde karşılaştırıldı, {m} madde karşılaştırılamadı.', { n: compared, m: unknown });
    return t('{c} çelişki bulundu: {n} madde karşılaştırıldı, {m} madde karşılaştırılamadı.', { c: conflicts, n: compared, m: unknown });
  }
  const unreadText = (x) => (x.area ? (x.kind === 'schedule' ? t('Elle gösterilen alanda pano cetveli okunamadı.') : t('Elle gösterilen alanda tek hat şeması okunamadı.')) : x.skipped ? t('{space} paftasındaki plan karşılaştırmaya katılmadı: linyeleri başka bir çizim alanından okundu.', { space: x.space || 'Model' })
    : x.kind === 'schedule' ? t('{name}: cetvel başlığı var, satırları okunamadı.', { name: x.name }) : t('{name}: tek hat şeması başlığı var, çıkışları okunamadı.', { name: x.name }));

  /** Belgenin durumu ve nedenleri */
  const statusName = (s) => ({ ok: t('okundu'), part: t('kısmen'), none: t('okunamadı') }[s]);
  const whyDoc = (w) => ({
    noname: () => t('pano adı okunamadı'), guessed: () => t('pano adı yazmıyor, içeriğinden eşleştirildi'), nameweak: () => t('pano adı kesin değil'),
    rows: () => tn('{n} satır okunamadı', w.n), cells: () => tn('{n} değer okunamadı', w.n), gap: () => t('linye numaraları arasında boşluk var: satır atlanmış olabilir'),
    symbols: () => t('sembollerin bir bölümü hiçbir linyeye bağlanamadı'), doubt: () => tn('{n} maddede okuma kuşkulu', w.n),
  }[w.code]());
  const confName = (o) => (o.missing ? t('yok') : o.conf === CERTAIN ? t('kesin okundu') : o.conf === UNREADABLE ? t('okunamadı') : t('olası'));
  /** Bir tarafın çizimde yazdığı biçim */
  const found = (x, o) => (o.missing ? t('bu belgede yok') : o.computed ? t('satırların toplamı {v}', { v: shown(x, o) }) : o.text || (o.v != null ? shown(x, o) : t('okunamadı')));
  const severityName = (s) => ({ 1: t('Önemli'), 2: t('Orta'), 3: t('Düşük') }[s] || '');
  return { t, tn, field, shown, placeName, whereText, message, reason, summaryText, unreadText, statusName, whyDoc, confName, found, severityName };
}
export const UI = sentences(tUi, tnUi, fmtNum), OUT = sentences(tOut, tnOut, fmtNumOut);
