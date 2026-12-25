// Dış referans yardımcı komutları: XBIND (tek tek sembol), yeniden adlandırma, XOPEN, eksik dosya arama, REFEDIT.
// Çekirdek komutlar ve palet: src/ext/xref.js. Saf mantık: src/xrefsym.js. Belge: docs/features/xref.md.
//
//   XBIND / XSEMBOL           bağımlı katman, blok, çizgi tipi ve yazı stillerini seçerek çizime ekle (AD|X → AD$0$X)
//   -XBIND                    aynısı, komut satırından
//   XRENAME / XADLANDIR       referansın adını değiştir
//   XOPEN / XAC               referans dosyasını yeni sekmede aç
//   REFEDIT / REFDUZENLE      bloğu yerinde düzenle (BEDIT); dış referansta dosyasını aç · REFCLOSE: kaydet / vazgeç
import { registerCommand, registerAction, registerMenuItem, registerInit, registry, onActiveDoc } from '../ext-api.js';
import { XREF_STATUS, isXrefBlock, xrefBlocks, snapshot, restoreSnapshot, applySilently, setXrefMeta, xrefCandidates, makeStoredPath, baseName, samePath } from '../xref.js';
import { renameXref, xrefNameError, listDependents, xbindSymbols, XBIND_KINDS } from '../xrefsym.js';
import { xrefUi as U } from './xref.js';
import { t, tn, N_ } from '../i18n.js';

const KIND = { layers: N_('Katman'), ltypes: N_('Çizgi tipi'), styles: N_('Yazı stili'), blocks: N_('Blok') };
const { S, H, model, desk, hostPath, msg, xtx } = U;
/** Seçili eklemelerin gösterdiği dış referans adları */
function selectedXrefs(ed) {
  const doc = model(), out = new Set();
  for (const id of ed?.sel || []) { const e = ed.doc.items.get(id)?.e; if (e?.type === 'INSERT' && isXrefBlock(doc.blocks.get(e.name))) out.add(e.name); }
  return [...out];
}
/** Paletteki satır, yoksa seçili ekleme, yoksa tek referans */
function currentXref(ed) {
  const doc = model(), all = [...xrefBlocks(doc).keys()], sel = selectedXrefs(ed);
  return sel.length === 1 ? sel[0] : isXrefBlock(doc.blocks.get(S.sel)) ? S.sel : all.length === 1 ? all[0] : null;
}

// ---------------------------------------------------------------- XBIND

function runXbind(items) {
  const doc = model();
  let res = null;
  try { xtx(doc, 'XBIND', () => { res = xbindSymbols(doc, items); return {}; }); } catch (err) { msg(err.message, true); return null; }
  if (res.made.length) msg(tn('{n} sembol çizime eklendi: {names}', res.made.length, { names: res.made.slice(0, 5).map((m) => m.name).join(', ') + (res.made.length > 5 ? '…' : '') }));
  return res;
}
async function xbindDialog() {
  const h = H(), { h: el } = h, all = listDependents(model());
  if (!all.length) { msg(t('Bağlanacak bağımlı sembol yok (yüklü dış referans bulunmuyor)'), true); return; }
  const pick = new Set();
  const ok = await h.openDlg((form, resolve, close) => {
    const q = el('input', { type: 'search', placeholder: t('Ara…'), 'aria-label': t('Ara…') }), kind = el('select', { 'aria-label': t('Tür') }, el('option', { value: '' }, t('Tümü')), ...XBIND_KINDS.map((k) => el('option', { value: k }, t(KIND[k]))));
    const box = el('div', { style: 'max-height:45vh;overflow:auto;margin:8px 0' }), info = el('p', { class: 'muted' });
    const shown = () => all.filter((x) => (!kind.value || x.kind === kind.value) && (!q.value || x.name.toLocaleUpperCase('tr').includes(q.value.toLocaleUpperCase('tr'))));
    const count = () => { info.textContent = tn('{n} sembol seçili', pick.size); };
    const draw = () => {
      box.replaceChildren(...shown().map((x) => { const c = el('input', { type: 'checkbox', checked: pick.has(x) }); c.onchange = () => { if (c.checked) pick.add(x); else pick.delete(x); count(); }; return el('label', { class: 'chk' }, c, `${t(KIND[x.kind])}: ${x.name}`); }));
      count();
    };
    q.oninput = kind.onchange = draw; draw();
    form.append(el('h2', {}, t('Bağımlı sembolleri bağla (XBIND)')), el('div', { class: 'row' }, kind, q), box,
      el('div', { class: 'row' }, el('button', { class: 'btn small', type: 'button', onclick: () => { shown().forEach((x) => pick.add(x)); draw(); } }, t('Görünenleri seç')), el('button', { class: 'btn small', type: 'button', onclick: () => { pick.clear(); draw(); } }, t('Seçimi temizle'))),
      info, el('p', { class: 'muted' }, t('Seçilenler AD$0$X adıyla çizimin kendi sembolü olur; dış referans bağlı kalır. Bloğun kullandığı katman, çizgi tipi ve stiller de eklenir. Referansın tamamını bağlamak için palette "Bağla…".')),
      el('div', { class: 'actions' }, el('button', { class: 'btn', type: 'button', onclick: () => { resolve(false); close(); } }, t('İptal')), el('button', { class: 'btn primary', type: 'button', onclick: () => { resolve(true); close(); } }, t('Bağla'))));
  });
  if (ok && pick.size) runXbind([...pick]);
}
async function xbindCmd(ed) {
  const all = listDependents(model());
  if (!all.length) { msg(t('Bağlanacak bağımlı sembol yok (yüklü dış referans bulunmuyor)'), true); return; }
  let k, n, kind;
  try {
    k = String(await ed.ask('string', t('-XBIND Tür [Blok(B)/Katman(LA)/Çizgi tipi(LT)/Yazı stili(S)] <Blok>:')) || 'B').trim().toUpperCase();
    kind = /^(LA|KATMAN)/.test(k) ? 'layers' : /^(LT|LINET|CIZGI|ÇİZGİ|ÇIZGI)/.test(k) ? 'ltypes' : /^(S|YAZI)/.test(k) ? 'styles' : /^B/.test(k) ? 'blocks' : null;
    if (!kind) { msg(t('Geçersiz seçenek: {o}', { o: k }), true); return; }
    n = String(await ed.ask('string', t('Bağımlı ad(lar) (AD|X; * joker, virgülle birden çok):'), null, { spaces: true }) || '').trim();
  } catch { return; }
  const pats = n.split(',').map((q) => q.trim()).filter(Boolean).map((q) => new RegExp('^' + q.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.') + '$', 'i'));
  const hit = all.filter((x) => x.kind === kind && pats.some((re) => re.test(x.name)));
  if (!hit.length) { msg(t('Eşleşen bağımlı sembol yok: {n}', { n }), true); return; }
  runXbind(hit);
}

// ---------------------------------------------------------------- ad değiştirme

export function renameRef(name, to) {
  const doc = model(), err = xrefNameError(doc, name, to);
  if (err) { msg(err, true); return false; }
  if (name === to) return true;
  try { xtx(doc, t('XREF adı: {name} → {to}', { name, to }), () => renameXref(doc, name, to), { onSide: U.layerHooks(doc) }); } catch (e) { msg(e.message, true); return false; }
  if (S.sel === name) S.sel = to;
  U.onRefresh();
  msg(t('Dış referans yeniden adlandırıldı: {name} → {to}', { name, to }));
  return true;
}
async function renameCmd(ed) {
  let name = currentXref(ed);
  if (!name) { const n = await U.askNames(ed, t('Adı değiştirilecek dış referans')); if (!n) return; if (n.length > 1) { msg(t('Bir seferde tek dış referans yeniden adlandırılır'), true); return; } name = n[0]; }
  let to;
  try { to = await ed.ask('string', t('"{name}" için yeni ad:', { name }), null, { spaces: true }); } catch { return; }
  to = String(to || '').trim();
  if (to) renameRef(name, to);
}

// ---------------------------------------------------------------- XOPEN / REFEDIT

/** Referans dosyalarını yeni sekmede açar; bu çizime dönülünce yalnız bunlar değişti mi diye denetlenir */
export async function openRefs(names) {
  const doc = model(), host = hostPath(), core = H()?.tabCore;
  if (!core?.openAny) { msg(t('Bu ortamda dosya açılamaz'), true); return 0; }
  const found = [];
  for (const n of names) {
    const x = doc.blocks.get(n)?._xref;
    if (!x) continue;
    const f = (await U.readCandidates(xrefCandidates(doc, n, host), host, x.path)) || (!desk() ? U.cacheGet(doc, x.file || x.path, x.hash) : null);
    if (f) found.push(f); else msg(t('"{name}" dosyası bulunamadı: {path}', { name: n, path: x.path || x.file || '—' }), true);
  }
  for (const f of found) { if (f.path) S.opened.add(f.path); await core.openAny(f.name, f.data.slice(0), f.path || null); }
  return found.length;
}
async function openCmd(ed) { const one = currentXref(ed), n = one ? [one] : await U.askNames(ed, t('Açılacak dış referans')); if (n) await openRefs(n); }
/** XOPEN ile açılan dosyalardan biri (önceden "değişmiş" görünmeyen) diskte değişti mi */
export async function openedChanged(doc) {
  const mine = () => [...xrefBlocks(doc).values()].filter((b) => [...S.opened].some((p) => samePath(b._xref.found, p)));
  const old = mine().filter((b) => b._xref.status === XREF_STATUS.RELOAD).length, only = new Set(mine().map((b) => b._xref.found));
  return only.size > 0 && (await U.checkStatus(doc, { quiet: true, only })) > old;
}
registerInit((host) => {
  if (!model()?.on) return;
  onActiveDoc((k, info) => {
    if (k !== 'load' || !info?.switch || !S.opened.size || !desk()) return;
    setTimeout(async () => {
      if (await openedChanged(model())) msg(t('Açtığınız dış referans dosyası değişti — XREF paletinden "Yeniden yükle" ile güncelleyin'), true);
    }, 0);
  }, host?.modelDoc ? host : { modelDoc: model() });
});
async function refedit(ed) {
  const names = selectedXrefs(ed);
  if (!names.length) { ed.run('BEDIT'); return; }
  if (await H().confirm(t('Dış referansı düzenle'), t('"{name}" başka bir dosyadadır ve yerinde düzenlenmez. Dosya yeni sekmede açılsın mı? Kaydettikten sonra bu çizime dönüp "Yeniden yükle" deyin.', { name: names[0] }), t('Aç'))) await openRefs([names[0]]);
}

// ---------------------------------------------------------------- eksik dosya arama

/** Aday yollardan kayıtlı yola en çok benzeyen (sondan eşleşen klasör sayısı); eşitlikte null */
export function bestMatch(stored, paths) {
  const seg = (p) => String(p || '').toLowerCase().split(/[\\/]+/).filter((s) => s && s !== '.' && s !== '..').reverse();
  const a = seg(stored), score = (p) => { const b = seg(p); let i = 0; while (i < a.length && a[i] === b[i]) i++; return i; };
  const r = paths.map((p) => [score(p), p]).sort((x, y) => y[0] - x[0]);
  return !r.length || (r.length > 1 && r[0][0] === r[1][0]) ? null : r[0][1];
}
function pickMany() {
  if (typeof document === 'undefined') return Promise.resolve(null);
  return new Promise((res) => { const i = document.createElement('input'); i.type = 'file'; i.multiple = true; i.accept = '.dwg,.dxf'; i.onchange = () => res([...i.files]); i.addEventListener('cancel', () => res(null)); i.click(); });
}
export async function searchMissing() {
  const doc = model(), d = desk(), host = hostPath();
  const missing = () => [...xrefBlocks(doc)].filter(([, b]) => b._xref.status === XREF_STATUS.NOTFOUND || b._xref.status === XREF_STATUS.UNRESOLVED);
  const bad = missing();
  if (!bad.length) { msg(t('Eksik dış referans yok')); return; }
  const several = [];
  let full = false;
  const hit = new Map(); // ad → bulunan yol
  if (d?.call) {
    const dirs = await d.call('xrefs', 'addFolder', null);
    if (!dirs) return;
    S.dirs = dirs;
    const nm = (b) => baseName(b._xref.path || b._xref.file).normalize('NFC').toLowerCase();
    const r = await d.call('xrefs', 'find', { names: [...new Set(bad.map(([, b]) => nm(b)).filter(Boolean))].slice(0, 200) });
    full = r.full;
    for (const [n, b] of bad) { const l = r.files[nm(b)] || []; const p = bestMatch(b._xref.path, l); if (p) hit.set(n, p); else if (l.length) several.push(n); }
  } else {
    const fs = await pickMany();
    if (!fs?.length) return;
    for (const f of fs) U.cachePut(doc, { name: f.name, path: null, data: await f.arrayBuffer() }, null);
  }
  if (model() !== doc) return; // aranırken başka sekmeye geçildi
  const before = snapshot(doc);
  if (hit.size) {
    applySilently(doc, () => {
      for (const [n, p] of hit) {
        const b = doc.blocks.get(n), x = b._xref, nested = (x.parents || []).length > 0;
        const pt = x.pathType || 'full', path = nested ? x.path : makeStoredPath(p, host, pt);
        setXrefMeta(doc, n, { found: p, path, pathType: nested ? x.pathType : path === baseName(p) ? 'none' : pt === 'none' ? 'none' : pt });
      }
    });
  }
  const r = await U.resolveAll(doc, { silent: true, host });
  // yeni yol ve gelen içerik tek geri al adımıdır (yalnız yol kaydedilseydi yinele içeriği boşaltırdı)
  if (hit.size) { const after = snapshot(doc); restoreSnapshot(doc, before); xtx(doc, t('XREF yolu: {name}', { name: [...hit.keys()].join(', ') }), () => restoreSnapshot(doc, after)); }
  // iç içe eksikler üst referansın yeniden yüklenmesiyle gelir
  const tops = new Set(missing().filter(([n, b]) => hit.has(n) || (!d?.call && U.cacheGet(doc, b._xref.path || b._xref.file, b._xref.hash))).flatMap(([, b]) => (b._xref.parents || []).filter((p) => doc.blocks.get(p)?._xref?.status === XREF_STATUS.LOADED)));
  if (tops.size) await U.reloadXrefs([...tops], { cached: true });
  if (hit.size || r.loaded) doc.dirty = true;
  U.onRefresh();
  const left = missing().length;
  msg(t('Dış referanslar: {ok} bulundu, {left} eksik', { ok: bad.length - left, left }) + (several.length ? ' · ' + t('Birden çok aynı adlı dosya bulundu, "Gözat…" ile seçin: {names}', { names: several.join(', ') }) : '') + (full ? ' · ' + t('Klasör çok büyük, tamamı taranamadı') : ''), left > 0);
}

// ---------------------------------------------------------------- kayıtlar

registry.xrefTools = { open: openRefs, search: searchMissing, rename: renameRef };
registerCommand(['XBIND', 'XSEMBOL'], 'xbind'); registerAction('xbind', () => xbindDialog());
registerCommand(['-XBIND'], 'xbindcl'); registerAction('xbindcl', (ed) => xbindCmd(ed));
registerCommand(['XRENAME', 'XADLANDIR'], 'xrename'); registerAction('xrename', (ed) => renameCmd(ed));
registerCommand(['XOPEN', 'XAC', 'XAÇ'], 'xopen'); registerAction('xopen', (ed) => openCmd(ed));
registerCommand(['REFEDIT', 'REFDUZENLE'], 'refedit'); registerAction('refedit', (ed) => refedit(ed));
registerCommand(['REFCLOSE', 'REFKAPAT'], 'refclose');
registerAction('refclose', async (ed) => {
  let k;
  try { k = String(await ed.ask('string', t('REFCLOSE [Kaydet(S)/Vazgeç(D)] <Kaydet>:')) || '').trim().toUpperCase(); } catch { return; }
  ed.run(/^(D|V)/.test(k) ? 'BCLOSE' : 'BSAVE');
});
registerMenuItem({ label: t('Dış referans sembollerini bağla — XBIND'), kbd: 'XBIND', run: () => H().editor.run('XBIND') });
registerMenuItem({ label: t('Dış referans dosyasını aç — XOPEN'), kbd: 'XOPEN', run: () => H().editor.run('XOPEN') });

export const _xrefDlg = { runXbind, selectedXrefs };
