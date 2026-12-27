// Sürücülü motor (VFD) yük tipi arayüzü (Dalga 3C vfdload): sağ panelde "VFD yükleri" sekmesi, CSV, LISP.
// Saf mantık: src/net/vfdload.js (liste / alan yazımı), src/net/model.js (vfdOfRow, loadClass 'vfd') · Belge: docs/features/vfdload.md
//   SURUCUYUK, SÜRÜCÜYÜK, VFDYUK, VFDYÜK, VFDLOAD        sekmeyi açar
//   SURUCUYUKCSV, SÜRÜCÜYÜKCSV, VFDLOADCSV               listeyi CSV olarak dışa aktarır
// Kalıcılık: VFD bilgisi pano cetveli satırında saklanır (c.start = 'VFD' ya da c.loadType = 'vfd'; c.pfIn giriş cos φ;
// c.vfdSpec harmonik spektrum anahtarı) → .vcad "panels" ve tarayıcı proje kaydı. Ayrı eklenti verisi yok; DXF'e yazılmaz.
import { registerCommand, registerAction, registerMenuItem, registerTab, registerExportItem, registerLispInstaller, getHost } from '../ext-api.js';
import { vfdRows, setVfd, setVfdField, vfdSummary, vfdCsv, VFD_FROM } from '../net/vfdload.js';
import { VFD_DEFAULTS } from '../net/model.js';
import { BUILTIN_SPECTRA } from '../net/harmflow.js';
import { t } from '../i18n.js';
import { geriAl } from '../karar.js';

const KEY = 'vfdload';
let panelEl = null;
let saveTimer = null;
const persist = () => { clearTimeout(saveTimer); saveTimer = setTimeout(() => { try { getHost()?.saveProject?.(); } catch { /* yok say */ } }, 250); };
const listOf = () => getHost()?.project?.()?.list || [];

/** Harmonik ağ ayarlarındaki kullanıcı spektrumları (HARMONIKAG; salt okuma) */
function userSpectra() {
  const raw = getHost()?.project?.()?.ext?.harmflow;
  return Array.isArray(raw?.spectra) ? raw.spectra.filter((s) => s && /^[\w.-]{1,40}$/.test(String(s.id || ''))) : [];
}

registerCommand(['SURUCUYUK', 'SÜRÜCÜYÜK', 'VFDYUK', 'VFDYÜK', 'VFDLOAD'], 'vfdload');
registerCommand(['SURUCUYUKCSV', 'SÜRÜCÜYÜKCSV', 'VFDLOADCSV'], 'vfdloadcsv');
registerAction('vfdload', () => showTab());
registerAction('vfdloadcsv', () => { exportCsv().catch((err) => getHost()?.toast?.(t('VFD yükleri CSV: {message}', { message: err.message }), true)); });
registerMenuItem({ label: t('Sürücülü motor (VFD) yükleri — SURUCUYUK'), kbd: 'SURUCUYUK', run: () => getHost().editor.run('vfdload') });
registerExportItem({ label: t('VFD yük listesi (CSV)…'), kbd: 'SURUCUYUKCSV', run: () => getHost().editor.run('vfdloadcsv') });
registerTab({ key: KEY, label: t('VFD yükleri'), render: (el) => { panelEl = el; try { render(el); } catch (err) { console.warn('VFD yükleri sekmesi', err); } } });
// LISP: (vc:vfd-loads) → VFD yük anahtarları ("ADP/1" …) · (vc:vfd-kw) → toplam VFD gücü [kW]
registerLispInstaller((lisp) => {
  if (typeof lisp?.def !== 'function') return;
  lisp.def('VC:VFD-LOADS', () => vfdRows(listOf()).filter((r) => r.vfd).map((r) => r.key));
  lisp.def('VC:VFD-KW', () => vfdSummary(vfdRows(listOf())).kW);
});

function showTab() {
  const b = typeof document !== 'undefined' && document.querySelector?.(`.tab[data-tab="x-${KEY}"]`);
  if (b) b.click(); else if (panelEl) render(panelEl);
}

export async function exportCsv() {
  const H = getHost();
  const name = String(H.app?.fileName || 'proje').replace(/\.[^.]+$/, '');
  await H.saveBlob(`${name}_vfd_yukleri.csv`, vfdCsv(vfdRows(listOf())), 'text/csv', [{ name: 'CSV (Excel)', extensions: ['csv'] }]);
}

const NOTE = t('Kalkış yöntemi VFD olan ya da koruma yük türü açıkça "frekans çevirici" seçilmiş devre sürücülü (VFD) yüktür: yük akışında şebeke tarafı Q = P·tan(acos cos φgiriş), motor kalkışında VFD yöntemi (≈ k·In, DOL akımı kullanılmaz), harmonik akışta spektrum atanmamışsa satırdaki ya da varsayılan (ideal 6 darbeli — TEORİ) spektrumla harmonik kaynağıdır. Açıklamaya göre yapılan kestirim yalnız öneridir. Varsayılan giriş cos φ ürün kabulüdür; üretici verisi esastır.');

export function render(el) {
  const H = getHost();
  if (!H?.h) return;
  const { h, fmt } = H;
  const f = (v, d = 2) => (v == null || !Number.isFinite(+v) ? '—' : fmt(v, d));
  const rerender = () => { persist(); render(el); };
  const rows = vfdRows(listOf());
  const sum = vfdSummary(rows);
  const specOpts = [['', t('Varsayılan ({spec}, teori)', { spec: VFD_DEFAULTS.spec })], ...Object.entries(BUILTIN_SPECTRA).map(([k, s]) => [k, s.name]), ...userSpectra().map((s) => [s.id, s.name || s.id]), ['none', t('Harmonik kaynağı değil')]];
  const td = (v, right = false, a = {}) => h('td', { style: right ? 'text-align:right' : '', ...a }, v);
  const body = rows.map((r) => {
    const c = r.row;
    const on = !!r.vfd;
    return h('tr', { 'data-vfd': r.key },
      td(`${r.key} ${r.desc}`), td(f(r.P, 2), true), td(r.phase || '—'),
      h('td', {}, h('label', { class: 'chk', title: on ? VFD_FROM[r.vfd.from] : r.conflict ? t('Yük türü frekans çevirici ama kalkış yöntemi farklı') : '' },
        h('input', { type: 'checkbox', checked: on, onchange: (e) => { setVfd(c, e.target.checked); rerender(); } }), on ? (r.vfd.from === 'start' ? t('kalkış') : t('yük türü')) : '')),
      td(h('input', { type: 'number', step: '0.01', min: '0.05', max: '1', value: c.pfIn == null ? '' : String(c.pfIn), placeholder: String(VFD_DEFAULTS.pfIn), style: 'width:56px', disabled: !on, onchange: (e) => { const v = e.target.value, eski = c.pfIn; setVfdField(c, 'pfIn', v); if (v.trim() !== '' && c.pfIn == null) { if (eski != null) c.pfIn = eski; geriAl(e.target, eski, H.toast, 'cos φ'); return; } rerender(); } })),
      h('td', {}, h('select', { disabled: !on, onchange: (e) => { setVfdField(c, 'vfdSpec', e.target.value); rerender(); } },
        ...specOpts.map(([v, l]) => h('option', { value: v, selected: String(c.vfdSpec ?? '') === v }, l)))),
      td(r.conflict ? t('⚠ kalkış yöntemi çelişkili') : r.suggested ? t('öneri: VFD olabilir') : '', false, { class: r.conflict ? 'bad' : 'muted' }));
  });
  const kids = [
    h('div', { class: 'row', style: 'gap:6px;margin-bottom:6px' },
      h('button', { class: 'btn small', type: 'button', onclick: () => exportCsv().catch((e) => H.toast(e.message, true)) }, 'CSV'),
      h('button', { class: 'btn small', type: 'button', disabled: !sum.suggested, title: t('Açıklaması sürücüyü andıran devreleri VFD yap'), onclick: () => { for (const r of rows) if (r.suggested) setVfd(r.row, true); rerender(); } }, t('Önerileri uygula ({suggested})', { suggested: sum.suggested })),
      h('button', { class: 'btn small', type: 'button', title: t('Motor kalkışı (MOTORKALKIS)'), onclick: () => H.editor?.run?.('motorstart') }, t('Motor kalkışı')),
      h('button', { class: 'btn small', type: 'button', title: t('Ağ harmonik akışı (HARMONIKAG)'), onclick: () => H.editor?.run?.('harmflow') }, t('Harmonik ağ'))),
    h('div', { class: 'muted', style: 'font-size:11px;margin-bottom:4px' }, t('{count} VFD yükü, toplam {kW} kW · {motors} aday devre{v}', { count: sum.count, kW: f(sum.kW, 1), motors: sum.motors, v: sum.conflict ? t(' · {conflict} çelişki', { conflict: sum.conflict }) : '' })),
    rows.length
      ? h('div', { style: 'overflow:auto;max-height:50vh' }, h('table', { class: 'count-table', style: 'font-size:11px' },
        h('thead', {}, h('tr', {}, ...[t('Devre'), 'P kW', t('Faz'), 'VFD', t('Giriş cos φ'), t('Spektrum'), t('Not')].map((x) => h('th', {}, x)))), h('tbody', {}, ...body)))
      : h('div', { class: 'muted' }, t('Motor ya da sürücülü devre yok (devre türü "Motor", kalkış yöntemi VFD ya da yük türü frekans çevirici).')),
    h('p', { class: 'note' }, NOTE),
  ];
  el.replaceChildren(...kids);
}
