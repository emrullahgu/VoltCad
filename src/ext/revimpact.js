// Revizyon etki raporu (Ü8A): REVETKI / REVIMPACT. İki revizyonu (adlandırılmış sürüm, .vcad / DWG / DXF dosyası ya da geçerli
// çizim) karşılaştırır; pano / devre, kablo, yük, metraj-keşif farkını ve yeniden yapılacak hesapları gösterir, PDF / CSV yazar.
// Saf mantık: src/revimpact.js · PDF: src/revimpactreport.js · Belge: docs/features/revimpact.md
// Çizimi ve proje verisini DEĞİŞTİRMEZ (inceleme modunda da çalışır); karşı dosya yalnız okunur, hiçbir veri cihazdan çıkmaz.
import { registerCommand, registerAction, registerMenuItem, getHost, getSysvar } from '../ext-api.js';
import { revisionImpact, impactCsv, fmtNum } from '../revimpact.js';
import { buildRevImpactPdf } from '../revimpactreport.js';
import { docFromNative, panelsOfNative } from '../compare.js';
import { extrasOfNative } from '../boqcost.js';
import { revStateOf } from '../revisions.js';
import { listVersionsFor, loadVersion } from '../versions.js';
import { ensureUid } from '../uid.js';
import { _otherFromFile, _versionStore } from './compare.js';
import { docStamp, stampValid } from '../docstamp.js';
import { resultWatch } from '../resultwatch.js';
import { t, tn, numLocale } from '../i18n.js';

const H = () => getHost();
const model = () => H()?.modelDoc || H()?.doc || null;
const msg = (s, err = false) => { const h = H(); if (h?.app?.message) h.app.message(s, err); else h?.toast?.(s, err); };
const docName = () => H()?.app?.fileName || model()?.name || '';
const baseName = (s) => String(s || 'cizim').replace(/\.[^.]+$/, '') || 'cizim';
/** Son sonuç (oturumluk; PDF / CSV yeniden yazılabilsin). stamp: sonucun ait olduğu belge yüklemesi, file: o belgenin adı */
export const RI = { last: null, meta: null, stamp: null, file: '' };
export const _watch = resultWatch();

async function pickFile() {
  const dk = typeof window !== 'undefined' ? window.desktop : null;
  if (dk?.openFile) { const r = await dk.openFile([{ name: t('Çizim / VoltCAD projesi'), extensions: ['vcad', 'dwg', 'dxf'] }]); return r ? { name: r.name, data: r.data } : null; }
  if (typeof document === 'undefined') return null;
  return new Promise((res) => {
    const i = document.createElement('input');
    i.type = 'file'; i.accept = '.vcad,.dwg,.dxf';
    i.onchange = async () => { const f = i.files?.[0]; res(f ? { name: f.name, data: await f.arrayBuffer() } : null); };
    i.click();
  });
}
async function myVersions() {
  const d = model();
  if (!d) return [];
  try { return await listVersionsFor(await _versionStore(), ensureUid(d), docName()); } catch { return []; }
}
/** Sürümden revizyon tarafı: {doc, project, name}. Pano listesi boş projede panolar gerçekten eklenmiştir (list: []); null = pano verisi yok */
async function sideFromVersion(meta) {
  const native = await loadVersion(await _versionStore(), meta.id);
  const p = panelsOfNative(native);
  return { doc: docFromNative(native, meta.name), project: native?.panels ? { list: p?.list || [], source: p?.source || null, meta: p?.meta || {} } : null, name: t('Sürüm: {name}', { name: meta.name }), cost: native?.panels?.ext?.boqcost || null, extra: extrasOfNative(native) };
}
function currentSide() {
  const P = H()?.project?.() || null;
  return { doc: model(), project: P ? { list: P.list || [], source: P.source || null, meta: P.meta || {} } : null, name: t('Geçerli çizim ({name})', { name: docName() || '—' }), cost: P?.ext?.boqcost || null, extra: extrasOfNative({ panels: P }) };
}

/** Kaynak seçimi diyaloğu → {old: {kind, id?}, neu: {kind, id?}, prices} */
async function sourceDialog(versions) {
  const h0 = H(), { h } = h0;
  const revs = revStateOf(model()).list;
  const lastBase = [...revs].reverse().find((r) => r.base?.id)?.base?.id || '';
  return h0.openDlg((f, resolve, close) => {
    const opt = (m) => h('option', { value: m.id, selected: m.id === lastBase }, `${m.name} — ${new Date(m.t).toLocaleString(numLocale())}${m.user ? ' · ' + m.user : ''}`);
    const oVer = h('input', { type: 'radio', name: 'rioldsrc', value: 'version', checked: !!versions.length, disabled: !versions.length });
    const oFile = h('input', { type: 'radio', name: 'rioldsrc', value: 'file', checked: !versions.length });
    const oSel = h('select', { disabled: !versions.length, onchange: () => { oVer.checked = true; } }, ...versions.slice().reverse().map(opt));
    const nCur = h('input', { type: 'radio', name: 'rinewsrc', value: 'current', checked: true });
    const nVer = h('input', { type: 'radio', name: 'rinewsrc', value: 'version', disabled: !versions.length });
    const nSel = h('select', { disabled: !versions.length, onchange: () => { nVer.checked = true; } }, ...versions.slice().reverse().map((m) => h('option', { value: m.id }, `${m.name} — ${new Date(m.t).toLocaleString(numLocale())}`)));
    const prices = h('input', { type: 'checkbox', checked: true });
    const ok = () => {
      const o = { old: oVer.checked ? { kind: 'version', id: oSel.value } : { kind: 'file' }, neu: nVer.checked ? { kind: 'version', id: nSel.value } : { kind: 'current' }, prices: prices.checked };
      if (o.old.kind === 'version' && o.neu.kind === 'version' && o.old.id === o.neu.id) { msg(t('Eski ve yeni revizyon aynı sürüm'), true); return; }
      resolve(o); close();
    };
    f.append(h('h2', {}, t('Revizyon etki raporu (REVETKI)')),
      h('p', { class: 'muted' }, t('İki revizyon karşılaştırılır: çizim, pano cetvelleri, kablo kesitleri, yükler ve metraj. Sonuçta hangi hesapların ve raporların yeniden yapılması gerektiği gerekçeleriyle listelenir. Çizim değişmez.')),
      h('div', { class: 'muted' }, t('Eski revizyon (referans)')),
      h('label', { class: 'chk' }, oVer, versions.length ? t('Adlandırılmış sürüm') : t('Adlandırılmış sürüm (kayıtlı sürüm yok — SURUM)')),
      versions.length ? oSel : '',
      h('label', { class: 'chk' }, oFile, t('Dosya (.vcad; DWG / DXF yalnız çizim farkı) — tamam deyince seçilir')),
      h('div', { class: 'muted', style: 'margin-top:6px' }, t('Yeni revizyon')),
      h('label', { class: 'chk' }, nCur, t('Geçerli çizim ve pano projesi')),
      h('label', { class: 'chk' }, nVer, t('Adlandırılmış sürüm')),
      versions.length ? nSel : '',
      h('label', { class: 'chk', title: t('Metraj farkı MALIYET (keşif / maliyet) fiyat eşlemesiyle tutara çevrilir') }, prices, t('Keşif farkını tutar olarak hesapla (MALIYET fiyatları)')),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('İptal')),
        h('button', { class: 'btn primary', type: 'button', onclick: ok }, t('Karşılaştır'))));
  });
}

async function run() {
  const h0 = H();
  if (!h0 || !model()) return;
  const versions = await myVersions();
  const r = await sourceDialog(versions);
  if (!r) return;
  let oldSide, newSide;
  try {
    if (r.old.kind === 'version') oldSide = await sideFromVersion(versions.find((m) => m.id === r.old.id));
    else {
      const f = await pickFile();
      if (!f) return;
      const o = await _otherFromFile(f);
      oldSide = { doc: o.doc, project: o.panels || o.extra ? { list: o.panels?.list || [], source: o.panels?.source || null } : null, name: f.name, extra: o.extra };
    }
    newSide = r.neu.kind === 'version' ? await sideFromVersion(versions.find((m) => m.id === r.neu.id)) : currentSide();
  } catch (err) { console.error(err); msg(t('Revizyon okunamadı: {msg}', { msg: err.message }), true); return; }
  const revs = revStateOf(model()).list;
  const meta = { old: oldSide.name, new: newSide.name, project: newSide.project?.meta?.project || baseName(docName()), user: getSysvar('LOGINNAME', '') || '', at: Date.now(), revNew: revs.length ? revs[revs.length - 1].rev : '' };
  let imp;
  try {
    imp = revisionImpact({ old: oldSide, new: newSide, cost: r.prices ? newSide.cost : null, meta });
  } catch (err) { console.error(err); msg(t('Revizyon etkisi hesaplanamadı: {msg}', { msg: err.message }), true); return; }
  RI.last = imp; RI.meta = meta; RI.stamp = docStamp(model()); RI.file = baseName(docName());
  _watch.arm(r.neu.kind === 'version' ? null : model()); // iki kayıtlı sürümün farkı çizim değişince eskimez
  msg(t('Revizyon etkisi: {s}', { s: imp.summary }));
  await resultDialog(imp, meta);
}

/** Son sonuç geçerli çizime mi ait? Başka çizim açıldıysa eski rapor onun adıyla yazılmaz */
function lastValid() {
  if (RI.last && stampValid(RI.stamp, model())) {
    if (!_watch.stale()) return true;
    msg(t('Çizim ya da proje bu rapordan sonra değişti: rapor eski, yazılmadı. REVETKI ile yeniden karşılaştırın.'), true);
    return false;
  }
  RI.last = RI.meta = RI.stamp = null;
  msg(t('Önce revizyon etki raporunu çalıştırın (REVETKI)'), true);
  return false;
}
async function exportPdf() {
  if (!lastValid()) return;
  const file = RI.file;
  const bytes = await buildRevImpactPdf(RI.last, RI.meta || {});
  await H().saveBlob(`${file}_revizyon_etki.pdf`, bytes, 'application/pdf', [{ name: 'PDF', extensions: ['pdf'] }]);
}
async function exportCsv() {
  if (!lastValid()) return;
  await H().saveBlob(`${RI.file}_revizyon_etki.csv`, impactCsv(RI.last), 'text/csv;charset=utf-8', [{ name: 'CSV', extensions: ['csv'] }]);
}

/** Sonuç penceresi */
async function resultDialog(imp, meta) {
  const h0 = H(), { h } = h0;
  const signed = (v) => (v == null ? '—' : `${v > 0 ? '+' : ''}${fmtNum(v)}`);
  const act = await h0.openDlg((f, resolve, close) => {
    const L = imp.loads || {};
    const kv = (k, v, cls = '') => h('tr', {}, h('td', {}, k), h('td', { class: cls }, v));
    const sum = h('table', { class: 'grid' },
      kv(t('Eski'), meta.old), kv(t('Yeni'), meta.new),
      L.before && L.after ? kv(t('Kurulu güç (kW)'), `${fmtNum(L.before.Pinst)} → ${fmtNum(L.after.Pinst)} (${signed(L.dPinst)})`) : null,
      L.before && L.after ? kv(t('Talep gücü (kW)'), `${fmtNum(L.before.Pt)} → ${fmtNum(L.after.Pt)} (${signed(L.dPt)})`, L.dPt > 1e-6 ? 'bad' : '') : null,
      imp.boq?.counts?.priced ? kv(t('Keşif ({cur})', { cur: imp.boq.currency || '' }), `${fmtNum(imp.boq.totals.old)} → ${fmtNum(imp.boq.totals.new)} (${signed(imp.boq.totals.d)}${imp.boq.totals.pct != null ? `, %${fmtNum(imp.boq.totals.pct)}` : ''})`, imp.boq.totals.d > 0.005 ? 'bad' : '') : null,
      imp.drawing ? kv(t('Çizim farkı'), tn('{n} nesne', imp.drawing.total, { n: imp.drawing.total })) : null,
      kv(t('Kablo / kesit değişikliği'), String(imp.cables.length)),
      imp.undersized.length ? kv(t('Yetersiz kalan kesit'), String(imp.undersized.length), 'bad') : null,
      imp.findings ? kv(t('Uygunsuzluk (yeni / giderilen)'), `${imp.findings.added.length} / ${imp.findings.resolved.length}`, imp.findings.added.length ? 'bad' : '') : null);
    const redo = imp.redo.length
      ? h('div', {}, ...imp.redo.map((c) => h('details', {},
        h('summary', {}, h('b', {}, c.label), h('span', { class: 'muted' }, ` · ${c.cmd} · ${tn('{n} gerekçe', c.reasons.length, { n: c.reasons.length })}`)),
        h('ul', { style: 'margin:2px 0 6px 18px;padding:0' }, ...c.reasons.slice(0, 40).map((x) => h('li', {}, x.text)), c.reasons.length > 40 ? h('li', { class: 'muted' }, t('… {n} gerekçe daha (PDF / CSV)', { n: c.reasons.length - 40 })) : null))))
      : h('p', { class: 'muted' }, t('Yeniden yapılması gereken hesap yok.'));
    f.append(h('h2', {}, t('Revizyon etki raporu')),
      h('p', {}, h('b', {}, imp.summary)),
      ...imp.warnings.map((w) => h('p', { class: 'bad' }, w)),
      sum,
      h('h3', {}, t('Yeniden yapılacak hesaplar ve raporlar')),
      h('div', { style: 'max-height:42vh;overflow:auto' }, redo),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('Kapat')),
        h('button', { class: 'btn', type: 'button', onclick: () => { resolve('csv'); close(); } }, 'CSV'),
        h('button', { class: 'btn primary', type: 'button', onclick: () => { resolve('pdf'); close(); } }, t('PDF rapor'))));
  });
  try {
    if (act === 'pdf') await exportPdf();
    else if (act === 'csv') await exportCsv();
  } catch (err) { msg(t('Rapor yazılamadı: {msg}', { msg: err.message }), true); }
}

registerCommand(['REVIMPACT', 'REVETKI', 'REVETKİ', 'REVIZYONETKI', 'REVİZYONETKİ'], 'revimpact');
registerAction('revimpact', () => { run().catch((err) => msg(err.message, true)); });
registerCommand(['REVIMPACTPDF', 'REVETKIPDF', 'REVETKİPDF'], 'revimpactpdf');
registerAction('revimpactpdf', () => { exportPdf().catch((err) => msg(t('Rapor yazılamadı: {msg}', { msg: err.message }), true)); });
registerMenuItem({ label: t('Revizyon etki raporu (neyin değiştiği, hangi hesaplar yenilenmeli)…'), kbd: 'REVETKI', run: () => getHost()?.editor.run('revimpact') });

export { run as _run, resultDialog as _resultDialog };
