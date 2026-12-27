// .vcad v2 / kalıcı UID: DXF 2004 kancaları ve arayüz (mantık: src/uid.js, src/uiddxf.js, src/vcad-migrate.js, src/vcadfile.js).
// Komutlar: UIDLIST / KIMLIK (seçili nesnelerin, katmanların ve belgenin UID'leri), UIDSELECT / KIMLIKBUL (UID ile seç),
// DXFUID (DXF 2004 kaydında UID yazımını aç/kapa).
import { registerCommand, registerAction, registerMenuItem, registerDxfFinalizer, registerLoadHook, registerXdataField, getHost } from '../ext-api.js';
import { uidXdataField, writeUidXrecord, applyDxfUids, dxfUidOptions } from '../uiddxf.js';
import { voltcadXdata } from '../dxfcompat.js';
import { ensureDocUids, findByUid, validUid } from '../uid.js';
import { VCAD_VERSION } from '../vcad-migrate.js';
import { noteGivenSize } from '../props/current.js';
import { t } from '../i18n.js';

const PREF = 'voltcad.dxfuid';
try { if (globalThis.localStorage?.getItem(PREF) === '0') dxfUidOptions.enabled = false; } catch { /* depolama yok */ }

// DXF 2004: nesnelerde VOLTCAD XDATA "_uid" (dxfcompat altyapısı), katman/blok/belge için XRECORD
registerXdataField(uidXdataField);
registerDxfFinalizer(writeUidXrecord);
// dxfcompat'ın yükleme kancasından sonra çalışır (eklentiler alfabetik yüklenir: dxfcompat < vcad2)
registerLoadHook((db, doc) => {
  const r = applyDxfUids(db, doc, (e) => voltcadXdata(e, false));
  noteGivenSize(doc, db?.uids?.textSize);
  if (r.duplicates) console.info(`UID: ${r.duplicates} yinelenen kimlik yenilendi (ör. başka CAD'de kopyalanmış nesneler)`);
});

function listUids() {
  const H = getHost(), { h } = H, ed = H.editor, doc = ed.doc, model = H.modelDoc;
  ensureDocUids(model);
  if (doc !== model) ensureDocUids(doc);
  const ids = [...ed.sel].filter((id) => doc.items.has(id));
  const rows = ids.slice(0, 500).map((id) => {
    const e = doc.items.get(id).e, L = doc.layers.get(e.layer), b = e.type === 'INSERT' ? doc.blocks.get(e.name) : null;
    return h('tr', {},
      h('td', {}, e.type + (b ? ` (${e.name})` : '')),
      h('td', { style: 'font-family:monospace;user-select:all' }, e.uid || '—'),
      h('td', {}, `${e.layer ?? '0'}`, h('div', { class: 'muted', style: 'font-family:monospace;user-select:all' }, L?.uid || '')),
      h('td', { style: 'font-family:monospace;user-select:all' }, b?.uid || ''));
  });
  const copy = () => {
    const txt = [`belge\t${model.uid}`, ...ids.map((id) => { const e = doc.items.get(id).e; return `${e.type}\t${e.uid}`; })].join('\n');
    try { navigator.clipboard?.writeText(txt).then(() => H.toast(t('UID listesi kopyalandı (Ctrl+V ile yapıştırın)'))); } catch { H.toast(t('Kopyalanamadı. Tablodaki UID\'ye tıklayıp Ctrl+C ile kopyalayın.'), true); }
  };
  H.openDlg((f, resolve, close) => {
    f.append(h('h2', {}, t('Kalıcı kimlikler (UID)')),
      h('p', {}, t('Belge:'), ' ', h('code', { style: 'user-select:all' }, model.uid), t(' · .vcad sürümü v{VCAD_VERSION}', { VCAD_VERSION })),
      ids.length
        ? h('div', { style: 'overflow:auto;max-height:55vh' }, h('table', { class: 'count-table' },
          h('thead', {}, h('tr', {}, ...[t('Nesne'), 'UID', t('Katman / katman UID'), t('Blok UID')].map((tt) => h('th', {}, tt)))), h('tbody', {}, ...rows)))
        : h('p', { class: 'muted' }, t('Nesne seçilmedi — yalnız belge UID\'si gösteriliyor.')),
      ids.length > 500 ? h('p', { class: 'muted' }, t('İlk 500 nesne gösteriliyor ({n} seçili).', { n: ids.length })) : '',
      h('p', { class: 'muted' }, t('UID kayıtta (.vcad, DXF 2004) korunur; kopyalanan nesne yeni UID alır, geri al / yinele UID\'yi değiştirmez.')),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: copy }, t('Listeyi kopyala')),
        h('button', { class: 'btn primary', type: 'button', onclick: () => { resolve(true); close(); } }, t('Kapat'))));
  });
}

function selectByUid() {
  const H = getHost(), { h } = H, ed = H.editor;
  H.openDlg((f, resolve, close) => {
    const inp = h('input', { type: 'text', placeholder: t('ör. 0k3v9x…'), style: 'font-family:monospace' });
    const go = () => {
      const u = inp.value.trim();
      if (!validUid(u)) { H.toast(t('Geçersiz UID'), true); return; }
      const doc = ed.doc;
      const hit = findByUid(doc, u) || (H.modelDoc !== doc ? findByUid(H.modelDoc, u) : null);
      if (!hit) { H.toast(t('Bu UID ile nesne bulunamadı'), true); return; }
      if (hit.id == null || !doc.items.has(hit.id)) { H.toast(t('Nesne {v} — önce o sekmeye geçin', { v: hit.layout ? t('"{name}" paftasında', { name: hit.layout.name }) : t('model alanında') }), true); return; }
      ed.sel.clear(); ed.sel.add(hit.id); ed.selectionChanged?.();
      H.app?.message?.(t('UID {u}: {type} seçildi (katman {layer})', { u, type: hit.e.type, layer: hit.e.layer ?? '0' }));
      H.renderer?.request?.();
      resolve(true); close();
    };
    inp.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); go(); } });
    f.append(h('h2', {}, t('UID ile seç')), h('label', {}, t('Kalıcı kimlik (UID)'), inp),
      h('div', { class: 'actions' }, h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('İptal')), h('button', { class: 'btn primary', type: 'button', onclick: go }, t('Seç'))));
    setTimeout(() => inp.focus(), 0);
  });
}

function toggleDxfUid() {
  const H = getHost();
  dxfUidOptions.enabled = !dxfUidOptions.enabled;
  try { globalThis.localStorage?.setItem(PREF, dxfUidOptions.enabled ? '1' : '0'); } catch { /* depolama yok */ }
  H.toast(dxfUidOptions.enabled ? t('DXFUID=1: DXF 2004 kaydına kalıcı UID yazılır (XDATA + XRECORD)') : t('DXFUID=0: DXF 2004 kaydına UID yazılmaz (.vcad kaydı etkilenmez)'));
}

registerCommand(['UIDLIST', 'KIMLIK', 'KIMLIKLER'], 'uidlist');
registerAction('uidlist', () => listUids());
registerCommand(['UIDSELECT', 'KIMLIKBUL', 'UIDSEC'], 'uidselect');
registerAction('uidselect', () => selectByUid());
registerCommand(['DXFUID'], 'dxfuid');
registerAction('dxfuid', () => toggleDxfUid());
registerMenuItem({ label: t('Kalıcı kimlikler (UID)'), kbd: 'KIMLIK', run: () => listUids() });
registerMenuItem({ label: t('UID ile seç'), kbd: 'KIMLIKBUL', run: () => selectByUid() });
