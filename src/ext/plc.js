// PLC atama listesi, adres şablonları, otomatik adresleme, kart genel bakışı, dışa aktarma ve I/O sayımı — arayüz ve kayıtlar.
// Saf mantık: src/plc.js (model, adres, atama listesi, dışa aktarma, çizim), src/plcsize.js (I/O sayımı), src/rules/plc.js
// (kural paketi), src/plcdxf.js (DXF XRECORD). Belge: docs/features/plc.md
//
// Komutlar (AutoCAD tarzı İngilizce + Türkçe):
//   PLC, PLCKART, PLCCARDS           istasyonlar, kartlar, adres şablonu ve ayarlar
//   PLCLISTE, PLCLIST, PLCTABLO      atama listesi (tablo düzenleme, CSV/XLSX, CSV'den geri okuma)
//   PLCATA, PLCASSIGN                seçili (ya da atanmamış) cihazları tipik sinyalleriyle boş kanallara ata
//   PLCADRES, PLCADDR                otomatik adresleme (yeniden paketle / sabitle / elle adresleri sil)
//   PLCCIZ, PLCGENEL, PLCDRAW        kart genel bakışını (raf + kanal tabloları) çizime yerleştir
//   PLCDISA, PLCDIŞA, PLCEXPORT      etiket CSV, PLCopen XML (tc6_0201 / IEC 61131-10 taslağı), genel SCADA CSV, XLSX
//   IOSAYIM, IOCOUNT                 ön proje G/Ç sayımı ve kart boyutlandırma
//   PLCSAYFA, PLCGERIOKU, PLCALARM, PLCMIMIK (+ PLCSAYFAKILIT): kart / kanal sayfaları, tablodan geri okuma, alarm listesi ve
//   SCADA mimik SVG'si — src/ext/plcpages.js (aşağıda içe aktarılır; saf mantık src/plc/*.js)
// Kalıcılık: model belgesinde doc.vcPlc → .vcad (yerel kanca "plc") ve DXF (VOLTCAD_PLC XRECORD). Her değişiklik tek geri
// alma adımı (journal cmd: komut adı).
import {
  registerCommand, registerAction, registerTool, registerMenuItem, registerNativeHook, registerLoadHook, registerDxfFinalizer,
  registerReportSection, getHost,
} from '../ext-api.js';
import { registerPack, getPack } from '../rules.js';
import {
  normalizeModel, isEmptyModel, emptyModel, modelOf, commitModel, addStation, updateStation, removeStation, addCard, updateCard, removeCard,
  setPoint, allocate, assignAddresses, assignmentRows, cardRange, cardLabel, cardOrder, capacity, templates, templateOf, parseStart, deviceIndex,
  autoAssign, makeSymbol, tagCsv, scadaCsv, plcopenXml, importCsvRows, overviewEntities, listCells, usedRow, identProblem, stationByUid,
  CARD_KINDS, KIND_KEYS, SIG_TYPES, DATA_TYPES, LIST_COLUMNS, IO_KINDS, OVERVIEW_LAYER, FN_IO,
} from '../plc.js';
import { estimateIO, countFromDrawing, compareWithModel, estimateTable, typicalList, typicalById, matchTypical, DEFAULT_TYPICALS } from '../plcsize.js';
import { PLC_PACK } from '../rules/plc.js';
import { writePlcXrecord } from '../plcdxf.js';
import { writeXlsx, toCsv, parseCsv } from '../xlsx.js';
import { rowId, ID_COLUMN } from '../plc/reconcile.js';
import './plcpages.js'; // PLCSAYFA / PLCGERIOKU / PLCALARM / PLCMIMIK komutları
import { linePath } from '../editor.js';
import { collectFunctions } from '../devices.js';
import { collectDevices } from '../devtag.js';
import { t, tOut, tn, tnOut, numLocale, getOutLang } from '../i18n.js';
import { girilen, pozitif, sayi } from '../karar.js';
import { tData, tName } from '../i18n-data.js';

// ---------------------------------------------------------------- kalıcılık ve kurallar (DOM'suz)

registerNativeHook({
  key: 'plc',
  save: (doc) => (doc?.vcPlc && !isEmptyModel(doc.vcPlc) ? normalizeModel(doc.vcPlc) : undefined),
  load: (doc, data) => { if (data && typeof data === 'object') doc.vcPlc = normalizeModel(data); else delete doc.vcPlc; },
});
registerLoadHook((db, doc) => { if (db?.plc && typeof db.plc === 'object') doc.vcPlc = normalizeModel(db.plc); else delete doc.vcPlc; });
registerDxfFinalizer(writePlcXrecord);
try { if (!getPack(PLC_PACK.id)) registerPack(PLC_PACK); } catch (err) { console.warn('PLC kural paketi', err); }

// ---------------------------------------------------------------- yardımcılar

const H = () => getHost();
const modelDoc = () => H()?.modelDoc || H()?.doc || null;
/** Geçerli model (normalleştirilmiş kopya değil — salt okunur kullanın) */
export const current = () => modelOf(modelDoc());
/** Modeli tek geri alma adımıyla yazar */
export function save(next, label, cmd) {
  const md = modelDoc();
  if (!md) return false;
  const ch = commitModel(md, next, label, cmd);
  if (ch) H()?.renderer?.request?.();
  return ch;
}
function guard(fn, name) {
  Promise.resolve().then(fn).catch((err) => { console.error(err); H()?.toast?.(`${name}: ${err.message}`, true); });
}
function sized(width, build) {
  const host = H();
  const dlg = host.$?.('#dlg');
  const prev = dlg?.style.width;
  if (dlg) dlg.style.width = width;
  return host.openDlg(build).finally(() => { if (dlg) dlg.style.width = prev; });
}
const baseName = () => String(modelDoc()?.name || 'cizim').replace(/\.[^.]+$/, '') || 'cizim';
const fmt1 = (v) => (Math.round(v * 10) / 10).toLocaleString(numLocale(getOutLang())); // yalnız rapor çıktısı

// ---------------------------------------------------------------- komutlar

registerCommand(['PLC', 'PLCKART', 'PLCCARDS'], 'plcMain');
registerCommand(['PLCLISTE', 'PLCLIST', 'PLCTABLO'], 'plcList');
registerCommand(['PLCATA', 'PLCASSIGN'], 'plcAssign');
registerCommand(['PLCADRES', 'PLCADDR'], 'plcAddr');
registerCommand(['PLCCIZ', 'PLCÇİZ', 'PLCGENEL', 'PLCDRAW'], 'plcdraw');
registerCommand(['PLCDISA', 'PLCDIŞA', 'PLCEXPORT'], 'plcExport');
registerCommand(['IOSAYIM', 'IOCOUNT', 'GCSAYIM'], 'ioCount');
registerAction('plcMain', () => guard(mainDialog, 'PLC'));
registerAction('plcList', () => guard(listDialog, 'PLCLISTE'));
registerAction('plcAssign', () => guard(assignDialog, 'PLCATA'));
registerAction('plcAddr', () => guard(addrDialog, 'PLCADRES'));
registerAction('plcExport', () => guard(exportDialog, 'PLCDISA'));
registerAction('ioCount', () => guard(ioDialog, 'IOSAYIM'));
registerMenuItem({ label: t('PLC istasyon ve kartları — PLCKART'), kbd: 'PLCKART', run: () => H().editor.run('plcMain') });
registerMenuItem({ label: t('PLC atama listesi — PLCLISTE'), kbd: 'PLCLISTE', run: () => H().editor.run('plcList') });
registerMenuItem({ label: t('Cihazları PLC kanallarına ata — PLCATA'), kbd: 'PLCATA', run: () => H().editor.run('plcAssign') });
registerMenuItem({ label: t('PLC kart genel bakışını çiz — PLCCIZ'), kbd: 'PLCCIZ', run: () => H().editor.run('plcdraw') });
registerMenuItem({ label: t('PLC dışa aktar (CSV, PLCopen XML, SCADA) — PLCDISA'), kbd: 'PLCDISA', run: () => H().editor.run('plcExport') });
registerMenuItem({ label: t('Ön proje G/Ç sayımı — IOSAYIM'), kbd: 'IOSAYIM', run: () => H().editor.run('ioCount') });

// ---------------------------------------------------------------- PLC / PLCKART

async function mainDialog() {
  const host = H(), { h } = host;
  let m = normalizeModel(current());
  let sel = m.stations[0]?.uid || null;
  const res = await sized('860px', (f, resolve, close) => {
    const body = h('div');
    const render = () => {
      body.replaceChildren();
      const alloc = allocate(m);
      const cap = capacity(m);
      // proje ayarları
      const tplSel = h('select', {}, ...templates(m).map((tt) => h('option', { value: tt.id, selected: tt.id === m.template }, tName(tt.name))));
      tplSel.onchange = () => { m = normalizeModel({ ...m, template: tplSel.value }); render(); };
      const spare = h('input', { type: 'number', min: '0', max: '100', value: String(m.settings.spareMin), style: 'width:60px' });
      spare.onchange = () => { const v = girilen(spare, m.settings.spareMin, host.toast); if (v != null) m = normalizeModel({ ...m, settings: { ...m.settings, spareMin: v } }); };
      const nameTpl = h('input', { value: m.settings.nameTpl, style: 'width:130px', title: t('{DT} tam cihaz tanımı, {P} ürün kodu, {S} sinyal soneki') });
      nameTpl.onchange = () => { m = normalizeModel({ ...m, settings: { ...m.settings, nameTpl: nameTpl.value } }); };
      body.append(h('div', { class: 'prop-grid' },
        h('label', {}, t('Adres şablonu')), tplSel, h('label', {}, t('Yedek hedefi %')), spare, h('label', {}, t('Sembol deseni')), nameTpl),
      h('p', { class: 'muted', style: 'margin:2px 0 8px' }, tData(templateOf(m, null).desc)));
      // istasyonlar
      const stRow = h('div', { class: 'row', style: 'gap:6px;flex-wrap:wrap;align-items:center' }, h('b', {}, t('İstasyonlar:')),
        ...m.stations.map((s) => h('button', { class: 'btn' + (s.uid === sel ? ' primary' : ''), type: 'button', onclick: () => { sel = s.uid; render(); } }, `${s.name}${s.dt ? ` ${s.dt}` : ''}`)),
        h('button', { class: 'btn', type: 'button', onclick: () => { m = addStation(m); sel = m.stations[m.stations.length - 1].uid; render(); } }, t('+ İstasyon')));
      body.append(stRow);
      const s = stationByUid(m, sel);
      if (!s) { body.append(h('p', { class: 'muted' }, t('Henüz PLC istasyonu yok. "+ İstasyon" ile ekleyin.'))); return; }
      const inp = (v, w, on) => { const i = h('input', { value: v ?? '', style: `width:${w}px` }); i.onchange = () => on(i.value); return i; };
      const sTpl = h('select', {}, h('option', { value: '' }, t('(proje şablonu)')), ...templates(m).map((tt) => h('option', { value: tt.id, selected: tt.id === s.template }, tName(tt.name))));
      sTpl.onchange = () => { m = updateStation(m, s.uid, { template: sTpl.value }); render(); };
      const par = h('select', {}, h('option', { value: '' }, t('(bağımsız işlemci)')), ...m.stations.filter((x) => x.uid !== s.uid).map((x) => h('option', { value: x.uid, selected: x.uid === s.parent }, t('uzak G/Ç → {name}', { name: x.name }))));
      par.onchange = () => { m = updateStation(m, s.uid, { parent: par.value }); render(); };
      const capTxt = Object.entries(cap[s.uid] || {}).map(([k, v]) => `${k} ${v.used}/${v.total}${v.spare ? t(' (+{spare} yedek)', { spare: v.spare }) : ''}`).join(' · ') || t('G/Ç kartı yok');
      body.append(h('div', { class: 'prop-grid', style: 'margin-top:6px' },
        h('label', {}, t('Ad')), inp(s.name, 90, (v) => { m = updateStation(m, s.uid, { name: v }); render(); }),
        h('label', {}, `DT / ${t('Konum')}`), h('span', {}, inp(s.dt, 90, (v) => { m = updateStation(m, s.uid, { dt: v }); }), ' ', inp(s.loc, 90, (v) => { m = updateStation(m, s.uid, { loc: v }); })),
        h('label', {}, t('Şablon')), sTpl, h('label', {}, t('Bağlantı')), par,
        h('label', {}, t('Saha veri yolu')), inp(s.bus, 200, (v) => { m = updateStation(m, s.uid, { bus: v }); }),
        h('label', {}, t('Kullanım')), h('span', { class: 'muted' }, capTxt)));
      // kartlar
      const cards = m.cards.filter((c) => c.station === s.uid).sort(cardOrder(m));
      const tbl = h('table', { class: 'grid', style: 'width:100%;font-size:12px' },
        h('tr', {}, ...[t('Raf'), t('Yuva'), t('Tür'), t('Kanal'), t('Sinyal'), t('Başlangıç'), t('Adres aralığı'), 'DT', t('Katalog'), t('Kanal A'), t('Grup A'), ''].map((tt) => h('th', {}, tt))));
      for (const c of cards) {
        const io = CARD_KINDS[c.kind].io;
        const num = (v, w, on) => { const i = h('input', { type: 'number', min: '0', value: v ?? '', style: `width:${w}px` }); i.onchange = () => { const n = girilen(i, v, host.toast); if (n != null) on(n); }; return i; };
        const kind = h('select', {}, ...KIND_KEYS.map((k) => h('option', { value: k, selected: k === c.kind, title: CARD_KINDS[k].label }, k)));
        kind.onchange = () => { m = updateCard(m, c.uid, { kind: kind.value, sigType: CARD_KINDS[kind.value].io === 'analog' ? '4-20mA' : CARD_KINDS[kind.value].io ? '24VDC' : '' }); render(); };
        const sig = h('select', { disabled: !io }, h('option', { value: '' }, '—'), ...Object.keys(SIG_TYPES).filter((k) => !io || SIG_TYPES[k] === io).map((k) => h('option', { value: k, selected: k === c.sigType }, k)));
        sig.onchange = () => { m = updateCard(m, c.uid, { sigType: sig.value }); };
        const tpl = alloc.cards.get(c.uid)?.tpl || templateOf(m, s);
        const start = h('input', { value: c.start == null ? '' : String(c.start), placeholder: t('otomatik'), style: 'width:72px', disabled: !io || tpl.mode === 'slot', title: t('Birim no ya da adres (%I8.0, %IW64); boş = otomatik') });
        start.onchange = () => {
          const v = parseStart(start.value, c, tpl);
          if (Number.isNaN(v)) { host.toast(t('"{value}" başlangıç adresi anlaşılamadı', { value: start.value }), true); start.value = c.start ?? ''; return; }
          m = updateCard(m, c.uid, { start: v }); render();
        };
        let startQ = null;
        if (c.kind === 'DIO' && tpl.mode !== 'slot') {
          startQ = h('input', { value: c.startQ == null ? '' : String(c.startQ), placeholder: 'Q = I', style: 'width:56px', title: t('Çıkış alanı başlangıcı (yalnız sabit başlangıçla; boş = giriş ile aynı birim)') });
          startQ.onchange = () => {
            const v = parseStart(startQ.value.replace(/^%I/i, '%Q'), c, tpl);
            if (Number.isNaN(v)) { host.toast(t('"{value}" anlaşılamadı', { value: startQ.value }), true); startQ.value = c.startQ ?? ''; return; }
            m = updateCard(m, c.uid, { startQ: v }); render();
          };
        }
        tbl.append(h('tr', {},
          h('td', {}, num(c.rack, 44, (v) => { m = updateCard(m, c.uid, { rack: +v }); render(); })),
          h('td', {}, num(c.slot, 44, (v) => { m = updateCard(m, c.uid, { slot: +v }); render(); })),
          h('td', {}, kind),
          h('td', {}, io ? num(c.channels, 48, (v) => { m = updateCard(m, c.uid, { channels: +v }); render(); }) : '—'),
          h('td', {}, sig), h('td', {}, start, startQ ? ' ' : '', startQ), h('td', { class: 'muted' }, cardRange(c, alloc)),
          h('td', {}, inp(c.dt, 70, (v) => { m = updateCard(m, c.uid, { dt: v }); })),
          h('td', {}, inp(c.partId, 90, (v) => { m = updateCard(m, c.uid, { partId: v }); })),
          h('td', {}, io === 'digital' ? inp(c.chCurrent ?? '', 40, (v) => { m = updateCard(m, c.uid, { chCurrent: v }); }) : ''),
          h('td', {}, io === 'digital' ? inp(c.groupCurrent ?? '', 40, (v) => { m = updateCard(m, c.uid, { groupCurrent: v }); }) : ''),
          h('td', {}, h('button', { class: 'btn', type: 'button', title: t('Kartı ve kanal atamalarını sil'), onclick: () => { m = removeCard(m, c.uid); render(); } }, '×'))));
      }
      const conf = alloc.conflicts.filter((k) => m.cards.some((c) => c.station === s.uid && (c.uid === k.a || c.uid === k.b)));
      const addBtn = (k) => h('button', { class: 'btn', type: 'button', onclick: () => { m = addCard(m, s.uid, { kind: k }); render(); } }, `+ ${k}`);
      body.append(h('div', { style: 'max-height:42vh;overflow:auto;margin-top:6px' }, tbl),
        h('div', { class: 'row', style: 'gap:4px;flex-wrap:wrap;margin-top:4px' }, ...KIND_KEYS.map(addBtn),
          h('button', { class: 'btn', type: 'button', style: 'margin-left:auto', onclick: async () => { if (await host.confirm?.(t('İstasyonu sil'), t('{name} istasyonu, kartları ve kanal atamaları silinsin mi? (Kaydet sonrası geri alınabilir)', { name: s.name }), t('Sil'))) { m = removeStation(m, s.uid); sel = m.stations[0]?.uid || null; render(); } } }, t('İstasyonu sil'))),
        conf.length ? h('p', { style: 'color:var(--danger)' }, tn('{n} adres çakışması: ', conf.length), conf.map((k) => `${cardLabel(m, stationCard(m, k.a))} ↔ ${cardLabel(m, stationCard(m, k.b))}`).join(', ')) : '');
    };
    render();
    f.append(h('h2', {}, t('PLC istasyonları ve kartları (PLCKART)')), body,
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => { resolve({ m, next: 'plcList' }); close(); } }, t('Kaydet + atama listesi')),
        h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('Vazgeç')),
        h('button', { class: 'btn primary', type: 'button', onclick: () => { resolve({ m }); close(); } }, t('Kaydet'))));
  });
  if (!res) return;
  const ch = save(res.m, 'PLC: istasyon / kart', 'PLCKART');
  host.toast(ch ? tn('PLC modeli kaydedildi: {n} istasyon, {n2} kart', res.m.stations.length, { n2: res.m.cards.length }) : t('PLC modeli değişmedi'));
  if (res.next) host.editor.run(res.next);
}
const stationCard = (m, uid) => m.cards.find((c) => c.uid === uid) || { rack: 0, slot: 0, kind: '?', station: '' };

// ---------------------------------------------------------------- PLCLISTE

/** Atama listesi düzenleyici: değişiklikler çalışma kopyasında, "Kaydet" tek geri alma adımı */
async function listDialog() {
  const host = H(), { h } = host;
  let m = normalizeModel(current());
  if (!m.cards.some((c) => CARD_KINDS[c.kind].io)) { host.toast(t('PLCLISTE: önce PLCKART ile G/Ç kartı ekleyin'), true); return; }
  const devices = deviceIndex(modelDoc());
  const flt = { station: '', kind: '', q: '', used: false };
  const res = await sized('1100px', (f, resolve, close) => {
    const body = h('div', { style: 'max-height:60vh;overflow:auto' });
    const info = h('div', { class: 'muted' });
    const dl = h('datalist', { id: 'vc-plc-devs' }, ...[...devices.values()].slice(0, 3000).map((d) => h('option', { value: d.full })));
    const render = () => {
      const alloc = allocate(m);
      let rows = assignmentRows(m, { alloc, devices });
      const q = flt.q.trim().toLocaleLowerCase('tr');
      rows = rows.filter((r) => (!flt.station || r.card.station === flt.station) && (!flt.kind || r.kind === flt.kind) && (!flt.used || usedRow(r) || r.spare)
        && (!q || [r.symbol, r.address, r.comment, r.device].some((x) => String(x).toLocaleLowerCase('tr').includes(q))));
      const shown = rows.slice(0, 800);
      const tbl = h('table', { class: 'grid', style: 'width:100%;font-size:12px' },
        h('tr', {}, ...[t('İst.'), t('Kart'), 'K', t('G/Ç'), t('Adres'), t('Sembol'), t('Veri tipi'), t('Açıklama'), t('Cihaz (DT)'), t('Sayfa/Süt.'), t('Yedek')].map((tt) => h('th', {}, tt))));
      for (const r of shown) {
        const at = { card: r.card.uid, ch: r.ch };
        const upd = (patch) => { m = setPoint(m, at, patch); };
        const cell = (v, w, key, extra = {}) => { const i = h('input', { value: v, style: `width:${w}px`, ...extra }); i.onchange = () => { upd({ [key]: i.value.trim() }); if (key === 'symbol') i.style.color = identProblem(i.value.trim()) && i.value.trim() ? 'var(--danger)' : ''; if (key === 'addr') render(); }; return i; };
        const addr = cell(r.auto ? '' : r.address, 92, 'addr', { placeholder: r.autoAddress, title: t('Otomatik: {autoAddress} — elle adres yazılırsa onu kullanır', { autoAddress: r.autoAddress }) });
        const sym = cell(r.symbol, 150, 'symbol');
        if (r.symbol && identProblem(r.symbol)) sym.style.color = 'var(--danger)';
        const io = CARD_KINDS[r.card.kind].io;
        const dt = h('select', {}, h('option', { value: '' }, `(${r.dataTypeSet ? t('varsayılan') : r.dataType})`), ...Object.keys(DATA_TYPES).map((k) => h('option', { value: k, selected: r.dataTypeSet && k === r.dataType }, k)));
        dt.onchange = () => upd({ dataType: dt.value });
        const dir = r.card.kind === 'DIO' ? h('select', {}, h('option', { value: 'I', selected: r.dir === 'I' }, 'DI'), h('option', { value: 'Q', selected: r.dir === 'Q' }, 'DO')) : null;
        if (dir) dir.onchange = () => { upd({ dir: dir.value }); render(); };
        const spare = h('input', { type: 'checkbox', checked: r.spare });
        spare.onchange = () => upd({ spare: spare.checked });
        const dev = cell(r.device, 130, 'device', { list: 'vc-plc-devs' });
        tbl.append(h('tr', { style: r.out ? 'background:rgba(220,80,80,.15)' : '' },
          h('td', {}, r.station?.name || ''), h('td', {}, `R${r.card.rack}.S${r.card.slot}`), h('td', {}, String(r.ch)), h('td', {}, dir || r.kind),
          h('td', {}, addr), h('td', {}, sym), h('td', {}, io ? dt : ''), h('td', {}, cell(r.comment, 200, 'comment')), h('td', {}, dev),
          h('td', { class: 'muted' }, r.pageCol), h('td', {}, spare)));
      }
      body.replaceChildren(tbl);
      const used = rows.filter(usedRow).length;
      info.textContent = tn('{n} kanal{v} · {used} atanmış · {v2} yedek', rows.length, { v: rows.length > shown.length ? tn(' (ilk {n} gösteriliyor — süzgeç kullanın)', shown.length) : '', used, v2: rows.filter((r) => r.spare).length });
    };
    const stSel = h('select', {}, h('option', { value: '' }, t('Tüm istasyonlar')), ...m.stations.map((s) => h('option', { value: s.uid }, s.name)));
    stSel.onchange = () => { flt.station = stSel.value; render(); };
    const kSel = h('select', {}, h('option', { value: '' }, t('Tüm G/Ç')), ...IO_KINDS.map((k) => h('option', { value: k }, k)));
    kSel.onchange = () => { flt.kind = kSel.value; render(); };
    const qIn = h('input', { placeholder: t('ara: sembol, adres, açıklama, DT'), style: 'width:220px' });
    qIn.oninput = () => { flt.q = qIn.value; render(); };
    const usedCb = h('input', { type: 'checkbox' });
    usedCb.onchange = () => { flt.used = usedCb.checked; render(); };
    const fill = h('button', { class: 'btn', type: 'button', title: t('Boş sembollere cihaz + sırayla ad ver (yalnız cihazı olan satırlar)'), onclick: () => {
      for (const r of assignmentRows(m, { devices })) if (!r.out && !r.symbol && r.device) m = setPoint(m, { card: r.card.uid, ch: r.ch }, { symbol: makeSymbol(m.settings.nameTpl, r.device, `${r.kind}${r.ch}`) });
      render();
    } }, t('Eksik sembolleri üret'));
    const imp = h('button', { class: 'btn', type: 'button', onclick: async () => {
      const file = await pickText('.csv,.txt');
      if (!file) return;
      const r = importCsvRows(m, parseCsv(file.text));
      m = r.model; render();
      host.toast(t('CSV: {updated} satır güncellendi{v}', { updated: r.updated, v: r.unknown.length ? tn(', {n} adres bulunamadı ({v}{v2})', r.unknown.length, { v: r.unknown.slice(0, 5).join(', '), v2: r.unknown.length > 5 ? '…' : '' }) : '' })
        + (r.ambiguous.length ? ` · ${tn('{n} satır atlandı: adresi birden çok kanalda, İstasyon / Kart / Kanal sütunu gerekli ({v})', r.ambiguous.length, { v: [...new Set(r.ambiguous)].slice(0, 5).join(', ') })}` : ''), !!r.ambiguous.length || (!!r.unknown.length && !r.updated));
    } }, t('CSV\'den oku'));
    render();
    f.append(h('h2', {}, t('PLC atama listesi (PLCLISTE)')), dl,
      h('div', { class: 'row', style: 'gap:6px;align-items:center;flex-wrap:wrap' }, stSel, kSel, qIn, h('label', { class: 'row', style: 'gap:4px' }, usedCb, t('yalnız atanmış')), fill, imp),
      info, body,
      h('p', { class: 'muted', style: 'font-size:11px' }, t('Adres sütunu boşsa şablonun otomatik adresi kullanılır (gri). Sembol adları IEC 61131-3 tanımlayıcı kuralına uymalı (kırmızı: uymuyor). Değişiklikler "Kaydet" ile tek geri alma adımı olarak yazılır.')),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => { resolve({ m, next: 'plcExport' }); close(); } }, t('Kaydet + dışa aktar')),
        h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('Vazgeç')),
        h('button', { class: 'btn primary', type: 'button', onclick: () => { resolve({ m }); close(); } }, t('Kaydet'))));
  });
  if (!res) return;
  const ch = save(res.m, t('PLC: atama listesi'), 'PLCLISTE');
  host.toast(ch ? t('PLC atama listesi kaydedildi') : t('Atama listesi değişmedi'));
  if (res.next) host.editor.run(res.next);
}
function pickText(accept) {
  return new Promise((res) => {
    const i = Object.assign(document.createElement('input'), { type: 'file', accept });
    i.onchange = async () => { const f = i.files?.[0]; if (!f) return res(null); res({ name: f.name, text: await f.text() }); };
    i.click();
  });
}

// ---------------------------------------------------------------- PLCATA

/**
 * Atama istekleri: seçili semboller (yoksa çizimdeki tüm G/Ç bekleyen cihazlar) → {device, typical, fnUid?, uid}.
 * Seçimdeki cihazın ana işlevi bobin/lamba ise çıkış sinyalleri, buton ise giriş sinyali o işleve bağlanır (fnUid).
 */
export function assignCandidates(doc, sel = null, typicals = DEFAULT_TYPICALS) {
  const data = doc?.vcRefdes || null;
  const out = new Map();
  const take = (x) => {
    if (!x.full || out.has(x.full)) return;
    const tt = matchTypical(x, typicals);
    out.set(x.full, { device: x.full, typical: tt, fnUid: x.fnUid || '', fnKind: x.fnKind || '', uid: x.uid || '' });
  };
  let fns = [], devs = [];
  try { fns = collectFunctions(doc, data); } catch { fns = []; }
  try { devs = collectDevices(doc, data); } catch { devs = []; }
  const inSel = (d, id) => !sel || (sel.doc === d && sel.ids.has(id));
  for (const f of fns) if (f.def?.main && inSel(f.doc, f.id)) take({ full: f.full, block: f.block, name: f.e?.name, letters: '', fnUid: f.uid || '', fnKind: f.kind, uid: f.uid || '' });
  for (const d of devs) if (inSel(d.doc, d.id)) take({ full: d.full, block: d.e?.name, name: d.e?.name, letters: d.letters, uid: d.e?.uid || '' });
  return [...out.values()].filter((c) => sel || c.typical);
}
/** Aday + tipik → autoAssign isteği (fnUid: ana işlevin yönüne uyan sinyallere) */
export function requestOf(c, typical) {
  const want = FN_IO[c.fnKind] || null;
  return { device: c.device, signals: (typical?.signals || []).map((s) => ({ ...s, fnUid: want && s.kind === want ? c.fnUid : '' })) };
}

async function assignDialog() {
  const host = H(), { h } = host;
  const md = modelDoc();
  let m = normalizeModel(current());
  if (!m.cards.some((c) => CARD_KINDS[c.kind].io)) { host.toast(t('PLCATA: önce PLCKART ile G/Ç kartı ekleyin'), true); return; }
  const ed = host.editor;
  const sel = ed?.sel?.size ? { doc: host.doc, ids: new Set(ed.sel) } : null;
  const linked = new Set(m.points.map((p) => p.device).filter(Boolean));
  const cands = assignCandidates(md, sel).filter((c) => sel || !linked.has(c.device));
  if (!cands.length) { host.toast(sel ? t('PLCATA: seçimde DT etiketli cihaz yok (DTATA / KONTAKATA ile etiketleyin)') : t('PLCATA: G/Ç bekleyen atanmamış cihaz yok'), true); return; }
  const list = typicalList();
  const res = await sized('760px', (f, resolve, close) => {
    const picks = new Map();
    const stSel = h('select', {}, h('option', { value: '' }, t('Tüm istasyonlar (sırayla)')), ...m.stations.map((s) => h('option', { value: s.uid }, s.name)));
    const rows = cands.slice(0, 400).map((c) => {
      const sel2 = h('select', {}, h('option', { value: '' }, t('— atama yok —')), ...list.map((tt) => h('option', { value: tt.id, selected: c.typical?.id === tt.id }, `${tt.label} (${Object.entries(countsOf(tt)).filter(([, v]) => v).map(([k, v]) => `${v}${k}`).join('+')})`)));
      picks.set(c, sel2);
      return h('tr', {}, h('td', {}, c.device), h('td', { class: 'muted' }, linked.has(c.device) ? t('zaten bağlı noktası var') : ''), h('td', {}, sel2));
    });
    f.append(h('h2', {}, 'PLCATA — ' + tn('{n} cihaz', cands.length)),
      h('p', { class: 'muted' }, t('Her cihaz için tipik seçin; sinyaller uygun türdeki kartın ilk boş kanalına atanır (aynı sembol varsa atlanır). Sembol deseni: '), m.settings.nameTpl),
      h('div', { class: 'row', style: 'gap:6px;align-items:center' }, t('İstasyon'), stSel),
      h('div', { style: 'max-height:50vh;overflow:auto' }, h('table', { class: 'grid', style: 'width:100%;font-size:12px' }, h('tr', {}, h('th', {}, t('Cihaz')), h('th', {}, ''), h('th', {}, t('Tipik'))), ...rows)),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('Vazgeç')),
        h('button', { class: 'btn primary', type: 'button', onclick: () => {
          const reqs = [];
          for (const [c, s] of picks) { const tt = typicalById(s.value); if (tt) reqs.push(requestOf(c, tt)); }
          resolve({ reqs, station: stSel.value || null }); close();
        } }, t('Ata'))));
  });
  if (!res?.reqs?.length) return;
  const r = autoAssign(m, res.reqs, { station: res.station });
  m = r.model;
  if (r.added.length) save(m, tn('PLC: {n} sinyal atandı', r.added.length), 'PLCATA');
  host.toast(tn('PLCATA: {n} sinyal atandı{v}{v2}', r.added.length, { v: r.existing.length ? tn(', {n} zaten vardı', r.existing.length) : '', v2: r.missing.length ? tn(', {n} sinyale boş kanal bulunamadı ({v} kartı ekleyin)', r.missing.length, { v: [...new Set(r.missing.map((x) => x.signal.kind))].join(', ') }) : '' }), !!r.missing.length);
}
const countsOf = (tt) => { const c = { DI: 0, DO: 0, AI: 0, AO: 0 }; for (const s of tt.signals || []) c[s.kind]++; return c; };

// ---------------------------------------------------------------- PLCADRES

async function addrDialog() {
  const host = H(), { h } = host;
  const m = normalizeModel(current());
  if (!m.cards.length) { host.toast(t('PLCADRES: PLC kartı yok (PLCKART)'), true); return; }
  const before = allocate(m);
  const res = await sized('560px', (f, resolve, close) => {
    const mode = h('select', {}, h('option', { value: 'auto' }, t('Yeniden paketle (sabit başlangıçları sil)')), h('option', { value: 'freeze' }, t('Hesaplanan adresleri sabitle')), h('option', { value: 'keep' }, t('Yalnız elle adresleri sil')));
    const ovr = h('input', { type: 'checkbox' });
    const stSel = h('select', {}, h('option', { value: '' }, t('Tüm istasyonlar')), ...m.stations.filter((s) => !s.parent).map((s) => h('option', { value: s.uid }, s.name)));
    f.append(h('h2', {}, t('Otomatik adresleme (PLCADRES)')),
      h('p', { class: 'muted' }, tn('{n} kart · {n2} çakışma · {v} elle adres', m.cards.length, { n2: before.conflicts.length, v: m.points.filter((p) => p.addr).length })),
      h('div', { class: 'prop-grid' }, h('label', {}, t('Kapsam')), stSel, h('label', {}, t('İşlem')), mode),
      h('label', { class: 'row', style: 'gap:6px' }, ovr, t('Kanal noktalarındaki elle adresleri de sil')),
      h('p', { class: 'muted', style: 'font-size:11px' }, t('Kartlar raf/yuva sırasıyla şablonun başlangıç adreslerinden dizilir; sabitlenmiş kartlar yerinde kalır, yeni kart eklendiğinde mevcut adresler kaymaz.')),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('Vazgeç')),
        h('button', { class: 'btn primary', type: 'button', onclick: () => { resolve({ mode: mode.value, station: stSel.value || null, ovr: ovr.checked || mode.value === 'keep' }); close(); } }, t('Uygula'))));
  });
  if (!res) return;
  const r = assignAddresses(m, { mode: res.mode === 'keep' ? 'none' : res.mode, station: res.station, clearOverrides: res.ovr });
  save(r.model, 'PLC: adresleme', 'PLCADRES');
  host.toast(t('PLCADRES: {changed} değişiklik · {n} çakışma', { changed: r.changed, n: r.alloc.conflicts.length }), !!r.alloc.conflicts.length);
}

// ---------------------------------------------------------------- PLCCIZ

registerTool('plcdraw', (ed) => {
  const m = current();
  const devices = deviceIndex(modelDoc());
  const k = Math.max(1e-6, (1 / (H()?.unitMm?.() || 1)) || 1); // mm → çizim birimi
  const box = isEmptyModel(m) ? null : overviewEntities(m, { k, devices }).bbox;
  return {
    prompt: t('PLCCIZ — Kart genel bakışının sol üst köşesini gösterin (Esc: iptal)'),
    onPoint(p) {
      if (!box) { ed.finishTool(t('PLC modeli boş (PLCKART)')); return; }
      const r = placeOverview(ed.doc, m, [p[0], p[1]], { k, devices });
      H()?.renderLayers?.();
      ed.finishTool(tn('PLC kart genel bakışı yerleştirildi: {n} nesne ({OVERVIEW_LAYER} katmanı)', r.ids.length, { OVERVIEW_LAYER }));
    },
    finish() { ed.finishTool(t('PLC çizimi iptal edildi')); },
    preview(ctx, rr, c) {
      if (!box) return;
      const q = [[c[0] + box[0], c[1] + box[1]], [c[0] + box[2], c[1] + box[1]], [c[0] + box[2], c[1] + box[3]], [c[0] + box[0], c[1] + box[3]]];
      linePath(ctx, rr, [...q, q[0]]);
    },
  };
});
/** Genel bakışı belgeye ekler (tek geri alma adımı) */
export function placeOverview(doc, m, at, o = {}) {
  const { entities } = overviewEntities(m, { ...o, at });
  if (!doc.layers.has(OVERVIEW_LAYER)) doc.addLayer(OVERVIEW_LAYER, '#4fc3f7');
  const ids = entities.length ? doc.addEntities(t('PLC kart genel bakışı'), entities) : [];
  const op = doc.undoStack?.[doc.undoStack.length - 1];
  if (op && ids.length && op.changes?.some((c) => c.id === ids[0])) op.hooks = { ...op.hooks, journal: { cmd: 'PLCCIZ' } };
  return { ids };
}

// ---------------------------------------------------------------- PLCDISA

export const EXPORTS = {
  csv: { label: t('Etiket tablosu CSV (; ayraçlı, Excel)'), ext: 'csv', mime: 'text/csv', make: (m, rows, o) => tagCsv(m, rows, o) },
  xlsx: { label: t('Atama listesi XLSX'), ext: 'xlsx', mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', make: (m, rows, o) => listXlsx(m, rows, o) },
  tc6: { label: t('PLCopen XML — tc6_0201 değişken listesi'), ext: 'xml', mime: 'application/xml', make: (m, rows, o) => plcopenXml(m, rows, { ...o, profile: 'tc6' }) },
  iec10: { label: t('IEC 61131-10 XML (taslak profil)'), ext: 'xml', mime: 'application/xml', make: (m, rows, o) => plcopenXml(m, rows, { ...o, profile: '61131-10' }) },
  scada: { label: t('Genel SCADA etiket CSV (, ayraçlı)'), ext: 'csv', mime: 'text/csv', make: (m, rows, o) => scadaCsv(m, rows, o) },
};
export function listXlsx(m, rows, { all = false } = {}) {
  const list = rows.filter((r) => !r.out && (all || usedRow(r) || r.spare));
  // son sütun "Kimlik" (nokta UID'si / boş kanalda kart/kanal): PLCGERIOKU tabloyu UID ile eşler (src/plc/reconcile.js)
  const sheets = [{ name: tOut('Atama listesi'), rows: [[...LIST_COLUMNS.map(([, l]) => l), ID_COLUMN], ...list.map((r) => [...listCells(m, r), rowId(r)])], autoFilter: true }];
  const alloc = allocate(m);
  sheets.push({ name: tOut('Kartlar'), rows: [[tOut('İstasyon'), tOut('Raf'), tOut('Yuva'), tOut('Tür'), tOut('Kanal'), tOut('Sinyal'), tOut('Adres aralığı'), 'DT', tOut('Katalog')], ...[...m.cards].sort(cardOrder(m)).map((c) => [stationByUid(m, c.station)?.name || '', c.rack, c.slot, c.kind, c.channels, c.sigType, cardRange(c, alloc), c.dt, c.partId])] });
  return writeXlsx(sheets, { title: tOut('PLC atama listesi') });
}

async function exportDialog() {
  const host = H(), { h } = host;
  const m = normalizeModel(current());
  if (isEmptyModel(m)) { host.toast(t('PLCDISA: PLC modeli boş (PLCKART)'), true); return; }
  const res = await sized('520px', (f, resolve, close) => {
    const fmtSel = h('select', {}, ...Object.entries(EXPORTS).map(([k, x]) => h('option', { value: k }, x.label)));
    const all = h('input', { type: 'checkbox' });
    f.append(h('h2', {}, t('PLC dışa aktarma (PLCDISA)')),
      h('div', { class: 'prop-grid' }, h('label', {}, t('Biçim')), fmtSel),
      h('label', { class: 'row', style: 'gap:6px' }, all, t('Boş kanalları da yaz (yalnız CSV / XLSX)')),
      h('p', { class: 'muted', style: 'font-size:11px' }, t('PLCopen XML yalnız sembollü kanalları globalVars olarak yazar. IEC 61131-10 profili taslaktır; hedef aracın şemasıyla doğrulayın. VoltCAD hiçbir PLC aracının programlama arayüzünü çağırmaz.')),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('Vazgeç')),
        h('button', { class: 'btn primary', type: 'button', onclick: () => { resolve({ fmt: fmtSel.value, all: all.checked }); close(); } }, t('Kaydet'))));
  });
  if (!res) return;
  const X = EXPORTS[res.fmt];
  const rows = assignmentRows(m, { devices: deviceIndex(modelDoc()) });
  const data = X.make(m, rows, { all: res.all, project: baseName() });
  const blob = new Blob([data], { type: X.mime });
  await host.saveBlob(`${baseName()}_plc${res.fmt === 'scada' ? '_scada' : res.fmt === 'iec10' ? '_61131-10' : ''}.${X.ext}`, blob, X.mime, [{ name: X.label, extensions: [X.ext] }]);
}

// ---------------------------------------------------------------- IOSAYIM

async function ioDialog() {
  const host = H(), { h } = host;
  const md = modelDoc();
  const counted = countFromDrawing(md);
  const qty = new Map(counted.items.map((x) => [x.id, x.qty]));
  const m = current();
  const res = await sized('760px', (f, resolve, close) => {
    const spare = h('input', { type: 'number', min: '0', max: '500', value: String(DEFAULT_TYPICALS.spare ?? 20), style: 'width:60px' });
    const sizes = {};
    for (const k of IO_KINDS) sizes[k] = h('input', { type: 'number', min: '1', max: '256', value: String(DEFAULT_TYPICALS.cardSizes?.[k] ?? 16), style: 'width:50px' });
    const out = h('div');
    const inputs = new Map();
    const bos = () => sayi(spare.value) == null || IO_KINDS.some((k) => pozitif(sizes[k].value) == null) || [...inputs.values()].some((i) => sayi(i.value) == null);
    const read = () => estimateIO([...inputs].map(([id, i]) => ({ id, qty: +i.value || 0 })), { spare: +spare.value, cardSizes: Object.fromEntries(IO_KINDS.map((k) => [k, +sizes[k].value])) });
    const EKSIK = t('KONTROL EDİLEMEDİ — boş alanlara değer girin (0 yazılabilir)');
    const show = () => {
      if (bos()) { out.replaceChildren(h('p', { style: 'color:var(--unchecked)' }, EKSIK)); return; }
      const est = read();
      const tbl = estimateTable(est);
      const cmp = isEmptyModel(m) ? null : compareWithModel(est, m);
      out.replaceChildren(h('table', { class: 'grid', style: 'width:100%;font-size:12px' }, ...tbl.map((r, i) => h('tr', {}, ...r.map((c) => h(i ? 'td' : 'th', {}, String(c)))))),
        cmp ? h('p', { class: 'muted' }, t('Kurulu modelle: '), IO_KINDS.map((k) => t('{kind} {installed} kurulu / {withSpare} gerekli{short}', { kind: k, installed: cmp[k].installed, withSpare: cmp[k].withSpare, short: cmp[k].short ? ` (−${cmp[k].short})` : '' })).join(' · ')) : '');
    };
    const rows = typicalList().map((tt) => {
      const i = h('input', { type: 'number', min: '0', value: String(qty.get(tt.id) || 0), style: 'width:56px' });
      i.oninput = show; inputs.set(tt.id, i);
      const c = countsOf(tt);
      return h('tr', {}, h('td', {}, tData(tt.label)), h('td', { class: 'muted' }, IO_KINDS.filter((k) => c[k]).map((k) => `${c[k]} ${k}`).join(' + ')), h('td', {}, i));
    });
    spare.oninput = show; for (const k of IO_KINDS) sizes[k].oninput = show;
    show();
    const bitir = (act) => { if (bos()) { host.toast(EKSIK, true); return; } resolve({ act, est: read() }); close(); };
    f.append(h('h2', {}, t('Ön proje G/Ç sayımı (IOSAYIM)')),
      h('p', { class: 'muted' }, t('Çizimden: {n} cihaz tipiğe eşlendi{v}. {note}', { n: counted.devices.length, v: counted.unmatched ? t(', {unmatched} cihaz eşlenmedi', { unmatched: counted.unmatched }) : '', note: tData(DEFAULT_TYPICALS.note) })),
      h('div', { style: 'max-height:32vh;overflow:auto' }, h('table', { class: 'grid', style: 'width:100%;font-size:12px' }, h('tr', {}, h('th', {}, t('Tipik')), h('th', {}, t('G/Ç')), h('th', {}, t('Adet'))), ...rows)),
      h('div', { class: 'row', style: 'gap:6px;align-items:center;flex-wrap:wrap;margin:6px 0' }, t('Yedek %'), spare, t('Kart kanalı:'), ...IO_KINDS.flatMap((k) => [k, sizes[k]])),
      out,
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => bitir('csv') }, t('CSV kaydet')),
        h('button', { class: 'btn', type: 'button', title: t('Hesaplanan kart sayısı kadar kartı yeni bir istasyona ekler'), onclick: () => bitir('cards') }, t('Kartları modele ekle')),
        h('button', { class: 'btn primary', type: 'button', onclick: () => { resolve(null); close(); } }, t('Kapat'))));
  });
  if (!res) return;
  if (res.act === 'csv') {
    await host.saveBlob(`${baseName()}_io_sayim.csv`, new Blob([toCsv(estimateTable(res.est))], { type: 'text/csv' }), 'text/csv', [{ name: t('CSV (Excel)'), extensions: ['csv'] }]);
    return;
  }
  if (res.act === 'cards') {
    const next = cardsFromEstimate(current(), res.est);
    save(next, t('PLC: I/O sayımından kartlar'), 'IOSAYIM');
    host.toast(t('IOSAYIM: {cards} kart eklendi ({v})', { cards: res.est.total.cards, v: IO_KINDS.map((k) => `${res.est.cards[k]}×${k}${res.est.cardSizes[k]}`).join(', ') }));
  }
}
/** Tahmindeki kart sayısı kadar kartı yeni istasyona ekler (işlemci + güç kaynağı ile) */
export function cardsFromEstimate(model, est, name = null) {
  let m = normalizeModel(model || emptyModel());
  m = addStation(m, name ? { name } : {});
  const s = m.stations[m.stations.length - 1].uid;
  m = addCard(m, s, { kind: 'PS', slot: 0 });
  m = addCard(m, s, { kind: 'CPU', slot: 1 });
  for (const k of IO_KINDS) for (let i = 0; i < est.cards[k]; i++) m = addCard(m, s, { kind: k, channels: est.cardSizes[k] });
  return m;
}

// ---------------------------------------------------------------- elektrik hesap raporu

/** Rapor bölümü: istasyon başına kart ve kullanım özeti (model varsa) */
export function reportSection(D, ctx = {}) {
  const m = ctx.model || current();
  if (!m || isEmptyModel(m) || !m.cards.length) return;
  const alloc = allocate(m), cap = capacity(m);
  D.heading(tOut('PLC G/Ç özeti'), 2);
  for (const s of m.stations) {
    const cards = m.cards.filter((c) => c.station === s.uid).sort(cardOrder(m));
    if (!cards.length) continue;
    D.para(tOut('{name}{v} — şablon: {v2}', { name: s.name, v: s.dt ? ` (${s.dt}${s.loc ? ` ${s.loc}` : ''})` : '', v2: templateOf(m, s).name }), 9, { bold: true });
    D.table([{ t: tOut('Raf.Yuva'), w: 16 }, { t: tOut('Tür'), w: 12 }, { t: tOut('Kanal'), w: 12, align: 'right' }, { t: tOut('Sinyal'), w: 16 }, { t: tOut('Adres aralığı'), w: 60 }, { t: 'DT', w: 18 }],
      cards.map((c) => [`R${c.rack}.S${c.slot}`, c.kind, CARD_KINDS[c.kind].io ? String(c.channels) : '', c.sigType, cardRange(c, alloc), c.dt]), { pt: 7.2 });
    const k = cap[s.uid] || {};
    D.para(Object.entries(k).map(([kind, v]) => tOut('{kind}: {used}/{total} kullanılıyor, yedek %{v}', { kind, used: v.used, total: v.total, v: fmt1(v.total ? ((v.total - v.used) / v.total) * 100 : 0) })).join(' · ') || tOut('G/Ç kartı yok'), 8);
  }
  if (alloc.conflicts.length) ctx.issues?.push(tnOut('PLC: {n} adres aralığı çakışması', alloc.conflicts.length));
}
registerReportSection((D, ctx) => reportSection(D, ctx)); // hata yutulmaz: elreport bölümde yazar ve sonuca ekler
