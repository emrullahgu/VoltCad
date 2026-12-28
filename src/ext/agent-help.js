// agent-docs-help (Dalga 4B): yerel yardım araması. Ayrıntı: docs/features/agent-docs-help.md
//   - Ajan aracı `search_help` (kind 'read'): README ve docs/features içinde yerel BM25 araması. Ağ yok, çizim verisi yok.
//   - YARDIMARA / HELPSEARCH komutu: aynı aramayı ajan olmadan, bir pencerede yapar; sonuca basınca sayfanın tamamı aynı pencerede okunur (src/help/page.js).
// Dizin (src/agent/help-index.json, ~1 MB) ilk aramada tembel yüklenir; ana pakete girmez.
import { registerCommand, registerAction, registerAgentTool, registry, getHost } from '../ext-api.js';
import { t, tn, getLang } from '../i18n.js';
import { findHowtos, orderHelp } from '../help/howto.js';
import { createSearchHelpTool, foldText, MAX_LIMIT, MAX_QUERY_CHARS } from '../agent/tools/help.js';

const loadIndex = () => import('../agent/help-index.json').then((m) => m.default || m);
const tool = createSearchHelpTool({ loadIndex });
try { registerAgentTool(tool); } catch (err) { console.warn('search_help kaydı', err); }

registerCommand(['YARDIMARA', 'YARDIMBUL', 'HELPSEARCH'], 'helpsearch');
registerAction('helpsearch', () => openHelpSearch());

let lastQuery = '';
const pageName = (file) => file.replace(/^docs\/features\//, '').replace(/\.md$/, '');

/** Pencerenin sayfa bölümü: show(ad, bölüm) sayfayı açar; back() bir önceki sayfaya, ilk sayfadaysa sonuçlara (onLeave) döner */
function pageView(h, onLeave) {
  const stack = [], body = h('div', { class: 'vc-page', tabindex: '0', style: 'max-height:60vh;overflow:auto;user-select:text' }), count = h('span', { class: 'muted', role: 'status' });
  const q = h('input', { type: 'search', placeholder: t('Sayfada ara…'), 'aria-label': t('Sayfada ara…'), style: 'flex:1', oninput: () => mark(0), onkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); mark(e.shiftKey ? -1 : 1); } } });
  const btn = (label, onclick) => h('button', { class: 'btn small', type: 'button', style: 'flex:none', onclick }, label);
  const box = h('div', { hidden: true }, h('div', { class: 'row', style: 'display:flex;gap:6px;align-items:center;margin-bottom:6px' }, btn(t('Geri'), () => back()), q, btn(t('Sonraki'), () => mark(1)), count),
    getLang() === 'tr' ? '' : h('p', { class: 'muted' }, t('Yardım sayfaları Türkçedir.')), body);
  let parts = [], hits = [], at = 0, seq = 0;
  const mark = (step) => {
    const x = foldText(q.value.trim());
    for (const p of hits) p.el.classList.remove('vc-hit', 'vc-hit-on');
    if (!step) at = 0;
    hits = x ? parts.filter((p) => p.text.includes(x)) : [];
    at = hits.length ? (at + step + hits.length) % hits.length : 0;
    for (const p of hits) p.el.classList.add('vc-hit');
    hits[at]?.el.classList.add('vc-hit-on'); hits[at]?.el.scrollIntoView?.({ block: 'center' });
    count.textContent = x ? `${hits.length ? at + 1 : 0} / ${hits.length}` : '';
  };
  const draw = async ({ name, anchor, top }) => {
    const my = ++seq;
    box.hidden = false; q.value = ''; parts = hits = []; count.textContent = '';
    body.replaceChildren(h('p', { class: 'muted' }, t('Sayfa açılıyor…')));
    try {
      const [{ loadPage, renderPage }, s] = await Promise.all([import('../help/page.js'), tool.getSearcher()]);
      const md = await loadPage(name), known = new Set(s.sources.map(pageName));
      if (my !== seq) return;
      const R = renderPage(h, md, { go: (to) => show(to), has: (n) => known.has(n) });
      parts = R.parts; body.replaceChildren(...R.nodes);
      body.scrollTop = top || 0; if (!top && anchor) R.anchors.get(anchor)?.scrollIntoView?.({ block: 'start' });
      body.focus?.({ preventScroll: true });
    } catch (err) {
      if (my !== seq) return;
      console.warn('yardım sayfası', err);
      body.replaceChildren(h('p', { class: 'bad' }, t('Yardım sayfası açılamadı. İnternet bağlantısını denetleyip yeniden deneyin; masaüstü programında kurulum eksik olabilir.')));
    }
  };
  const show = (name, anchor = '') => { if (stack.length) stack.at(-1).top = body.scrollTop; stack.push({ name, anchor }); return draw(stack.at(-1)); };
  const back = () => { stack.pop(); if (stack.length) return draw(stack.at(-1)); seq++; box.hidden = true; onLeave(); };
  return { box, show };
}

/** query verilirse pencere o sorguyla açılır; ad listesiyse (F1: etkin komutun adları) belgede geçen ilk adla */
export function openHelpSearch(query = null, open = null) { // open: pencereyi başka <dialog> içinde açar (hesap penceresi açıkken F1); komutu anlatan sayfa bulunursa doğrudan o sayfa gelir, Geri sonuçlara döner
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
    const head = h('div', {});
    const page = pageView(h, () => { head.hidden = false; (back || input).focus?.(); });
    let seq = 0, back = null, direct = !!open && Array.isArray(query);
    const openPage = (r, el) => { back = el; head.hidden = true; return page.show(pageName(r.file), r.anchor); };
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
          h('div', {}, h('a', { href: '#', class: 'vc-help-open', title: t('Sayfayı aç'), onclick: (e) => { e.preventDefault(); return openPage(r, e.currentTarget); } }, h('b', {}, r.title), r.section ? ' › ' + r.section : '')),
          r.commands.length ? h('div', { style: 'font-size:0.9em' }, t('Komutlar: {list}', { list: r.commands.join(', ') })) : '',
          h('div', { style: 'font-size:0.9em' }, r.excerpt)));
      }
      if (direct && results[0]?.level > 1) openPage(results[0], null);
      direct = false;
    };
    const btn = h('button', { class: 'btn primary', type: 'button', onclick: run }, t('Bul'));
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); run(); } });
    head.append(h('div', { class: 'row', style: 'display:flex;gap:6px' }, input, btn), status, list);
    f.append(
      h('h2', {}, t('Yardım araması')),
      head, page.box,
      h('div', { class: 'actions' }, h('button', { class: 'btn', type: 'button', onclick: () => close() }, t('Kapat'))));
    if (lastQuery) run();
  });
}
