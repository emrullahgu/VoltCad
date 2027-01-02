// Metraj / keşif özeti: pano projesinden kablolar ve koruma elemanları + çizimdeki sembol adetleri
import { computeProject, newPanel, rcdShown, mainRcdLabel, panelNet } from './panel.js';
import { isMccbRow } from './selectivity.js';
import { buswayLen } from './sc60909.js';
import { SYMBOLS, DYNAMIC_SYMBOLS } from './symbols.js';
import { insertCount, blockLabel } from './count.js';
import { effectiveBlockName } from './dxf/effname.js';
import { registry as EXT } from './ext-api.js';
import { cableConflicts, stripParallel } from './cabletext.js';
import { tOut, N_, numLocale, getOutLang, fmtNum, fmtNumOut } from './i18n.js';
import { csvRow, csvCellQ, csvDec } from './csvout.js';
import { srcOut } from './i18nout.js';
import { round } from './report-round.js';
import { textUnits } from './pdftext.js';
import { spdOf } from './net/protection.js';
import { diagramClassifier, legendText } from './diagsym.js';
import { scheduleDrift, driftNote } from './autocircuit.js';
import { unitToMeter } from './calc.js';
import { fold } from './prices.js';
import { tagDrawing } from './panelmark.js';
import { getAttr, symbolInfo } from './electrical.js';
import { curveShown, rcdTypeShown, lacks } from './readmark.js';

/** Dinamik sembollerin metraj adları (ad — durum): adlar Türkçe saklanır, belgeye bu anahtarlarla çevrilir (srcOut) */
export const DYN_ITEMS = [
  N_('Priz — Topraklı'), N_('Priz — Çift'), N_('Priz — Etanj'), N_('Priz — Trifaze'),
  N_('Anahtar — Adi'), N_('Anahtar — Komütatör'), N_('Anahtar — Vavien'), N_('Anahtar — Buton'),
  N_('Armatür — LED panel'), N_('Armatür — Lineer'), N_('Armatür — Spot'), N_('Armatür — Aplik'), N_('Armatür — Acil'),
  N_('Koruma elemanı — MCB'), N_('Koruma elemanı — KAK'), N_('Koruma elemanı — Sigorta'), N_('Koruma elemanı — Kontaktör'),
];

// paralel kablo sayısı (devre / besleme alanı n; boyutlandırma motoru yazar): metraj boyu n·L
export const parallelCount = (c) => Math.max(1, Math.round(+c?.n || 1));
/** Hattın metraj boyu [m] (METRAJ, MALIYET, malzeme listesi): kabloda n·L; bara kanalı tek hattır, atamadan önceki kablonun paralel sayısı çarpılmaz (n satırda kalır: kabloya dönülünce yine geçerli) */
export const lineLen = (c) => (c?.busway ? buswayLen(c) || 0 : (+c?.L || 0) * parallelCount(c));
/** Metraj hat adı: bara kanalı atanmış satırda tip adı, değilse kablo adı */
export const lineName = (c) => (c?.busway?.name || c?.busway?.type ? String(c.busway.name || c.busway.type) : perCable(c));
/** Devrenin koruması tek cihaz mı (katalogdan atanmış RCBO: src/catalog.js applyDevice iki alana aynı kaydı yazar); In: kullanılan anma akımı */
export const isRcbo = (c, In = c.In) => !!(c.rcd && c.catalogId && c.rcdCatalogId === c.catalogId) && !isMccbRow({ ...c, InUsed: In });
/** Paralel hatta metraj n·L olduğundan addaki paralel sayısı atılır: "2x(5x120)", "NYY 5x120 (2 paralel)" → "NYY 5x120" (tek damarlı takım "4x(1x240)" kalır) */
function perCable(c) {
  const s = c?.cable;
  if (!(parallelCount(c) > 1) || !s) return s;
  return stripParallel(s);
}
/** Kablo kalem anahtarı: yazım farkları aynı kalemde toplanır (kayıtlı fiyat eşlemeleri bu anahtarla tutulur, biçimi değişmez) */
const normCable = (s) => String(s || '').trim().replace(/\s+/g, ' ').replace(/[xX×]/g, 'x').replace(/(\d)\.(\d)/g, '$1,$2') || '(tanımsız)';
/** Kalemin yazılan adı: yalnız damar × kesit çarpısı küçülür, tip kodundaki X kalır ("N2XH 5X16" → "N2XH 5x16") */
export const cableTitle = (s) => String(s || '').trim().replace(/\s+/g, ' ').replace(/(\d ?)[xX×](?= ?[\d(])/g, '$1x').replace(/(\d)\.(\d)/g, '$1,$2') || '(tanımsız)';

/** Blok yapılmadan plana dizilmiş sembol listesi (yalnız uyarı için; blok hâlindeki lejantı diagsym.js isLegend ayırır) */
const LEGEND_LAYER = /lejant|legend/;
/** Tadilat projesi: "mevcut" / "sökülecek" adlı katman (yalnız uyarı için; katman adı sayımı değiştirmez) */
const OLD_LAYER = /mevcu[td]|sokul|sokum|exist|demol|demont|abbruch|bestand|демонт|существ/;

/**
 * Şema ve pafta öğelerinin süzgeci (METRAJ ve MALIYET ortak; kural src/diagsym.js): skip(e, kap) doğruysa sembol sayılmaz.
 * diag: {n, sld} cetvelden sayılan tek hat sembolleri, panel: cetveldeki panonun plandaki sembolü, drawn: öbür şema öğeleri, unsure: sayılan ama emin olunamayan adet,
 * dev: ağ modelinden sayılan cihazın plandaki sembolü (devs: sourceDevices; modeldeki adetten fazlası yine sayılır),
 * xref: sayılmayan dış referans çizimleri, old: katmanı mevcut / sökülecek adlı olup sayılan semboller {katman → adet}
 */
export function diagramFilter(doc, list, devs = []) {
  const kindOf = diagramClassifier(doc, list), diag = { n: 0, unsure: 0, panel: 0, dev: 0, sld: new Map(), drawn: new Map(), xref: new Set(), old: new Map(), legend: new Map(), loose: new Map() };
  const left = {};
  for (const d of devs) for (const s of DEV_SYMBOLS[d.kind] || []) left[s] = (left[s] || 0) + 1;
  const skip = (e, box = null) => {
    const k = kindOf(e, box), n = insertCount(e), add = (m) => { const b = effectiveBlockName(doc, e.name); m.set(b, (m.get(b) || 0) + n); };
    const b = !k || k === 'unsure' ? effectiveBlockName(doc, e.name) : '';
    if (left[b] >= n) { left[b] -= n; diag.dev += n; return true; }
    if (k === 'diagram') { diag.n += n; add(diag.sld); } else if (k === 'drawn') add(diag.drawn); else if (k === 'legend') add(diag.legend); else if (k === 'panel') diag.panel += n; else if (k === 'unsure' && list.length) diag.unsure += n;
    if (k === 'xref') diag.xref.add(e.name); else if ((!k || k === 'unsure') && !/^\*/.test(e.name) && OLD_LAYER.test(fold(e.layer))) diag.old.set(e.layer, (diag.old.get(e.layer) || 0) + n);
    if (!k && !box && LEGEND_LAYER.test(fold(e.layer)) && symbolInfo(e.name) && !getAttr(e, 'DEVRE')) add(diag.loose);
    return !!k && k !== 'unsure';
  };
  return { diag, skip };
}
const symList = (m, T) => [...m].map(([k, n]) => `${n} × ${T(blockLabel(k))}`).join(', ');
/** Şema sembolü notları (METRAJ ve MALIYET ortak). T: tOut / t; diag: diagramFilter */
export const diagramNotes = ({ n, unsure, panel, dev, sld, drawn, xref, old, legend, loose }, T = tOut) => [
  ...(n ? [T(N_('Tek hat şemasındaki semboller malzeme sayılmadı: {n} adet ({list}). Bu cihazlar pano cetvelinden sayılır; şemada olup cetvelde bulunmayanı elle ekleyin.'), { n, list: symList(sld, T) })] : []),
  ...(drawn.size ? [T(N_('Şema ve pano görünüşü öğeleri malzeme sayılmadı: {list}. Başka satırda bulunmayan malzemeyi elle ekleyin.'), { list: symList(drawn, T) })] : []),
  ...(legend?.size ? [legendText(legend, T)] : []),
  ...(loose?.size ? [T(N_('DİKKAT: lejant katmanında blok yapılmadan duran, devresi olmayan semboller de sayıldı: {list}. Sembol listesinin parçasıysa metrajdan çıkarın.'), { list: symList(loose, T) })] : []),
  ...(unsure ? [T(N_('DİKKAT: tek hat katmanındaki {n} sembolün programın şemasına ait olup olmadığı anlaşılamadı; metraja sayıldı. Pano satırlarıyla çift sayımı denetleyin.'), { n: unsure })] : []),
  ...(xref?.size ? [T(N_('Dış referans çizimleri malzeme sayılmadı: {list}. İçlerindeki semboller bu metrajda yoktur.'), { list: [...xref].join(', ') })] : []),
  ...(old?.size ? [T(N_('DİKKAT: adı mevcut ya da sökülecek tesisi gösteren katmanlardaki semboller de sayıldı: {list}. Yeni malzeme değilse metrajdan çıkarın.'), { list: [...old].map(([k, m]) => `${k} (${m})`).join(', ') })] : []),
  ...(dev ? [T(N_('Plandaki trafo ve evirici sembolleri ayrıca sayılmadı: {n} adet. Bu cihazlar "Kaynak cihazları" grubundadır.'), { n: dev })] : []),
  ...(panel ? [T(N_('Plandaki pano sembolleri ayrıca sayılmadı: {n} adet. Bu panolar "Dağıtım panosu" satırındadır.'), { n: panel })] : []),
];

/** Çizimden aktarılmamış değişiklik (silinen / başka panoya geçen devre, değişen boy): kablo ve şalt adetleri cetvelden geldiği için eskidir */
export function driftNotes(list, doc, T = tOut) {
  const d = doc && list.length ? scheduleDrift(doc, list, { unitM: unitToMeter(doc.units ?? 4) }) : [];
  return d.length ? [T(N_('DİKKAT: {note}. Kablo, şalt ve pano miktarları cetveldeki eski değerlerdir.'), { note: driftNote(d, T) })] : [];
}

/** Kaynak türü → metraj kalemi (Türkçe saklanır) ve çizimdeki karşılığı olan semboller */
const DEV_ITEMS = { trafo: N_('Transformatör {S} kVA'), gen: N_('Jeneratör {S} kVA'), ups: N_('Kesintisiz güç kaynağı (KGK) {S} kVA'), pv: N_('FV evirici {S} kVA'), storage: N_('Depolama eviricisi {S} kVA') };
export const DEV_SYMBOLS = { trafo: ['VC_TRAFO'], pv: ['VC_FV_EVIRICI'] };
/** Elle eklenmiş kaynak cihazı adı (aynı tür otomatik sayılıyorsa çift sayım uyarısı); "frekans çevirici" FV eviricisi değildir */
const DEV_WORDS = { trafo: /trafo|transform/, gen: /jenerat|generat/, ups: /kgk|kesintisiz|\bups\b/, pv: /(?<![cç])evirici|inverter/, storage: /depolama|storage/ };
/**
 * Trafo, jeneratör, KGK ve eviriciler: pano kaynağı (src) ile ağ modelinin ek kaynaklarından sayılır (METRAJ ve MALIYET ortak).
 * net: çizimin ağ verisi; verilmezse açık projeninki. Gücü girilmemiş cihaz "?" ile yazılır.
 * @returns {{kind: string, name: string, item: string, S: number}[]}
 */
export function sourceDevices(src, net = panelNet()) {
  const dev = (kind, S, name = '') => ({ kind, name, S: +S > 0 ? +S : 0, item: DEV_ITEMS[kind].replace('{S}', +S > 0 ? String(round(+S, 3)).replace('.', ',') : '?') });
  return [...(+src?.Sr > 0 ? [dev('trafo', src.Sr)] : []), ...(net?.sources || []).filter((s) => s && (DEV_ITEMS[s.kind] || s.kind === 'mvtrafo')).map((s) => dev(s.kind === 'mvtrafo' ? 'trafo' : s.kind, s.params?.Sr, s.name || s.id))];
}
const COUPLER_ITEM = N_('Kuplaj şalteri (anma akımı girilmemiş) {poles}');
/** Ağ modelindeki kuplaj şalterleri (METRAJ ve MALIYET ortak). Anma akımı modelde yoktur: kalem adında yazılır, fiyatı kullanıcı verir. @returns {{name: string, item: string, poles: string}[]} */
export function couplerDevices(net = panelNet()) {
  return (net?.couplings || []).filter(Boolean).map((c) => { const poles = c.poles ? `${c.poles}P` : '?P'; return { name: c.name || c.id, item: COUPLER_ITEM.replace('{poles}', poles), poles }; });
}
/** Kuplaj şalterlerinin nasıl sayıldığı ve sayılmayan kaynak giriş şalterleri */
export function couplerNotes(cps, net = panelNet(), T = tOut) {
  const inc = (net?.sources || []).filter((s) => s && (DEV_ITEMS[s.kind] || s.kind === 'mvtrafo')).map((s) => s.name || s.id);
  return [
    ...(cps.length ? [T(N_('DİKKAT: kuplaj şalterleri ({list}) ağ modelinden adet olarak sayıldı; anma akımı projede yok, kalemi ve fiyatını kendiniz belirleyin.'), { list: cps.map((c) => c.name).join(', ') })] : []),
    ...(inc.length ? [T(N_('DİKKAT: ağ modelindeki ek kaynakların ({list}) giriş şalterleri ayrıca sayılmadı; panonun ana şalterinden ayrı bir cihazsa ek kalem olarak elle ekleyin.'), { list: inc.join(', ') })] : []),
  ];
}
/** Kaynak cihazlarının nasıl sayıldığı ve sayılamayan OG donanımı; extra: elle eklenen kalemler; T: çıktı tOut, ekran t */
export function sourceNotes(devs, extra = [], T = tOut) {
  if (!devs.length) return [];
  const kva = (S) => (S > 0 ? ` ${(T === tOut ? fmtNumOut : fmtNum)(S, 1, { group: true })} kVA` : '');
  const twice = extra.filter((x) => x.item && devs.some((d) => DEV_WORDS[d.kind].test(fold(x.item)))).map((x) => x.item);
  return [
    T(N_('Kaynak cihazları pano kaynağından ve ağ modelinden sayıldı: {list}. Aynı cihaz çizimde başka bir blokla da duruyorsa birini, dağıtım şirketine aitse cihazı düşün.'), { list: devs.map((d) => `${d.name || T(N_('Trafo'))}${kva(d.S)}`).join(', ') }),
    ...(devs.some((d) => d.kind === 'trafo') ? [T(N_('DİKKAT: OG hücresi, OG kablosu ve topraklama malzemesi projede adet olarak tanımlı olmadığından sayılmadı; ek kalem olarak elle ekleyin.'))] : []),
    ...(twice.length ? [T(N_('DİKKAT: elle eklenen {list} otomatik sayılan kaynak cihazıyla aynı olabilir. Çift sayılıyorsa elle ekleneni silin.'), { list: twice.map((s) => `"${s}"`).join(', ') })] : []),
  ];
}

/** Eksik sayılan ya da adı kesitiyle uyuşmayan hatlar (METRAJ ve MALIYET ortak); T: çıktı tOut, ekran t. Adı yazılmamış beslemede 0 m kablosuz bağlantıdır */
export function lineNotes(list, T = tOut) {
  const diff = [], noLen = [], unread = [];
  for (const pn of list) {
    for (const c of pn.circuits || []) {
      if (!c.busway && cableConflicts(c).length) diff.push(`${pn.name}/${c.no}`);
      if (+c.P > 0 && !(lineLen(c) > 0)) noLen.push(`${pn.name}/${c.no}`);
      if (lacks(c, 'phase') || lacks(c, 'rcd')) unread.push(`${pn.name}/${c.no}`);
    }
    if (pn.feeder && !pn.feeder.busway && cableConflicts(pn.feeder).length) diff.push(T(N_('{no} beslemesi'), { no: pn.name }));
    const f = pn.feeder;
    if (f && !(lineLen(f) > 0) && (lineName(f) || String(f.L ?? '').trim() !== '0')) noLen.push(T(N_('{no} beslemesi'), { no: pn.name }));
  }
  return [
    ...(diff.length ? [T(N_('DİKKAT: kablo adı hesap kesitiyle uyuşmayan hatlar: {list}. Metraj addaki kabloyu sayar.'), { list: diff.join(', ') })] : []),
    ...(noLen.length ? [T(N_('DİKKAT: boyu girilmemiş hatlar metraja girmedi: {list}.'), { list: noLen.join(', ') })] : []),
    ...(unread.length ? [T(N_('DİKKAT: fazı ya da KAK’ı çizimden okunamayan ve girilmeyen devreler: {list}. Şalterleri tek fazlı sayıldı, KAK’ları sayılmadı.'), { list: unread.join(', ') })] : []),
  ];
}

/** Beslemenin miktar satırı var mı: adı yazılmamış ama boyu olan hat "(tanımsız)" adıyla sayılır (devrelerle aynı) */
export const hasLine = (f) => !!(lineName(f) || +f?.L > 0);

/**
 * Yeni çizimin hiç dokunulmamış tek panosu (devresi yok, alanları varsayılan) malzeme değildir: sayılan panolar ve notu (METRAJ ve MALIYET ortak).
 * @returns {{list: object[], notes: (T: Function) => string[]}}
 */
export function countedPanels(list) {
  const p = list.length === 1 && !list[0].circuits?.length && !list[0].parent ? list[0] : null, d = p && newPanel();
  const same = (a, b) => a === b || ((a == null || a === '') && (b == null || b === ''));
  const bare = !!p && Object.keys({ ...d, ...p }).every((k) => k === 'uid' || k === 'circuits' || (k === 'feeder' ? Object.keys({ ...d.feeder, ...p.feeder }).every((q) => same(p.feeder?.[q], d.feeder[q])) : same(p[k], d[k])));
  return bare ? { list: [], notes: (T) => [T(N_('Devresi olmayan boş pano ({name}) ve ana şalteri sayılmadı.'), { name: p.name })] } : { list, notes: () => [] };
}
/**
 * @param {object[]} list pano listesi
 * @param {CadDocument|null} doc sembol sayımı için
 * @returns {{rows: {grp:string,item:string,qty:number,unit:string,note?:string}[], notes:string[]}}
 */
export function projectBoq(all, doc = null, src = null) {
  const { list, notes: bare } = countedPanels(all);
  const rows = [];
  const add = (map, key, qty) => map.set(key, (map.get(key) || 0) + qty);
  const cables = new Map(), titles = new Map(), mcb = new Map(), rcd = new Map(), rcbo = new Map(), mains = new Map(), spd = new Map();
  const addCable = (c) => { const k = normCable(lineName(c)); if (!titles.has(k)) titles.set(k, cableTitle(lineName(c))); add(cables, k, lineLen(c)); };
  const device = (curve, In, three, row) => (isMccbRow({ ...row, InUsed: In }) ? tOut('Kompakt şalter (MCCB) {In} A {poles}', { In, poles: three ? '3P' : '1P' }) : tOut('Otomatik sigorta (MCB) {curve}{In} A {poles}', { curve, In: In ?? '?', poles: three ? '3P' : '1P' }));
  const res = list.length ? computeProject(list, src) : new Map();
  for (const pn of list) {
    const r = res.get(pn.name);
    pn.circuits.forEach((c, ci) => {
      addCable(c);
      const row = r?.rows[ci];
      const In = row?.InUsed ?? (+c.In || null);
      const three = c.phase === '3F';
      const k = rcdShown(c);
      if (isRcbo(c, In)) { add(rcbo, tOut('Kaçak akım korumalı otomatik sigorta (RCBO) {c} A {i} mA {x} tipi {p}', { c: `${curveShown(c)}${In ?? '?'}`, i: k.IdN, x: k.type, p: three ? '4P' : '2P' }), 1); return; }
      add(mcb, device(curveShown(c), In, three, c), 1);
      if (k) add(rcd, tOut('Kaçak akım rölesi (KAK) {idn} mA {type} tipi {poles}', { idn: k.IdN, type: k.type, poles: three ? '4P' : '2P' }), 1);
    });
    for (const v of r?.rows || []) if (v.virtual) add(mcb, device(curveShown(v, 'C'), v.InUsed, true, v), 1); // tali pano çıkış koruması
    if (hasLine(pn.feeder)) addCable(pn.feeder);
    if (r?.main) add(mains, tOut('Pano ana şalteri 3x{In} A', { In: r.main }), 1);
    if (mainRcdLabel(pn)) add(rcd, tOut('Kaçak akım rölesi (KAK) {idn} mA {type} tipi 4P (pano girişi)', { idn: +pn.mainRcd, type: rcdTypeShown(pn, 'mainRcdType') }), 1);
    if (spdOf(pn)) add(spd, tOut('Aşırı gerilim koruma cihazı (SPD) Tip {type}', { type: spdOf(pn).type }), 1);
  }
  const sortTr = (a, b) => a[0].localeCompare(b[0], 'tr', { numeric: true });
  for (const [k, v] of [...cables].sort(sortTr)) rows.push({ grp: tOut('Kablolar'), item: titles.get(k), qty: round(v, 3), unit: 'm' });
  for (const [k, v] of [...mains].sort(sortTr)) rows.push({ grp: tOut('Şalt'), item: k, qty: v, unit: tOut('adet') });
  for (const [k, v] of [...mcb].sort(sortTr)) rows.push({ grp: tOut('Şalt'), item: k, qty: v, unit: tOut('adet') });
  for (const [k, v] of [...spd].sort(sortTr)) rows.push({ grp: tOut('Şalt'), item: k, qty: v, unit: tOut('adet') });
  for (const [k, v] of [...rcd].sort(sortTr)) rows.push({ grp: tOut('Şalt'), item: k, qty: v, unit: tOut('adet') });
  for (const [k, v] of [...rcbo].sort(sortTr)) rows.push({ grp: tOut('Şalt'), item: k, qty: v, unit: tOut('adet') });
  const net = doc?.net ?? panelNet(), cps = couplerDevices(net), cpQty = new Map();
  for (const c of cps) add(cpQty, c.item, 1);
  for (const [k, v] of cpQty) rows.push({ grp: tOut('Şalt'), item: srcOut(k), qty: v, unit: tOut('adet'), note: cps.filter((c) => c.item === k).map((c) => c.name).join(', ') });
  const devs = sourceDevices(src, net), devQty = new Map();
  for (const d of devs) add(devQty, d.item, 1);
  for (const [k, v] of devQty) rows.push({ grp: tOut('Kaynak cihazları'), item: srcOut(k), qty: v, unit: tOut('adet'), note: devs.filter((d) => d.item === k && d.name).map((d) => d.name).join(', ') });
  if (list.length) rows.push({ grp: tOut('Pano'), item: tOut('Dağıtım panosu'), qty: list.length, unit: tOut('adet'), note: list.map((p) => p.name).join(', ') });
  // eklenti metraj bölümleri (registerBoqSection); kendi saydıkları bloklar genel sembol sayımına girmez
  const skip = new Set(), extNotes = [], D = doc && diagramFilter(doc, all, devs);
  if (doc) for (const fn of EXT.boqSections || []) { try { const r = fn(doc); if (!r) continue; rows.push(...(r.rows || [])); extNotes.push(...(r.notes || [])); for (const n of r.skipBlocks || []) skip.add(n); } catch (err) { extNotes.push(tOut('Eklenti metraj bölümü alınamadı: {msg}', { msg: err.message })); /* eklenti hatası metrajı engellemez */ } }
  if (doc) {
    const lbl = new Map([...SYMBOLS, ...DYNAMIC_SYMBOLS].map((s) => [s.name, srcOut(s.label)]));
    const sym = new Map();
    for (const id of doc.order) {
      const e = doc.items.get(id)?.e;
      if (!e || e.type !== 'INSERT') continue;
      const bn = effectiveBlockName(doc, e.name); // Ü2.10a: dinamik blok örneği kaynak adıyla
      if (bn.startsWith('*') || skip.has(bn) || doc.blocks?.get(e.name)?._countTable) continue; // sayım tablosu malzeme değildir (count.js)
      const n = insertCount(e); // MINSERT: sütun × satır (count.js ortak kuralı)
      if (D.skip(e)) continue;
      const dyn = DYNAMIC_SYMBOLS.find((d) => d.name === e.name);
      const name = dyn ? srcOut(`${dyn.label.replace(' (dinamik)', '')} — ${e._state || dyn.states[0][0]}`) : lbl.get(bn) || bn;
      add(sym, `${name}\0${dyn || lbl.has(bn) ? 's' : 'b'}`, n); // sembolün adını taşıyan kullanıcı bloğu ayrı kalemdir
    }
    for (const [k, v] of [...sym].sort(sortTr)) rows.push({ grp: tOut('Semboller / bloklar'), item: k.split('\0')[0], qty: v, unit: tOut('adet') });
  }
  const notes = [
    ...bare(tOut), ...driftNotes(list, doc), ...lineNotes(list), ...sourceNotes(devs), ...couplerNotes(cps, net),
    tOut('Kablo boyları pano cetvelindeki L değerlerinden (güzergâhtan alınmışsa güzergâh payı dahil; paralel kablolu hatlarda n·L) toplanmıştır; pano içi bağlantı payı eklenmemiştir.'),
    tOut('Her işaretli devre için ayrı KAK kabul edilmiştir (1F: 2P, 3F: 4P); anma kaçak akımı ve tipi (AC/A/F/B) cetveldeki değerdir. Ana şalter tipi (MCB/MCCB/yük ayırıcı) projede ayrıca belirtilmelidir.'),
    ...(rcbo.size ? [tOut('Katalogdan RCBO atanmış devreler tek cihaz sayılmıştır; bu devreler için ayrıca otomatik sigorta ve KAK yazılmaz.')] : []),
    ...(D ? diagramNotes(D.diag) : []),
    ...extNotes,
  ];
  return { rows, notes };
}

export function boqCsv(b) {
  const head = [tOut('Grup'), tOut('Kalem'), tOut('Miktar'), tOut('Birim'), tOut('Not')];
  const f = (v) => (typeof v === 'number' ? String(round(v, 3)).replace('.', csvDec()) : v);
  const lines = [head, ...b.rows.map((r) => [r.grp, r.item, f(r.qty), r.unit, r.note || '']), [], ...b.notes.map((n) => [tOut('Not'), n])];
  return '﻿' + lines.map((r) => csvRow(r, csvCellQ)).join('\r\n');
}

/** Çizime metraj tablosu (çizgi + yazı); mark: src/ext/placed.js boqMark (tablo sonradan eskiyince bildirilir, SEMAGUNCELLE yerinde yeniler) */
export function boqEntities(doc, b, at, h, mark = '') {
  const LY = 'E-METRAJ';
  if (!doc.layers.has(LY)) doc.addLayer(LY, '#00ffff');
  const E = [];
  const line = (x1, y1, x2, y2) => E.push({ type: 'LINE', layer: LY, colorIndex: 256, startPoint: { x: x1, y: y1, z: 0 }, endPoint: { x: x2, y: y2, z: 0 } });
  // maxW: hücreye sığmayan metin (uzun blok adı, Almanca / Rusça kalem) komşu sütuna taşmasın, yatayda daralsın
  const text = (s, x, y, th = h, ha = 0, maxW = 0) => E.push({ type: 'TEXT', layer: LY, colorIndex: 256, text: String(s), startPoint: { x, y }, endPoint: { x, y }, textHeight: th, rotation: 0, xScale: maxW ? +Math.min(1, maxW / Math.max(1e-9, (textUnits(s) / 1000) * (th / 0.718))).toFixed(4) : 1, halign: ha, valign: 0 });
  const cols = [4, 34, 9, 6];
  const tw = cols.reduce((a, c) => a + c, 0) * h, rowH = h * 1.8;
  const [x0] = at; let y = at[1];
  text(tOut('METRAJ / KEŞİF ÖZETİ'), x0, y + h * 1.2, h * 1.4);
  const data = [[tOut('No'), tOut('Kalem'), tOut('Miktar'), tOut('Birim')]];
  let grp = null, n = 0;
  const grpRows = [];
  for (const r of b.rows) {
    if (r.grp !== grp) { grp = r.grp; grpRows.push(data.length); data.push(['', grp.toLocaleUpperCase(numLocale(getOutLang())), '', '']); }
    data.push([String(++n), r.item, r.qty.toLocaleString(numLocale(getOutLang()), { maximumFractionDigits: 3 }), r.unit]);
  }
  const top = y;
  line(x0, y, x0 + tw, y);
  data.forEach((r) => {
    let cx = x0;
    r.forEach((s, k) => { const right = k === 2; text(s, right ? cx + cols[k] * h - h * 0.4 : cx + h * 0.4, y - rowH + h * 0.5, h * 0.85, right ? 2 : 0, (cols[k] - 0.8) * h); cx += cols[k] * h; });
    y -= rowH; line(x0, y, x0 + tw, y);
  });
  let cx = x0;
  for (let k = 0; k <= cols.length; k++) { line(cx, top, cx, y); if (k < cols.length) cx += cols[k] * h; }
  b.notes.forEach((t, i) => text(tOut('Not {n}: {text}', { n: i + 1, text: t }), x0, y - h * (1.6 + i * 1.4), h * 0.75));
  return tagDrawing(E, at, h, mark, E[0]);
}

// Maliyet (src/boqcost.js) aynı kablo adı normalleştirmesini kullanır
export { normCable };
