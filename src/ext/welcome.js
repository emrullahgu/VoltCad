// İlk kullanım: başlangıç ekranındaki örnek çizimler ve atlanabilir hızlı tur. Belge: docs/features/ornek-cizimler.md
//   ORNEK / SAMPLE  örnek çizim seçme penceresi     TUR / TOUR  hızlı tur
// Tur kipsiz bir karttır: odağı almaz, çizimi engellemez, her adımda kapatılabilir ve bir kez kendiliğinden görünür.
import { registerCommand, registerAction, registerInit, getHost } from '../ext-api.js';
import { SAMPLES, buildSample } from '../samples/index.js';
import { t, numLocale, getLang } from '../i18n.js';

registerCommand(['ORNEK', 'ÖRNEK', 'SAMPLE', 'ORNEKCIZIM'], 'sample');
registerAction('sample', () => { openSamples(); });
registerCommand(['TUR', 'TOUR'], 'tour');
registerAction('tour', () => { startTour(); });

/** Karttaki düğmede Enter / Boşluk yalnız düğmeyi çalıştırır: pencere dinleyicisi son komutu yinelemesin, Boşluk'u kaydırmaya çevirmesin */
const ownKeys = (el) => { el.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') e.stopPropagation(); }); return el; };

let loading = false;
/** Örneği üretir ve kaydedilmemiş yeni çizim olarak açar (Kaydet dosya adı sorar) */
export async function openSample(id) {
  const H = getHost();
  if (loading) return false;
  loading = true;
  try {
    const now = new Date();
    const { name, native } = await buildSample(id, { lang: getLang(), date: now.toLocaleDateString(numLocale(getLang())), iso: now.toISOString().slice(0, 10) });
    await H.openVcad(name, new TextEncoder().encode(JSON.stringify(native)).buffer, null);
    return true;
  } catch (err) {
    console.error(err);
    H.toast(t('Örnek çizim açılamadı: {message}. Uygulamayı yeniden başlatıp bir daha deneyin.', { message: err.message }), true);
    return false;
  } finally { loading = false; }
}

const sampleButtons = (h, after = () => {}) => SAMPLES.map((s) => h('button', { class: 'btn vc-sample', type: 'button', title: t(s.desc), onclick: () => { after(); openSample(s.id); } }, h('b', {}, t(s.title)), h('span', { class: 'muted' }, t(s.desc))));

function openSamples() {
  const H = getHost(), { h } = H;
  return H.openDlg((f, _r, close) => {
    f.append(h('h2', {}, t('Örnek çizimler')), h('p', { class: 'muted' }, t('Örnek, kaydedilmemiş yeni bir çizim olarak açılır. Üzerinde istediğinizi deneyebilirsiniz.')),
      h('div', { class: 'vc-samples' }, ...sampleButtons(h, close)), h('div', { class: 'actions' }, h('button', { class: 'btn', type: 'button', onclick: close }, t('Kapat'))));
  });
}

// ---------------------------------------------------------------- tur
export const TOUR_KEY = 'voltcad.tour';
const get = () => { try { return globalThis.localStorage?.getItem(TOUR_KEY); } catch { return 'x'; } }; // depo kapalıysa her açılışta çıkmasın
const done = () => { try { globalThis.localStorage?.setItem(TOUR_KEY, '1'); } catch { /* yok say */ } };

const count = (H) => H.modelDoc?.items?.size || 0;
/** Adımlar: at vurgulanan öğe, snap başlangıç durumu, ok(H, snap) kullanıcı yaptıysa kendiliğinden ilerler */
export const tourSteps = () => [
  { text: t('Bir örnekle başlayalım: konut elektrik planını açın. Kendi çiziminiz açıksa onunla da devam edebilirsiniz.'), at: '#canvasWrap', act: [t('Örneği aç'), () => openSample('konut')], snap: count, ok: (H, s) => count(H) > 0 && count(H) !== s },
  { text: t('Fare tekerini çevirip yakınlaşın. Orta tuşla sürükleyince çizim kayar, orta tuşa çift tıklayınca tümü görünür.'), at: '#canvasWrap', snap: (H) => H.renderer?.view?.s, ok: (H, s) => H.renderer?.view?.s !== s },
  { text: t('L yazıp Enter\'a basın, iki noktaya tıklayın, sonra Enter ile bitirin. İstemler komut satırında görünür.'), at: '#cmdInput', snap: count, ok: (H, s) => count(H) > s && !H.editor?.tool },
  { text: t('Ctrl+Z ile geri alın.'), at: '#canvasWrap', snap: count, ok: (H, s) => count(H) < s },
  { text: t('Alttaki sekmelerden bir pafta seçin: ölçekli çıktı ve antet oradadır. PDF için Ctrl+P.'), at: '#layoutTabs', snap: (H) => !!H.app?.inLayout, ok: (H, s) => !s && !!H.app?.inLayout },
  { text: t('Pano cetveli ve tek hat şeması için PANO yazın. Yardım her zaman F1\'dedir.'), at: '#helpBtn' },
];

let tour = null;
export const tourState = () => tour && { i: tour.i, n: tour.steps.length };
export function stopTour() {
  if (!tour) return;
  clearInterval(tour.timer); tour.mark?.classList.remove('vc-tour-at'); tour.card.remove(); tour = null; done();
}
export function startTour(H = getHost()) {
  stopTour();
  const { h } = H, wrap = document.getElementById('canvasWrap') || document.body;
  const card = ownKeys(h('div', { class: 'vc-tour', role: 'region', 'aria-label': t('Hızlı tur') }));
  tour = { steps: tourSteps(), i: 0, card, timer: null, mark: null, snap: null };
  card.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.stopPropagation(); stopTour(); } });
  for (const ev of ['pointerdown', 'wheel', 'dblclick', 'contextmenu']) card.addEventListener(ev, (e) => e.stopPropagation());
  wrap.append(card);
  tour.timer = setInterval(() => tourTick(H), 400);
  tour.timer?.unref?.();
  showStep(H);
  return card;
}
/** Kullanıcı adımı yaptıysa ilerler */
export function tourTick(H = getHost()) {
  const st = tour?.steps[tour.i];
  if (st?.ok?.(H, tour.snap)) go(H, 1);
}
function go(H, d) {
  if (!tour) return;
  if (tour.i + d >= tour.steps.length) { stopTour(); return; }
  tour.i = Math.max(0, tour.i + d); showStep(H);
}
function showStep(H) {
  const { h } = H, st = tour.steps[tour.i], last = tour.i === tour.steps.length - 1;
  tour.snap = st.snap?.(H);
  tour.mark?.classList.remove('vc-tour-at');
  tour.mark = document.querySelector(st.at); tour.mark?.classList.add('vc-tour-at');
  tour.card.replaceChildren(
    h('div', { class: 'vc-tour-head' }, h('b', {}, t('Hızlı tur')), h('span', { class: 'muted' }, `${tour.i + 1} / ${tour.steps.length}`), h('button', { class: 'link', type: 'button', onclick: stopTour }, t('Turu kapat'))),
    h('p', { 'aria-live': 'polite' }, st.text),
    h('div', { class: 'vc-tour-foot' },
      ...(tour.i ? [h('button', { class: 'btn small', type: 'button', onclick: () => go(H, -1) }, t('Geri'))] : []),
      ...(st.act ? [h('button', { class: 'btn small primary', type: 'button', onclick: st.act[1] }, st.act[0])] : []),
      h('button', { class: `btn small${st.act ? '' : ' primary'}`, type: 'button', onclick: () => go(H, 1) }, last ? t('Bitir') : t('İleri'))));
}

/** Tur kendiliğinden açılsın mı: yalnız ilk kullanımda, başlangıç ekranı görünürken ve pencere açık değilken */
export function shouldOffer({ seen, recent, automated, review, startVisible, width }) {
  return !seen && !recent && !automated && !review && startVisible && width >= 900;
}

registerInit((H) => {
  if (typeof document === 'undefined') return;
  const { h } = H, card = document.querySelector('#empty .empty-card');
  const s = document.createElement('style');
  s.textContent = `
#empty { grid-template-rows: minmax(0, 1fr); }
.vc-samples { display: grid; gap: 6px; margin: 8px 0; }
.vc-sample { display: grid; gap: 2px; text-align: start; }
.empty-card { max-height: 100%; overflow: auto; box-sizing: border-box; }
.empty-card .vc-sample span { display: none; }
.empty-card .vc-samples { display: flex; flex-wrap: wrap; }
.empty-card .vc-sample { flex: 1 1 100px; min-width: min-content; align-content: center; font-size: 12px; text-align: center; }
.vc-start-links { display: flex; flex-wrap: wrap; gap: 4px 16px; justify-content: center; font-size: 12px; margin-top: 10px; }
.vc-tour { position: absolute; inset-inline-end: 16px; bottom: 52px; z-index: 6; width: min(320px, calc(100% - 32px)); padding: 12px 14px; border: 1px solid var(--accent); border-radius: 10px; background: var(--bg2, #1b1f27); color: var(--fg); box-shadow: 0 6px 24px #0006; }
/* tur kartı başlangıç ekranının düğmelerini örtmez: ekran ona yer açar */
@media (min-width: 1200px) { .canvas-wrap:has(.vc-tour) .empty { padding-inline-end: 352px; } }
@media (max-width: 1199px) { .canvas-wrap:has(.vc-tour) .empty { padding-bottom: 230px; } }
.vc-tour p { margin: 8px 0 12px; line-height: 1.45; }
.vc-tour-head { display: flex; align-items: baseline; gap: 10px; font-size: 12px; }
.vc-tour-head .link { margin-inline-start: auto; }
.vc-tour-foot { display: flex; gap: 8px; justify-content: flex-end; }
.vc-tour-at { outline: 2px solid var(--accent); outline-offset: -2px; }`;
  document.head?.append(s);
  if (!card) return;
  const link = (label, fn) => h('button', { class: 'link', type: 'button', onclick: fn }, label);
  card.append(h('div', { class: 'section-title' }, t('Örnek çizimler')), ownKeys(h('div', { class: 'vc-samples' }, ...sampleButtons(h))),
    ownKeys(h('div', { class: 'vc-start-links' }, link(t('Hızlı tur'), () => startTour(H)), link(t('AutoCAD\'den gelenler'), () => H.app.openHelp?.('acad')), link(t('Yardım (F1)'), () => H.app.openHelp?.()))));
  let tries = 0;
  const offer = () => {
    if (tour || get()) return;
    if (document.getElementById('dlg')?.open) { if (++tries < 40) setTimeout(offer, 1500); return; }
    if (shouldOffer({ seen: get(), recent: (H.app.recentFiles?.list?.() || []).length, automated: !!globalThis.navigator?.webdriver, review: document.body.classList.contains('review-mode'), startVisible: !document.getElementById('empty')?.classList.contains('hidden'), width: globalThis.innerWidth || 0 })) startTour(H);
  };
  setTimeout(offer, 1500)?.unref?.();
});
