// Yardım penceresi (F1, sağ üst yardım düğmesi): temel kullanım, çalışan kayıtlardan üretilen kısayol listesi,
// "AutoCAD'den gelenler". Komutlar: HELP / YARDIM, AUTOCADREHBERI. Belge: docs/features/yardim.md
import { registerCommand, registerAction, registerInit, registry, getHost } from '../ext-api.js';
import { COMMANDS } from '../editor.js';
import { shortcutApi } from './palettes.js';
import { cuiState } from './cui.js';
import { shortcutRows, aliasRows, filterRows } from '../help/shortcuts.js';
import { acadNotes, acadPage } from '../help/acad.js';
import { t } from '../i18n.js';

registerCommand(['HELP', 'YARDIM', '?'], 'help');
registerAction('help', () => { openHelp(); });
registerCommand(['AUTOCADREHBERI', 'ACADGUIDE'], 'acadguide');
registerAction('acadguide', () => { openHelp('acad'); });

const known = (c) => !!(COMMANDS[c] || registry.commands[c]);

const basics = () => [
  [t('Fare tekeri'), t('Yakınlaştır / uzaklaştır (imleç noktasına)')], [t('Orta tuş sürükle / Boşluk+sürükle'), t('Kaydır')], [t('Orta tuş çift tık, Z'), t('Tümünü göster')],
  [t('Sol→sağ pencere'), t('Tamamen içeride kalanları seç')], [t('Sağ→sol pencere'), t('Kesişenleri seç')], [t('Shift+tık'), t('Seçime ekle / çıkar')],
  [t('Çift tık'), t('Yazı, öznitelik veya özellik düzenle')], [t('Seçili nesneyi sürükle'), t('Taşı (Ctrl: kopyala; sağ tuş: menü)')],
  [t('@dx,dy · @L<açı · x,y · sayı'), t('Koordinat girişi (sayı: imleç yönünde mesafe)')], [t('Enter / Boşluk / sağ tık'), t('Komutu bitir veya son komutu tekrarla')],
  ['Ctrl+S', t('DXF ya da .vcad dosyasını kendi üzerine yazar; yeni çizimde ve DWG\'den açılan çizimde dosya adını sorar')],
];

export function openHelp(tab = 'start') {
  const H = getHost();
  if (!H || document.getElementById('dlg')?.open) return null;
  const { h } = H;
  return H.openDlg((f, _resolve, close) => {
    f.classList?.add('vc-help');
    const body = h('div', { class: 'vc-help-body', role: 'tabpanel', tabindex: '0' });
    const run = (cmd) => () => { close(); H.editor.run(cmd); };
    const table = (rows) => h('table', {}, ...rows.map((r) => h('tr', {}, ...r.map((c) => h('td', {}, c)))));
    const pages = {
      start: () => [
        table(basics()),
        h('div', { class: 'vc-help-links' },
          h('button', { class: 'btn', type: 'button', onclick: run('helpsearch') }, t('Yardımda ara…')),
          h('button', { class: 'btn', type: 'button', onclick: run('sample') }, t('Örnek çizimler')),
          h('button', { class: 'btn', type: 'button', onclick: run('tour') }, t('Hızlı tur')),
          h('button', { class: 'btn', type: 'button', onclick: run('about') }, t('Hakkında'))),
      ],
      keys: () => {
        const list = h('div', {});
        const q = h('input', { type: 'search', placeholder: t('Kısayol ya da komut ara…'), 'aria-label': t('Kısayol ara'), oninput: () => fill() });
        const keys = shortcutRows(shortcutApi.list(), cuiState(), (b) => (b.itemId ? shortcutApi.itemText(b.itemId) : b.macro || '')), al = aliasRows(known);
        const fill = () => {
          const a = filterRows(keys, q.value), b = filterRows(al, q.value);
          list.replaceChildren(
            ...(a.length ? [h('h3', {}, t('Klavye')), table(a.map((r) => [r.combo, r.text]))] : []),
            ...(b.length ? [h('h3', {}, t('Komut kısaltmaları')), table(b.map((r) => [r.alias, r.cmd, r.text]))] : []),
            ...(a.length || b.length ? [] : [h('p', { class: 'muted' }, t('Eşleşen kısayol yok. Komutlar için "Yardımda ara" düğmesini kullanın.'))]));
        };
        fill();
        return [q, list, h('div', { class: 'vc-help-links' }, h('button', { class: 'btn', type: 'button', onclick: run('shortcuts') }, t('Kısayolları değiştir…')), h('button', { class: 'btn', type: 'button', onclick: run('aliasedit') }, t('Kısaltmaları değiştir…')))];
      },
      acad: () => { const { rows, missing } = acadPage(known); return [
        ...acadNotes().flatMap(([title, items]) => [h('h3', {}, title), h('ul', {}, ...items.map((x) => h('li', {}, x)))]),
        h('h3', {}, t('Adı farklı olan komutlar')), table(rows.map(([a, v, d]) => [a, v.join(', '), d])),
        ...(missing.length ? [h('p', { class: 'muted' }, t('Karşılığı olmayan AutoCAD komutları: {list}', { list: missing.join(', ') }))] : []),
      ]; },
    };
    const tabs = [['start', t('Başlangıç')], ['keys', t('Kısayollar')], ['acad', t('AutoCAD\'den gelenler')]];
    const btns = tabs.map(([k, label]) => h('button', { type: 'button', role: 'tab', class: 'vc-help-tab', onclick: () => show(k) }, label));
    const show = (k) => {
      tabs.forEach(([x], i) => { btns[i].classList.toggle('active', x === k); btns[i].setAttribute('aria-selected', String(x === k)); });
      body.replaceChildren(...pages[k]()); body.scrollTop = 0;
    };
    f.append(h('h2', {}, t('Yardım')), h('div', { class: 'vc-help-tabs', role: 'tablist', 'aria-label': t('Yardım sekmeleri') }, ...btns), body,
      h('div', { class: 'actions' }, h('button', { class: 'btn primary', type: 'button', onclick: close }, t('Kapat'))));
    show(pages[tab] ? tab : 'start');
  });
}

export function onHelpKey(e) {
  if (e.key !== 'F1' || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return false;
  e.preventDefault(); // tarayıcının yardım sayfası çizimin üstüne açılmasın
  if (!e.repeat) openHelp();
  return true;
}
registerInit((H) => {
  H.app.openHelp = openHelp;
  globalThis.window?.addEventListener?.('keydown', onHelpKey);
  const s = document.createElement('style');
  s.textContent = `
.vc-help { width: min(760px, calc(100vw - 40px)); }
.vc-help-tabs { display: flex; flex-wrap: wrap; gap: 2px; border-bottom: 1px solid var(--line); margin: 6px 0 10px; }
.vc-help-tab { background: none; border: 0; border-bottom: 2px solid transparent; padding: 7px 12px; color: var(--muted); cursor: pointer; }
.vc-help-tab.active { color: var(--fg); border-bottom-color: var(--accent); }
.vc-help-body { max-height: 60vh; overflow: auto; text-align: start; }
.vc-help-body h3 { font-size: 13px; margin: 14px 0 6px; }
.vc-help-body table { width: 100%; }
.vc-help-body td { vertical-align: top; }
.vc-help-body td:first-child { white-space: nowrap; }
.vc-help-body input[type=search] { width: 100%; }
.vc-help-body li { margin: 4px 0; }
.vc-help-links { display: flex; flex-wrap: wrap; gap: 8px; margin: 14px 0 4px; }`;
  document.head?.append(s);
});
