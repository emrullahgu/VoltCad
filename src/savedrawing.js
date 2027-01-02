// Ü2.5 — Çizim kaydetme akışı: QSAVE (Ctrl+S), SAVEAS, "değişiklikler kaydedilsin mi?" sorusu, biçim dışa aktarımı.
// Saf biçim bilgisi: src/savefmt.js · komutlar: src/ext/filecmds.js · docs/features/kayit-akisi.md
//
// Kurallar (kullanıcı verisi önce gelir):
//  - Hangi dosyaya, hangi biçimde yazıldığı her kayıtta söylenir; etiketteki sürüm yazılan içerikten okunur.
//  - DWG'den açılan çizimde Ctrl+S (DWGCTRLS = 0) DXF kopyası yazar; kaynak DWG'ye dokunulmaz ve bu ilk kayıtta açıkça anlatılır.
//  - Nesne kaybı varsa yazmadan ÖNCE sorulur (aynı çizim + biçim için bir kez).
//  - "Kaydedildi" ancak dosya gerçekten yazıldıysa; kayıt sürerken yapılan düzenleme varsa çizim "değişti" kalır.
//  - Yazım masaüstünde ana sürecin güvenli yolundan geçer (.bak, atomik yazma, kilit, DWG uzantı denetimi).
import { t } from './i18n.js';
import { ipcMessage } from './ipcmsg.js';
import { extOf, baseName, dirName, stemOf } from './filename.js';
import { docPathOf, samePath, currentPath, savePathOf } from './checkout.js';
import { lastPatchReport, patchActive } from './dxf/patchwriter.js';
import { satSolids, srcDxfVersion, patchKeeps, sourceDrops } from './dxf/upgrade.js';
import { allEntities } from './lossreport.js';
import { dxfDataLoss } from './docdata.js';
import { abortable } from './ui/dialogs.js';
import { FORMATS, formatOf, formatLabel, idOfSaveFormat, defaultName, dxfVersion, dxfVerOf, dxfIdOf, acName, r12Report, countImages, lossLines, typedPath } from './savefmt.js';

const DXF_MIME = 'application/dxf';

/**
 * doc.dirty'yi izler: eklentilerin çoğu 'change' olayı yaymadan yalnız doc.dirty = true yazar (kurtarılan çizim, katman, stil…).
 * Başlıktaki işaret ve ana süreçteki kapanış sorusu buna bağlıdır. gen: her "değişti" yazımında artar (kayıt sürerken düzenleme algısı;
 * pafta düzenlemeleri de buraya gelir), loads: yüklenen belge sayısı.
 */
export function watchDirty(doc, onFlip) {
  const w = { gen: 0, loads: 0 };
  let v = !!doc.dirty;
  Object.defineProperty(doc, 'dirty', { configurable: true, enumerable: true, get: () => v, set(x) { if (x) w.gen++; if (!!x !== v) { v = !!x; onFlip(); } } });
  Object.defineProperty(doc, '_dirtyGen', { configurable: true, get: () => w.gen }); // olay yayımlamayan değişiklikler: kurtarma kaydı (src/tabs/manager.js)
  doc.on?.((k) => { if (k === 'load') w.loads++; });
  return w;
}
/** İçeriğin SHA-256 özeti (onaltılık) | null */
async function digest(data) {
  try {
    const u8 = typeof data === 'string' ? new TextEncoder().encode(data) : data;
    const d = new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', u8));
    return { size: u8.byteLength, sha256: Array.from(d, (b) => b.toString(16).padStart(2, '0')).join('') };
  } catch { return null; }
}

/**
 * Ü5.9: doc, etkin sekmenin belgesidir (sekme değişince değişir; d.doc her seferinde okunur). Bağlı dosya, biçim, kabul edilen kayıplar,
 * "yeni çizim" işareti ve disk özetleri BELGE başına tutulur: bir çizimin yolu ya da özeti başka çizimin kaydında kullanılmaz.
 * Kayıt sürerken d.hold(söz) sekme değişimini durdurur; başarılı kayıttan sonra d.saved({native, edited}) çağrılır.
 * @param {object} d {doc, app, desktop, EXT, h, openDlg, toast, writeDxf2004, writeDxf, vcadPack, platformSave, download,
 *   getSysvar, setSysvar, runSaveHandlers, savePathNeedsRewrite, updateTitle, pushRecent, untitled?(name) → boolean, hasProject?() → boolean (pano / hesap verisi var mı), projectParts?() → {lost, settings} (src/tabs/projects.js), projectEdited?() → boolean (bu cihazda saklanan proje son kayıttan beri değişti mi), hold?(söz), saved?({native, edited})}
 */
export function createSaver(d) {
  const { app, desktop, EXT, h, toast } = d;
  const D = () => d.doc;
  let saving = false, flip = false; // aynı anda tek kayıt (kayıt sürerken sekme zaten değişmez)
  const onFlip = () => { if (flip) return; flip = true; queueMicrotask(() => { flip = false; d.updateTitle(); }); };
  const states = new WeakMap(); // belge → durum
  const wipe = (s) => Object.assign(s, { bound: null, lossOk: new Set(), projOk: new Set(), ownOk: false, noticed: false, isNew: false, known: [] });
  /** Belgenin kayıt durumu; ilk çağrıda belge izlenmeye başlar (doc.dirty, yükleme) */
  function stateOf(doc) {
    let s = states.get(doc);
    if (!s) {
      s = wipe({ get saving() { return saving; } });
      states.set(doc, s);
      doc.on?.((k) => { if (k === 'load') wipe(s); });
      s.watch = watchDirty(doc, onFlip);
    }
    return s;
  }
  const st = () => stateOf(D());
  st();
  // Diskteki dosyanın bu çizimin dayandığı içeriği (yol → özet): Ctrl+S, başkasının arada yazdığı dosyayı sessizce ezmez
  /** Açılan dosyanın özeti; arabellek işçiye aktarılmadan önce alınır, çizim yüklenince adoptDisk ile o çizime yazılır */
  const readDisk = (path, data) => (desktop && path ? { path, sum: digest(data) } : null);
  function adoptDisk(rec, S = st()) {
    if (!rec) return;
    S.known = [...S.known.filter((x) => !samePath(x.path, rec.path)), rec].slice(-32);
  }
  const noteDisk = (path, data) => adoptDisk(readDisk(path, data));

  const defFormat = () => idOfSaveFormat(d.getSysvar('SAVEFORMAT', 'DXF2004'));
  const isUntitled = () => !app.filePath && !app.savePath && (st().isNew || !!d.untitled?.(app.fileName));
  /** DWGSAVEBACK sonrası çizim DWG'dir: eski DXF yoluna sessizce dönülmez */
  const dwgActive = () => !!app.savePath && !!app.dwgSaved && !samePath(docPathOf(app), app.savePath);

  /** Açılan DXF'in kendi sürümü (Ctrl+S onu korur): kaynak metinden, metin saklanmadıysa açılıştaki sürümden */
  const ownDxf = () => dxfIdOf(srcDxfVersion(D()) || (extOf(app.fileName) === 'dxf' ? app.version : ''));

  /** Ctrl+S'in hedefi: {kind: 'bound'|'own'|'ask', path, fmt, name, dwg}. own: açılan DXF'in kendisi; ask: ad sorulur */
  function target() {
    const S = st();
    const src = extOf(app.fileName);
    if (D()._damaged) { const fmt = src === 'vcad' ? 'vcad' : defFormat(); return { kind: 'ask', path: null, fmt, name: rescueName(fmt), dwg: false }; } // r6: hasarlı özgün dosyanın üzerine yazılmaz
    if (desktop) {
      if (app.savePath && !dwgActive()) return { kind: 'bound', path: app.savePath, name: baseName(app.savePath), dwg: false,
        fmt: S.bound && samePath(S.bound.path, app.savePath) ? S.bound.fmt : extOf(app.savePath) === 'vcad' ? 'vcad' : ownDxf() };
      if (app.filePath && src === 'vcad') return { kind: 'bound', path: app.filePath, name: baseName(app.filePath), fmt: 'vcad', dwg: false };
      if (app.filePath && src === 'dxf') return { kind: 'own', path: app.filePath, name: baseName(app.filePath), fmt: ownDxf(), dwg: false };
    } else if (S.bound) return { kind: 'bound', path: null, name: S.bound.name, fmt: S.bound.fmt, dwg: false };
    // yeni çizimin pano / hesap verisini yalnız .vcad taşır: önce o önerilir (docs/features/dosya-sekmeleri.md)
    const fmt = src === 'vcad' || (isUntitled() && (d.hasProject?.() || dxfDataLoss(D(), EXT.nativeHooks).lost.length)) ? 'vcad' : src === 'dxf' && !isUntitled() && srcDxfVersion(D()) && dxfVerOf(defFormat()) ? ownDxf() : defFormat();
    return { kind: 'ask', path: null, fmt, name: defaultName(app.fileName, fmt, { untitled: isUntitled() }), dwg: src === 'dwg' };
  }
  const rescueName = (id) => { const f = formatOf(id); return stemOf(app.fileName || 'cizim', ['dwg', 'dxf', 'vcad']).replace(/_kurtarilan$/i, '') + '_kurtarilan.' + f.ext; };
  /** Hedef biçimin adı; DXF 2000+ kaynağından açılan çizimde yama özgün sürümü korur (kesin sürüm kayıttan sonra yazılan içerikten okunur) */
  const planned = (id, doc = D()) => formatLabel(id, dxfVerOf(id) && patchActive(doc) && patchKeeps(doc, dxfVerOf(id)) ? srcDxfVersion(doc) : '');
  /** Kaydet düğmesinin ipucu: neyin nereye yazılacağı */
  function describe() {
    if (!app.fileName) return t('DXF olarak kaydet (Ctrl+S)');
    if (Number(d.getSysvar('DWGCTRLS', 0)) === 1 && extOf(app.fileName) === 'dwg' && EXT.dwgSaveBack && D()._dwgSrc) return t('Kaydet (Ctrl+S): {name} — {fmt}', { name: app.fileName, fmt: formatLabel('dwgsrc') });
    const g = target();
    return g.kind === 'ask' ? t('Kaydet (Ctrl+S): yeni dosya, ad sorulur — {fmt}', { fmt: planned(g.fmt) }) : t('Kaydet (Ctrl+S): {name} — {fmt}', { name: g.name, fmt: planned(g.fmt) });
  }

  // ---------- içerik ----------
  const project = () => d.projectParts?.() || !!d.hasProject?.();
  /** Projenin dosyaya yazılmayan bölümleri: yenisi eklenince yeniden sorulur */
  const hasProject = () => { const p = project(); return p.lost ? p.lost.join('\n') : p; };
  const dataLoss = (doc) => dxfDataLoss(doc, EXT.nativeHooks, { project: project() });
  /** {id, data, mime, ext, label, ver, lost, changed} */
  function build(id, doc = D()) {
    const f = formatOf(id);
    if (!dxfVerOf(id)) EXT.fieldsBeforeSave?.(doc); // .vcad ve R12; DXF 2000+ yazıcısı kendisi günceller
    if (id === 'vcad') { const p = d.vcadPack(); return { id, data: p.data, mime: p.mime, ext: f.ext, label: formatLabel(id), ver: '', lost: [], changed: [], note: p.zip ? t(' (zip, {media} gömülü resim)', { media: p.media }) : '' }; }
    if (id === 'dxfr12') { const L = lossLines({ ...r12Report(doc), data: dataLoss(doc) }); return { id, data: d.writeDxf(doc), mime: DXF_MIME, ext: f.ext, label: formatLabel(id), ver: 'AC1009', proj: hasProject(), ...L }; }
    EXT.quietLoss = true; // kayıp satırı ayrı ileti olarak değil, kayıt sonucuyla birlikte gösterilir (src/ext/lossreport.js)
    let data;
    try { data = d.writeDxf2004(doc, { version: dxfVerOf(id) }); } finally { EXT.quietLoss = false; }
    const ver = dxfVersion(data), acis = satSolids(data), from = patchActive(doc) ? (patchKeeps(doc, dxfVerOf(id)) ? '' : doc._srcDxf.text) : doc._tplDxf, src = from ? sourceDrops(from, data) : {}; // _tplDxf: yamasız DXF 2000 şablonu
    return { id, data, mime: DXF_MIME, ext: f.ext, label: formatLabel(id, ver), ver, proj: hasProject(), patched: patchActive(doc) && patchKeeps(doc, dxfVerOf(id)) && lastPatchReport?.mode === 'patch' && lastPatchReport.version === ver, ...lossLines({ ...(EXT.lastLoss?.() || {}), images: countImages(doc), acis, src, data: dataLoss(doc) }) };
  }
  const filtersOf = (m) => [{ name: m.id === 'vcad' ? t('VoltCAD projesi') : m.id === 'dxfr12' ? 'DXF (AutoCAD R12)' : `DXF (AutoCAD ${acName(m.ver) || '2004'})`, extensions: [m.ext] }];

  /** Kayıt penceresinde öbür uzantı seçilirse yazılacak biçim: .vcad ↔ DXF */
  const altOf = (id) => (id !== 'vcad' ? 'vcad' : extOf(app.fileName) === 'dxf' && !isUntitled() ? ownDxf() : formatOf(defFormat())?.ext === 'dxf' ? defFormat() : 'dxf2004');
  const pickFilters = (m) => [...filtersOf(m), ...filtersOf({ id: altOf(m.id), ext: formatOf(altOf(m.id)).ext, ver: dxfVerOf(altOf(m.id)) })];

  // ---------- pencereler ----------
  const openDlg = abortable((b) => d.openDlg(b)); // yarıda kalan pencere S.saving'i açık bırakmasın
  const confirm = (title, text, ok) => choose(title, [h('p', { class: 'muted' }, text)], [[null, t('Vazgeç')], [true, ok, true]]).then((v) => !!v);
  /** Düğmeli pencere: buttons = [[değer, metin, birincil?]]; Esc → null */
  function choose(title, body, buttons) {
    return openDlg((f, resolve, close) => {
      f.append(h('h2', {}, title), ...body.filter(Boolean), h('div', { class: 'actions' }, ...buttons.map(([v, text, primary]) =>
        h('button', { class: primary ? 'btn primary' : 'btn', type: 'button', ...(primary ? { autofocus: true } : {}), onclick: () => { resolve(v); close(); } }, text))));
    });
  }
  const lossBox = (m) => (m.lost.length || m.changed.length ? h('ul', { class: 'save-loss' }, ...m.lost.map((x) => h('li', {}, h('b', {}, x))), ...m.changed.map((x) => h('li', {}, x))) : null);

  /** Yazmadan önce gereken soru: 'go' | 'saveAs' | 'vcad' | null (vazgeç) */
  async function ask(m, g, direct, quiet) {
    const S = st();
    // Betik kaydı (quiet) bilgi pencerelerini atlar; açılan DXF'in sürümü / içeriği değişecekse üzerine yazma sorusu yine sorulur
    const dwg = !quiet && g.dwg && !S.noticed && Number(d.getSysvar('DWGSAVENOTICE', 1)) === 1;
    const own = direct && g.kind === 'own' && !S.ownOk && (!m.patched || (app.version && acName(app.version) !== acName(m.ver)) || m.lost.length > 0 || m.changed.length > 0 || Number(d.getSysvar('ISAVEBAK', 1)) === 0);
    const proj = !!m.proj && !S.projOk.has(m.id + m.proj); // sonradan eklenen pano, önce kabul edilen kayıplarla geçiştirilmez
    const loss = !quiet && m.lost.length > 0 && (proj || !S.lossOk.has(m.id));
    if (!dwg && !own && !loss) return 'go';
    const never = dwg ? h('input', { type: 'checkbox' }) : null;
    const body = [];
    if (dwg) body.push(h('p', {}, t('{name} bir DWG dosyasıdır. Kaydet, çizimi ayrı bir {fmt} dosyasına yazar; özgün DWG dosyasına dokunulmaz.', { name: app.fileName, fmt: m.label })),
      EXT.dwgSaveBack ? h('p', { class: 'muted' }, t('DWG olarak kaydetmek için Farklı kaydet (Ctrl+Shift+S) ya da DWGSAVEBACK komutunu kullanın.')) : null);
    if (own) body.push(h('p', {}, app.version && acName(app.version) !== acName(m.ver)
      ? t('{name} dosyasının üzerine {fmt} biçiminde yazılacak (dosyanın şimdiki sürümü: {src}).', { name: g.name, fmt: m.label, src: acName(app.version) })
      : t('{name} dosyasının üzerine {fmt} biçiminde yazılacak.', { name: g.name, fmt: m.label })),
    h('p', { class: 'muted' }, Number(d.getSysvar('ISAVEBAK', 1)) === 0 ? t('Yedek kapalı (ISAVEBAK = 0): önceki içerik geri getirilemez.') : t('Önceki içerik .bak dosyasında saklanır.')));
    if (m.lost.length || m.changed.length) body.push(h('p', {}, t('Bu biçimde olduğu gibi yazılamayanlar:')), lossBox(m), m.id !== 'vcad' ? h('p', { class: 'muted' }, t('Kayıpsız saklamak için VoltCAD projesi (.vcad) olarak kaydedin.')) : null);
    if (never) body.push(h('label', { class: 'chk' }, never, t('DWG açıklamasını bir daha gösterme (DWGSAVENOTICE)')));
    const r = await choose(own ? t('Dosyanın üzerine yazılsın mı?') : t('Kaydet — {fmt}', { fmt: m.label }), body, [
      [null, t('Vazgeç')], ['saveAs', t('Farklı kaydet…')], ['go', own ? t('Üzerine yaz') : t('{fmt} olarak kaydet', { fmt: m.label }), !proj], ...(proj ? [['vcad', t('{fmt} olarak kaydet', { fmt: '.vcad' }), true]] : [])]);
    if (r !== 'go') return r || null;
    if (never?.checked) { try { d.setSysvar?.('DWGSAVENOTICE', 0); } catch { /* yok say */ } }
    if (dwg) S.noticed = true;
    if (own) S.ownOk = true;
    S.lossOk.add(m.id);
    if (m.proj) S.projOk.add(m.id + m.proj);
    return 'go';
  }

  /** Farklı kaydet'te sunulan biçimler (yalnız bu ortamda ve bu çizimde gerçekten yazılabilenler) */
  function offered() {
    const doc = D();
    return FORMATS.filter((f) => {
      if (f.id === 'dwg2000') return typeof EXT.actions?.dwgout === 'function';
      if (f.id === 'dwgsrc') { try { return !!(doc._dwgSrc && EXT.dwgSaveBack?.state(doc)?.ok); } catch { return false; } }
      return true;
    });
  }
  const FORMAT_HELP = () => ({
    ...Object.fromEntries(FORMATS.filter((f) => dxfVerOf(f.id) > 'AC1018').map((f) => [f.id, t('AutoCAD {ver} ve sonrası için; yazılar UTF-8 saklanır. Bu sürümden açılan çizimde tanınmayan veriler korunur. AutoCAD\'de açılması henüz denetlenmedi.', { ver: acName(dxfVerOf(f.id)) })])),
    dxf2004: t('AutoCAD ve diğer CAD programlarıyla değişim için önerilir. DXF 2000 ya da 2004\'ten açılan çizimde özgün sürüm ve tanınmayan veriler korunur.'),
    dxfr12: t('Yalnız eski yazılımlar için. Yalnız model alanı yazılır; yazı, tarama, ölçü ve eğri gibi nesneler çizgi ve basit yazıya dönüştürülür.'),
    vcad: t('VoltCAD\'in kendi biçimi: kayıpsız. Pano projesi, altlık resim ve kısıtlar da saklanır. AutoCAD açmaz.'),
    dwgsrc: t('Açılan DWG\'nin özgün sürümüyle yazar; değişmeyen nesneler bayt bayt korunur. AutoCAD\'de açılması henüz denetlenmedi.'),
    dwg2000: t('Deneysel dönüşüm: R2000 DWG kopyası yazar ve öz denetim raporu gösterir. Çizim kaydedilmiş sayılmaz; AutoCAD\'de açılması henüz denetlenmedi.'),
  });
  async function pickFormat(g) {
    const list = offered(), help = FORMAT_HELP();
    const src = extOf(app.fileName) === 'dwg' && Number(d.getSysvar('DWGCTRLS', 0)) === 1 && list.some((f) => f.id === 'dwgsrc');
    const cur = src ? 'dwgsrc' : g.fmt;
    return openDlg((f, resolve, close) => {
      const sel = h('select', { autofocus: true, size: String(list.length), 'aria-label': t('Dosya biçimi'), style: 'width:100%' }, ...list.map((x) => h('option', { value: x.id, selected: x.id === cur }, formatLabel(x.id))));
      const info = h('p', { class: 'muted', 'aria-live': 'polite' });
      const def = h('input', { type: 'checkbox' });
      const sync = () => { info.textContent = help[sel.value] || ''; def.disabled = !formatOf(sel.value)?.def; };
      const ok = () => {
        const id = sel.value;
        if (def.checked && formatOf(id)?.def) { try { d.setSysvar?.('SAVEFORMAT', id.toUpperCase()); } catch { /* yok say */ } }
        resolve(id); close();
      };
      sel.addEventListener('change', sync);
      sel.addEventListener('dblclick', ok);
      sel.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); ok(); } });
      f.append(h('h2', {}, t('Farklı kaydet')), h('label', {}, t('Dosya biçimi'), sel), info,
        h('label', { class: 'chk' }, def, t('Yeni çizimlerin varsayılan biçimi yap (SAVEFORMAT)')),
        h('div', { class: 'actions' }, h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('Vazgeç')),
          h('button', { class: 'btn primary', type: 'button', onclick: ok }, desktop ? t('Devam…') : t('Kaydet'))));
      sync();
    });
  }

  // ---------- yazım ----------
  const nameFor = (id) => (D()._damaged ? rescueName(id) : defaultName(app.fileName, id, { untitled: isUntitled() }));
  /** Masaüstü / web yazımı → {path?, name, how} | {retype: biçim, name, path?, into?} (pencerede .dxf yerine .vcad adı seçildi ya da tersi:
   *  hiçbir şey yazılmadı, çağıran o biçimin içeriğini aynı hedefe yazar) | null */
  async function put(m, { path = null, name, key = m.ext, reuse = false, force = false, into = null }) {
    const S = st();
    const keep = D()._damaged && app.filePath ? app.filePath : null; // hasarlı özgün dosya: komut satırından yazılsa da üzerine yazılmaz
    if (keep && path && samePath(path, keep)) { toast(t('{name} hasarlı okundu; elinizdeki tek kopya olabileceği için üzerine yazılmaz. Farklı bir ad seçin.', { name: baseName(keep) }), true); return null; }
    if (desktop) {
      if (path && EXT.fileTabs?.openElsewhere(path)) { toast(t('{name} başka bir sekmede açık; farklı bir ad seçin.', { name: baseName(path) }), true); return null; }
      const expect = path && !force ? await S.known.find((x) => samePath(x.path, path))?.sum : null;
      const p = await desktop.saveFile({ defaultName: name, path, data: m.data, filters: pickFilters(m), retype: m.ext, backup: Number(d.getSysvar('ISAVEBAK', 1)) !== 0, avoid: EXT.fileTabs?.pathsElsewhere?.(), ...(keep ? { keep } : {}), ...(expect ? { expect } : {}) });
      if (p?.conflict) {
        const r = await choose(t('Dosya diskte değişmiş'), [h('p', {}, t('{name}, siz açtıktan ya da son kaydettikten sonra başka bir kullanıcı ya da program tarafından değiştirilmiş. Üzerine yazarsanız o değişiklikler kaybolur.', { name: baseName(path) }))],
          [[null, t('Vazgeç')], ['force', t('Üzerine yaz')], ['saveAs', t('Farklı kaydet…'), true]]);
        return r ? put(m, { path: r === 'force' ? path : null, name, force: true }) : null;
      }
      if (p?.retype) return { retype: altOf(m.id), path: p.retype, name: baseName(p.retype) };
      if (p) adoptDisk(readDisk(p, m.data), S);
      return p ? { path: p, name: baseName(p), how: 'file' } : null;
    }
    if (EXT.filePlatform?.save) { // FSA'da "Kaydet" aynı dosyaya yazar
      const r = await d.platformSave({ name, data: m.data, type: m.mime, key, reuse, filters: pickFilters(m), retype: m.ext, into });
      return r?.how === 'retype' ? { retype: altOf(m.id), name: r.name, into: r.handle } : r;
    }
    d.download(name, m.data, m.mime);
    return { name, how: 'download' };
  }
  function report(m, r, { from = '', moved = true, edited = false } = {}) {
    const p = { path: r.path || r.name, fmt: m.label };
    let s = r.how === 'share' ? t('Paylaşıldı: {path} — biçim: {fmt}.', p) : r.how === 'download' ? t('İndirildi: {path} — biçim: {fmt}.', p) : t('Kaydedildi: {path} — biçim: {fmt}.', p);
    if (m.note) s += m.note;
    if (!moved) s += ' ' + t('Bu bir kopyadır; açık çizimin adı ve kayıt durumu değişmedi.');
    else if (extOf(from) === 'dwg') s += ' ' + t('Özgün {name} değiştirilmedi.', { name: from });
    const loss = [...m.lost, ...m.changed];
    if (loss.length) s += ' ' + loss.join('; ') + (dxfVerOf(m.id) ? '. ' + t('Ayrıntı: DOSYARAPORU') : '.');
    if (edited) s += '\n' + t('Kayıt sürerken yapılan değişiklikler dosyada YOK; yeniden kaydedin.');
    toast(s, edited || m.lost.length > 0);
  }
  /** Dosya adının uzantısı içerikle uyuşmuyor (kullanıcı pencerede değiştirdi): çizim o dosyaya taşınmaz */
  const wrongExt = (m, r) => extOf(r.name) !== m.ext && r.how !== 'share';

  async function writeFmt(id, g, { saveAs, path = null, name: typed = null, quiet = false, into = null, picked = false }) { // picked: hedef kayıt penceresinde seçildi (üzerine yazma orada soruldu)
    const doc = D(), S = st(), { watch } = S;
    let m;
    try { m = build(id); } catch (err) {
      if (!dxfVerOf(id)) throw err;
      console.error(err);
      if (quiet || !(await confirm(t('{fmt} yazılamadı', { fmt: formatLabel(id) }), t('{msg}. Çizim ayrı bir DXF R12 dosyası olarak kaydedilsin mi? R12 birçok nesneyi basitleştirir.', { msg: err.message }), t('R12 olarak kaydet')))) { if (quiet) throw err; return false; }
      return writeFmt('dxfr12', { ...g, kind: 'ask' }, { saveAs: true });
    }
    const direct = !saveAs && g.kind !== 'ask' && g.fmt === id ? g.path : null;
    // buradan sonra bekleme var: yazılan içerikte olmayan düzenleme varsa çizim "değişti" kalır
    // kaydı henüz gelmemiş pano değişikliği (raporun tarihi) yazılan içeriktedir: adımı ve işareti şimdi, yoksa kayıt sürerken yapılmış sayılırdı
    EXT.fileTabs?.checkProject?.(); EXT.sideState?.quietly(doc, () => {});
    const gen = watch.gen, loads = watch.loads;
    const a = await ask(m, g, !!direct, quiet);
    if (!a) return false;
    if (a === 'vcad') return go('vcad', { ...g, kind: 'ask' }, { saveAs: true });
    if (a === 'saveAs') { const f = await pickFormat(g); return f ? go(f, g, { saveAs: true }) : false; }
    const from = app.fileName;
    const name = typed || (id === g.fmt ? g.name : nameFor(id));
    let r; // reuse: web'de açılan DXF'in kendi tutamağı da (Ü5.7) ilk Kaydet'te önerilir (src/ext/pwafiles.js inPlace)
    try { r = await put(m, { path: path || direct, name, into, force: !!picked, reuse: !saveAs && (S.bound ? S.bound.fmt === id : dxfVerOf(id) && id === g.fmt && extOf(app.fileName) === 'dxf' && !isUntitled()) && !doc._damaged }); } catch (err) {
      console.error(err);
      if (quiet || !direct) { toast(t('Dosya kaydedilemedi: {msg}', { msg: ipcMessage(err) }), true); return false; }
      // salt okunur / kilitli hedef: çalışma kaybolmasın diye başka ad önerilir
      if (!(await confirm(t('Dosya kaydedilemedi'), t('{name}: {msg}. Çizim başka bir adla kaydedilsin mi?', { name: g.name, msg: ipcMessage(err).replace(/\.$/, '') }), t('Farklı kaydet…')))) return false;
      r = await put(m, { path: null, name });
    }
    if (!r) return false;
    if (r.retype) return D() === doc && watch.loads === loads ? writeFmt(r.retype, { ...g, kind: 'ask' }, { saveAs: true, path: r.path, name: r.name, into: r.into, quiet, picked: true }) : false;
    if (D() !== doc || watch.loads !== loads) { report(m, r, { moved: false }); return false; } // beklerken başka çizim açıldı: yazılan dosya önceki çizimindir
    if (wrongExt(m, r)) { toast(t('{name} adlı dosyaya {fmt} içeriği yazıldı ama uzantısı .{ext} değil; çizim kaydedilmemiş sayılıyor. Doğru uzantıyla yeniden kaydedin.', { name: r.name, fmt: m.label, ext: m.ext }), true); return false; }
    if (desktop) {
      app.savePath = r.path;
      if (d.savePathNeedsRewrite(r.path)) { // ör. DOSYA alanları: kaydedilen dosyanın adıyla yeniden yaz (pencere yok)
        EXT.quietLoss = true;
        try { const data = dxfVerOf(id) ? d.writeDxf2004(doc, { version: dxfVerOf(id) }) : build(id).data; await desktop.saveFile({ path: r.path, data, backup: false }); adoptDisk(readDisk(r.path, data), S); } catch (err) { console.error(err); toast(id === 'vcad' ? t('Dosya kaydedilemedi: {msg}', { msg: err.message }) : t('DXF yeniden yazılamadı: {msg}', { msg: err.message }), true); } finally { EXT.quietLoss = false; }
      }
      app.filePath = r.path; app.dwgSaved = null;
      d.pushRecent?.(r.path);
    }
    app.fileName = r.name; // AutoCAD gibi: çizim artık bu dosyadır (başlık, DWGNAME)
    S.bound = { path: r.path || null, name: r.name, fmt: id };
    S.lossOk.add(id); S.ownOk = true; S.isNew = false;
    const edited = watch.gen !== gen;
    doc.dirty = edited; doc._damaged = null; // kurtarılan içerik artık kendi dosyasında
    d.saved?.({ native: id === 'vcad', edited }); // sekme: kurtarma kaydı, pano projesi
    d.updateTitle();
    report(m, r, { from: from !== r.name ? from : '', edited });
    return !doc.dirty;
  }

  async function go(id, g, o) {
    if (id === 'dwg2000') { EXT.actions.dwgout(); return false; } // kopya: kendi uyarısı, öz denetim raporu ve kayıt penceresi var
    if (id === 'dwgsrc') { await EXT.dwgSaveBack.save({ saveAs: !!o.saveAs }); d.updateTitle(); return !D().dirty; }
    return writeFmt(id, g, o);
  }

  const once = (fn) => { const work = exclusive(fn); d.hold?.(work); return work; };
  async function exclusive(fn) {
    if (saving) { toast(t('Önceki kayıt sürüyor; bitince yeniden deneyin.'), true); return false; }
    saving = true;
    try { return await fn(); } catch (err) { console.error(err); toast(t('Dosya kaydedilemedi: {msg}', { msg: ipcMessage(err) }), true); return false; } finally { saving = false; }
  }

  /**
   * Kaydet. saveAs: Farklı kaydet; format: biçim kimliği (verilmezse Farklı kaydet'te sorulur); path: komut satırından yazılan yol;
   * quiet: betik (soru penceresi yok; onayı çağıran aldı).
   * @returns {Promise<boolean>} true: çizimin tamamı yazıldı
   */
  function save({ saveAs = false, format = null, path = null, name = null, quiet = false } = {}) {
    if (EXT.saveBlocked?.()) return Promise.resolve(false); // inceleme modu (src/ext/review.js)
    return once(async () => {
      const doc = D();
      if (!app.fileName && !doc.items.size && !doc.dirty) { toast(t('Kaydedilecek çizim yok'), true); return false; }
      // Ü2.6: DWG'yi özgün sürümüyle yerinde kaydetme yalnız DWGCTRLS = 1 iken devreye girer (varsayılan 0: DXF)
      if (!saveAs && !format && !doc._damaged && await d.runSaveHandlers({ saveAs: false, format: '2004', doc, app })) { d.updateTitle(); return !doc.dirty; }
      const g = target();
      let id = format;
      if (!id && saveAs) { id = await pickFormat(g); if (!id) return false; }
      return go(id || g.fmt, g, { saveAs, path, name, quiet });
    });
  }

  /** Şablon biçiminin taşıyamadıkları → 'go' | 'vcad' | null */
  const askLoss = (m, vcad = true) => choose(t('Kaydet — {fmt}', { fmt: m.label }), [h('p', {}, t('Bu biçimde olduğu gibi yazılamayanlar:')), lossBox(m), h('p', { class: 'muted' }, t('Kayıpsız saklamak için VoltCAD projesi (.vcad) olarak kaydedin.'))],
    [[null, t('Vazgeç')], ['go', t('{fmt} olarak kaydet', { fmt: m.label })], ...(vcad ? [['vcad', t('{fmt} olarak kaydet', { fmt: '.vcad' }), true]] : [])]);

  /** Dosyayı başka biçimde yaz; açık çizimin adı, yolu ve kayıt durumu değişmez (EXPORT) */
  function exportCopy(id, { name = nameFor(id), empty = false, done = null, vcad = null, doc = null } = {}) { // name / empty / done(yazılan, içerik) / vcad() → .vcad verisi, doc: DXF'e yazılacak görünüm: şablon kaydı (src/ext/templates.js)
    if (EXT.saveBlocked?.()) return Promise.resolve(false);
    return once(async () => {
      if (!empty && allEntities(D()).next().done) { toast(t('Kaydedilecek çizim yok'), true); return false; } // yalnız paftası dolu çizim de yazılır
      if (id === 'dwg2000') { EXT.actions.dwgout(); return true; }
      const made = (x) => (x === 'vcad' && vcad ? { ...build(x), data: vcad() } : build(x, doc || undefined));
      let m = made(id);
      if (done && m.lost.length) { // şablon: kayıp, dosya yazılmadan ve varsayılan yapılmadan önce onaylanır (sonuç iletisi onu örterdi)
        const k = await askLoss(m);
        if (!k) return false;
        if (k === 'vcad') { m = made('vcad'); name = stemOf(name, ['dxf']) + '.vcad'; }
      }
      let r = await put(m, { key: null, name }); // key yok: Kaydet'in tutamağı değişmez
      if (r?.retype) { m = made(r.retype); if (done && m.lost.length && (await askLoss(m, false)) !== 'go') return false; r = await put(m, { key: null, name: r.name, path: r.path, into: r.into, force: true }); }
      if (!r) return false;
      if (desktop && r.path && dxfVerOf(m.id)) { // kopya başka klasörde: göreli referans yolları oraya göre (açık çizimin yolları değişmez)
        const { copyPaths, rewriteDxfPaths } = await import('./copypaths.js'), maps = copyPaths(D(), r.path, currentPath(app));
        if (maps.size) { m.data = rewriteDxfPaths(m.data, maps); await desktop.saveFile({ path: r.path, data: m.data, backup: false }); }
      }
      if (m.id !== 'vcad' && !done) EXT.fileTabs?.keepCopy?.(r.path, readDisk(r.path, m.data)?.sum);
      report(m, r, { moved: false });
      done?.(r, m);
      return true;
    });
  }

  /** Komut satırından / betikten yazılan ad → {path, name, exists}. exists: güvenilir listedeki dosya var (üzerine yazma sorulmalı) */
  async function resolveTyped(input, id) {
    const path = typedPath(input, id, dirName(currentPath(app) || ''));
    if (!path) return null;
    const name = baseName(path);
    if (!desktop || !/[\\/]/.test(path)) return { path: null, name, exists: false }; // klasörsüz ad: kayıt penceresi bu adla açılır
    let exists = false;
    if (!samePath(path, savePathOf(app) || '')) { try { exists = !!(await desktop.openPath(path)); } catch { /* yok */ } }
    return { path, name, exists };
  }

  /**
   * NEW / OPEN / CLOSE / pencere kapanışı öncesi: "değişiklikler kaydedilsin mi?" → true: sür, false: vazgeç.
   * nextPath: açılacak dosya. Kaydetme hedefiyle aynıysa (dosya diskte değişti, yeniden açılıyor) üzerine yazma sunulmaz.
   */
  async function confirmUnsaved({ nextPath = null } = {}) {
    if (!D().dirty) return true;
    const doc = D(), r = await askUnsaved({ nextPath });
    if (r.k === 'discard') return true;
    if (r.k !== 'save') return false;
    await save({ saveAs: r.clash });
    return !doc.dirty; // kaydetmekten vazgeçti ya da kayıt başarısız: çizim açık kalır
  }
  /** Sorunun kendisi (sekme kapatma da bunu kullanır: src/ext/filetabs.js) → {k: 'save' | 'discard' | null, clash} */
  async function askUnsaved({ nextPath = null } = {}) {
    const g = target(), name = app.fileName || t('Adsız çizim');
    const clash = !!nextPath && !!g.path && samePath(nextPath, g.path);
    const r = await choose(t('Kaydedilmemiş değişiklikler var'), [
      h('p', {}, t('{name} çizimindeki değişiklikler kaydedilsin mi?', { name })),
      h('p', { class: 'muted' }, clash ? t('{name} diskten yeniden açılacak; açık çizimdeki değişiklikler bu dosyaya yazılmaz. Onları saklamak için farklı bir adla kaydedin.', { name: g.name }) : describe()),
      d.projectEdited?.() ? h('p', {}, t('Kaydetmezseniz son kayıttan (kayıt yoksa açılıştan) beri yazdığınız proje bilgisi ve pano verisi de silinir.')) : null,
    ], [[null, t('Vazgeç')], ['no', t('Hayır, kaydetme')], ['yes', clash ? t('Farklı kaydet…') : t('Kaydet'), true]]);
    return { k: r === 'yes' ? 'save' : r === 'no' ? 'discard' : null, clash };
  }

  return { save, exportCopy, confirmUnsaved, askUnsaved, target, describe, nameFor, offered, resolveTyped, readDisk, adoptDisk, noteDisk, isUntitled,
    watch: (doc) => { stateOf(doc); }, markNew: () => { st().isNew = true; }, reset: () => { wipe(st()); }, get state() { return st(); } };
}
