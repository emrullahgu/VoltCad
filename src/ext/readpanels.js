// Çizimden pano penceresi: CIZIMDENPANO / READPANELS. Bitmiş çizimdeki (başka programın çizimi de olur) pano cetveli ve tek hat şeması okunur,
// PANO'ya öneri olarak gösterilir; "PANO'ya al" denmeden projeye hiçbir şey yazılmaz. Yapay zekâ yok, ağ yok.
// Mantık: src/readpanel.js · okuma işçide: src/crosscheck/run.js · alan işaretleme ve gösterme: src/ext/crosscheckui.js · Belge: docs/features/cizimden-pano.md
import { registerCommand, registerAction, registerMenuItem, registerTab, registerTool, registerCommitHook, registry, getHost } from '../ext-api.js';
import { startCheck } from '../crosscheck/run.js';
import { AREA_KINDS } from '../crosscheck/read.js';
import { HEAD_KEYS, ROW_KEYS, buildProposal, buildPanels, compareBoard, existingOf, picked, pickCell, pickAll, setCell, confirmCell, confirmColumn, cellText, cellLack, sumCheck, countCells, accepted, emptyStart } from '../readpanel.js';
import { commitTakenPanels } from '../panelmerge.js';
import { fieldLabel } from '../panelfields.js';
import { docStamp, stampValid, onDocLoad } from '../docstamp.js';
import { keepFocus } from '../ui/keepfocus.js';
import { todayIso } from '../i18nout.js';
import { t, tn, fmtNum } from '../i18n.js';
import { show, addArea, _stored, _change, _goSpace, _entsOf, _spacesOf, _locate, _kindName, _areaTool } from './crosscheckui.js';

const KEY = 'readpanels';
const H = () => getHost();
const model = () => H()?.modelDoc || H()?.doc || null;
const msg = (s, err = false) => { const h = H(); if (h?.app?.message) h.app.message(s, err); else h?.toast?.(s, err); };
const locked = () => !!registry.reviewActive?.();

/** Oturum durumu. P: öneri (readpanel.js); ents: okuma anındaki pafta nesneleri; open: açık panolar; touched: kullanıcı düzeltti; seen: ekrandaki karşılaştırmanın PANO verisi */
export const RP = { P: null, unread: [], stamp: null, ents: null, run: null, stale: false, touched: false, skip: new Set(), open: new Set(), kind: 'schedule', name: '', file: '', seen: '', done: null };

const LABEL = {
  no: () => t('No'), desc: () => t('Açıklama'), phase: () => t('Faz'), P: () => t('Güç (kW)'), cos: () => 'cos φ', L: () => t('Boy (m)'), breaker: () => t('Koruma'), rcd: () => t('KAK'), cable: () => t('Kablo'),
  parent: () => t('Üst pano'), volt: () => t('Gerilim'), main: () => t('Ana şalter'), mainRcd: () => t('Ana KAK'), ks: () => t('Eşzamanlılık katsayısı'), feedCable: () => t('Besleme kablosu'), feedL: () => t('Besleme boyu (m)'), feedBreaker: () => t('Besleme koruması'),
};
const KIND = { schedule: () => t('pano cetveli'), diagram: () => t('tek hat şeması'), riser: () => t('kolon şeması') };
const STATE = {
  ok: { text: () => t('kesin'), color: 'inherit' }, ask: { text: () => t('olası: onay bekliyor'), color: 'var(--warn)' }, yes: { text: () => t('olası, onaylandı'), color: 'inherit' },
  edit: { text: () => t('elle düzeltildi'), color: 'inherit' }, none: { text: () => t('okunamadı'), color: 'var(--danger, #d32f2f)' },
};
const list = () => H()?.project?.()?.list || [];
const signature = () => JSON.stringify(list());

function clear() { RP.run?.job.stop(); Object.assign(RP, { P: null, unread: [], stamp: null, ents: null, run: null, stale: false, touched: false, done: null }); RP.open.clear(); }
function onLoad() { clear(); RP.skip.clear(); queueMicrotask(refresh); }
registerCommitHook(({ doc, op }) => {
  const m = RP.stamp?.doc;
  if (!m || RP.stale || (op?.hooks?.quiet && !op.changes?.length && !op.ops) || !(op?.changes?.length || op?.ops)) return; // proje adımı çizimi değiştirmez
  if (doc === m || doc?._model === m || (m.layouts || []).some((l) => l._doc === doc)) { RP.stale = true; queueMicrotask(refresh); }
});

// ---------------- okuma ----------------
/** Çizimi okur; sonuç RP.P. o: startCheck seçenekleri (test) */
export async function read(o = {}) {
  const m = model();
  if (!m) return null;
  if (locked()) { msg(t('İnceleme modunda çizimden pano alınmaz.'), true); return null; }
  RP.run?.job.stop();
  const spaces = _spacesOf(m).filter((s) => !RP.skip.has(s));
  if (!spaces.length) { msg(t('Bakılacak en az bir çizim alanı seçin'), true); return null; }
  onDocLoad(m, onLoad);
  const ents = _entsOf(m), st = docStamp(m), run = { ratio: 0, job: null };
  Object.assign(RP, { stamp: st, stale: false });
  run.job = startCheck(m, { raw: true, areas: _stored().areas, spaces, ...o, onProgress: (p) => { run.ratio = p.stage === 'flatten' ? 0.3 * (p.done / (p.total || 1)) : p.stage === 'read' ? 0.3 + 0.6 * ((p.k - 1) / (p.n || 1)) : 0.9; if (bar && RP.run === run) bar.value = run.ratio; } });
  RP.run = run;
  refresh();
  try {
    const res = await run.job.done;
    if (RP.run !== run) return null;
    RP.run = null;
    if (!res || !stampValid(st, model())) return null;
    const P = buildProposal(res.docs);
    Object.assign(RP, { P, unread: res.unread, ents, touched: false, done: null, file: H()?.app?.fileName || m.name || '' });
    RP.open = new Set(P.boards.slice(0, 1).map((B) => B.id));
    msg(P.boards.length ? tn('{n} pano okundu: değerleri denetleyin, sonra PANO\'ya alın', P.boards.length) : t('Okunabilen pano cetveli ya da tek hat şeması bulunamadı'), !P.boards.length);
    return P;
  } catch (err) {
    if (RP.run === run) RP.run = null;
    msg(t('Çizim okunamadı: {message}', { message: err.message }), true);
    return null;
  } finally { refresh(); }
}
export function stop() { if (!RP.run) return; RP.run.job.stop(); RP.run = null; msg(t('Okuma durduruldu')); refresh(); }
/** Çevresine pencere çizilen alanı kaydeder (çapraz kontrolle ortak) ve yeniden okur */
export function markArea(box, o = {}) { const r = addArea(box, RP.kind, RP.name.trim(), o, read); if (r) RP.name = ''; return r; }

// ---------------- PANO'ya al ----------------
/** Hücrenin çizimdeki yeri (nesnelerinin ortası): nottaki koordinat */
function place(c) {
  let b = null;
  for (const id of c.ids || []) {
    const x = _locate(id, RP.ents), q = x?.id != null ? model().items.get(x.id)?.bbox : null;
    if (q) b = b ? [Math.min(b[0], q[0]), Math.min(b[1], q[1]), Math.max(b[2], q[2]), Math.max(b[3], q[3])] : [...q];
  }
  return b ? [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2].map((v) => +v.toFixed(2)) : null;
}
/** İşaretli panoları tek geri alma adımıyla projeye yazar; dönen: {names, stats} ya da null */
export function take() {
  const h = H(), P = h?.project?.(), m = model();
  if (!RP.P || !stampValid(RP.stamp, m)) { msg(t('Önce çizimi okuyun'), true); return null; }
  if (locked()) { msg(t('İnceleme modunda çizimden pano alınmaz.'), true); return null; }
  if (!P) { msg(t('Pano projesi yok'), true); return null; }
  if (RP.seen !== signature()) { refresh(); msg(t('PANO verisi bu arada değişti: karşılaştırmaya yeniden bakıp tekrar deneyin'), true); return null; }
  const out = buildPanels(RP.P, P.list, { date: todayIso(), file: RP.file, place });
  if (out.error) { msg(out.error, true); return null; }
  const same = out.panels.filter((p) => { const q = P.list.find((x) => x.name === p.name); return q && JSON.stringify(q) === JSON.stringify(p); }).map((p) => p.name), panels = out.panels.filter((p) => !same.includes(p.name));
  if (!panels.length) { msg(t('Alınacak bir fark yok, proje değişmedi')); return null; }
  registry.sideState?.settle?.(h.doc); // bekleyen başka proje değişikliği kendi adımında kalsın
  const blank = emptyStart(P), names = panels.map((p) => p.name);
  const r = commitTakenPanels({
    project: () => H().project(), doc: m, active: h.doc || m, other: { list: panels, ext: {} }, otherNet: null, names: blank && !names.includes(blank) ? [...names, blank] : names,
    save: () => { if (H().setProject) H().setProject(H().project()); else H().saveProject?.(); refresh(); }, label: t('Çizimden pano: {list}', { list: names.join(', ') }), journal: { cmd: 'CIZIMDENPANO' },
  });
  if (r.vetoed) return null; // inceleme (salt okunur) modu: kendi iletisini verir
  const { circuits, numbered, waiting } = out.stats;
  RP.done = [t('Alındı: {list} — geri almak için U.', { list: names.join(', ') }), tn('{n} yeni devre.', circuits), waiting ? tn('{n} olası değer onaylanmadığı için boş bırakıldı.', waiting) : '', numbered ? tn('{n} devreye boş numara verildi: numarası okunamadı ya da çift.', numbered) : '', ...r.notes, t('Boş kalan değerler PANO\'da girilene kadar hesap "kontrol edilemedi" der.')].filter(Boolean).join(' ');
  msg(RP.done, r.notes.length > 0);
  refresh();
  return { names, stats: out.stats };
}

// ---------------- sekme ----------------
let panelEl = null, bar = null, keep = null, kept = null;
function refresh() { if (panelEl && panelEl.isConnected !== false) { try { render(panelEl); } catch (err) { console.warn('Çizimden pano sekmesi', err); } } }
function showTab() { const b = typeof document !== 'undefined' && document.querySelector(`.tab[data-tab="x-${KEY}"]`); if (b) b.click(); else refresh(); }
const ROW = 'gap:4px;align-items:center;flex-wrap:wrap', LINE = 'padding:3px 0;border-bottom:1px solid var(--line, #3334)';

/** PANO'daki değerin yazılışı */
function haveText(k, o) {
  const n = (v) => (v === '' || v == null ? '—' : typeof v === 'number' ? fmtNum(v) : String(v));
  switch (k) {
    case 'breaker': case 'feedBreaker': return +o?.In > 0 ? `${o.devKind === 'MCCB' ? 'MCCB ' : o.curve || ''}${n(o.In)} A` : t('oto');
    case 'main': return +o?.mainIn > 0 ? `${o.mainKind === 'MCCB' ? 'MCCB ' : o.mainCurve || ''}${n(o.mainIn)} A` : t('oto');
    case 'rcd': return o?.rcd ? `${n(o.rcdIdn)} mA ${o.rcdType || ''}`.trim() : t('yok');
    case 'mainRcd': return +o?.mainRcd > 0 ? `${n(o.mainRcd)} mA ${o.mainRcdType || ''}`.trim() : t('yok');
    case 'volt': return `${n(o?.U)}/${n(o?.U1)} V`;
    case 'cable': case 'feedCable': return o?.cable || (o?.S ? `${n(o.S)} mm²` : '—');
    case 'feedL': return n(o?.L);
    default: return n(o?.[k]);
  }
}

function render(el) {
  if (kept !== el) { kept = el; keep = keepFocus(el, 'input,select'); }
  keep(() => draw(el));
}
function draw(el) {
  panelEl = el; bar = null;
  const h0 = H(), m = model();
  if (!h0 || !m) return;
  const { h } = h0, btn = (label, title, onclick, o = {}) => h('button', { class: 'btn small', type: 'button', title, onclick, ...o }, label), again = () => render(el);
  onDocLoad(m, onLoad);
  if (RP.stamp && !stampValid(RP.stamp, m)) clear();
  const busy = !!RP.run, ro = locked(), { areas } = _stored(), top = el.scrollTop, areaOpen = !!el.querySelector?.('.rp-area')?.open;
  el.textContent = '';
  el.append(h('p', { class: 'note rp-notice', style: 'margin:0 0 6px;font-weight:600' }, t('Çizimden pano (Deneme): okunan her değeri çizimle karşılaştırın')));
  if (ro) { el.append(h('p', { class: 'bad' }, t('İnceleme modunda çizimden pano alınmaz.'))); return; }
  const spaces = _spacesOf(m);
  if (spaces.length > 1) el.append(h('div', { style: 'max-height:9em;overflow:auto;margin:4px 0' }, ...spaces.map((s) => h('label', { class: 'chk' }, h('input', { type: 'checkbox', checked: !RP.skip.has(s), disabled: busy, onchange: (e) => { if (e.target.checked) RP.skip.delete(s); else RP.skip.add(s); } }), s || t('Model alanı')))));
  el.append(h('div', { class: 'row', style: `margin-bottom:6px;${ROW}` },
    busy ? btn(t('Durdur'), t('Okumayı durdurur'), stop) : btn(!RP.P ? t('Çizimi oku') : RP.touched ? t('Yeniden oku (düzeltmeler silinir)') : t('Yeniden oku'), 'CIZIMDENPANO', () => { read(); }, { class: `btn small${RP.P ? '' : ' primary'}` })));
  if (busy) { bar = h('progress', { max: 1, value: RP.run.ratio, style: 'width:100%' }); el.append(h('div', {}, t('Çizim okunuyor…')), bar); }

  // alanı elle gösterme (çapraz kontrol penceresiyle ortak kayıt)
  const goArea = (a) => { if (!_goSpace(a.space)) { msg(t('{space} paftası artık yok', { space: a.space }), true); return; } h0.renderer.zoomBox(a.box, 0.2); h0.renderer.request?.(); };
  const drop = (id) => { if (_change(t('Çapraz kontrol: alan kaldırıldı'), (o) => { o.areas = o.areas.filter((a) => a.id !== id); })) read(); };
  el.append(h('details', { class: 'rp-area', open: areaOpen }, h('summary', { style: 'cursor:pointer' }, `${t('Alanı elle göster')}${areas.length ? ` (${areas.length})` : ''}`),
    h('p', { class: 'muted', style: 'margin:4px 0' }, t('Bir cetvel ya da şema bulunamadıysa veya yanlış okunduysa çevresine pencere çizin ve ne olduğunu seçin. Alanın içi yalnız böyle okunur.'), ' ', t('Alanlar Çapraz kontrol penceresiyle ortaktır; çizim yeniden okunur.')),
    h('div', { class: 'row', style: ROW }, h('select', { class: 'rp-kind', title: t('Alanda ne var'), onchange: (e) => { RP.kind = e.target.value; } }, ...AREA_KINDS.map((k) => h('option', { value: k, selected: k === RP.kind }, _kindName(k)))),
      h('input', { type: 'text', class: 'rp-name', placeholder: t('Pano adı (isteğe bağlı)'), value: RP.name, oninput: (e) => { RP.name = e.target.value; } }),
      btn(t('Pencere çiz…'), t('Çizimde iki köşe seçin'), () => h0.editor.run('readpanelsarea'), { disabled: busy })),
    ...areas.map((a) => h('div', { class: 'row', style: ROW }, h('span', { style: 'flex:1' }, [_kindName(a.kind), a.name, a.space || t('Model alanı')].filter(Boolean).join(' · ')),
      btn(t('Git'), t('Alana yakınlaşır'), () => goArea(a)), btn(t('Kaldır'), t('Alan kendiliğinden okumaya döner'), () => drop(a.id), { disabled: busy })))));

  const { P } = RP;
  if (!P) {
    if (!busy) el.append(h('p', { class: 'muted' }, t('Çizimdeki pano cetveli ve tek hat şeması okunur, değerler burada denetlenir. "PANO\'ya al" demeden proje değişmez; hiçbir şey dışarı gönderilmez.')));
    el.scrollTop = top;
    return;
  }
  const L = list();
  RP.seen = signature();
  if (RP.stale) el.append(h('p', { class: 'bad rp-stale', style: 'font-weight:600' }, t('Çizim okunduktan sonra değişti: değerler eski olabilir, yeniden okuyun')));
  if (RP.done) el.append(h('p', { class: 'result rp-done' }, RP.done));
  if (!P.boards.length) el.append(h('p', { class: 'bad' }, t('Okunabilen pano cetveli ya da tek hat şeması bulunamadı')));
  for (const u of RP.unread) el.append(h('div', { class: 'row rp-unread', style: `${LINE};${ROW}` }, h('span', { style: 'flex:1;color:var(--warn)' }, t('{kind} bulundu ama okunamadı{name}', { kind: KIND[u.kind]?.() || t('Belge'), name: u.name?.v || (typeof u.name === 'string' && u.name) ? `: ${u.name.v || u.name}` : '' })),
    u.box ? btn(t('Çizimde göster'), t('Nesneleri seçer ve yakınlaşır'), () => show([], u.box, u.space || '', RP)) : null));

  const touch = (fn) => { fn(); RP.touched = true; RP.done = null; again(); };
  /** Tek hücre: düzeltilebilir değer, bulunan yazı, güven, yer; mevcut panoda hangi değerin kalacağı */
  const cellBox = (B, id, k, c, st, have, w) => {
    const S = STATE[c.state], lack = accepted(c) ? cellLack(k, c) : [], found = c.read ?? c.text, sure = `${LABEL[k]?.() || t('Pano adı')}: ${S.text()}`;
    const inp = h('input', { type: 'text', class: 'rp-val', 'data-cell': `${B.id}/${id}`, value: cellText(k, c), style: `width:${w}px;border-color:${S.color === 'inherit' ? '' : S.color}`, title: `${sure}${found ? `\n${t('Çizimdeki yazı')}: ${found}` : ''}`, onchange: (e) => {
      if (setCell(c, k, e.target.value)) touch(() => {}); else { msg(t('"{text}" anlaşılmadı, değer değişmedi ({field})', { text: e.target.value, field: LABEL[k]?.() || t('Pano adı') }), true); again(); }
    } });
    const pick = picked(B, id, st);
    return h('div', { class: `rp-cell rp-${c.state}` },
      h('div', { class: 'row', style: 'gap:2px;align-items:center;flex-wrap:nowrap' }, inp,
        c.state === 'ask' ? btn('✓', t('Bu değeri onayla'), () => touch(() => confirmCell(c)), { class: 'btn small rp-ok' }) : c.state === 'yes' ? btn('↺', t('Onayı geri al'), () => touch(() => confirmCell(c, false))) : null,
        c.ids.length ? btn('⌖', t('Çizimde göster'), () => show(c.ids, null, c.space, RP), { class: 'btn small rp-show' }) : null),
      h('div', { class: 'rp-found', style: `font-size:85%;color:${S.color};max-width:${w + 50}px;overflow-wrap:anywhere` }, [found && found !== cellText(k, c) ? `"${found}"` : '', c.state === 'ok' ? '' : S.text()].filter(Boolean).join(' · ')),
      c.alt ? h('div', { class: 'rp-alt', style: 'font-size:85%;color:var(--warn)' }, t('{doc}: "{text}"', { doc: KIND[c.alt.from]?.() || '', text: c.alt.text })) : null,
      lack.length ? h('div', { class: 'muted', style: 'font-size:85%' }, t('çizimde yok: {list}', { list: lack.map((f) => fieldLabel(f)).join(', ') })) : null,
      pick ? h('select', { class: `rp-pick rp-${st}`, title: t('Hangi değer kalsın'), style: `max-width:${w + 50}px`, onchange: (e) => { pickCell(B, id, e.target.value); RP.touched = true; } },
        h('option', { value: 'have', selected: pick === 'have' }, `${t('PANO')}: ${haveText(k, have)}`), h('option', { value: 'read', selected: pick === 'read' }, `${t('Çizim')}: ${cellText(k, c)}`)) : null);
  };
  const W = { no: 34, desc: 150, phase: 34, P: 48, cos: 42, L: 42, breaker: 62, rcd: 70, cable: 110 }, STAT = { new: () => t('Yeni'), same: () => t('Aynı'), diff: () => t('Farklı') };
  const board = (B) => {
    const C = compareBoard(B, L), n = countCells(B), sum = sumCheck(B), open = RP.open.has(B.id), D = B.docs[0], name = cellText('name', B.name);
    const box = h('div', { class: 'rp-board', 'data-board': B.id, style: 'border:1px solid var(--line, #3334);padding:4px;margin:6px 0' },
      h('div', { class: 'row', style: ROW },
        h('input', { type: 'checkbox', class: 'rp-take', checked: B.take, title: t('PANO\'ya alınsın'), onchange: (e) => touch(() => { B.take = e.target.checked; }) }),
        h('b', { style: 'flex:1' }, name || t('Adı okunamadı')),
        btn(open ? t('Kapat') : t('Değerler'), t('Okunan değerleri gösterir'), () => { if (open) RP.open.delete(B.id); else RP.open.add(B.id); again(); }, { class: 'btn small rp-open' }),
        D.box ? btn(t('Çizimde göster'), t('Cetvele ya da şemaya yakınlaşır'), () => show([], D.box, D.space, RP)) : null),
      h('div', { class: 'muted' }, [[...new Set(B.docs.map((d) => KIND[d.kind]?.()))].join(' + '), tn('{n} satır', B.rows.length), C ? t('PANO\'da var: karşılaştırılır') : t('PANO\'ya yeni pano')].join(' · ')),
      h('div', { class: 'rp-count' }, `${tn('{n} değer alınacak', n.ok)} · `, h('span', { style: n.ask ? 'color:var(--warn)' : '' }, tn('{n} değer onay bekliyor', n.ask)), ` · ${tn('{n} değer okunamadı', n.none)}`),
      B.twin ? h('div', { class: 'bad rp-twin' }, t('Aynı adlı, içeriği farklı başka bir belge var: hangisinin alınacağını siz seçin')) : null,
      sum && !sum.ok ? h('div', { class: 'rp-sum', style: 'color:var(--warn)' }, t('Satırların toplam gücü {sum} kW, çizimde yazan {said} kW: satır eksik ya da yanlış okunmuş olabilir (motorda verim farkı da olabilir)', { sum: fmtNum(sum.sum), said: fmtNum(sum.said) })) : null,
      B.badRows ? h('div', { class: 'rp-badrows', style: 'color:var(--warn)' }, tn('{n} satır anlaşılamadı ve listede yok: çizimden bakıp PANO\'da ekleyin', B.badRows)) : null);
    if (!open) return box;
    const line = (k, c, st, have) => h('label', { style: 'display:flex;flex-direction:column' }, h('span', { class: 'muted' }, k === 'name' ? t('Pano adı') : LABEL[k]()), cellBox(B, k, k, c, st, have, k === 'feedCable' ? 130 : 90));
    box.append(h('div', { class: 'row rp-head', style: 'gap:8px;flex-wrap:wrap;align-items:flex-start;margin:4px 0' }, line('name', B.name),
      ...HEAD_KEYS.map((k) => line(k, B.head[k], C?.head[k], k.startsWith('feed') ? C?.panel.feeder : C?.panel))));
    if (C) box.append(h('div', { class: 'row', style: ROW }, btn(t('Farklarda çizimi seç'), t('Farklı bütün değerlerde çizimdeki alınır'), () => touch(() => pickAll(B, L, 'read'))), btn(t('Farklarda PANO\'yu seç'), t('Farklı bütün değerlerde PANO\'daki kalır'), () => touch(() => pickAll(B, L, 'have')))),
      ...(C.only.length ? [h('div', { class: 'muted rp-only' }, t('Yalnız PANO\'da olan devreler (değişmez): {list}', { list: C.only.join(', ') }))] : []));
    const head = (k) => { const w = B.rows.filter((r) => r.cells[k].state === 'ask').length; return h('th', {}, LABEL[k](), w ? btn(`✓ ${w}`, t('Bu sütundaki olası değerlerin hepsini onayla'), () => touch(() => confirmColumn(B, k)), { class: 'btn small rp-col', 'data-col': k }) : null); };
    box.append(h('div', { style: 'overflow:auto;max-height:60vh' }, h('table', { class: 'count-table rp-table' }, h('thead', {}, h('tr', {}, C ? h('th', {}) : null, ...ROW_KEYS.map(head))),
      h('tbody', {}, ...B.rows.map((r) => {
        const q = C?.rows[r.id], kid = r.feedTo && P.boards.find((x) => x.id === r.feedTo);
        return h('tr', { class: `rp-row${q ? ` rp-${q.status}` : ''}` }, C ? h('td', { style: q.status === 'diff' ? 'color:var(--warn)' : '' }, STAT[q.status]()) : null,
          ...ROW_KEYS.map((k) => h('td', { style: 'vertical-align:top' }, cellBox(B, `${r.id}/${k}`, k, r.cells[k], q?.cells[k], q?.c, W[k]),
            k === 'desc' && (kid || r.feed) ? h('div', { class: 'muted rp-feed', style: 'font-size:85%' }, kid ? t('{name} panosunun beslemesi', { name: cellText('name', kid.name) || '?' }) : t('tali pano çıkışı')) : null)));
      })))));
    return box;
  };
  el.append(...P.boards.map(board));
  if (P.boards.length) {
    const n = P.boards.filter((B) => B.take).length, old = P.boards.filter((B) => B.take && existingOf(B, L)).length;
    el.append(h('div', { class: 'row', style: `margin-top:6px;${ROW}` }, btn(t('PANO\'ya al'), t('İşaretli panoları tek geri alma adımıyla projeye yazar'), () => take(), { class: 'btn primary rp-take-all', disabled: busy || !n }),
      h('span', { class: 'muted' }, `${tn('{n} pano işaretli', n)}${old ? ` · ${tn('{n} tanesi PANO\'da var', old)}` : ''}`), btn(t('PANO penceresi'), 'PANO', () => h0.editor.run('panel'))),
    h('p', { class: 'muted' }, t('Onaylanmayan ve okunamayan değerler boş alınır; hesap bunlar için varsayılan kullanmaz, "kontrol edilemedi" der. Döşeme şekli, ortam sıcaklığı, gruplama, kesme kapasitesi ve kaynak çizimde okunmaz: PANO\'da siz girersiniz.')));
  }
  el.scrollTop = top;
}
registerTab({ key: KEY, label: t('Çizimden pano (Deneme)'), render: (el) => { try { render(el); } catch (err) { console.warn('Çizimden pano sekmesi', err); el.textContent = t('Çizimden pano sekmesi çizilemedi: {message}', { message: err.message }); } } });

registerCommand(['CIZIMDENPANO', 'ÇİZİMDENPANO', 'READPANELS'], 'readpanels');
registerAction('readpanels', () => showTab());
registerTool('readpanelsarea', (ed) => _areaTool(ed, RP.kind, (box) => markArea(box)));
registerMenuItem({ label: t('Çizimden pano: cetveli ya da tek hattı PANO\'ya oku (deneme)…'), kbd: 'CIZIMDENPANO', run: () => getHost()?.editor.run('readpanels') });

export { render as _render };
