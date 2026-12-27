// Ü2.5 — Dosya komutları ve kayıt ayarları. Akış: src/savedrawing.js · biçimler: src/savefmt.js · docs/features/kayit-akisi.md
//   SAVEASCL (-SAVEAS)   FILEDIA = 0 iken SAVE / SAVEAS'ın komut satırı biçimi: biçim → dosya adı → üzerine yazma sorusu
//   OPENCL (-OPEN)       FILEDIA = 0 iken OPEN'ın komut satırı biçimi
//   EXPORT (EXP)         açık çizimi değiştirmeden başka biçimde yaz · SAVEALL · QUIT (EXIT)
//   FILEDIA, SAVEFORMAT, DWGSAVENOTICE, DBMOD, DWGTITLED, DWGPREFIX, SAVENAME sistem değişkenleri
// Pencere kapatma: ana süreç "Kaydet" yanıtında 'save-close' olayı gönderir; kayıt başarılıysa pencere kapatılır.
import { registerCommand, registerAction, registerSysvar, registerInit, getHost, registry } from '../ext-api.js';
import { prompt, promptTool, matchKeyword } from '../prompt.js';
import { FORMATS, formatOf, formatLabel, normSaveFormat, dwgPrefix } from '../savefmt.js';
import { allEntities } from '../lossreport.js';
import { currentPath, savePathOf } from '../checkout.js';
import { t } from '../i18n.js';

const H = () => getHost();
const appOf = (app) => app || H()?.app;
const saverOf = (app) => appOf(app)?.fileOps?.saver || null;
const msg = (m, err = false) => { const h = H(); (h?.app?.message || h?.toast)?.call(h?.app || h, m, err); };
const desktop = () => (typeof window !== 'undefined' && window.desktop?.saveFile ? window.desktop : null);
const NOFILE = () => t('Bu ortamda dosya işlemi yok.');

// ---------------------------------------------------------------- sistem değişkenleri
registerSysvar('FILEDIA', { type: 'int', init: 1, values: [0, 1], scope: 'registry', desc: t('Dosya komutları pencere açar (1); 0: ad ve biçim komut satırından sorulur') });
registerSysvar('SAVEFORMAT', { type: 'string', init: 'DXF2004', scope: 'registry', normalize: normSaveFormat, onChange: () => H()?.app?.fileOps?.refreshTitle?.(),
  desc: t('Yeni çizimlerin varsayılan kayıt biçimi: DXF2018, DXF2013, DXF2010, DXF2007, DXF2004, DXFR12 ya da VCAD') });
registerSysvar('DWGSAVENOTICE', { type: 'int', init: 1, values: [0, 1], scope: 'registry', desc: t('DWG çizimin ilk kaydında DXF kopyası yazılacağını açıkla (1 açık)') });
const docOf = (c) => H()?.modelDoc || c?.doc;
registerSysvar('DBMOD', { type: 'int', readOnly: true, desc: t('Çizim son kayıttan beri değişti mi (0: hayır)'), get: (c) => (docOf(c)?.dirty ? 1 : 0) });
const pathOf = (c) => { return currentPath(H()?.app || c?.app) || ''; };
registerSysvar('DWGTITLED', { type: 'int', readOnly: true, desc: t('Çizimin adı var mı (1: dosyadan açıldı ya da kaydedildi)'),
  get: (c) => { const a = H()?.app || c?.app; return pathOf(c) || a?.fileOps?.saver?.state.bound || (a?.fileName && !a.fileOps?.saver?.isUntitled()) ? 1 : 0; } });
registerSysvar('DWGPREFIX', { type: 'string', readOnly: true, desc: t('Çizimin klasörü (tarayıcıda boş)'), get: (c) => dwgPrefix(H()?.app || c?.app) });
registerSysvar('SAVENAME', { type: 'string', readOnly: true, desc: t('Son kaydedilen dosyanın yolu (kaydedilmediyse boş)'), get: () => { const a = H()?.app, b = a?.fileOps?.saver?.state.bound; return a?.dwgSaved?.path || (b ? b.path || b.name : ''); } });

// ---------------------------------------------------------------- komut satırı istemleri
/** Seçenekli istem → seçilen kimlik | null (Esc) */
function askKeyword(ed, title, text, keywords, def) {
  return new Promise((resolve) => {
    let done = false;
    const end = (v) => { if (done) return; done = true; if (v != null) ed.finishTool(); resolve(v); };
    ed.tool = promptTool(ed, {
      name: 'filekw', cancel: () => end(null),
      start(tool) { ed.tool = tool; prompt(ed, tool, text, { title, keywords, inputKind: 'keyword', default: def, onKeyword: (id) => { end(id); } }); },
    });
  });
}
const askText = (ed, text) => ed.ask('string', text, null, { spaces: true }).then((s) => String(s ?? '').trim(), () => null);
const YESNO = [{ key: 'Yes', tr: 'Evet', id: 'yes' }, { key: 'No', tr: 'Hayır', id: 'no' }];

registerCommand(['SAVEASCL', '-SAVEAS', '-FARKLIKAYDET'], 'saveascl');
registerAction('saveascl', async (ed, app) => {
  const sv = saverOf(app);
  if (!sv) { msg(NOFILE(), true); return; }
  const g = sv.target();
  const id = await askKeyword(ed, t('FARKLIKAYDET'), t('Dosya biçimini girin (geçerli: {fmt})', { fmt: formatLabel(g.fmt) }), sv.offered().map((f) => f.kw), g.fmt);
  if (!id) return;
  if (formatOf(id).ext === 'dwg') { await sv.save({ saveAs: true, format: id }); return; } // DWG yazıcılarının kendi rapor / kayıt penceresi var
  const def = savePathOf(appOf(app)) && g.fmt === id && g.path ? g.path : sv.nameFor(id);
  const typed = await askText(ed, t('Çizimin kaydedileceği dosya <{name}> (pencere için ~):', { name: def }));
  if (typed == null) return;
  if (typed === '~') { await sv.save({ saveAs: true, format: id }); return; }
  const r = await sv.resolveTyped(typed || def, id);
  if (!r) { msg(t('Dosya adı geçersiz.'), true); return; }
  if (r.exists && (await askKeyword(ed, t('FARKLIKAYDET'), t('{path} zaten var. Üzerine yazılsın mı?', { path: r.path }), YESNO, 'no')) !== 'yes') { msg(t('Kaydedilmedi.')); return; }
  await sv.save({ saveAs: true, format: id, path: r.path, name: r.name });
});

registerCommand(['OPENCL', '-OPEN', '-DOSYAAC', '-DOSYAAÇ'], 'opencl');
registerAction('opencl', async (ed, app) => {
  const ops = appOf(app)?.fileOps;
  if (!ops?.open) { msg(NOFILE(), true); return; }
  if (!desktop()) { ops.open(); return; } // tarayıcı yoldan dosya okuyamaz: seçici açılır
  const typed = await askText(ed, t('Açılacak çizimin yolu (pencere için ~):'));
  if (typed == null) return;
  if (!typed || typed === '~') { ops.open(); return; }
  let p = typed.replace(/^"(.*)"$/, '$1');
  if (!/^([a-z]:[\\/]|[\\/])/i.test(p)) p = dwgPrefix(appOf(app)) + p;
  // Ana süreç yalnız daha önce pencereden açılmış / kaydedilmiş dosyaları yoldan okur
  const opened = ops.openPath(p).then((ok) => { if (!ok) ops.open(); });
  if (!registry.fileTabs) await opened; // Ü5.9: söz döndürülürse yeni sekmeye geçiş bu komutun bitmesini beklerdi
});

// ---------------------------------------------------------------- betik: (command "SAVEAS" biçim dosya)
async function saveAsScript(fmt, file) {
  const sv = saverOf();
  if (!sv) { msg(NOFILE(), true); return false; }
  const kw = String(fmt ?? '').trim() ? matchKeyword(String(fmt), FORMATS.map((f) => f.kw)) : null;
  const id = kw ? kw.id : String(fmt ?? '').trim() ? null : sv.target().fmt;
  if (!id || formatOf(id).ext === 'dwg') { msg(t('SAVEAS: bu biçim betikten yazılamaz: {fmt}. Kullanılabilenler: {list}', { fmt, list: FORMATS.filter((f) => f.ext !== 'dwg').map((f) => f.kw.key).join(', ') }), true); return false; }
  const r = await sv.resolveTyped(file, id);
  if (!r) { msg(t('Dosya adı geçersiz.'), true); return false; }
  if (!(await registry.lispOpenAllowed({ kind: 'save', name: r.name, path: r.path }))) { msg(t('Çizim kaydedilmedi: betiğin ya da LISP\'in kaydetmesine izin verilmedi.'), true); return false; }
  if (r.exists && !(await H().confirm(t('Dosyanın üzerine yazılsın mı?'), t('{path} zaten var. Üzerine yazılsın mı?', { path: r.path }), t('Üzerine yaz')))) return false;
  return sv.save({ saveAs: true, format: id, path: r.path, name: r.name, quiet: true });
}

// ---------------------------------------------------------------- EXPORT, SAVEALL, QUIT
registerCommand(['EXPORT', 'DISAAKTAR', 'DIŞAAKTAR', 'DİŞAAKTAR'], 'export');
registerAction('export', (ed, app) => exportDialog(ed, appOf(app)));
/** EXPORT listesi: [{label, run}] — çizimin adı ve kayıt durumu değişmez */
export function exportList(ed, app) {
  const ops = app.fileOps, sv = ops.saver;
  const copy = (id) => ({ label: t('{fmt} kopyası', { fmt: formatLabel(id) }), run: () => sv.exportCopy(id) });
  return [
    ...sv.offered().filter((f) => f.id !== 'dwgsrc').map((f) => copy(f.id)),
    { label: t('Ölçekli PDF / yazdır…'), run: () => ed.run('PLOT') },
    { label: t('Tüm paftalar → çok sayfalı PDF'), run: () => ed.run('PUBLISH') },
    ...(ops.svg ? [{ label: t('SVG (vektörel)'), run: ops.svg }] : []),
    ...(ops.png ? [{ label: t('PNG — tüm çizim'), run: ops.png }] : []),
    ...(ops.exportItems?.() || []).filter((x) => x.kbd !== 'DWGOUT' && x.kbd !== 'DWGSAVEBACK'),
  ];
}
async function exportDialog(ed, app) {
  const host = H();
  if (!app?.fileOps?.saver || !host?.openDlg) { msg(NOFILE(), true); return; }
  if (allEntities(host.modelDoc).next().done) { msg(t('Dışa aktarılacak çizim yok'), true); return; }
  const { h } = host, items = exportList(ed, app);
  const i = await host.openDlg((f, resolve, close) => {
    const sel = h('select', { autofocus: true, size: String(Math.min(14, items.length)), style: 'width:100%', 'aria-label': t('Dışa aktarma biçimi') }, ...items.map((x, k) => h('option', { value: String(k), selected: k === 0 }, x.label)));
    const ok = () => { resolve(Number(sel.value)); close(); };
    sel.addEventListener('dblclick', ok);
    sel.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); ok(); } });
    f.append(h('h2', {}, t('Dışa aktar (EXPORT)')), sel,
      h('p', { class: 'muted' }, t('Dışa aktarma bir kopya yazar; açık çizimin adı ve kayıt durumu değişmez. Çizimi kaydetmek için Kaydet ya da Farklı kaydet kullanın.')),
      h('div', { class: 'actions' }, h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('Vazgeç')), h('button', { class: 'btn primary', type: 'button', onclick: ok }, t('Dışa aktar'))));
  });
  if (i != null && items[i]) await items[i].run();
}

registerCommand(['SAVEALL', 'TUMUNUKAYDET', 'TÜMÜNÜKAYDET'], 'saveall');
const failed = (err) => { console.error(err); msg(String(err?.message || err), true); };
registerAction('saveall', (ed, app) => {
  // Çok belgeli çalışma (Ü5.9, src/ext/filetabs.js) registry.saveAllDrawings verir; yoksa tek açık çizim. Söz döndürülmez: sekme geçişi bu komutu beklerdi
  if (typeof registry.saveAllDrawings === 'function') { registry.saveAllDrawings().catch(failed); return undefined; }
  const sv = saverOf(app);
  if (!sv) { msg(NOFILE(), true); return undefined; }
  if (H()?.modelDoc?.dirty) return sv.save();
  msg(t('Kaydedilmemiş değişiklik yok.'));
  return undefined;
});
registerCommand(['QUIT', 'EXIT', 'CIKIS', 'ÇIKIŞ'], 'quit');
registerAction('quit', (ed, app) => { const p = quit(app); return registry.fileTabs ? void p.catch(failed) : p; });
async function quit(app) {
  const D = desktop();
  if (D?.call) { await D.call('savesafe', 'closeWindow').catch((err) => msg(String(err?.message || err), true)); return; } // değişiklik varsa ana süreç sorar
  const c = registry.fileTabs ? () => registry.fileTabs.confirmQuit({ keep: true }) : appOf(app)?.fileOps?.confirmUnsaved;
  if (c && !(await c())) return;
  msg(t('Çıkmak için tarayıcı sekmesini kapatın.'));
}

registerInit((host) => {
  if (!host?.app) return;
  host.app.saveAsScript = saveAsScript;
  const D = desktop();
  D?.onExternalChange?.(async (ev) => {
    if (ev?.kind === 'discard-close') { // "Kaydetmeden çık": vazgeçilen çizimin kurtarma kaydı silinir, pencere kapanır (gecikirse ana süreç kapatır)
      try { await registry.fileTabs?.discardActive(); } catch (err) { console.warn('Kurtarma kaydı silinemedi', err); }
      await D.call('savesafe', 'closeWindow').catch(() => {});
      return;
    }
    if (ev?.kind !== 'save-close') return;
    host.app.fileOps?.refreshTitle?.(); // ana sürece yanıt: soru burada; yoksa engellenen kapanıştan sonraki denemede işletim sistemi penceresi açılırdı
    const dlg = document.getElementById('dlg');
    if (dlg?.open) { msg(t('Açık pencereyi kapatıp yeniden deneyin; çizim kaydedilmedi.'), true); return; }
    const F = registry.fileTabs; // Ü5.9: bütün sekmeler
    if (F && ev.ask) { if (!(await F.confirmQuit())) { host.app.fileOps?.refreshTitle?.(); return; } } // her çizim için Kaydet / Kaydetme / Vazgeç
    else if (F) await F.saveAll();
    else await saverOf()?.save();
    if (F ? F.anyDirty() : host.modelDoc?.dirty) return; // vazgeçildi ya da yazılamadı: pencere açık kalır
    try { await D.call('savesafe', 'closeWindow'); } catch (err) { msg(String(err?.message || err), true); }
  });
});
