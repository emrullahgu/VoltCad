// agent-docs-help (Dalga 4B): yerel yardım araması. Ayrıntı: docs/features/agent-docs-help.md
//   - Ajan aracı `search_help` (kind 'read'): README ve docs/features içinde yerel BM25 araması. Ağ yok, çizim verisi yok.
//   - YARDIMARA / HELPSEARCH komutu: aynı aramayı ajan olmadan, bir pencerede yapar.
// Dizin (src/agent/help-index.json, ~1 MB) ilk aramada tembel yüklenir; ana pakete girmez.
import { registerCommand, registerAction, registerAgentTool, registry, getHost } from '../ext-api.js';
import { t, tn } from '../i18n.js';
import { findHowtos, orderHelp } from '../help/howto.js';
import { createSearchHelpTool, MAX_LIMIT, MAX_QUERY_CHARS } from '../agent/tools/help.js';

const loadIndex = () => import('../agent/help-index.json').then((m) => m.default || m);
const tool = createSearchHelpTool({ loadIndex });
try { registerAgentTool(tool); } catch (err) { console.warn('search_help kaydı', err); }

registerCommand(['YARDIMARA', 'YARDIMBUL', 'HELPSEARCH'], 'helpsearch');
registerAction('helpsearch', () => openHelpSearch());

let lastQuery = '';

/** query verilirse pencere o sorguyla açılır; ad listesiyse (F1: etkin komutun adları) belgede geçen ilk adla */
export function openHelpSearch(query = null, open = null) { // open: pencereyi başka <dialog> içinde açar (hesap penceresi açıkken F1)
  const H = getHost();
  let names = Array.isArray(query) ? query.map(String) : null;
  if (query != null) lastQuery = String(names ? names[0] ?? '' : query);
  const { h } = H;
  return (open || H.openDlg)((f, _resolve, close) => {
    f.classList?.add('vc-help');
    const input = h('input', { type: 'search', autofocus: true, maxlength: String(MAX_QUERY_CHARS), placeholder: t('ör. armatür yerleştir, kablo kesiti'), style: 'flex:1' });
    input.value = lastQuery;
    const status = h('p', { class: 'muted' }, t('Arama yereldir: çizim verisi kullanılmaz, makineden çıkmaz.'));
    const list = h('div', { style: 'max-height:55vh;overflow:auto' });
    let seq = 0;
    const run = async () => {
      const q = input.value.trim();
      lastQuery = q;
      list.replaceChildren();
      if (!q) { status.textContent = t('Aranacak bir konu yazın.'); return; }
      const my = ++seq;
      status.textContent = t('Aranıyor…');
      let results;
      try {
        const s = await tool.getSearcher();
        const known = names?.find((c) => s.hasCommand(c)); // menüdeki ad belgede geçmeyebilir: öteki adı aranır
        if (known && known !== q && my === seq && input.value.trim() === q) { names = null; input.value = known; return run(); }
        names = null;
        results = s.search(q, { limit: MAX_LIMIT });
      } catch (err) {
        if (my !== seq) return; // eski aramanın geç gelen hatası yeni sonucun durumunu ezmesin
        status.textContent = t('Yardım dizini yüklenemedi: {msg}', { msg: err?.message || String(err) });
        return;
      }
      if (my !== seq) return;
      const guide = findHowtos(q);
      if (guide.length) results = results.filter((r) => !/nasil-yapilir\.md$/.test(r.file)); // aynı adımlar tam metniyle gösterilir
      status.textContent = results.length + guide.length
        ? tn('{n} sonuç', '{n} sonuç', results.length + guide.length)
        : t('Sonuç bulunamadı. Daha genel ya da farklı anahtar sözcüklerle yeniden deneyin.');
      const act = registry.commands[q];
      for (const { guide: g, doc: r } of orderHelp(q, guide, results, (c) => c === q || (!!act && registry.commands[c] === act))) {
        if (g) { list.append(h('div', { style: 'padding:6px 0;border-bottom:1px solid var(--line, #8884)' }, h('b', {}, g.title), h('ol', { style: 'margin:4px 0;padding-inline-start:20px;font-size:0.9em' }, ...g.steps.map((x) => h('li', {}, x))))); continue; }
        list.append(h('div', { style: 'padding:6px 0;border-bottom:1px solid var(--line, #8884)' },
          h('div', {}, h('b', {}, r.title), r.section ? h('span', { class: 'muted' }, ' › ' + r.section) : ''),
          h('div', { class: 'muted', style: 'font-size:0.85em' }, r.file + (r.anchor ? '#' + r.anchor : '')),
          r.commands.length ? h('div', { style: 'font-size:0.9em' }, t('Komutlar: {list}', { list: r.commands.join(', ') })) : '',
          h('div', { style: 'font-size:0.9em' }, r.excerpt)));
      }
    };
    const btn = h('button', { class: 'btn primary', type: 'button', onclick: run }, t('Bul'));
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); run(); } });
    f.append(
      h('h2', {}, t('Yardım araması')),
      h('div', { class: 'row', style: 'display:flex;gap:6px' }, input, btn),
      status, list,
      h('div', { class: 'actions' }, h('button', { class: 'btn', type: 'button', onclick: () => close() }, t('Kapat'))));
    if (lastQuery) run();
  });
}
