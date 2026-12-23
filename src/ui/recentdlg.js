// Ü2.5 — SONDOSYALAR / RECENTFILES (masaüstü): son açılan ve kaydedilen çizimlerin yolları (kopya tutulmaz; yalnız bu bilgisayarda).
// Liste src/main.js app.recentFiles'tadır; tarayıcıdaki yerel kopya listesi: src/ext/pwafiles.js.
import { baseName, dirName } from '../filename.js';
import { t } from '../i18n.js';

export async function showRecentDesktop(host) {
  const R = host.app?.recentFiles, { h } = host;
  if (!R) return;
  if (!R.list().length) { host.toast(t('Henüz son dosya yok.')); return; }
  const p = await host.openDlg((f, resolve, close) => {
    const box = h('div', { style: 'max-height:50vh;overflow:auto' });
    const render = () => box.replaceChildren(...R.list().map((x) => h('div', { class: 'row', style: 'align-items:center;gap:8px;margin:3px 0' },
      h('button', { class: 'link', type: 'button', title: x, style: 'flex:1;text-align:start', onclick: () => { resolve(x); close(); } }, baseName(x), ' ', h('small', { class: 'muted' }, dirName(x))),
      h('button', { class: 'btn small', type: 'button', title: t('Listeden çıkar'), 'aria-label': t('Listeden çıkar: {name}', { name: baseName(x) }), onclick: () => { R.set(R.list().filter((y) => y !== x)); render(); } }, '✕'))));
    render();
    f.append(h('h2', {}, t('Son dosyalar')), box,
      h('p', { class: 'muted' }, t('Yalnız dosya yolları tutulur; listeden çıkarmak dosyayı silmez.')),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => { R.set([]); resolve(null); close(); } }, t('Listeyi temizle')),
        h('button', { class: 'btn primary', type: 'button', autofocus: true, onclick: () => { resolve(null); close(); } }, t('Kapat'))));
  });
  if (p) await R.open(p);
}
