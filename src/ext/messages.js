// MESAJLAR / MESSAGES paleti: kural denetimi bulguları (sağ panel "Mesajlar" sekmesi).
// Şiddet / paket / durum süzgeci, metin araması, tıkla → yakınlaş + seç, yok say / geri al, CSV.
// Motor ve komutlar: src/ext/rules.js · Saf mantık: src/rules.js · Belge: docs/features/rules.md
import { registerTab, getHost, setSysvar } from '../ext-api.js';
import { filterFindings, listPacks, SEVERITIES, SEVERITY_TR, STATE_TR } from '../rules.js';
import { R, onFindings, runCheck, ignore, unignore, findingEnts, exportCsv, isLive, summaryText, staleText } from './rules.js';
import { t, tn, numLocale } from '../i18n.js';
import { emptyText } from '../verdict.js';
import { scheduleDrift, driftHead, driftLines, fixLumPower, LUM_BUTTON } from '../autocircuit.js';
import { unitToMeter } from '../calc.js';

const MAX_ROWS = 400;
const SEV_COLOR = { error: 'var(--danger, #d32f2f)', dimfail: 'var(--dimfail)', warning: 'var(--warn)', info: 'var(--muted, #888)', unchecked: 'var(--unchecked)' };
const SEV_MARK = { error: '●', dimfail: '◆', warning: '▲', info: 'ℹ', unchecked: '?' };

/** Palet süzgeci (oturumluk; şiddet seçimi tarayıcıda saklanır) */
export const F = { severities: new Set(SEVERITIES), pack: '', state: 'open', text: '', selected: null };
try {
  const o = JSON.parse(globalThis.localStorage?.getItem('voltcad.messages') || 'null');
  if (Array.isArray(o?.severities)) F.severities = new Set(o.severities.filter((s) => SEVERITIES.includes(s)));
  if (typeof o?.state === 'string') F.state = o.state;
} catch { /* yok say */ }
function savePrefs() { try { globalThis.localStorage?.setItem('voltcad.messages', JSON.stringify({ severities: [...F.severities], state: F.state })); } catch { /* yok say */ } }

/** Süzgeçten geçen bulgular */
export function visibleFindings() {
  return filterFindings(R.findings, { severities: F.severities, packs: F.pack ? [F.pack] : null, states: F.state === 'all' ? null : [F.state], text: F.text });
}

/** Bulgu yokken yazılan sonuç: cetvel çizimle uyumlu değilse ya da denetim eskiyse "tüm kurallar sağlanıyor" denmez */
function cleanText() {
  const H = getHost(), doc = H?.modelDoc, list = H?.project?.()?.list || [];
  const drift = doc ? scheduleDrift(doc, list, { unitM: unitToMeter(doc.units) }) : [];
  return drift.length ? [driftHead(t, drift), ...driftLines(drift, t)].join(' ') : R.stale ? t('Denetle düğmesine basın ya da KURALDENETIM yazın.') : t('Bulgu yok: tüm etkin kurallar sağlanıyor.');
}

let panelEl = null;
registerTab({ key: 'messages', label: t('Mesajlar'), render: (el) => { panelEl = el; if (!R.everRun && !R.running) runCheck({ quiet: true }); else render(el); } });
onFindings(() => { if (panelEl && panelEl.isConnected !== false) render(panelEl); });

// ---------------- yakınlaş / seç ----------------
function curSheet(H) {
  if (!H.app?.inLayout) return 'Model';
  return H.modelDoc?.layouts?.[H.app.layoutIndex]?.name || H.modelDoc?.layouts?.find((L) => L._doc === H.doc)?.name || 'Model';
}
/** Bulgunun etkin sayfadaki canlı nesne kimlikleri (kimlik yoksa / değiştiyse UID ile aranır) */
export function liveIdsOf(f, H = getHost()) {
  const ents = findingEnts(f);
  const sheet = curSheet(H), doc = H.doc;
  const ids = new Set();
  const want = new Set();
  for (const r of ents) {
    if (r.sheet !== sheet) continue;
    const it = r.id != null ? doc.items.get(r.id) : null;
    if (it && (!r.uid || it.e?.uid === r.uid)) ids.add(r.id);
    else if (r.uid) want.add(r.uid);
  }
  for (const u of f.refs.uids) if (![...ids].some((id) => doc.items.get(id)?.e?.uid === u)) want.add(u);
  if (want.size) for (const [id, it] of doc.items) if (want.has(it.e?.uid)) ids.add(id);
  return [...ids];
}
const idsByUid = (doc, uids) => { const want = new Set(uids); return [...doc.items].filter(([, it]) => want.has(it.e?.uid)).map(([id]) => id); };
/** Bulguya git: nesneleri seç ve yakınlaş; çizimde karşılığı yoksa yerini bildir */
export function goTo(f) {
  const H = getHost(), { editor, renderer } = H;
  F.selected = f.id;
  const ids = liveIdsOf(f, H);
  const where = [f.refs.panel, f.refs.circuit].filter((x) => x != null).join('/');
  if (!ids.length) {
    const other = [...new Set(findingEnts(f).map((r) => r.sheet).filter((s) => s !== curSheet(H)))];
    H.toast(other.length ? t('{code}: nesneler başka paftada ({other})', { code: f.code, other: other.join(', ') }) : (where ? t('{code}: çizimde karşılığı yok — {where} (pano düzenleyicisi)', { code: f.code, where }) : t('{code}: çizimde karşılığı yok', { code: f.code })));
    if (panelEl) render(panelEl);
    return 0;
  }
  editor.sel.clear();
  for (const id of ids) editor.sel.add(id);
  editor.selectionChanged?.();
  let b = null;
  for (const id of ids) { const bb = H.doc.items.get(id)?.bbox; if (bb) b = b ? [Math.min(b[0], bb[0]), Math.min(b[1], bb[1]), Math.max(b[2], bb[2]), Math.max(b[3], bb[3])] : [...bb]; }
  if (b) renderer.zoomBox(b, 0.2);
  renderer.request?.();
  H.app?.message?.(tn('{code}: {n} nesne seçildi{where}', ids.length, { code: f.code, where: where ? ` (${where})` : '' }));
  if (panelEl) render(panelEl);
  return ids.length;
}

// ---------------- çizim ----------------
function render(el) {
  const H = getHost();
  if (!H || !el) return;
  const { h } = H;
  const btn = (label, title, onclick, cls = 'btn small') => h('button', { class: cls, type: 'button', title, onclick }, label);
  const c = R.counts;
  const all = R.findings;
  const byPack = new Map();
  for (const f of all) if (f.state !== 'fixed') byPack.set(f.pack, (byPack.get(f.pack) || 0) + 1);

  const head = h('div', { class: 'row', style: 'flex-wrap:wrap;gap:4px;align-items:center' },
    btn(t('Denetle'), t('Tüm etkin kural paketlerini şimdi çalıştır (KURALDENETIM)'), () => runCheck(), 'btn small primary'),
    h('label', { class: 'chk', title: t('Her değişiklikten sonra gecikmeli yeniden denetim (RULELIVE)') },
      h('input', { type: 'checkbox', checked: isLive(), onchange: (e) => { setSysvar('RULELIVE', e.target.checked ? 1 : 0); render(el); } }), t('Canlı')),
    btn(t('CSV'), t('Görünen bulguları CSV (Excel) olarak kaydet'), () => { if (R.stale) runCheck(); exportCsv(visibleFindings()); }),
    btn(t('Paketler'), t('Kural paketleri ve kurallar (KURALLAR)'), () => H.editor.run('rulepacks')),
    h('span', { class: 'muted', style: 'flex:1 1 100%' }, R.at ? t('{summary} · {ignored} yok sayıldı{fixed} · {time}', { summary: summaryText(c, { stale: false }), ignored: c.ignored || 0, fixed: c.fixed ? t(' · {fixed} düzeldi', { fixed: c.fixed }) : '', time: R.at.toLocaleTimeString(numLocale()) }) : t('Henüz denetlenmedi')),
    R.at && R.stale ? h('div', { class: 'warn', 'data-stale': '1', role: 'status', style: 'flex:1 1 100%;color:var(--warn)' }, `⚠ ${staleText()}`) : '');

  const sevChips = h('div', { class: 'row', style: 'flex-wrap:wrap;gap:4px' }, ...SEVERITIES.map((s) => h('label', { class: 'chk', title: SEVERITY_TR[s] },
    h('input', { type: 'checkbox', checked: F.severities.has(s), onchange: (e) => { if (e.target.checked) F.severities.add(s); else F.severities.delete(s); savePrefs(); render(el); } }),
    h('span', { style: `color:${SEV_COLOR[s]}` }, SEV_MARK[s]), ` ${SEVERITY_TR[s]} (${c[s] || 0})`)));
  const packSel = h('select', { title: t('Kural paketi'), onchange: (e) => { F.pack = e.target.value; render(el); } },
    h('option', { value: '' }, t('Tüm paketler')),
    ...listPacks().map((p) => h('option', { value: p.id, selected: F.pack === p.id }, `${p.name || p.id} (${byPack.get(p.id) || 0})`)));
  const stateSel = h('select', { title: t('Durum'), onchange: (e) => { F.state = e.target.value; savePrefs(); render(el); } },
    ...[['open', STATE_TR.open], ['ignored', STATE_TR.ignored], ['fixed', STATE_TR.fixed], ['all', t('Tümü')]].map(([v, lbl]) => h('option', { value: v, selected: F.state === v }, `${lbl} (${v === 'all' ? all.length : c[v] || 0})`)));
  const search = h('input', { type: 'search', value: F.text, placeholder: t('Ara: kod, ileti, pano, devre…'), style: 'flex:1;min-width:8em', onchange: (e) => { F.text = e.target.value; render(el); } });
  const filters = h('div', { class: 'row', style: 'flex-wrap:wrap;gap:4px;align-items:center' }, packSel, stateSel, search);

  const vis = visibleFindings();
  const rows = vis.slice(0, MAX_ROWS).map((f) => {
    const where = [f.refs.panel, f.refs.circuit].filter((x) => x != null).join('/');
    const sel = F.selected === f.id;
    return h('tr', { title: `${f.code}${f.clause ? ' · ' + f.clause : ''}${f.fix ? t('\nÖneri: {fix}', { fix: f.fix }) : ''}\n${f.id}`, style: `cursor:pointer;${sel ? 'background:var(--sel, rgba(80,140,255,.15))' : ''}${f.state !== 'open' ? ';opacity:max(.6, var(--dim-min))' : ''}`, onclick: () => goTo(f) },
      h('td', { style: `color:${SEV_COLOR[f.severity]};width:1%;white-space:nowrap`, title: SEVERITY_TR[f.severity] }, SEV_MARK[f.severity]),
      h('td', { style: 'white-space:normal;font-family:inherit' },
        h('div', {}, f.message),
        h('div', { class: 'muted', style: 'font-size:90%' }, [f.code, where, f.clause, f.state !== 'open' ? STATE_TR[f.state] : ''].filter(Boolean).join(' · ')),
        f.fix && sel ? h('div', { class: 'muted', style: 'font-size:90%' }, t('Öneri: {fix}', { fix: f.fix }), ' ', f.fixCmd === 'AYDGUCYAZ' ? btn(t(LUM_BUTTON), t('Seçili devrenin sembol ve cetvel gücünü atanmış armatürün gücüne getirir (tek geri alma adımı)'), (e) => { e?.stopPropagation?.(); H.toast(fixLumPower(H.modelDoc || H.doc, idsByUid(H.modelDoc || H.doc, f.refs.uids))); runCheck(); }) : '') : ''),
      h('td', { style: 'width:1%;white-space:nowrap' },
        f.state === 'fixed' ? '' : f.state === 'ignored'
          ? btn(t('Geri al'), t('Yok saymayı kaldır'), (e) => { e?.stopPropagation?.(); unignore(f); })
          : btn(t('Yok say'), t('Bu bulguyu yok say (kalıcı: .vcad / proje / DXF)'), (e) => { e?.stopPropagation?.(); ignore(f); })));
  });
  const list = vis.length
    ? h('div', { style: 'max-height:60vh;overflow:auto' }, h('table', { class: 'count-table' }, h('tbody', {}, ...rows)))
    : h('p', { class: 'muted' }, R.everRun ? (all.length ? t('Filtreye uyan bulgu yok.') : R.stale ? cleanText() : R.empty ? emptyText() : R.errors.length ? t('Denetim eksik: bazı kurallar çalıştırılamadı. Çalışan kurallarda bulgu yok.') : cleanText()) : t('Denetle düğmesine basın ya da KURALDENETIM yazın.'));
  const more = vis.length > MAX_ROWS ? h('p', { class: 'note' }, tn('İlk {max} / {n} bulgu gösteriliyor — filtreyi daraltın ya da CSV\'ye aktarın.', vis.length, { max: MAX_ROWS })) : '';
  const errs = R.errors.length ? h('details', {}, h('summary', { class: 'bad', style: 'cursor:pointer' }, tn('{n} kural çalıştırılamadı', R.errors.length)),
    ...R.errors.slice(0, 20).map((x) => h('div', { class: 'muted' }, `${x.pack || ''} ${x.rule || ''}: ${x.message}`))) : '';
  const note = h('p', { class: 'note' }, t('Satıra tıklayın: ilgili nesneler seçilir ve yakınlaşılır.') + (R.stats ? ' ' + t('{packs}, {rules}, {ms} ms.', { packs: tn('{n} paket', R.stats.packs), rules: tn('{n} kural', R.stats.rules), ms: R.stats.ms }) : ''));
  el.replaceChildren(head, sevChips, filters, list, more, errs, note);
}
