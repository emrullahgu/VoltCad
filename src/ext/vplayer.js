// Ü2.10a pencereye özgü katman ayarları: VPLAYER komutu ve Katmanlar sekmesindeki "Pencere katmanları" bölümü.
// Saf mantık: src/vplayers.js · dosya okuma/yazma: src/dxf/x2*.js · belge: docs/features/uyum-ikinci-tur-a.md
import { registerCommand, registerTool, registerMenuItem, registerLayerPanel, registerInit, getHost } from '../ext-api.js';
import { t, tn, N_ } from '../i18n.js';
import { prompt, promptTool } from '../prompt.js';
import { wcmatch } from '../ops.js';
import { parseColor } from '../standards.js';
import { LW_TABLE } from '../geometry.js';
import { applyVpOp, editVpLayers, setFrozenNew, initVpLayers, isVpFrozen, ovrOf, upName } from '../vplayers.js';
import { vpMap } from '../layout/vp.js';

const H = () => getHost();
const model = (ed) => H()?.modelDoc || ed.app?.doc || ed.doc;
const say = (ed, m, err = false) => ed.app?.message?.(m, err);
const refresh = (ed) => {
  if (ed.app?.mspace) {
    for (const id of ed.sel) {
      const it = ed.doc.items.get(id);
      if (it && !ed.doc.isVisible(it)) ed.sel.delete(id);
    }
    ed.r.hover = ed.snap = null;
    ed.selectionChanged?.();
  }
  ed.app?.onLayers?.(); ed.r?.request?.();
};
const edit = (ed, label, fn) => editVpLayers(model(ed), ed.doc, label, fn, () => refresh(ed));

const LW_VALUES = [...new Set(LW_TABLE)].filter((v) => v >= 0).sort((a, b) => a - b);
/** 0.25 → 25 (yalnız DXF'in tanıdığı kalınlıklar); tanınmazsa null */
export const parseLw = (s) => { const m = String(s).trim().replace(',', '.').match(/^(\d+\.?\d*|\.\d+)\s*(mm)?$/i), v = m ? Math.round(+m[1] * 100) : NaN; return LW_VALUES.includes(v) ? v : null; };
const describe = (o) => [o.color ? (o.aci ? t('renk {c}', { c: o.aci }) : t('renk {c}', { c: o.color })) : '', o.lt ? t('çizgi tipi {c}', { c: o.lt }) : '',
  o.lw != null ? t('kalınlık {c}', { c: o.lw < 0 ? t('Varsayılan') : (o.lw / 100).toFixed(2) }) : '', o.tr != null ? t('saydamlık %{c}', { c: o.tr }) : ''].filter(Boolean).join(', ');
export const vpSummary = (vp, i) => {
  const fr = vp.frozenLayers || [], ov = Object.entries(vp.layerOvr || {});
  return t('Pencere {n}: donuk {list}; geçersiz kılınan {list2}', { n: i + 1, list: fr.join(', ') || '—', list2: ov.map(([k, o]) => `${k} (${describe(o)})`).join(', ') || '—' });
};

// ------------------------------------------------------------------ VPLAYER
export const VPLAYER_KEYS = {
  list: { key: '?', tr: '?', id: 'list' }, freeze: { key: 'Freeze', tr: 'Dondur', id: 'freeze' }, thaw: { key: 'Thaw', tr: 'Çöz', id: 'thaw' }, reset: { key: 'Reset', tr: 'Sıfırla', id: 'reset' },
  color: { key: 'Color', tr: 'Renk', id: 'color' }, lt: { key: 'Ltype', tr: 'çizgiTipi', id: 'lt' }, lw: { key: 'LWeight', tr: 'Kalınlık', id: 'lw' }, tr: { key: 'TRansparency', tr: 'sAydamlık', id: 'tr' },
  clear: { key: 'CLear', tr: 'teMizle', id: 'clear' }, fresh: { key: 'Newfrz', tr: 'Yeni donuk katman', id: 'fresh' }, dflt: { key: 'Vpvisdflt', tr: 'Varsayılan', id: 'dflt' },
};
const WHERE = { all: { key: 'All', tr: 'Tümü', id: 'all' }, pick: { key: 'Select', tr: 'seÇ', id: 'pick' }, current: { key: 'Current', tr: 'Etkin', id: 'current' } };
const ONOFF = { frozen: { key: 'Frozen', tr: 'Donuk', id: 'frozen' }, thawed: { key: 'Thawed', tr: 'Çözük', id: 'thawed' } };
const DONE = { freeze: N_('Pencerede dondur'), thaw: N_('Pencerede çöz'), reset: N_('Pencere görünürlüğünü sıfırla'), clear: N_('Pencere geçersiz kılmalarını kaldır'), props: N_('Pencere katman özelliği') };

registerTool('vplayer', (ed) => promptTool(ed, { start(z) {
  const doc = model(ed), title = 'VPLAYER';
  const layout = () => (ed.app?.inLayout || ed.app?.mspace ? doc.layouts?.[ed.app.layoutIndex] : null);
  const match = (s) => { const l = [...doc.layers.values()].filter((L) => wcmatch(L.name, s)).map((L) => L.name); if (!l.length) say(ed, t('Eşleşen katman yok: {p}', { p: s }), true); return l; };
  const askNames = (text, next) => prompt(ed, z, text, { title, inputKind: 'string', spaces: true, onValue: (s) => { const l = match(s); if (l.length) next(l, s); return true; }, onEnter: () => { main(); return true; } });
  const run = (vps, names, op, patch) => {
    const n = edit(ed, t(DONE[op]), () => applyVpOp(doc, vps, names, op, patch));
    say(ed, n ? tn('{n} pencere katmanı değişti', n, { n }) : t('Değişiklik yok'));
    main();
  };
  const where = (names, op, patch) => {
    const L = layout();
    const active = ed.app.mspace;
    const keywords = active ? [WHERE.current, WHERE.all, WHERE.pick] : [WHERE.all, WHERE.pick];
    prompt(ed, z, t('Pencereye tıklayın'), { title, inputKind: 'pick', keywords, default: active ? 'current' : 'all',
      onKeyword: (id) => {
        if (id === 'all') run(L.viewports, names, op, patch);
        else if (id === 'current') run([active], names, op, patch);
        return true;
      },
      onPoint: (p) => {
        const q = active ? vpMap(active).toPaper(p[0], p[1]) : p;
        const vp = ed.viewportAt(q[0], q[1]);
        if (vp) run([vp], names, op, patch); else say(ed, t('Pencere bulunamadı'), true);
        return true;
      } });
  };
  const askProp = (id) => {
    const T = { color: t('Renk (ACI 1–255 ya da #rrggbb; . = katmanın rengi)'), lt: t('Çizgi tipi adı (. = katmanınki)'), lw: t('Kalınlık, mm (. = katmanınki)'), tr: t('Saydamlık, % 0–90 (. = katmanınki)') };
    prompt(ed, z, T[id], { title, inputKind: 'string', onEnter: () => { main(); return true; }, onValue: (s) => {
      let patch = null; const v = String(s).trim();
      if (v === '.') patch = id === 'color' ? { color: null, aci: null } : { [id]: null };
      else if (id === 'color') { try { const c = parseColor(v); patch = { color: c.hex, aci: c.aci || null }; } catch (err) { say(ed, err.message, true); return true; } }
      else if (id === 'lt') { const k = upName(v), d = doc.ltypes.get(k); if (!d && k !== 'CONTINUOUS') { say(ed, t('Çizgi tipi çizimde yok: {c}', { c: v }), true); return true; } patch = { lt: k }; }
      else if (id === 'lw') { const n = parseLw(v); if (n == null) { say(ed, t('Geçersiz kalınlık: {c}', { c: v }), true); return true; } patch = { lw: n }; }
      else { const n = Number(v.replace(',', '.')); if (!(n >= 0 && n <= 90)) { say(ed, t('Saydamlık 0–90 arasında olmalı'), true); return true; } patch = { tr: Math.round(n) }; }
      askNames(t('Katman adları (virgülle, * ? kullanılabilir)'), (l) => where(l, 'props', patch));
      return true;
    } });
  };
  const list = () => { const L = layout(); if (!L?.viewports?.length) say(ed, t('Bu paftada pencere yok.')); else L.viewports.forEach((vp, i) => say(ed, vpSummary(vp, i))); };
  const fresh = () => prompt(ed, z, t('Bütün pencerelerde donuk eklenecek yeni katmanların adları'), { title, inputKind: 'string', spaces: true, onEnter: () => { main(); return true; }, onValue: (s) => {
    const names = [...new Set(String(s).split(',').map((x) => x.trim()).filter(Boolean))], bad = names.find((x) => /[<>/\\":;?*|=`]/.test(x) || x.length > 255);
    if (bad) { say(ed, t('Geçersiz katman adı: {c}', { c: bad }), true); return true; }
    const add = names.filter((x) => ![...doc.layers.keys()].some((k) => upName(k) === upName(x)));
    if (!add.length) { say(ed, t('Bu adlarda katman zaten var.'), true); return true; }
    const vps = (doc.layouts || []).flatMap((L) => L.viewports || []);
    const kept = new Map(); // geri alınan katmanın kaydı: yinelemede rengi ve öteki ayarlarıyla gelir
    const used = (n) => [doc.items, ...(doc.layouts || []).map((L) => L._doc?.items || L.entities), ...[...doc.blocks.values()].map((b) => b.entities)]
      .some((l) => [...(l instanceof Map ? l.values() : l || [])].some((x) => upName((x?.e || x)?.layer) === upName(n))) || vps.some((vp) => upName(vp.layer) === upName(n));
    const mk = () => { for (const n of add) { if (kept.has(n) && !doc.layers.has(n)) doc.layers.set(n, kept.get(n)); doc.addLayer(n, '#ffffff'); doc.layers.get(n).vpFrozenNew = true; for (const vp of vps) applyVpOp(doc, [vp], [n], 'freeze'); } refresh(ed); };
    const rm = () => { for (const n of add) { for (const vp of vps) applyVpOp(doc, [vp], [n], 'thaw'); if (!doc.layers.has(n)) continue; if (used(n)) { delete doc.layers.get(n).vpFrozenNew; continue; } kept.set(n, doc.layers.get(n)); doc.layers.delete(n); if (upName(ed.currentLayer) === upName(n)) ed.currentLayer = '0'; } refresh(ed); }; // başka alanda üstüne çizilmiş katman silinmez
    mk();
    ed.doc.commit(t('Pencerelerde donuk yeni katman'), [], { undo: rm, redo: mk });
    say(ed, tn('{n} katman eklendi; bütün pencerelerde donuk', add.length, { n: add.length }));
    main(); return true;
  } });
  const dflt = () => askNames(t('Varsayılanı değişecek katmanlar'), (l) => prompt(ed, z, t('Yeni pencerelerde'), { title, keywords: [ONOFF.frozen, ONOFF.thawed], default: 'thawed', inputKind: 'keyword', onKeyword: (id) => {
    const n = edit(ed, t('Yeni pencere varsayılanı'), () => setFrozenNew(doc, l, id === 'frozen'));
    say(ed, n ? tn('{n} katmanın yeni pencere varsayılanı değişti', n, { n }) : t('Değişiklik yok')); main(); return true;
  } }));
  const main = () => prompt(ed, z, t('Seçenek girin'), { title, inputKind: 'keyword', or: false, keywords: Object.values(VPLAYER_KEYS), onEnter: () => { ed.finishTool(); return true; }, onKeyword: (id) => {
    if (id === 'fresh') fresh();
    else if (id === 'dflt') dflt();
    else if (!layout()) say(ed, t('Pencere katmanları paftada değişir: önce bir pafta sekmesine geçin.'), true);
    else if (!layout().viewports?.length) say(ed, t('Bu paftada pencere yok.'), true);
    else if (id === 'list') list();
    else if (['color', 'lt', 'lw', 'tr'].includes(id)) askProp(id);
    else askNames(t('Katman adları (virgülle, * ? kullanılabilir)'), (l) => where(l, id));
    return true;
  } });
  main();
} }));
registerCommand(['VPLAYER', 'PENCEREKATMAN'], 'vplayer');
registerMenuItem({ label: t('Pencere katmanları — VPLAYER'), kbd: 'VPLAYER', run: () => H().editor.run('vplayer') });

// ------------------------------------------------------------------ yeni pencere: VPVISDFLT
registerInit((host) => {
  const app = host.app, orig = app?.addViewport;
  if (typeof orig !== 'function' || orig._vpl) return;
  app.addViewport = (vp, ...a) => orig(initVpLayers(H()?.modelDoc || host.doc, vp), ...a);
  app.addViewport._vpl = true;
});

// ------------------------------------------------------------------ Katmanlar sekmesi
const S = { open: false, vp: '0:0', q: '', top: 0 };
const MAX_ROWS = 400;
registerLayerPanel({ render: () => {
  const host = H(); if (!host) return null;
  const { h, editor: ed } = host, doc = model(ed);
  const all = (doc.layouts || []).flatMap((L, i) => (L.viewports || []).map((vp, j) => ({ key: `${i}:${j}`, vp, name: t('{layout} — pencere {n}', { layout: L.name, n: j + 1 }) })));
  if (!all.length) return null;
  const body = h('div', {});
  const draw = () => {
    if (!S.open) { body.replaceChildren(); return; }
    const cur = all.find((x) => x.key === S.vp) || all[0], vp = cur.vp;
    const op = (label, fn) => edit(ed, label, fn);
    const sel = h('select', { 'aria-label': t('Pencere'), style: 'flex:1;min-width:0', onchange: (e) => { S.vp = e.target.value; draw(); } }, ...all.map((x) => h('option', { value: x.key, selected: x === cur }, x.name)));
    const q = h('input', { type: 'search', placeholder: t('Katman ara…'), value: S.q, style: 'flex:1;min-width:0', onchange: (e) => { S.q = e.target.value; draw(); } });
    const rows = [...doc.layers.values()].filter((L) => !S.q || upName(L.name).includes(upName(S.q)));
    const lts = ['CONTINUOUS', ...[...doc.ltypes.keys()].filter((k) => k !== 'CONTINUOUS' && !k.includes('|')).sort()];
    const row = (L) => {
      const nm = L.name, o = ovrOf(vp, nm) || {};
      const set = (patch) => op(t(DONE.props), () => applyVpOp(doc, [vp], [nm], 'props', patch));
      const tip = (s) => `${nm} — ${s}`;
      return h('tr', {},
        h('td', { style: 'overflow-wrap:anywhere' + (Object.keys(o).length ? ';font-weight:600' : '') }, nm),
        h('td', {}, h('input', { type: 'checkbox', checked: isVpFrozen(vp, nm), title: tip(t('Bu pencerede dondur')), onchange: (e) => op(t(e.target.checked ? DONE.freeze : DONE.thaw), () => applyVpOp(doc, [vp], [nm], e.target.checked ? 'freeze' : 'thaw')) })),
        h('td', {}, h('input', { type: 'color', value: o.color || L.color || '#ffffff', title: tip(t('Pencere rengi')), onchange: (e) => { const c = parseColor(e.target.value); set({ color: c.hex, aci: c.aci || null }); } })),
        h('td', {}, h('select', { title: tip(t('Pencere çizgi tipi')), style: 'max-width:90px', onchange: (e) => set({ lt: e.target.value || null }) }, h('option', { value: '', selected: !o.lt }, '—'), ...lts.map((k) => h('option', { value: k, selected: upName(o.lt) === k }, k)))),
        h('td', {}, h('select', { title: tip(t('Pencere kalınlığı (mm)')), onchange: (e) => set({ lw: e.target.value === '' ? null : +e.target.value }) }, h('option', { value: '', selected: o.lw == null }, '—'), o.lw < 0 ? h('option', { value: String(o.lw), selected: true }, t('Varsayılan')) : null, ...LW_VALUES.map((v) => h('option', { value: String(v), selected: o.lw === v }, (v / 100).toFixed(2))))),
        h('td', {}, h('input', { type: 'number', min: 0, max: 90, step: 1, value: o.tr ?? '', placeholder: '—', style: 'width:52px', title: tip(t('Pencere saydamlığı (%)')), onchange: (e) => { const v = e.target.value; set({ tr: v === '' ? null : Math.max(0, Math.min(90, Math.round(+v) || 0)) }); } })),
        h('td', {}, h('input', { type: 'checkbox', checked: !!L.vpFrozenNew, title: tip(t('Yeni pencerelerde dondur')), onchange: (e) => op(t('Yeni pencere varsayılanı'), () => setFrozenNew(doc, [nm], e.target.checked)) })),
        h('td', {}, Object.keys(o).length ? h('button', { type: 'button', class: 'btn small', title: tip(t(DONE.clear)), 'aria-label': tip(t(DONE.clear)), onclick: () => op(t(DONE.clear), () => applyVpOp(doc, [vp], [nm], 'clear')) }, '×') : null));
    };
    body.replaceChildren(h('div', { class: 'layer-tools' }, sel, q),
      h('div', { style: 'max-height:260px;overflow:auto', onscroll: (e) => { S.top = e.target.scrollTop; } }, h('table', { class: 'count-table' },
        h('thead', {}, h('tr', {}, ...[t('Katman'), t('Donuk'), t('Renk'), t('Çizgi tipi'), t('Kalınlık (mm)'), t('Saydamlık %'), t('Yeni pencerede donuk'), ''].map((x) => h('th', {}, x)))),
        h('tbody', {}, ...rows.slice(0, MAX_ROWS).map(row)))),
      rows.length > MAX_ROWS ? h('p', { class: 'muted' }, tn('{n} katman daha var; aramayla daraltın', rows.length - MAX_ROWS, { n: rows.length - MAX_ROWS })) : '');
  };
  draw();
  const top = S.top; // düzenleme sonrası liste yeniden kurulur: kaydırma yeri korunur
  if (S.open && top) globalThis.requestAnimationFrame?.(() => { const box = body.querySelector('[style*="overflow:auto"]'); if (box) box.scrollTop = top; });
  return h('details', { open: S.open, ontoggle: (e) => { if (S.open !== e.target.open) { S.open = e.target.open; draw(); } } }, h('summary', {}, t('Pencere katmanları')), body);
} });
