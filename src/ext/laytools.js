// Ü3.6 — Katman araçları (AutoCAD LAY* komutları). Saf mantık: src/laytools.js · nesne seçimi: src/props/picker.js ·
// ayrıntı: docs/features/katman-araclari.md
//   LAYMCUR  nesnenin katmanını geçerli yap       LAYISO / LAYUNISO  yalıt (kilitle-soldur ya da kapat) / geri al
//   LAYOFF · LAYFRZ · LAYLCK · LAYULK  nesnenin katmanını kapat / dondur / kilitle / kilidini aç
//   LAYON · LAYTHW  bütün katmanları aç / çöz     LAYMCH · LAYCUR    nesneleri hedef / geçerli katmana taşı
//   LAYMRG · LAYDEL  katmanları birleştir / sil    LAYWALK            katman gezgini
//   LAYLOCKFADECTL  kilitli katman soldurması (sistem değişkeni)
import { registerCommand, registerAction, registerTool, registerMenuItem, registerSysvar, registerInit, getHost, getSysvar, setSysvar, registerDocState } from '../ext-api.js';
import { t, tn, tc } from '../i18n.js';
import { prompt, promptTool } from '../prompt.js';
import { wcmatch, namesMatching } from '../layerstates.js';
import { layerNamed } from '../props/current.js';
import { pickMany, pickPreview, hitAt, rawPoint } from '../props/picker.js';
import {
  layerEdits, commitLayerEdits, isolateEdits, unisolateEdits, moveToLayer, layerRemovable, layerTargetError, removeLayers, countByLayer, walkEdits, walkView, setWalkView, lockFade,
} from '../laytools.js';

const H = () => getHost();
const say = (ed, m, err = false) => ed.app?.message?.(m, err);
/** Belgeler ve yenileme: katman tablosu model ve paftalarda ortaktır; geri alma adımı etkin belgeye yazılır */
function env(ed) {
  const model = H()?.modelDoc || ed.app?.doc || ed.doc;
  return {
    model, active: ed.doc, doc: ed.doc, ed,
    refresh: () => {
      let drop = false;
      for (const id of [...ed.sel]) { const it = ed.doc.items.get(id); if (!it || !ed.doc.isVisible(it) || ed.doc.isLocked(it)) { ed.sel.delete(id); drop = true; } }
      if (drop) ed.selectionChanged?.();
      ed.app?.onLayers?.();
      ed.r?.request?.();
    },
  };
}

// ------------------------------------------------------------------ ayarlar
const PREF_KEY = 'voltcad.laytools';
const prefs = { iso: 'lock', nest: 'block' }; // AutoCAD varsayılanları: kilitle ve soldur · blok düzeyi
try { const o = JSON.parse(globalThis.localStorage?.getItem(PREF_KEY) || '{}'); if (['lock', 'off'].includes(o.iso)) prefs.iso = o.iso; if (['block', 'entity', 'none'].includes(o.nest)) prefs.nest = o.nest; } catch { /* yok say */ }
const savePrefs = () => { try { globalThis.localStorage?.setItem(PREF_KEY, JSON.stringify(prefs)); } catch { /* yok say */ } };

const applyFade = (v) => { const r = H()?.renderer; if (r) { r.lockAlpha = lockFade(v); r.request?.(); } };
registerSysvar('LAYLOCKFADECTL', { type: 'int', init: 50, min: -90, max: 90, scope: 'registry', desc: t('Kilitli katmanların soldurma oranı (%; 0 ve eksi değer: soldurma yok)'), onChange: applyFade });
registerInit(() => applyFade(getSysvar('LAYLOCKFADECTL')));

const KW = {
  settings: { key: 'Settings', tr: 'Ayarlar', id: 'settings' }, undo: { key: 'Undo', tr: 'Geri al', id: 'undo' }, name: { key: 'Name', tr: 'Ad', id: 'name' },
  yes: { key: 'Yes', tr: 'Evet', id: 'yes' }, no: { key: 'No', tr: 'Hayır', id: 'no' },
};
const YESNO = [KW.yes, KW.no];
/** Evet / Hayır istemi (varsayılan Hayır) */
const confirm = (ed, z, title, text, onYes, onNo) => prompt(ed, z, text, { title, keywords: YESNO, default: 'no', inputKind: 'keyword', or: false, onKeyword: (id) => { (id === 'yes' ? onYes : onNo)(); return true; } });
/** promptTool sarmalayıcısı: start(z) istemi kurar; pencere önizlemesi ortak */
const tool = (ed, start) => { let z = null; return promptTool(ed, { start: (x) => { z = x; start(x); }, preview: pickPreview(() => z) }); };
/** Boş nesne seçimi olmadan tek nesne isteyen istem; geçersiz tıklamada yineler */
function pickOne(ed, z, o) {
  prompt(ed, z, o.text, {
    title: o.title, keywords: o.keywords, onKeyword: o.onKeyword, onEnter: o.onEnter || (() => ed.finishTool()),
    onPoint: (p, ev) => {
      const q = rawPoint(ed, p, ev), id = hitAt(ed, q, { locked: true });
      if (id == null) { say(ed, t('Nesne bulunamadı.')); return; }
      o.onPick(ed.doc.items.get(id), q);
    },
  });
}

/** Önceden seçim varsa komut hemen uygulanır (pickfirst), yoksa seçim aracı açılır; Enter ile yinelemede yine asıl komut çalışır */
const pickFirst = (name, pickTool, done) => (ed) => {
  const ids = [...ed.sel].filter((id) => ed.doc.items.has(id));
  if (ids.length) { done(ed, ids); return; }
  ed.run(pickTool);
  ed.lastCommand = name;
};

/** Tıklanan yere en yakın ilkelin katmanı (blok içindeki nesnenin katmanı) */
function nestedLayer(it, [x, y]) {
  let best = it.e.layer, bd = Infinity;
  for (const p of it.prims || []) {
    for (const r of p.t === 'pl' ? [p.pts] : p.rings || (p.t === 'text' ? [[p.x, p.y]] : [])) {
      const n = r.length / 2, m = p.closed || p.rings ? n : Math.max(1, n - 1);
      for (let i = 0; i < m; i++) {
        const j = (i + 1) % n, ax = r[2 * i], ay = r[2 * i + 1], dx = r[2 * j] - ax, dy = r[2 * j + 1] - ay, l2 = dx * dx + dy * dy;
        const u = l2 ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / l2)) : 0, d = Math.hypot(ax + u * dx - x, ay + u * dy - y);
        if (d < bd) { bd = d; best = p.layer ?? it.e.layer; }
      }
    }
  }
  return best;
}
/** Blok iç içelik düzeyine göre tıklanan katman; dış referansta "blok" düzeyi de iç nesnenin katmanıdır (AutoCAD) */
export function layerAt(it, p, nest = prefs.nest) {
  if (it.e.type !== 'INSERT' || nest === 'none') return it.e.layer;
  const inner = nestedLayer(it, p);
  return nest === 'entity' || inner.includes('|') ? inner : it.e.layer;
}

// ------------------------------------------------------------------ LAYMCUR
function setCurrent(ed, name) {
  const L = ed.doc.layers.get(name);
  if (!L) return;
  if (L.frozen) { say(ed, t('Donmuş katman geçerli yapılamaz.'), true); return; }
  if (name.includes('|')) { say(ed, t('Dış referans katmanı geçerli yapılamaz: {name}', { name }), true); return; }
  if (!commitLayerEdits(env(ed), t('Geçerli katman: {name}', { name }), [], name)) { say(ed, t('"{name}" zaten geçerli katman.', { name })); return; }
  say(ed, t('"{name}" artık geçerli katman.', { name }));
}
registerCommand(['LAYMCUR', 'KATMANGECERLIYAP'], 'laymcur');
registerTool('laymcur', (ed) => tool(ed, (z) => pickOne(ed, z, {
  title: 'LAYMCUR', text: t('Katmanı geçerli olacak nesneyi seçin'), onPick: (it) => { ed.finishTool(); setCurrent(ed, it.e.layer); },
})));

// ------------------------------------------------------------------ LAYISO / LAYUNISO
const isoState = new WeakMap(); // model belgesi → son yalıtımın düzenlemeleri
const isoBound = new WeakSet();
/** Uygulama tek CadDocument'ı yeniden doldurur: başka çizim açılınca (load) eski yalıtım geçersizdir */
function saveIso(model, edits) {
  if (!isoBound.has(model)) { isoBound.add(model); model.on((k) => { if (k === 'load') isoState.delete(model); }); }
  isoState.set(model, { edits });
}
export function isolate(ed, ids) {
  const e = env(ed), keep = new Set(ids.map((id) => ed.doc.items.get(id)?.e.layer).filter(Boolean));
  if (!keep.size) return false;
  const edits = isolateEdits(ed.doc, keep, prefs.iso);
  const cur = keep.has(ed.currentLayer) ? ed.currentLayer : [...keep].find((n) => !n.includes('|')) ?? [...keep][0]; // geçerli katman yalıtılanlardan biri olur (varsa dış referansa bağlı olmayan)
  const ok = commitLayerEdits(e, t('Katman yalıt'), edits, cur);
  if (edits.length) saveIso(e.model, edits);
  say(ed, keep.size === 1 ? t('"{name}" katmanı yalıtıldı.', { name: [...keep][0] }) : tn('{n} katman yalıtıldı.', keep.size));
  return ok;
}
registerCommand(['LAYISO', 'KATMANYALIT'], 'layiso');
const doneIso = (ed, ids) => { ed.sel.clear(); ed.selectionChanged(); if (ids.length) isolate(ed, ids); };
registerAction('layiso', pickFirst('layiso', 'layisopick', doneIso));
registerTool('layisopick', (ed) => tool(ed, (z) => {
  const title = 'LAYISO';
  const main = () => pickMany(ed, z, {
    title, text: t('Yalıtılacak katmanlardaki nesneleri seçin'), keywords: [KW.settings], locked: true,
    onKeyword: () => { settings(); return true; },
    onDone: (ids) => { ed.finishTool(); doneIso(ed, ids); },
  });
  const settings = () => prompt(ed, z, t('Yalıtılmayan katmanlar için ayar girin'), {
    title, or: false, inputKind: 'keyword', default: prefs.iso,
    keywords: [{ key: 'Off', tr: 'Kapat', id: 'off' }, { key: 'Lock and fade', tr: 'kiLitle ve soldur', id: 'lock' }],
    onKeyword: (id) => { prefs.iso = id; savePrefs(); if (id === 'lock') fade(); else main(); return true; },
  });
  const fade = () => prompt(ed, z, t('Soldurma değerini girin (0–90)'), {
    title, or: false, inputKind: 'int', default: Math.max(0, getSysvar('LAYLOCKFADECTL')),
    onValue: (v) => { if (v < 0 || v > 90) { say(ed, t('Değer 0 ile 90 arasında olmalı.'), true); return true; } setSysvar('LAYLOCKFADECTL', v); main(); return true; },
  });
  main();
}));
registerCommand(['LAYUNISO', 'KATMANYALITMA'], 'layuniso');
registerAction('layuniso', (ed) => {
  const e = env(ed), s = isoState.get(e.model);
  if (!s) { say(ed, t('Geri alınacak katman yalıtımı yok.')); return; }
  const ok = commitLayerEdits(e, t('Katman yalıtımını kaldır'), unisolateEdits(ed.doc, s));
  isoState.delete(e.model);
  say(ed, ok ? t('LAYISO ile yalıtılan katmanlar geri yüklendi.') : t('Geri alınacak katman yalıtımı yok.'));
});

// ------------------------------------------------------------------ LAYOFF / LAYFRZ / LAYLCK / LAYULK
const NEST_KW = [{ key: 'Block', tr: 'Blok', id: 'block' }, { key: 'Entity', tr: 'Nesne', id: 'entity' }, { key: 'None', tr: 'Yok', id: 'none' }];
/** Nesne tıkladıkça katmanı kapatan / donduran döngü. field: 'off' | 'frozen' */
function offTool(field, title, ask, label, done) {
  return (ed) => tool(ed, (z) => {
    const mine = []; // bu komutun geri alma adımları
    const main = () => pickOne(ed, z, {
      title, text: ask, keywords: mine.length ? [KW.settings, KW.undo] : [KW.settings],
      onKeyword: (id) => { if (id === 'settings') settings(); else undo(); return true; },
      onPick: (it, p) => {
        const name = layerAt(it, p);
        if (name !== ed.currentLayer) { apply(name); return; }
        if (field === 'frozen') { say(ed, t('"{name}" geçerli katman olduğu için dondurulamaz.', { name }), true); return; }
        confirm(ed, z, title, t('"{name}" geçerli katman, kapatılsın mı?', { name }), () => apply(name), main);
      },
    });
    const apply = (name) => {
      if (commitLayerEdits(env(ed), label(name), layerEdits(ed.doc, (L) => (L.name === name ? { [field]: true } : null)))) { mine.push(ed.doc.undoStack.at(-1)); say(ed, done(name)); }
      main();
    };
    const undo = () => {
      if (mine.length && ed.doc.undoStack.at(-1) === mine.at(-1)) { mine.pop(); ed.doc.undo(); }
      main();
    };
    const settings = () => prompt(ed, z, t('Blok seçimi iç içelik düzeyini girin'), { title, keywords: NEST_KW, default: prefs.nest, or: false, inputKind: 'keyword', onKeyword: (id) => { prefs.nest = id; savePrefs(); main(); return true; } });
    main();
  });
}
registerCommand(['LAYOFF', 'KATMANKAPAT'], 'layoff');
registerTool('layoff', offTool('off', 'LAYOFF', t('Kapatılacak katmandaki nesneyi seçin'), (name) => t('Katman kapat: {name}', { name }), (name) => t('"{name}" katmanı kapatıldı.', { name })));
registerCommand(['LAYFRZ', 'KATMANDONDUR'], 'layfrz');
registerTool('layfrz', offTool('frozen', 'LAYFRZ', t('Dondurulacak katmandaki nesneyi seçin'), (name) => t('Katman dondur: {name}', { name }), (name) => t('"{name}" katmanı donduruldu.', { name })));

const lockTool = (on) => (ed) => tool(ed, (z) => pickOne(ed, z, {
  title: on ? 'LAYLCK' : 'LAYULK', text: on ? t('Kilitlenecek katmandaki nesneyi seçin') : t('Kilidi açılacak katmandaki nesneyi seçin'),
  onPick: (it) => {
    const name = it.e.layer;
    ed.finishTool();
    const ok = commitLayerEdits(env(ed), on ? t('Katman kilitle: {name}', { name }) : t('Katman kilidini aç: {name}', { name }), layerEdits(ed.doc, (L) => (L.name === name ? { locked: on } : null)));
    say(ed, !ok ? (on ? t('"{name}" katmanı zaten kilitli.', { name }) : t('"{name}" katmanı kilitli değil.', { name })) : on ? t('"{name}" katmanı kilitlendi.', { name }) : t('"{name}" katmanının kilidi açıldı.', { name }));
  },
}));
registerCommand(['LAYLCK', 'KATMANKILITLE'], 'laylck'); registerTool('laylck', lockTool(true));
registerCommand(['LAYULK', 'KATMANKILITAC'], 'layulk'); registerTool('layulk', lockTool(false));

// ------------------------------------------------------------------ LAYON / LAYTHW
const allAction = (patch, label, ok, none) => (ed) => {
  const n = layerEdits(ed.doc, () => patch);
  commitLayerEdits(env(ed), label, n);
  say(ed, n.length ? ok : none);
};
registerCommand(['LAYON', 'KATMANAC'], 'layon');
registerAction('layon', allAction({ off: false }, t('Bütün katmanları aç'), t('Bütün katmanlar açıldı.'), t('Bütün katmanlar zaten açık.')));
registerCommand(['LAYTHW', 'KATMANCOZ'], 'laythw');
registerAction('laythw', allAction({ frozen: false }, t('Bütün katmanları çöz'), t('Bütün katmanlar çözüldü.'), t('Donmuş katman yok.')));

// ------------------------------------------------------------------ katman adı seçme (iletişim kutusu ya da -KOMUT istemi)
const sorted = (doc) => [...doc.layers.keys()].sort((a, b) => a.localeCompare(b, 'tr', { numeric: true }));
/** o: {title, text, multi, blocked(ad) → neden | null}; done(adlar) — iptal: [] */
function askNames(ed, z, o, done) {
  const h0 = H();
  if (h0?.openDlg && !ed.cmdFlags?.dash) {
    const { h } = h0;
    h0.openDlg((f, resolve, close) => {
      const q = h('input', { type: 'text', placeholder: t('Süz (* ? joker)'), autofocus: true });
      const list = h('select', { multiple: !!o.multi, size: '14', style: 'width:100%' });
      const fill = () => { const p = q.value.trim(); list.replaceChildren(...sorted(ed.doc).filter((n) => !p || wcmatch(n, /[*?#@~,]/.test(p) ? p : `*${p}*`)).map((n) => { const why = o.blocked?.(n); return h('option', { value: n, disabled: !!why, title: why || null }, n); })); };
      q.addEventListener('input', fill); fill();
      const ok = (ev) => { ev?.preventDefault(); const v = [...list.selectedOptions].map((x) => x.value); if (!v.length) return; resolve(v); close(); };
      f.addEventListener('submit', ok); list.addEventListener('dblclick', ok);
      f.append(h('h2', {}, o.title), h('p', { class: 'muted' }, o.text), q, list, h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('İptal')), h('button', { class: 'btn primary', type: 'submit' }, t('Tamam'))));
    }).then((v) => { if (ed.tool === z) done(v || []); });
    return;
  }
  prompt(ed, z, o.multi ? t('Katman adlarını girin (virgülle, * ? joker)') : t('Katman adını girin'), {
    title: o.title, inputKind: 'string', or: false, spaces: true, onEnter: () => { done([]); return true; },
    onValue: (s) => {
      const one = o.multi ? null : layerNamed(ed.doc, s), v = o.multi ? namesMatching(sorted(ed.doc), s) : one == null ? [] : [one];
      const ok = v.filter((n) => !o.blocked?.(n));
      if (!ok.length) say(ed, v.length ? o.blocked(v[0]) : t('Eşleşen katman yok: {p}', { p: s }), true);
      done(ok); return true;
    },
  });
}

// ------------------------------------------------------------------ LAYMCH / LAYCUR
function moveObjects(ed, ids, name) {
  const why = layerTargetError(name);
  if (why) { ed.selectionChanged(); say(ed, why, true); return; }
  const ch = moveToLayer(ed.doc, ids, name), locked = ids.filter((id) => { const it = ed.doc.items.get(id); return it && it.e.layer !== name && ed.doc.isLocked(it); }).length;
  if (ch.length) ed.doc.commit(t('Katman değiştir → {name}', { name }), ch);
  ed.selectionChanged();
  say(ed, tn('{n} nesne "{name}" katmanına taşındı.', ch.length, { name }) + (locked ? ' · ' + tn('{n} nesne kilitli katmanda', locked) : ''));
}
registerCommand(['LAYMCH', '-LAYMCH', 'KATMANESLE'], 'laymch');
registerTool('laymch', (ed) => tool(ed, (z) => {
  const title = 'LAYMCH';
  const target = (ids) => {
    const go = (name) => { ed.sel.clear(); ed.finishTool(); moveObjects(ed, ids, name); };
    const ask = () => pickOne(ed, z, {
      title, text: t('Hedef katmandaki nesneyi seçin'), keywords: [KW.name], onPick: (it) => go(it.e.layer),
      onKeyword: () => { askNames(ed, z, { title, text: t('Nesnelerin taşınacağı katman'), blocked: layerTargetError }, (v) => (v.length ? go(v[0]) : ask())); return true; },
    });
    ask();
  };
  if (ed.sel.size) target([...ed.sel]);
  else pickMany(ed, z, { title, text: t('Katmanı değişecek nesneleri seçin'), onDone: (ids) => (ids.length ? target(ids) : ed.finishTool()) });
}));
registerCommand(['LAYCUR', 'KATMANGECERLI'], 'laycur');
const doneCur = (ed, ids) => { ed.sel.clear(); if (ids.length) moveObjects(ed, ids, ed.currentLayer); else ed.selectionChanged(); };
registerAction('laycur', pickFirst('laycur', 'laycurpick', doneCur));
registerTool('laycurpick', (ed) => tool(ed, (z) => pickMany(ed, z, {
  title: 'LAYCUR', text: t('Geçerli katmana taşınacak nesneleri seçin'), onDone: (ids) => { ed.finishTool(); doneCur(ed, ids); },
})));

// ------------------------------------------------------------------ LAYMRG / LAYDEL
function collectLayers(ed, z, title, o, next) {
  const names = [];
  const add = (n) => {
    const why = layerRemovable(ed.doc, n, o.allowCurrent ? null : ed.currentLayer);
    if (why) { say(ed, why, true); return; }
    if (!names.includes(n)) names.push(n);
  };
  const ask = () => pickOne(ed, z, {
    title: names.length ? `${title} — ${t('Seçili katmanlar: {list}', { list: names.join(', ') })}` : title, text: o.text,
    keywords: names.length ? [KW.name, KW.undo] : [KW.name],
    onPick: (it) => { add(it.e.layer); ask(); },
    onKeyword: (id) => {
      if (id === 'undo') { names.pop(); ask(); } else askNames(ed, z, { title, text: o.text, multi: true, blocked: (n) => layerRemovable(ed.doc, n, o.allowCurrent ? null : ed.currentLayer) }, (v) => { v.forEach(add); ask(); });
      return true;
    },
    onEnter: () => { if (names.length) next(names, ask); else ed.finishTool(); return true; },
  });
  ask();
}
registerCommand(['LAYMRG', '-LAYMRG', 'KATMANBIRLESTIR'], 'laymrg');
registerTool('laymrg', (ed) => tool(ed, (z) => {
  const title = 'LAYMRG';
  collectLayers(ed, z, title, { text: t('Birleştirilecek katmandaki nesneyi seçin'), allowCurrent: true }, (names) => {
    const cur = names.includes(ed.currentLayer); // geçerli katman birleştiriliyor: hedef geçerli olur
    const blocked = (n) => layerTargetError(n) || (cur && ed.doc.layers.get(n)?.frozen ? t('Donmuş katman geçerli yapılamaz.') : null);
    const go = (to) => {
      const why = blocked(to);
      if (why) { say(ed, why, true); ask(); return; }
      const src = names.filter((n) => n !== to);
      if (!src.length) { say(ed, t('Hedef katman birleştirilecek katmanlardan farklı olmalı.'), true); ask(); return; }
      confirm(ed, z, title, t('{list} katmanı "{to}" katmanına birleştirilecek. Devam edilsin mi?', { list: src.map((n) => `"${n}"`).join(', '), to }), () => {
        ed.finishTool();
        const r = removeLayers(env(ed), src, to, t('Katman birleştir → {value}', { value: to }));
        say(ed, tn('{n} nesne "{to}" katmanına taşındı; kaynak katmanlar silindi.', r.n, { to }));
      }, () => ed.finishTool());
    };
    const ask = () => pickOne(ed, z, {
      title, text: t('Hedef katmandaki nesneyi seçin'), keywords: [KW.name], onPick: (it) => go(it.e.layer),
      onKeyword: () => { askNames(ed, z, { title, text: t('Hedef katman'), blocked }, (v) => (v.length ? go(v[0]) : ask())); return true; },
    });
    ask();
  });
}));
registerCommand(['LAYDEL', '-LAYDEL', 'KATMANSIL'], 'laydel');
registerTool('laydel', (ed) => tool(ed, (z) => {
  const title = 'LAYDEL';
  collectLayers(ed, z, title, { text: t('Silinecek katmandaki nesneyi seçin') }, (names) => {
    confirm(ed, z, title, t('UYARI: {list} katmanı ve üzerindeki bütün nesneler (blok içindekiler dahil) silinecek. Devam edilsin mi?', { list: names.map((n) => `"${n}"`).join(', ') }), () => {
      ed.finishTool();
      const r = removeLayers(env(ed), names, null, t('Katman sil: {list}', { list: names.join(', ') }));
      ed.selectionChanged();
      say(ed, tn('{n} nesne ve seçili katmanlar silindi.', r.n));
    }, () => ed.finishTool());
  });
}));

// ------------------------------------------------------------------ LAYWALK
let walk = null; // {el, close(restore)}
registerDocState({ key: 'laywalk', save: () => { walk?.close(); }, restore: () => {} }); // Ü5.9: sekme değişince gezgin kapanır
registerCommand(['LAYWALK', 'KATMANGEZ'], 'laywalk');
registerAction('laywalk', (ed) => {
  const h0 = H();
  if (!h0?.h || typeof document === 'undefined') return;
  if (walk) { walk.el.querySelector('select')?.focus(); return; }
  const { h } = h0, model = h0.modelDoc, known = new Set(model.layers.keys()), counts = countByLayer(model), always = new Set();
  const visible = (L) => !L.off && !L.frozen;
  const shown = new Set([...model.layers.values()].filter(visible).map((L) => L.name));
  const paint = () => { env(ed).refresh(); };
  const show = () => { setWalkView(model, walkView(known, shown, always)); info(); paint(); };
  const list = h('select', { multiple: true, size: '14', style: 'width:100%', 'aria-label': t('Katmanlar') });
  const q = h('input', { type: 'text', placeholder: t('Süz (* ? joker)') });
  const st = h('div', { class: 'muted' });
  const keep = h('input', { type: 'checkbox', checked: true, style: 'width:auto' });
  const purge = h('button', { class: 'btn small', type: 'button', onclick: () => purgeEmpty() }, tc('katman', 'Temizle'));
  const info = () => {
    const sel = [...shown];
    st.textContent = sel.length === 1 ? tn('{n} nesne', counts.get(sel[0]) || 0) : t('{n} / {m} katman gösteriliyor', { n: new Set([...sel, ...always]).size, m: model.layers.size });
    purge.disabled = !sel.some((n) => empty(n));
  };
  const inBlocks = new Set([...model.blocks.values()].flatMap((b) => (b.entities || []).map((e) => e.layer)));
  const empty = (n) => !counts.get(n) && !inBlocks.has(n) && !layerRemovable(model, n, ed.currentLayer);
  const fill = () => {
    const p = q.value.trim();
    list.replaceChildren(...sorted(model).filter((n) => !p || wcmatch(n, /[*?#@~,]/.test(p) ? p : `*${p}*`)).map((n) => h('option', { value: n, selected: shown.has(n) }, (always.has(n) ? '* ' : '') + n)));
    info();
  };
  const purgeEmpty = () => {
    const names = [...shown].filter(empty);
    if (!names.length) return;
    removeLayers(env(ed), names, null, t('Katman sil: {list}', { list: names.join(', ') }));
    names.forEach((n) => { shown.delete(n); known.delete(n); });
    fill(); show();
  };
  list.addEventListener('change', () => { shown.clear(); for (const o of list.selectedOptions) shown.add(o.value); show(); });
  // çift tık: katman seçimden bağımsız hep gösterilir (AutoCAD'de adının başında *)
  list.addEventListener('dblclick', (e) => { const n = e.target.value; if (!n || !model.layers.has(n)) return; if (!always.delete(n)) always.add(n); fill(); show(); });
  q.addEventListener('input', fill);
  const pickBtn = h('button', { class: 'btn small', type: 'button', onclick: () => ed.run('laywalkpick') }, t('Nesne seç'));
  const head = h('div', { class: 'vc-qp-head' }, h('span', { class: 'vc-qp-title' }, t('Katman gezgini (LAYWALK)')), h('button', { type: 'button', class: 'vc-qp-x', 'aria-label': t('Kapat'), onclick: () => close() }, '×'));
  const el = h('div', { class: 'vc-qp vc-laywalk', role: 'dialog', 'aria-label': t('Katman gezgini (LAYWALK)'), style: 'left:12px;top:12px' }, head,
    h('div', { style: 'display:flex;flex-direction:column;gap:6px;padding:8px 10px' }, q, list, st, h('div', { class: 'row', style: 'gap:6px' }, pickBtn, purge),
      h('label', { class: 'chk' }, keep, t('Çıkışta geri yükle')), h('button', { class: 'btn small primary', type: 'button', onclick: () => close() }, t('Kapat'))));
  el.addEventListener('pointerdown', (e) => e.stopPropagation());
  el.addEventListener('wheel', (e) => e.stopPropagation(), { passive: true });
  el.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); } });
  const off = model.on((k) => { if (k === 'load') close(true); }); // başka çizim açıldı: eski katmanlara dokunma
  const close = (dead = false) => {
    if (!walk) return;
    walk = null; off(); el.remove();
    setWalkView(model, null);
    if (dead) return;
    // görünüm katman kayıtlarına hiç yazılmadı: geri yüklenecek bir şey yok; kutu kapalıysa son görünüm kalıcı olur
    if (keep.checked || !commitLayerEdits(env(ed), t('Katman gezgini'), walkEdits(model, shown, always, known))) paint();
    ed.canvas?.focus?.();
  };
  walk = { el, close, pick: (n) => { shown.clear(); shown.add(n); show(); fill(); } };
  document.getElementById('canvasWrap')?.append(el);
  fill(); show(); list.focus();
});
/** LAYWALK "Nesne seç": tıklanan nesnenin katmanı listede seçilir */
registerTool('laywalkpick', (ed) => tool(ed, (z) => pickOne(ed, z, { title: 'LAYWALK', text: t('Katmanı gösterilecek nesneyi seçin'), onPick: (it) => { ed.finishTool(); walk?.pick(it.e.layer); } })));

for (const [label, cmd] of [[t('Katman yalıt'), 'LAYISO'], [t('Katman yalıtımını kaldır'), 'LAYUNISO'], [t('Nesnenin katmanını geçerli yap'), 'LAYMCUR'], [t('Katman gezgini'), 'LAYWALK']]) {
  registerMenuItem({ label, kbd: cmd, run: () => H()?.editor.run(cmd) });
}
