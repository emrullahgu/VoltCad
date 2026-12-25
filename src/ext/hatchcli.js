// -HATCH: taramanın kutusuz sürümü (AutoCAD istem sırası). Ayarlar HP* sistem değişkenlerinde; kurucu hatch2 buildHatches
import { registerCommand, registerTool, registry, getSysvar, setSysvar } from '../ext-api.js';
import { prompt, promptTool, fmtNum, kwLabel } from '../prompt.js';
import { askObjects } from '../commands/util.js';
import { currentHatchSettings, lookup } from './hatch2.js';
import { alreadyPicked, boundaryOk, boundaryIdsFor, addHatchesOrdered } from './hatch3.js';
import { reportRegion } from './gaptol.js';
import { regionsOfObjects } from '../hatchselect.js';
import { builderRing, findRegionAt } from '../hatchassoc.js';
import { t, tn } from '../i18n.js';

const MAIN = [
  { key: 'Properties', tr: 'Özellikler', id: 'props' }, { key: 'Select objects', tr: 'Nesne seç', id: 'select' }, { key: 'Advanced', tr: 'Gelişmiş', id: 'adv' },
  { key: 'DRaw order', tr: 'Çizim sırası', id: 'order' }, { key: 'Origin', tr: 'Orijin', id: 'origin' }, { key: 'LAyer', tr: 'Katman', id: 'layer' }, { key: 'Undo', tr: 'geriaL', id: 'undo' },
];
// Türkçe kısaltmalar AutoCAD harflerini (I A G H; N B F H D) gölgelememeli
const ADV = [{ key: 'Island detection', tr: 'aDa algılama', id: 'island' }, { key: 'Associative', tr: 'iLişkili', id: 'assoc' }, { key: 'Gap tolerance', tr: 'Boşluk toleransı', id: 'gap' }, { key: 'separate Hatches', tr: 'aYrı taramalar', id: 'sep' }];
const YN = [{ key: 'Yes', tr: 'Evet', id: 'yes' }, { key: 'No', tr: 'Hayır', id: 'no' }];
const STYLE = [{ key: 'Normal', tr: 'Normal', id: 0 }, { key: 'Outer', tr: 'Dış', id: 1 }, { key: 'Ignore', tr: 'Yoksay', id: 2 }];
const ORDER = [{ key: 'do Not assign', tr: 'Atama', id: 0 }, { key: 'send to Back', tr: 'arkayaGönder', id: 1 }, { key: 'bring to Front', tr: 'Öne getir', id: 2 }, { key: 'send beHind boundary', tr: 'sınırın arKasına', id: 3 }, { key: 'bring in front of bounDary', tr: 'sınırın önÜne', id: 4 }];

registerCommand(['-HATCH', '-H', '-BHATCH', '-TARA'], 'hatchcl');
registerTool('hatchcl', (ed) => {
  const doc = ed.doc, title = t('TARAMA'), scale0 = ed.app?.hatchScale || +((12 / (ed.r?.view?.s || 1)) / 3.175).toPrecision(2);
  const s = { ids: [], rings: [], hist: [], origin: null, layer: null };
  let tl, S = currentHatchSettings({ scale: scale0 });
  const say = (m, e = false) => ed.app.message(m, e);
  const ask = (text, o) => prompt(ed, tl, text, { title, ...o });
  const name = () => (S.kind === 'solid' ? 'SOLID' : S.kind === 'user' ? '_USER' : S.kind === 'gradient' ? 'GRADIENT' : S.patternName);
  const setv = (k, v) => { try { setSysvar(k, v); return true; } catch (err) { say(err.message, true); return false; } };
  const show = () => { ed.sel.clear(); for (const id of s.ids) ed.sel.add(id); ed.selectionChanged(); };

  /** Seçilen nesneler (HATCH ile aynı kural): kapalı nesne sınırdır; çizgi, yay, bölge, blok … kapattıkları alanla katılır */
  function addObjects(list) {
    const its = list.map((id) => doc.items.get(id)).filter((it) => it && it.e.type !== 'HATCH'), open = its.filter((it) => !boundaryOk(it));
    for (const it of its) if (boundaryOk(it) && !s.ids.includes(it.id)) { s.ids.push(it.id); s.hist.push('id'); }
    if (!open.length) return;
    const r = regionsOfObjects(open, { gapTol: getSysvar('HPGAPTOL', 0) || 0 });
    for (const reg of r.regions) if (!alreadyPicked(s.rings, reg)) { s.rings.push(reg); s.hist.push('ring'); }
    if (r.tooMany) say(t('Seçimde çok fazla nesne var — daha az nesne seçin ya da iç noktaya tıklayın'), true);
    else if (!r.regions.length) say(open.length === its.length ? t('Seçilen nesneler kapalı bir alan oluşturmuyor') : tn('{n} nesne kapalı alan oluşturmadı, atlandı', open.length), true);
  }
  function main() {
    ask(t('İç noktayı belirtin ({p}, {n} sınır)', { p: name(), n: s.ids.length + s.rings.length }), {
      keywords: MAIN, onKeyword: (id) => opt[id](),
      onPoint: (p) => {
        const info = {}, gapTol = getSysvar('HPGAPTOL', 0) || 0, reg = findRegionAt(doc, p[0], p[1], { info, gapTol, islands: true, nested: true, view: ed.r?.viewRect?.() || null });
        if (!reg?.outer) say(info.tooMany ? t('Ekranda çok fazla nesne var — bölgeye yakınlaştırıp tekrar deneyin') : t('Geçerli tarama sınırı bulunamadı.'), true);
        else {
          reg.seed = [p[0], p[1]];
          if (!alreadyPicked(s.rings, reg)) { reportRegion(ed, reg, 'hatch', gapTol); s.rings.push(reg); s.hist.push('ring'); }
        }
        main();
      },
      onEnter: () => { done(); return true; },
    });
  }
  const num = (text, def, next, positive) => ask(text, { inputKind: 'real', default: def, positive, onValue: (v) => { next(v); return true; }, onEnter: () => { next(def); return true; } });
  const yn = (text, cur, next) => ask(text, { inputKind: 'keyword', keywords: YN, default: cur ? 'yes' : 'no', onKeyword: (id) => next(id === 'yes'), onEnter: () => { next(cur); return true; } });
  const pickKw = (text, list, cur, next) => ask(text, { inputKind: 'keyword', keywords: list, defaultText: kwLabel(list.find((k) => k.id === cur) || list[0]), onKeyword: next, onEnter: () => { next(cur); return true; } });
  const opt = {
    props() {
      const take = (v) => {
        const up = v.toUpperCase();
        if (up === 'SOLID' || up === 'S') { S = { ...S, kind: 'solid' }; main(); return true; }
        const key = [v, v.toLocaleUpperCase('tr-TR'), up].find((k) => lookup(k));
        if (!key) { say(t('Bilinmeyen tarama deseni: {v}', { v }), true); opt.props(); return true; }
        S = { ...S, kind: 'pattern', patternName: lookup(key).name || key, ...(S.kind === 'user' ? { scale: currentHatchSettings({ scale: scale0, kind: 'pattern' }).scale } : {}) }; // çizgi aralığı desen ölçeği olmaz
        num(t('Desen ölçeğini belirtin'), S.scale, (k) => { S.scale = k; num(t('Desen açısını belirtin'), S.angle, (a) => { S.angle = a; main(); }); }, true);
        return true;
      };
      ask(t('Desen adını girin'), { inputKind: 'string', defaultText: name(), keywords: [{ key: 'Solid', tr: 'Dolu', id: 'solid' }, { key: 'User defined', tr: 'Kullanıcı tanımlı', id: 'user' }],
        onValue: take, onEnter: () => { if (S.kind === 'pattern') return take(S.patternName); if (S.kind === 'user') user(); else main(); return true; }, onKeyword: (id) => { if (id === 'solid') take('SOLID'); else user(); } });
    },
    select: () => { show(); askObjects(ed, tl, { title, filter: (it) => it && it.e.type !== 'HATCH', onDone: (ids) => { addObjects(ids); show(); main(); } }); },
    undo: () => { const h = s.hist.pop(); if (h === 'ring') s.rings.pop(); else if (h) s.ids.pop(); else say(t('Geri alınacak işlem yok')); show(); main(); },
    order: () => pickKw(t('Çizim sırasını girin'), ORDER, getSysvar('HPDRAWORDER', 3), (v) => { setv('HPDRAWORDER', v); main(); }),
    origin: () => ask(t('Tarama orijinini belirtin'), { defaultText: t('Geçerli'), onPoint: (p) => { s.origin = { x: p[0], y: p[1] }; main(); }, onEnter: () => { main(); return true; } }),
    layer: () => ask(t('Tarama katmanının adını girin'), { inputKind: 'string', spaces: true, defaultText: s.layer || ed.currentLayer, onEnter: () => { main(); return true; }, onValue: (v) => {
      const L = [...doc.layers.keys()].find((n) => n.toLocaleLowerCase('tr') === v.toLocaleLowerCase('tr'));
      if (v === '.') s.layer = null; else if (L == null) say(t('Katman yok: {v}', { v }), true); else s.layer = L;
      main(); return true;
    } }),
    adv: () => ask(t('Seçenek girin'), { inputKind: 'keyword', keywords: ADV, defaultText: t('çık'), onEnter: () => { main(); return true; }, onKeyword: (id) => ({
      island: () => pickKw(t('Ada algılama biçimini girin'), STYLE, S.style, (v) => { S.style = v; opt.adv(); }),
      assoc: () => yn(t('İlişkili tarama oluşturulsun mu?'), S.assoc, (v) => { S.assoc = v; opt.adv(); }),
      sep: () => yn(t('Her sınır için ayrı tarama oluşturulsun mu?'), S.separate, (v) => { S.separate = v; opt.adv(); }),
      gap: () => num(t('Sınır boşluk toleransını belirtin'), getSysvar('HPGAPTOL', 0) || 0, (v) => { setv('HPGAPTOL', v); opt.adv(); }),
    }[id]()) }),
  };
  const user = () => num(t('Çizgi açısını belirtin'), S.angle, (a) => num(t('Çizgi aralığını belirtin'), S.spacing || 1, (d) => yn(t('Alan çift yönlü taransın mı?'), S.double, (x) => { S = { ...S, kind: 'user', angle: a, scale: d, spacing: d, double: x }; main(); }), true));
  function done() {
    if (!s.ids.length && !s.rings.length) { ed.finishTool(); return; }
    const res = { ...S, pattern: name(), ...(s.origin ? { originMode: 'xy', origin: s.origin } : {}) };
    const ents = registry.hatchBuilder?.(ed, { paths: [], ids: s.ids, rings: s.rings.map((r) => builderRing(r)), res });
    if (!ents?.length) { say(t('Tarama oluşturulamadı'), true); ed.finishTool(); return; }
    if (s.layer) for (const e of ents) e.layer = s.layer;
    const mode = getSysvar('HPDRAWORDER', 3);
    addHatchesOrdered(doc, t('Tarama {pattern}', { pattern: name() }), ents, mode === 3 || mode === 4 ? boundaryIdsFor(doc, ents, s.ids) : [], mode);
    if (S.kind === 'pattern') ed.app.hatchScale = S.scale;
    ed.sel.clear(); ed.selectionChanged();
    ed.finishTool(t('Tarama eklendi: {pattern}', { pattern: `${name()} ${S.kind === 'solid' ? '' : fmtNum(S.scale)}`.trim() }));
  }
  return promptTool(ed, { start(tt) { tl = tt; addObjects([...ed.sel]); main(); } });
});
