// DWG yazımından önce: pano cetvelleri ve yalnız .vcad'de saklanan öbür proje verisi DWG'ye yazılmaz; adıyla söylenir, .vcad önerilir.
// DXF yolu aynı bilgiyi src/savedrawing.js build → ask ile verir. Belge: docs/features/kayit-akisi.md
import { registry } from '../ext-api.js';
import { dxfDataLoss } from '../docdata.js';
import { abortable } from './dialogs.js';
import { t } from '../i18n.js';

const accepted = new WeakMap(); // belge → bu oturumda kabul edilen liste

/** DWG'ye yazılmayacak proje verisi [ad]; yoksa boş */
export const projectLoss = (doc) => (doc ? dxfDataLoss(doc, registry.nativeHooks, { project: registry.fileTabs?.projectParts?.() || !!registry.fileTabs?.hasProject?.() }).lost : []);
export const projectLossText = (list) => t('Yalnız .vcad dosyasında saklanan proje verisi yazılmaz: {list}', { list: list.join(', ') });
export const VCAD_ADVICE = () => t('Kayıpsız saklamak için VoltCAD projesi (.vcad) olarak kaydedin.');
/** Süren kayıt bitince .vcad kaydını açar */
export const saveVcadLater = (H) => { setTimeout(() => H.app?.fileOps?.saveVcad?.(), 0); };

/** Yazmadan önce sorar (aynı çizim ve aynı liste için oturumda bir kez) → true: yaz, false: vazgeçildi ya da .vcad seçildi */
export async function confirmProjectLoss(H, doc) {
  const list = projectLoss(doc), key = list.join('\n');
  if (!list.length || accepted.get(doc) === key) return true;
  const { h } = H;
  const r = await abortable(H.openDlg)((f, resolve, close) => {
    const b = (v, text, primary) => h('button', { class: primary ? 'btn primary' : 'btn', type: 'button', ...(primary ? { autofocus: true } : {}), onclick: () => { resolve(v); close(); } }, text);
    f.append(h('h2', {}, t('Kaydet — {fmt}', { fmt: 'DWG' })), h('p', {}, projectLossText(list)), h('p', { class: 'muted' }, VCAD_ADVICE()),
      h('div', { class: 'actions' }, b(null, t('Vazgeç')), b('go', t('{fmt} olarak kaydet', { fmt: 'DWG' })), b('vcad', t('{fmt} olarak kaydet', { fmt: '.vcad' }), true)));
  });
  if (r === 'go') { accepted.set(doc, key); return true; }
  if (r === 'vcad') saveVcadLater(H);
  return false;
}
