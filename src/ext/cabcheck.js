// Pano denetimleri (Dalga 3C "cabcheck") — arayüz ve kayıtlar. Hesap: src/cabinet/checks.js (DOM'suz, tests/cabcheck.test.js)
// Belge: docs/features/cabcheck.md
//
// Komutlar:
//   CABINETCHECK, PANODENETIM, PANODENETİM, PDENETIM   seçili panonun 2,5B çakışma denetimi (kapı arkası derinliği, kapı
//                                                     cihazları), tel güzergâhından kanal doluluğu ve cihaz yüksekliğine
//                                                     göre ısıl tablo (katalog Pv + IEC TR 60890 Δt profili)
// Kalıcılık: kapı cihazları ve denetim ayarları pano yerleşim durumunda (extData('cabinet').panels[pano].door / .settings
// → .vcad). Bulgular: PANO.CAKISMA / PANO.ACIKLIK / PANO.ISI.CIHAZ "cabinet" paketinde; PANO.KANAL.TEL "cabcheck" paketinde.
import { registerCommand, registerAction, registerMenuItem, getHost } from '../ext-api.js';
import { registerPack } from '../rules.js';
import { ductGeometry, wireOd, WIRE_OD, ductFill as ductFill2d, cabinetInputErrors } from '../cabinet.js';
import { kararMetni, girilen } from '../karar.js';
import { routeDuctFill, REFS, CHECK_DEFAULTS } from '../cabinet/checks.js';
import { cabcheckRulePack } from '../rules/cabinet.js';
import { analyzeFor, cabinetOf } from './cabinet.js';
import { computeFor } from './vwire.js';
import { t, tOut, tc, numLocale } from '../i18n.js';

let curName = null;
const panelList = () => getHost()?.project?.()?.list || [];
const num = (v, d) => (v === '' || v == null || isNaN(+v) ? d : +v);
const fmt = (v, d = 1) => (v == null || v === '' || !isFinite(v) ? '—' : (+v).toLocaleString(numLocale(), { maximumFractionDigits: d }));
let saveTimer = null;
const persist = () => { clearTimeout(saveTimer); saveTimer = setTimeout(() => { try { getHost()?.saveProject?.(); } catch { /* yok say */ } }, 250); };

/** Pano için tel güzergâhı doluluğu (sanal kablolama yapılmışsa) */
export function routeFillFor(pn, C = null) {
  const cab = cabinetOf(pn);
  const s = cab.settings;
  let X = C;
  if (!X) { try { X = computeFor(pn); } catch { X = null; } }
  if (!X) return { rows: [], wires: 0, A: null };
  const odT = s.wireOd && typeof s.wireOd === 'object' ? s.wireOd : null;
  const T = odT ? { ...WIRE_OD, ...odT } : WIRE_OD;
  const odOf = (S) => wireOd(S, T);
  const rows = routeDuctFill(ductGeometry(X.A.layout), X.R.wires, { limit: num(s.fillMax, CHECK_DEFAULTS.fillLimit), warn: num(s.fillWarn, CHECK_DEFAULTS.fillWarn), odOf });
  return { rows, wires: X.R.wires.length, A: X.A };
}

// ---------------- kural paketi (MESAJLAR) ----------------
function panelsWithWiring(P) {
  const vs = P?.ext?.vwire?.panels || {};
  const has = (k) => Object.prototype.hasOwnProperty.call(vs, k); // Ü7 O-1: "constructor" adlı pano kalıtılan üyeye düşmez
  return (P?.list || []).filter((p) => has(p.name) && vs[p.name] && vs[p.name].enabled !== false);
}
try {
  registerPack(cabcheckRulePack((ctx) => {
    const P = ctx?.project?.list ? ctx.project : getHost()?.project?.();
    const out = [];
    for (const pn of panelsWithWiring(P)) {
      try { out.push({ panel: pn.name, fill: routeFillFor(pn).rows }); } catch (err) { console.warn('Pano denetimi', pn.name, err); }
    }
    return out;
  }));
} catch (err) { console.warn('Pano denetimi kural paketi kaydedilemedi', err); }

// ---------------- komut ----------------
registerCommand(['CABINETCHECK', 'PANODENETIM', 'PANODENETİM', 'PDENETIM'], 'cabcheck');
registerAction('cabcheck', () => guard(openDialog, 'PANODENETIM'));
registerMenuItem({ label: t('Pano denetimi (2,5B çakışma, kanal doluluğu, cihaz ısıl) — PANODENETIM'), kbd: 'PANODENETIM', run: () => getHost().editor.run('cabcheck') });

function guard(fn, name) {
  const H = getHost();
  return Promise.resolve().then(fn).catch((err) => { console.error(err); H?.toast?.(`${name}: ${err.message}`, true); });
}
function curPanel() {
  const list = panelList();
  let pn = list.find((p) => p.name === curName) || null;
  if (!pn && list.length) { const cur = getHost().project().cur; pn = list[cur] || list[0]; }
  curName = pn?.name || null;
  return pn;
}

const SEV_STYLE = { error: 'color:var(--danger)', warning: 'color:var(--warn)', info: 'color:var(--muted)', unchecked: 'color:var(--muted)' };
const ST_STYLE = { over: 'color:var(--danger)', warn: 'color:var(--warn)', info: 'color:var(--warn)', ok: '', unchecked: 'color:var(--muted)' };

async function openDialog() {
  const H = getHost(), { h } = H;
  if (!panelList().length) { H.toast(t('Önce bir pano oluşturun (Pano sekmesi) ve PANOYERLESIM ile yerleşimi kurun'), true); return; }
  const dlg = globalThis.document?.getElementById?.('dlg');
  dlg?.classList.add('wide');
  try {
    await H.openDlg((f, resolve, close) => {
      const body = h('div', { style: 'max-height:70vh;overflow:auto;padding-right:6px' });
      const build = () => {
        const pn = curPanel();
        const cab = cabinetOf(pn);
        const s = cab.settings;
        const upd = () => { persist(); build(); };
        const g = h('div', { class: 'prop-grid', style: 'margin-top:8px' });
        const add = (l, el, title = null) => g.append(h('label', { title }, l), el);
        const numIn = (o, k, def, title = null, a = {}) => h('input', { type: 'number', step: 'any', value: o[k] === '' || o[k] == null ? String(def ?? '') : String(o[k]), 'data-k': k, title, ...a,
          onchange: (e) => { const v = girilen(e.target, o[k] === '' || o[k] == null ? def : o[k], H.toast); if (v != null) { o[k] = v; upd(); } } });
        add(t('Pano'), h('select', { 'data-k': 'panel', onchange: (e) => { curName = e.target.value; build(); } }, ...panelList().map((p) => h('option', { value: p.name, selected: p.name === pn.name }, p.name))));
        add(t('Plaka ofseti [mm]'), numIn(s, 'plateOffset', 20, t('Muhafaza arka iç yüzü → montaj plakası yüzeyi'), { min: '0' }));
        add(t('Kapı boşluğu [mm]'), numIn(s, 'doorGap', 25, t('Cihaz önü ↔ kapı iç yüzü en küçük boşluk (cihazın ön montaj açıklığı büyükse o alınır)'), { min: '0' }));
        add(t('Kapı cihazı boşluğu [mm]'), numIn(s, 'doorDevGap', CHECK_DEFAULTS.doorDevGap, t('Kapı cihazının arkası ↔ plaka cihazının önü'), { min: '0' }));
        add(t('Kanal doluluk sınırı'), numIn(s, 'fillMax', 0.5, `${REFS.fill}`, { min: '0', max: '1', step: '0.05' }));
        // kapı cihazları
        const door = cab.door;
        const dt = h('table', { class: 'tbl', style: 'font-size:11px;margin-top:6px' });
        dt.append(h('tr', {}, ...['DT', t('Ad'), 'x [mm]', 'y [mm]', 'G', 'Y', t('D (içeri)'), ''].map((tv) => h('th', {}, tv))));
        const cell = (o, k, type = 'number', w = 56) => h('td', {}, h('input', { type, step: 'any', value: o[k] ?? '', style: `width:${w}px`, onchange: (e) => { o[k] = type === 'number' ? (e.target.value === '' ? '' : +e.target.value) : e.target.value.trim(); upd(); } }));
        door.forEach((x, i) => dt.append(h('tr', {}, cell(x, 'tag', 'text', 50), cell(x, 'name', 'text', 110), cell(x, 'x'), cell(x, 'y'), cell(x, 'W', 'number', 44), cell(x, 'H', 'number', 44), cell(x, 'D', 'number', 44),
          h('td', {}, h('button', { class: 'btn small', type: 'button', title: t('Sil'), onclick: () => { door.splice(i, 1); upd(); } }, '×')))));
        const addDoor = h('button', { class: 'btn small', type: 'button', onclick: () => { door.push({ tag: `-P${door.length + 1}`, name: tOut('Ölçü aleti'), x: 50, y: 50, W: 72, H: 72, D: 60 }); upd(); } }, t('Kapı cihazı ekle'));
        // hesap
        const res = h('div', { class: 'result' });
        let A = null;
        try { A = analyzeFor(pn); } catch (err) { res.append(h('p', { class: 'note', style: 'color:var(--danger)' }, t('Yerleşim hesaplanamadı: {message}', { message: err.message }))); }
        for (const [, m] of cabinetInputErrors(cab)) res.append(h('div', { style: 'color:var(--unchecked)' }, `${kararMetni(null)}: ${m}`));
        if (A) {
          res.append(h('div', { style: 'font-weight:700;margin-top:6px' }, t('Muhafaza {W} × {H} × {D} mm — kapı iç yüzü plakadan {zDoor} mm', { W: fmt(A.enc.W, 0), H: fmt(A.enc.H, 0), D: fmt(A.enc.D, 0), zDoor: fmt(A.model25.zDoor, 1) })));
          // 2,5B çakışma
          const cl = A.clashes25;
          res.append(h('div', { style: 'font-weight:700;margin-top:8px' }, t('2,5B çakışma: {v}', { v: cl.length ? t('{n} bulgu', { n: cl.length }) : A.pack.placed.length + cab.door.length > 1 ? t('yok') : t('denetim yapılmadı (panoda karşılaştırılacak cihaz yok)') })));
          if (cl.length) {
            const ul = h('ul', { style: 'margin:4px 0;padding-left:18px;font-size:12px' });
            for (const c of cl.slice(0, 60)) ul.append(h('li', { style: c.code === 'PANO.CAKISMA' ? SEV_STYLE.error : SEV_STYLE.warning }, `${c.code}: ${c.msg}`));
            res.append(ul);
          }
          // kanal doluluğu: tahmin (yerleşim kabulü) + tel güzergâhı
          const est = new Map(ductFill2d(A.layout, A.pack.placed, { fillWarn: num(s.fillWarn, 0.4), fillMax: num(s.fillMax, 0.5), wireOd: s.wireOd }).map((d) => [d.id, d]));
          const RF = routeFillFor(pn);
          res.append(h('div', { style: 'font-weight:700;margin-top:8px' }, t('Kanal doluluğu (sınır %{v} — doğrulanmalı)', { v: fmt(num(s.fillMax, 0.5) * 100, 0) })));
          if (!RF.wires) res.append(h('p', { class: 'note' }, t('Tel güzergâhı yok — yalnız yerleşim tahmini gösteriliyor. Gerçek doluluk için şema bağlantılarını SANALKABLO ile yönlendirin.')));
          const ft = h('table', { class: 'tbl', style: 'font-size:11px' });
          ft.append(h('tr', {}, ...[tc('kablo kanalı', 'Kanal'), t('Tahmin %'), t('Güzergâh %'), t('Tel (en dolu kesit)'), t('Konum mm'), t('Durum')].map((tv) => h('th', {}, tv))));
          const rows = RF.rows.length ? RF.rows : [...est.values()].map((d) => ({ id: d.id, fill: null, n: null, at: null, status: 'unchecked' }));
          for (const d of rows) {
            const e = est.get(d.id);
            ft.append(h('tr', {}, h('td', {}, d.id), h('td', { style: 'text-align:right' }, e ? fmt(e.fill * 100, 0) : '—'), h('td', { style: 'text-align:right' }, d.fill == null ? '—' : fmt(d.fill * 100, 1)),
              h('td', { style: 'text-align:right' }, d.n == null ? '—' : String(d.n)), h('td', { style: 'text-align:right' }, fmt(d.at, 0)),
              h('td', { style: (RF.wires || d.status === 'over') && ST_STYLE[d.status] || '' }, !RF.wires && d.status === 'ok' ? t('kontrol edilemedi') : { over: t('sınır aşıldı'), info: t('yüksek'), ok: t('uygun'), unchecked: '—' }[d.status] || d.status)));
          }
          res.append(ft);
          // ısıl: katalog Pv ve cihaz yükseklikleri
          const T = A.thermal;
          if (T?.ok) {
            const cat = T.losses?.rows?.filter((r) => r.PpoleKind === 'catalog' || /^katalog/.test(r.src || '')) || [];
            const sumCat = cat.reduce((a, r) => a + (r.P || 0), 0);
            res.append(h('div', { style: 'font-weight:700;margin-top:8px' }, t('Isıl (IEC TR 60890): P = {P} W (katalogdan {catCount} satır, {sumCat} W) · Ta = {Ta} °C · sınır {Tlim} °C', { P: fmt(T.r.P, 1), catCount: cat.length, sumCat: fmt(sumCat, 1), Ta: fmt(T.r.Ta, 1), Tlim: fmt(T.r.Tlim, 1) })));
            const tt = h('table', { class: 'tbl', style: 'font-size:11px' });
            tt.append(h('tr', {}, ...[t('Cihaz'), t('Üst kenar mm'), 'z/H', 'Δt K', 'T °C', ''].map((tv) => h('th', {}, tv))));
            const devs = [...(T.devices || [])].sort((a, b) => b.T - a.T).slice(0, 40);
            for (const d of devs) tt.append(h('tr', {}, h('td', {}, d.tag || d.key), h('td', { style: 'text-align:right' }, fmt(d.zTop, 0)), h('td', { style: 'text-align:right' }, fmt(d.z, 2)),
              h('td', { style: 'text-align:right' }, fmt(d.dt, 1)), h('td', { style: 'text-align:right' }, fmt(d.T, 1)), h('td', { style: d.ok === false ? SEV_STYLE.error : d.ok == null ? 'color:var(--unchecked)' : '' }, d.ok === false ? t('sınır aşıldı') : d.ok ? t('uygun') : t('kontrol edilemedi'))));
            res.append(tt);
            if (A.heat) {
              const ht = h('table', { class: 'tbl', style: 'font-size:11px;margin-top:4px' });
              ht.append(h('tr', {}, ...[tc('pano', 'Sıra'), t('Tür'), 'Σ P W', t('Alan dm²'), 'W/dm²'].map((tv) => h('th', {}, tv))));
              for (const r of A.heat.rows) ht.append(h('tr', {}, h('td', {}, String(r.rail + 1)), h('td', {}, r.kind === 'plate' ? t('plaka') : r.role === 'X' ? t('klemens') : t('ray')), h('td', { style: 'text-align:right' }, fmt(r.P, 1)), h('td', { style: 'text-align:right' }, fmt(r.area, 2)), h('td', { style: 'text-align:right' }, fmt(r.density, 2))));
              res.append(h('div', { style: 'margin-top:6px' }, t('Isı yoğunluğu (cihaz kayıpları; dağıtılmamış iletken/bara/elle kayıp {unassigned} W)', { unassigned: fmt(A.heat.unassigned, 1) })), ht);
            }
          } else if (T) res.append(h('p', { class: 'note' }, t('Isıl hesap yapılamadı: {errors}', { errors: (T.errors || []).join('; ') })));
        }
        body.replaceChildren(g, h('div', { style: 'font-weight:700;margin-top:8px' }, t('Kapı cihazları (muhafaza ön görünüş koordinatı: sol alt köşe 0,0)')), dt, addDoor, res,
          h('p', { class: 'note' }, t('{clash}. {fill}. {thermal}. {pv}. Menteşe tarafı kapı açılma süpürmesi ve kablo demeti eğilme yarıçapı denetlenmez.', { clash: REFS.clash, fill: REFS.fill, thermal: REFS.thermal, pv: REFS.pv })));
      };
      build();
      f.append(h('h2', {}, t('Pano denetimi — 2,5B çakışma, kanal doluluğu, cihaz ısıl')), body,
        h('div', { class: 'actions' }, h('button', { class: 'btn primary', type: 'button', onclick: () => { resolve(true); close(); } }, t('Kapat'))));
    });
  } finally { dlg?.classList.remove('wide'); }
}
