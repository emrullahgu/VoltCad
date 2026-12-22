// Ü1.3 — AutoCAD sarmalayıcı komutları (acad.pgp hedefleri). Ayrıntı: docs/features/pgp.md
//   LAYER (LA)            katman paneli          · -LAYER (-LA)  komut satırı: [?/Yap/Geçerli/yeNi/Ad değiştir/Aç/Kapat/…]
//   PROPERTIES (PR CH MO) özellik paneli          · ADCENTER (ADC DC) blok/sembol paneli
//   OPEN · NEW · QSAVE · SAVE · SAVEAS · CLOSE  dosya işlemleri (SAVE AutoCAD'deki gibi farklı kaydet sorar)
//   UNITS (UN)            birim diyaloğu          · -UNITS (-UN) komut satırı
//   -PAN (-P)             yer değiştirmeyle kaydırma
//   CAL · QUICKCALC (QC)  ifade hesaplayıcı; şeffaf ('CAL) kullanımda sonuç dış komuta girdi olur
//   REDRAW (R) · REDRAWALL (RA) · REGENALL (REA)
//   UNDEFINE · REDEFINE   yerleşik komutu gizler / geri getirir (".KOMUT" ile yine çalışır; yalnız bu oturum)
//   REINIT                acad.pgp tablosunu kayıttan yeniden yükler
import { registerCommand, registerAction, registerTool, getHost, getSysvar, registry } from '../ext-api.js';
import { t, tn, getLang } from '../i18n.js';
import { prompt, promptTool } from '../prompt.js';
import { ACI } from '../colors.js';
import { LW_TABLE } from '../geometry.js';
import { SYSVARS } from '../sysvars.js';
import { panClTool } from '../cmdline/zoom.js';
import { evalCal, calText } from '../cmdline/cal.js';
import { undefine, redefine, pgpState, loadPgp, upName, lookupDefault } from '../cmdline/pgp.js';
import { resolveCommand, isKnownCommand } from '../editor.js';

const H = () => getHost();
const msg = (m, err = false) => { const h = H(); (h?.app?.message || h?.toast)?.call(h?.app || h, m, err); };

// ---------------------------------------------------------------- paneller
registerCommand(['LAYER', 'KATMAN', 'KATMANLAR'], 'layer');
registerAction('layer', (ed, app) => { const a = app || H()?.app; if (a?.showTab) a.showTab('layers'); else startLayerCl(ed); });
registerCommand(['PROPERTIES', 'PROPS', 'OZELLIKLER', 'ÖZELLİKLER'], 'properties');
registerAction('properties', (ed, app) => { (app || H()?.app)?.showTab?.('props'); });
registerCommand(['ADCENTER', 'TASARIMMERKEZI', 'TASARIMMERKEZİ'], 'adcenter');
registerAction('adcenter', (ed, app) => { const a = app || H()?.app; if (a?.showBlocks) a.showBlocks(); else a?.showTab?.('symbols'); });

// ---------------------------------------------------------------- dosya
const file = (k) => (ed, app) => { const f = (app || H()?.app)?.fileOps?.[k]; if (f) f(); else msg(t('Bu ortamda dosya işlemi yok.'), true); };
/** Kaydedilmemiş değişiklik varsa onay (NEW, CLOSE). OPEN onayı main.js openBuffer/openVcad'de (dosya seçildikten sonra) */
const guarded = (k) => async (ed, app) => {
  const a = app || H()?.app;
  const doc = H()?.modelDoc;
  if (doc?.dirty && a?.fileOps?.confirmUnsaved) { if (!(await a.fileOps.confirmUnsaved())) return; } // Ü2.5: Kaydet / Kaydetme / Vazgeç
  else if (doc?.dirty && a?.confirm) {
    const ok = await a.confirm(t('Kaydedilmemiş değişiklikler'), t('Çizimdeki değişiklikler kaydedilmedi. Kaydetmeden devam edilsin mi?'), t('Kaydetmeden devam et'));
    if (!ok) return;
  }
  file(k)(ed, a);
};
registerCommand(['OPEN', 'DOSYAAC', 'DOSYAAÇ'], 'fileopen');
registerAction('fileopen', (ed, app) => ((app || H()?.app)?.fileOps?.saver && Number(getSysvar('FILEDIA', 1)) === 0 ? ed.run('OPENCL') : file('open')(ed, app))); // guarded değil: openBuffer confirmDiscard ile zaten sorar (çift onay olmasın)
registerCommand(['NEW', 'YENI', 'YENİ', 'YENICIZIM', 'YENİÇİZİM'], 'filenew');
registerAction('filenew', guarded('new'));
registerCommand(['QSAVE', 'KAYDET'], 'qsave');
registerAction('qsave', file('qsave'));
registerCommand(['SAVE', 'SAVEAS', 'FARKLIKAYDET'], 'saveas'); // AutoCAD: SAVE komutu da "farklı kaydet" sorar; Ctrl+S = QSAVE
registerAction('saveas', (ed, app) => ((app || H()?.app)?.fileOps?.saver && Number(getSysvar('FILEDIA', 1)) === 0 ? ed.run('SAVEASCL') : file('saveas')(ed, app))); // FILEDIA 0: komut satırı (src/ext/filecmds.js)
registerCommand(['CLOSE', 'KAPAT', 'CIZIMKAPAT', 'ÇİZİMKAPAT'], 'fileclose');
registerAction('fileclose', guarded('close'));

// ---------------------------------------------------------------- görüntü
registerCommand(['REDRAW', 'REDRAWALL', 'YENIDENCIZ', 'YENİDENÇİZ'], 'redraw');
registerAction('redraw', (ed) => { ed.r?.request?.(); });
registerCommand(['REGENALL'], 'regen'); // fields.js 'regen' eylemi (bütün paftalar zaten yeniden oluşturulur)
registerCommand(['-PAN', '-KAYDIR'], 'pancl');
registerTool('pancl', (ed) => panClTool(ed, { linePath: drawLine }));
function drawLine(ctx, r, pts) { ctx.beginPath(); pts.forEach((p, i) => { const [x, y] = r.toScreen(p[0], p[1]); if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y); }); ctx.stroke(); }

// ---------------------------------------------------------------- birimler
export const UNIT_CHOICES = [
  { v: 0, key: 'Unitless', tr: 'Birimsiz', id: 'u0' }, { v: 1, key: 'Inches', tr: 'İnç', id: 'u1' }, { v: 2, key: 'Feet', tr: 'Fit', id: 'u2' },
  { v: 4, key: 'Millimeters', tr: 'Milimetre', id: 'u4', alias: ['MM'] }, { v: 5, key: 'cEntimeters', tr: 'Santimetre', id: 'u5', alias: ['CM'] },
  { v: 6, key: 'meTers', tr: 'meTre', id: 'u6' }, { v: 7, key: 'Kilometers', tr: 'Kilometre', id: 'u7', alias: ['KM'] },
];
const unitLabel = (v) => { const u = UNIT_CHOICES.find((x) => x.v === v); return u ? (getLang() === 'tr' ? u.tr : u.key) : String(v); };
function setUnits(ed, v) {
  try { SYSVARS.set('INSUNITS', v, { ctx: SYSVARS.ctx || { editor: ed, app: ed.app, doc: ed.doc }, source: 'setvar' }); }
  catch { ed.doc.units = v; }
  ed.doc.units = v;
  ed.app?.onDraftingChange?.();
  msg(t('Ekleme birimi: {u}', { u: unitLabel(v) }));
}
registerCommand(['-UNITS', '-BIRIMLER', '-BİRİMLER'], 'unitscl');
registerTool('unitscl', (ed) => {
  let z;
  return promptTool(ed, {
    start(tool) {
      z = tool;
      prompt(ed, z, t('Ekleme ölçeği birimini girin'), {
        title: t('BİRİMLER'), keywords: UNIT_CHOICES, inputKind: 'keyword',
        default: UNIT_CHOICES.find((u) => u.v === ed.doc.units)?.id,
        onKeyword: (id) => { setUnits(ed, UNIT_CHOICES.find((u) => u.id === id).v); ed.finishTool(); },
      });
    },
  });
});
registerCommand(['UNITS', 'BIRIMLER', 'BİRİMLER'], 'units');
registerAction('units', (ed) => {
  const h = H();
  if (!h?.openDlg || !h.h) { ed.run('-UNITS'); return; }
  const { h: el } = h;
  h.openDlg((f, resolve, close) => {
    const sel = el('select', {}, ...UNIT_CHOICES.map((u) => el('option', { value: String(u.v), selected: ed.doc.units === u.v }, unitLabel(u.v))));
    const ok = () => { setUnits(ed, +sel.value); resolve(true); close(); };
    f.append(el('h2', {}, t('Çizim birimleri')),
      el('label', {}, t('Ekleme ölçeği (blok ve resimlerin birimi)'), sel),
      el('p', { class: 'muted' }, t('Uzunluk türü: ondalık. Açı: ondalık derece, saat yönünün tersi, 0° doğu (AutoCAD varsayılanı).')),
      el('div', { class: 'actions' },
        el('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('İptal')),
        el('button', { class: 'btn primary', type: 'button', onclick: ok }, t('Tamam'))));
  });
});

// ---------------------------------------------------------------- CAL / QUICKCALC
/** Şeffaf CAL bitince sonuç dış komutun istemine girdi olarak gider */
function calResult(ed, tool, v) {
  const txt = calText(v);
  msg(`= ${txt}`);
  const transparent = !!tool._transparent;
  ed.finishTool();
  if (transparent && ed.tool) ed.input(txt);
}
registerCommand(['CAL', 'HESAPLA'], 'cal');
registerTool('cal', (ed) => {
  let z;
  return promptTool(ed, {
    start(tool) {
      z = tool;
      prompt(ed, z, t('İfade'), {
        title: 'CAL', inputKind: 'string', or: false, spaces: true, // "(2 + 3) * 4": Boşluk ifadenin parçası, Enter hesaplar
        onValue: (s) => {
          try { calResult(ed, z, evalCal(s)); } catch (err) { msg(t('Geçersiz ifade: {msg}', { msg: err.message }), true); }
          return true;
        },
        onEnter: () => { ed.finishTool(); },
      });
    },
  });
});
registerCommand(['QUICKCALC', 'HIZLIHESAP', 'HIZLIHESAPLA'], 'quickcalc');
registerAction('quickcalc', (ed) => {
  const h = H();
  if (h?.app?.dock?.on) { h.app.dock.open('x-quickcalc', { focus: true }); return; } // Ü5.1: modsuz palet (Ctrl+8)
  if (!h?.openDlg || !h.h) { ed.run('CAL'); return; }
  const { h: el } = h;
  // şeffaf ('QC): runTransparent dış aracı yığına koyup ed.tool'u boşaltır → dış araç yığının üstündeki çerçevededir
  const outer = ed.transStack?.length ? ed.transStack.at(-1).tool || null : null;
  h.openDlg((f, resolve, close) => {
    const inp = el('input', { autofocus: true, spellcheck: false, placeholder: '2*(3+4)  ·  sqrt(2)  ·  [10,20]+[5,0]' });
    const out = el('output', { class: 'mono' }, '');
    let last = null;
    const calc = () => { try { last = evalCal(inp.value); out.textContent = '= ' + calText(last); } catch (err) { last = null; out.textContent = inp.value.trim() ? t('Geçersiz ifade: {msg}', { msg: err.message }) : ''; } };
    inp.addEventListener('input', calc);
    const apply = () => { calc(); if (last == null) return; resolve(last); close(); };
    inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); apply(); } });
    f.append(el('h2', {}, t('Hızlı hesap')), inp, out,
      el('p', { class: 'muted' }, t('İşlevler: sqrt, abs, round, sin, cos, tan (derece), ln, log, exp, dist(p1,p2), ang(p1,p2), mid(p1,p2), pi. Nokta: [x,y].')),
      el('div', { class: 'actions' },
        el('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('Kapat')),
        el('button', { class: 'btn primary', type: 'button', onclick: apply }, outer ? t('Komuta uygula') : t('Hesapla'))));
  }).then((v) => {
    if (v == null) return;
    msg(`= ${calText(v)}`);
    if (outer && ed.tool === outer) ed.input(calText(v)); // şeffaf: sonuç dış komutun istemine
  });
});

// ---------------------------------------------------------------- UNDEFINE / REDEFINE / REINIT
const nameTool = (title, text, fn) => (ed) => {
  let z;
  return promptTool(ed, {
    start(tool) {
      z = tool;
      prompt(ed, z, text, { title, inputKind: 'string', or: false, onValue: (s) => { fn(ed, upName(s)); ed.finishTool(); return true; }, onEnter: () => { ed.finishTool(); } });
    },
  });
};
registerCommand(['UNDEFINE'], 'undefine');
registerTool('undefine', nameTool('UNDEFINE', t('Komut adını girin'), (ed, n) => {
  if (!n || /^[._]/.test(n)) return;
  // AutoCAD: yalnız gerçek komut adı gizlenir; acad.pgp takma adı (Z, L, PR) "Bilinmeyen komut adı" verir
  if (pgpState.user[n] || lookupDefault(n)) { msg(t('{cmd} bir takma ad; komut adı girin.', { cmd: n }), true); return; }
  if (!isKnownCommand(resolveCommand(n))) { msg(t('Bilinmeyen komut adı: {cmd}', { cmd: n }), true); return; }
  undefine(n); msg(t('{cmd} tanımsız yapıldı. Yerleşik komut ".{cmd}" ile çalışır; REDEFINE geri getirir.', { cmd: n })); // yalnız bu oturum (AutoCAD)
}));
registerCommand(['REDEFINE'], 'redefine');
registerTool('redefine', nameTool('REDEFINE', t('Komut adını girin'), (ed, n) => {
  if (redefine(n)) { msg(t('{cmd} yeniden tanımlandı.', { cmd: n })); } else msg(t('{cmd} tanımsız değil.', { cmd: n }));
}));
registerCommand(['REINIT'], 'reinit');
registerAction('reinit', (ed, app) => {
  loadPgp();
  const a = app || H()?.app;
  if (a) a.aliases = pgpState.user;
  msg(tn('acad.pgp yeniden yüklendi: {n} kullanıcı takma adı', Object.keys(pgpState.user).length, { n: Object.keys(pgpState.user).length }));
});

// ---------------------------------------------------------------- -LAYER
/** Katman adı kalıbı (AutoCAD joker: * ?, virgülle birden çok) */
export function layerMatcher(pat) {
  const parts = String(pat ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  const res = parts.map((p) => new RegExp('^' + p.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.') + '$', 'i'));
  return (name) => res.some((re) => re.test(name));
}
const COLOR_NAMES = { RED: 1, KIRMIZI: 1, YELLOW: 2, SARI: 2, GREEN: 3, YESIL: 3, CYAN: 4, CAMGOBEGI: 4, BLUE: 5, MAVI: 5, MAGENTA: 6, WHITE: 7, BEYAZ: 7 };
/** Renk girdisi: ACI 1–255, ad (red/kırmızı…) ya da #rrggbb → onaltılı renk | null */
export function parseLayerColor(s) {
  const v = String(s ?? '').trim();
  if (/^#[0-9a-f]{6}$/i.test(v)) return v.toLowerCase();
  const k = upName(v).replace(/[ÇĞİÖŞÜ]/g, (c) => ({ Ç: 'C', Ğ: 'G', İ: 'I', Ö: 'O', Ş: 'S', Ü: 'U' })[c]);
  const n = COLOR_NAMES[k] ?? (/^\d+$/.test(v) ? +v : NaN);
  return n >= 1 && n <= 255 ? ACI[n] : null;
}

/** -LAYER seçenekleri (AutoCAD sırası; Türkçe kısaltmalar AutoCAD harfleriyle çakışmaz) */
export const LAYER_KW = [
  { key: '?', tr: '?', id: 'list' },
  { key: 'Make', tr: 'Yap', id: 'make' },
  { key: 'Set', tr: 'Geçerli', id: 'set' },
  { key: 'New', tr: 'yeNi', id: 'new' },
  { key: 'Rename', tr: 'Ad değiştir', id: 'rename' },
  { key: 'ON', tr: 'aÇ', id: 'on' },
  { key: 'OFF', tr: 'Kapat', id: 'off' },
  { key: 'Color', tr: 'rEnk', id: 'color' },
  { key: 'Ltype', tr: 'çİzgi tipi', id: 'ltype' },
  { key: 'LWeight', tr: 'Hat kalınlığı', id: 'lweight' },
  { key: 'TRansparency', tr: 'Şeffaflık', id: 'transparency' },
  { key: 'Plot', tr: 'Baskı', id: 'plot' },
  { key: 'Freeze', tr: 'Dondur', id: 'freeze' },
  { key: 'Thaw', tr: 'çÖz', id: 'thaw' },
  { key: 'LOck', tr: 'KİLitle', id: 'lock' },
  { key: 'Unlock', tr: 'Kilidi Kaldır', id: 'unlock' },
];

function startLayerCl(ed) { ed.run('-LAYER'); }
registerCommand(['-LAYER', '-KATMAN'], 'layercl');
registerTool('layercl', (ed) => layerClTool(ed));

export function layerClTool(ed) {
  const T = t('KATMAN');
  const doc = () => ed.doc;
  const refresh = () => { doc().dirty = true; ed.app?.onLayers?.(); H()?.renderLayers?.(); ed.r?.request?.(); };
  let z;
  const names = (pat) => [...doc().layers.keys()].filter(layerMatcher(pat));
  /** katman adı kalıbı isteyip fn(katmanlar) uygular, sonra ana isteme döner */
  const ask = (text, fn, def = ed.currentLayer) => prompt(ed, z, text, {
    title: T, inputKind: 'string', or: false, spaces: true, default: def,
    onValue: (s) => { const ls = names(s).map((n) => doc().layers.get(n)); if (!ls.length) msg(t('Eşleşen katman yok: {p}', { p: s }), true); else { fn(ls); refresh(); } main(); return true; },
    onEnter: () => { const L = doc().layers.get(def); if (L) { fn([L]); refresh(); } main(); return true; },
  });
  const main = () => prompt(ed, z, t('Seçenek girin'), {
    title: T + ' — ' + t('Geçerli katman: "{name}"', { name: ed.currentLayer }), keywords: LAYER_KW, inputKind: 'keyword', or: false,
    onEnter: () => { ed.finishTool(); return true; },
    onKeyword: (id) => option(id),
  });
  const option = (id) => {
    switch (id) {
      case 'list': return prompt(ed, z, t('Listelenecek katman adlarını girin'), {
        title: T, inputKind: 'string', or: false, spaces: true, default: '*',
        onValue: (s) => { list(s); main(); return true; }, onEnter: () => { list('*'); main(); return true; },
      });
      case 'make': return prompt(ed, z, t('Yeni geçerli katmanın adını girin'), {
        title: T, inputKind: 'string', or: false, spaces: true, default: ed.currentLayer,
        onValue: (s) => { const n = s.trim(); if (!doc().layers.has(n)) doc().addLayer(n); ed.currentLayer = n; refresh(); main(); return true; },
        onEnter: () => { main(); return true; },
      });
      case 'set': return prompt(ed, z, t('Geçerli yapılacak katmanın adını girin'), {
        title: T, inputKind: 'string', or: false, spaces: true, default: ed.currentLayer,
        onValue: (s) => { const n = s.trim(); if (!doc().layers.has(n)) msg(t('"{name}" katmanı bulunamadı.', { name: n }), true); else { if (doc().layers.get(n).frozen) msg(t('Donmuş katman geçerli yapılamaz.'), true); else { ed.currentLayer = n; refresh(); } } main(); return true; },
        onEnter: () => { main(); return true; },
      });
      case 'new': return prompt(ed, z, t('Yeni katman adlarını girin (virgülle)'), {
        title: T, inputKind: 'string', or: false, spaces: true,
        onValue: (s) => { for (const n of s.split(',').map((x) => x.trim()).filter(Boolean)) doc().addLayer(n); refresh(); main(); return true; },
        onEnter: () => { main(); return true; },
      });
      case 'rename': return prompt(ed, z, t('Yeniden adlandırılacak katmanı girin'), {
        title: T, inputKind: 'string', or: false, spaces: true,
        onValue: (s) => {
          const old = s.trim();
          if (!doc().layers.has(old) || old === '0') { msg(t('Bu katman yeniden adlandırılamaz: {name}', { name: old }), true); main(); return true; }
          prompt(ed, z, t('Yeni katman adını girin'), {
            title: T, inputKind: 'string', or: false, spaces: true,
            onValue: (s2) => { renameLayer(old, s2.trim()); main(); return true; }, onEnter: () => { main(); return true; },
          });
          return true;
        },
        onEnter: () => { main(); return true; },
      });
      case 'on': return ask(t('Açılacak katman adlarını girin'), (ls) => ls.forEach((L) => { L.off = false; }));
      case 'off': return ask(t('Kapatılacak katman adlarını girin'), (ls) => ls.forEach((L) => { L.off = true; if (L.name === ed.currentLayer) msg(t('Geçerli katman kapatıldı.')); }));
      case 'freeze': return ask(t('Dondurulacak katman adlarını girin'), (ls) => ls.forEach((L) => { if (L.name === ed.currentLayer) msg(t('Geçerli katman dondurulamaz.'), true); else L.frozen = true; }));
      case 'thaw': return ask(t('Çözülecek katman adlarını girin'), (ls) => ls.forEach((L) => { L.frozen = false; }));
      case 'lock': return ask(t('Kilitlenecek katman adlarını girin'), (ls) => ls.forEach((L) => { L.locked = true; }));
      case 'unlock': return ask(t('Kilidi açılacak katman adlarını girin'), (ls) => ls.forEach((L) => { L.locked = false; }));
      case 'color': return prompt(ed, z, t('Renk girin (1–255, ad ya da #rrggbb)'), {
        title: T, inputKind: 'string', or: false,
        onValue: (s) => { const c = parseLayerColor(s); if (!c) { msg(t('Geçersiz renk: {v}', { v: s }), true); return true; } ask(t('Renk {c} uygulanacak katman adlarını girin', { c: s.trim() }), (ls) => ls.forEach((L) => { L.color = c; })); return true; },
        onEnter: () => { main(); return true; },
      });
      case 'ltype': return prompt(ed, z, t('Çizgi tipi adını girin'), {
        title: T, inputKind: 'string', or: false, default: 'CONTINUOUS',
        onValue: (s) => { const lt = upName(s); if (lt !== 'CONTINUOUS' && doc().ltypes && !doc().ltypes.has(lt)) { msg(t('Çizgi tipi yüklü değil: {lt}', { lt }), true); return true; } ask(t('Çizgi tipi {lt} uygulanacak katman adlarını girin', { lt }), (ls) => ls.forEach((L) => { L.lt = lt === 'CONTINUOUS' ? '' : lt; })); return true; },
        onEnter: () => { ask(t('Çizgi tipi {lt} uygulanacak katman adlarını girin', { lt: 'CONTINUOUS' }), (ls) => ls.forEach((L) => { L.lt = ''; })); return true; },
      });
      case 'lweight': return prompt(ed, z, t('Çizgi kalınlığını girin (mm)'), {
        title: T, inputKind: 'real', or: false,
        onValue: (v) => { const w = LW_TABLE.reduce((a, b) => (Math.abs(b - v * 100) < Math.abs(a - v * 100) ? b : a), LW_TABLE[0]); ask(t('Kalınlık {w} mm uygulanacak katman adlarını girin', { w: (w / 100).toFixed(2) }), (ls) => ls.forEach((L) => { L.lw = w; })); return true; },
        onEnter: () => { main(); return true; },
      });
      case 'transparency': return prompt(ed, z, t('Saydamlık değerini girin (0–90)'), {
        title: T, inputKind: 'int', or: false, default: 0,
        onValue: (v) => { if (v < 0 || v > 90) { msg(t('Değer 0 ile 90 arasında olmalı.'), true); return true; } ask(t('Saydamlık %{v} uygulanacak katman adlarını girin', { v }), (ls) => ls.forEach((L) => { L.transparency = v; })); return true; },
      });
      case 'plot': return prompt(ed, z, t('Çizdirme ayarı'), {
        title: T, keywords: [{ key: 'Plot', tr: 'Çizdir', id: 'p' }, { key: 'No plot', tr: 'Çizdirme', alias: ['NO', 'HAYIR'], id: 'n' }], inputKind: 'keyword', default: 'p', or: false,
        onKeyword: (k) => { ask(t('Katman adlarını girin'), (ls) => ls.forEach((L) => { if (k === 'n') L.plot = false; else delete L.plot; })); return true; },
      });
      default: return false;
    }
  };
  const list = (pat) => {
    const rows = names(pat).sort((a, b) => a.localeCompare(b, 'tr', { numeric: true })).map((n) => {
      const L = doc().layers.get(n);
      const st = [L.off ? t('kapalı') : t('açık'), L.frozen ? t('donmuş') : '', L.locked ? t('kilitli') : '', L.plot === false ? t('çizdirilmez') : ''].filter(Boolean).join(', ');
      return `${n.padEnd(24)} ${st.padEnd(28)} ${L.color || ''} ${L.lt || 'CONTINUOUS'}`;
    });
    const text = [t('Geçerli katman: "{name}"', { name: ed.currentLayer }), '', ...rows].join('\n');
    if (ed.app?.showText) ed.app.showText(t('Katman listesi'), text); else msg(rows.join(' | '));
  };
  const renameLayer = (old, nn) => {
    const d = doc();
    if (!nn || d.layers.has(nn)) { msg(t('Bu adda katman var'), true); return; }
    const entries = [...d.layers.entries()].map(([k, v]) => (k === old ? [nn, { ...v, name: nn }] : [k, v]));
    d.layers.clear(); for (const [k, v] of entries) d.layers.set(k, v);
    if (ed.currentLayer === old) ed.currentLayer = nn;
    const ids = [...d.items.entries()].filter(([, it]) => it.e.layer === old).map(([id]) => id);
    if (ids.length) d.modifyIds(t('Katman adı: {name} → {nn}', { name: old, nn }), ids, (e) => { e.layer = nn; });
    for (const fn of registry.layerRename || []) { try { fn(d, old, nn); } catch { /* yok say */ } }
    refresh();
  };
  z = promptTool(ed, { start(tool) { z = tool; main(); } });
  return z;
}
