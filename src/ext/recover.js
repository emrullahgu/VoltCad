// KURTAR (RECOVER) — hasarlı çizimi onararak aç, denetle (AUDIT) ve ne bulunduğunu tek pencerede bildir. docs/features/bozuk-dosya.md
// Onarımın kendisi her açılışta çalışır (src/dwg/repair.js, src/dxf/repair.js, src/vcadrecover.js); komutun ekledikleri:
//   - Tür uzantıdan değil içerikten anlaşılır: .bak yedeği, .sv$ otomatik kaydı ve yanlış uzantılı çizim açılır.
//   - Açılınca denetim onarımı kendiliğinden yapılır (AutoCAD RECOVER gibi) ve sonuç her durumda gösterilir.
// Yedekten açılan çizim yeni bir belgedir: .bak / .sv$ dosyasının üzerine kaydedilmez.
import { registerCommand, registerAction, registerLoadHook, registerNativeHook, registerFileImporter, getSysvar, getHost } from '../ext-api.js';
import { auditReport, auditFix, auditElsewhere, elsewhereText } from '../block/audit.js';
import { extOf, baseName } from '../filename.js';
import { guard } from './openguard.js';
import { notDrawingReason } from '../drawingkind.js';
import { dwgPrefix } from '../savefmt.js';
import { ipcMessage } from '../ipcmsg.js';
import { t, tn } from '../i18n.js';

registerCommand(['RECOVER', 'KURTAR', 'ÇİZİMİKURTAR', 'CIZIMIKURTAR'], 'recover');
registerAction('recover', (ed) => { start(ed).catch((err) => { console.error(err); getHost()?.toast?.(t('Kurtarılamadı: {msg}', { msg: ipcMessage(err) }), true); }); });

/** İçerikten tür: 'dwg' | 'vcad' | 'dxf' | null */
export function sniffDrawing(data) {
  const u = data instanceof Uint8Array ? data : new Uint8Array(data), head = String.fromCharCode(...u.subarray(0, 4096));
  if (/^AC(1\.|2\.|10\d\d)/.test(head)) return 'dwg';
  if (head.startsWith('PK\x03\x04') || /^(\xEF\xBB\xBF)?\s*\{\s*"/.test(head)) return 'vcad';
  if (head.startsWith('AutoCAD Binary DXF')) return 'dxf';
  return /(^|[\r\n])\s*(0|999|9)\s*(\r\n|\r|\n)\s*\S/.test(head) && !/[\x00\x01\x02]/.test(head.slice(0, 200)) ? 'dxf' : null;
}
/** Başı bozulduğu için içerikten tanınmayan çizim: Aç uzantıya bakıp onarmayı deniyor, KURTAR daha azını yapmasın. "plan.dxf.bak" → 'dxf' */
export const kindByName = (name) => { const e = extOf(name.replace(/\.(bak|sv\$)$/i, '')); return ['dwg', 'dxf', 'vcad'].includes(e) ? e : null; };
/** Açılış adı: "pano.bak" → "pano_yedek.dwg", "plan.dxf.bak" → "plan_yedek.dxf", doğru uzantılı çizim aynen */
export function openName(name, kind) {
  const ext = extOf(name);
  if (ext === kind) return name;
  const bak = ext === 'bak' || ext === 'sv$';
  return baseName(name).replace(/\.(bak|sv\$)$/i, '').replace(/\.(dwg|dxf|vcad)$/i, '') + (bak ? '_yedek.' : '.') + kind;
}

let loads = 0; // yüklenen belge sayısı: açılış başarılı mı
registerLoadHook(() => { loads++; });
registerNativeHook({ key: 'recover', save: () => undefined, load: () => { loads++; } });

/** Uzantısı çizim olmayan yedeği aç (Aç penceresi, sürükle-bırak): @returns {Promise<boolean>} */
async function openAs(name, data, path) {
  const H = getHost(), u = data instanceof Uint8Array ? data : new Uint8Array(data), not = notDrawingReason(u), kind = sniffDrawing(u) || (not ? null : kindByName(name));
  if (!u.some((x) => x)) { H.toast(t(not), true); return false; } // boş ya da sıfır dolu: Aç ile aynı açıklama
  if (!kind) { H.toast(t('{name} tanınan bir çizim değil (DWG, DXF ya da VoltCAD projesi içeriği yok).', { name }), true); return false; }
  const as = openName(name, kind), before = loads;
  await H.tabCore.openAny(as, data, as === name ? path : null); // yedeğin yolu belgeye bağlanmaz
  const opened = loads !== before;
  if (opened && /\.(bak|sv\$)$/i.test(name)) (H.modelDoc || H.doc).dirty = true;
  return opened;
}
for (const e of ['bak', 'sv$']) registerFileImporter(e, (name, buffer, { path } = {}) => openAs(name, buffer, path || null));

async function pick() {
  const D = typeof window !== 'undefined' && window.desktop?.openFile ? window.desktop : null;
  if (D) return D.openFile([{ name: t('Çizimler ve yedekleri'), extensions: ['dwg', 'dxf', 'vcad', 'bak', 'sv$'] }]);
  return new Promise((res) => {
    const i = document.createElement('input'); i.type = 'file';
    i.onchange = async () => { const f = i.files[0]; res(f ? { name: f.name, data: await f.arrayBuffer(), path: null } : null); };
    i.oncancel = () => res(null);
    i.click();
  });
}

/** FILEDIA = 0 (betikler): dosya yolu komut satırından sorulur, OPEN gibi (src/ext/filecmds.js). Yalnız daha önce açılmış dosya yoldan okunur; olmazsa pencere */
async function start(ed) {
  const D = typeof window !== 'undefined' ? window.desktop : null;
  if (!D?.openPath || Number(getSysvar('FILEDIA', 1)) !== 0 || !ed?.ask) return run();
  const typed = await ed.ask('string', t('Kurtarılacak çizimin yolu (pencere için ~):'), null, { spaces: true }).then((x) => String(x ?? '').trim(), () => null);
  if (typed == null) return null;
  if (!typed || typed === '~') return run();
  let p = typed.replace(/^"(.*)"$/, '$1');
  if (!/^([a-z]:[\\/]|[\\/])/i.test(p)) p = dwgPrefix(getHost().app) + p;
  const f = await D.openPath(p, { why: true });
  if (f?.error) { getHost().toast(f.error, true); return null; }
  if (!f) getHost().toast(t('Dosya bulunamadı veya erişim izni yok (bir kez "Aç" penceresinden açın): ') + p, true);
  return run(f);
}

/** Sonuç satırları (saf): loss okuma iletileri, rep AUDIT raporu */
export function recoverLines({ loss, found, fixed, n, layers, others = '' }) {
  const L = loss.length ? [...loss] : [t('Dosya yapısı sağlam: okunamayan kayıt yok.')];
  if (found || !others) L.push(!found ? t('Denetim: çizimde sorun bulunmadı.')
    : fixed ? tn('Denetim: {n} sorun bulundu, onarılabilenler onarıldı (tek adımda geri alınır).', found, { n: found })
      : tn('Denetim: {n} sorun bulundu; kendiliğinden onarılamıyor. Ayrıntı: DENETLE', found, { n: found }));
  if (others) L.push(others); // paftalar kendi sekmesinde onarılır
  L.push(t('Açılan içerik: {n} nesne, {layers} katman.', { n, layers }));
  return L;
}

export async function run(file = null) {
  const H = getHost();
  const f = file || await pick();
  if (!f) return null;
  const loss = [];
  let ok;
  guard.take = (l) => { loss.push(...l); };
  try { ok = await openAs(f.name, f.data, f.path || null); } finally { guard.take = null; }
  if (!ok) return null; // neden açılamadığı bildirildi
  const doc = H.modelDoc || H.doc, rep = auditReport(doc), found = rep.total, others = elsewhereText(auditElsewhere(doc, doc, rep));
  const fixed = found ? auditFix(doc, { label: t('Kurtarma onarımı') }) : null;
  H.editor?.render?.(); H.renderer?.request?.();
  const lines = recoverLines({ loss, found, fixed, n: doc.items.size, layers: doc.layers.size, others });
  const { h } = H;
  await H.openDlg((form, resolve, close) => {
    form.append(h('h2', {}, loss.length ? t('Kurtarma sonucu: dosya hasarlı') : t('Kurtarma sonucu: dosya sağlam')), h('p', { class: 'muted' }, f.name), ...lines.map((m) => h('p', {}, m)),
      h('div', { class: 'actions' }, h('button', { class: 'btn primary', type: 'button', autofocus: true, onclick: () => { resolve(true); close(); } }, t('Tamam'))));
  });
  return { lines, found, fixed };
}
