// Etki analizi (ETKI / IMPACT), "şalteri aç" simülasyonu (SALTERIAC / BREAKEROPEN) ve bağlantı denetimi (NETDENETIM).
// Saf mantık: src/netgraph.js · Belge: docs/features/netgraph.md
//   ETKI, IMPACT          pano / devre / güzergâh / yük sembolüne tıklayın ya da ad yazın (TP-1, TP-1/3, ADP/>TP-1, TRAFO):
//                         o elemanın şalteri açılırsa enerjisi kesilecek her şey turuncu vurgulanır, liste + kW + paftalar
//                         [Liste(L)/Bulgular(B)/Temizle(T)] <Liste>
//   SALTERIAC, BREAKEROPEN   seçilen elemanın şalterini açar / kapatır (yalnız kaplama; çizim değişmez). Enerjisiz kalanlar kırmızı.
//                         [Liste(L)/Hepsini kapat(K)]
//   SALTERKAPAT, BREAKERCLOSE   tüm açık şalterleri kapatır (simülasyonu sıfırlar)
//   ETKILISTE, IMPACTLIST     şalter ağacı (durum, bağlı yük, etki, aç/kapat) · ETKIKAPAT, IMPACTCLEAR  vurguyu ve simülasyonu kaldırır
//   NETDENETIM, NETCHECK      bağlantı grafiği bulguları (döngü, enerjisiz yük, sürücü çakışması, sahipsiz sembol…) —
//                         kural motoru "net" paketinin bulgu görünümü (kod, öneri, yok say; MESAJLAR ile ortak; src/rules/views.js)
import { insXY } from '../ocs.js';
import { registerCommand, registerTool, registerAction, registerMenuItem, registerInit, getHost, drawingName, onActiveDoc } from '../ext-api.js';
import {
  buildNetGraph, impact, simulateOpen, breakerOf, breakerList, resolveTarget, nodeOfEntity, nodeLabel, impactCsv,
  loadTotals, energized, issueCounts, SRC,
} from '../netgraph.js';
import { netFindings } from '../rules/views.js';
import { SEVERITY_TR } from '../rules.js';
import { labelKey } from '../electrical.js';
import { t, tn, tOut, numLocale, tc } from '../i18n.js';
import { forView } from '../infline.js'; // XLINE / RAY
// src/ext/rules.js tembel yüklenir (issuesDialog): statik içe aktarma, ESM bağımlılık sırası nedeniyle onu impact.js'ten önce
// çalıştırıp Araçlar menüsü ve kanca kayıt sırasını değiştirirdi (main.js src/ext/*.js'i alfabetik yükler).

const FOLD = { İ: 'I', Ç: 'C', Ş: 'S', Ğ: 'G', Ü: 'U', Ö: 'O' };
const up = (s) => String(s).trim().toLocaleUpperCase('tr-TR').replace(/[İÇŞĞÜÖ]/g, (c) => FOLD[c]);
const nf = (v, d = 2) => (v == null || v === '' || !isFinite(+v) ? '—' : (+v).toLocaleString(numLocale(), { minimumFractionDigits: 0, maximumFractionDigits: d }));
const kw = (v) => `${nf(v, 3)} kW`;

/** Oturum durumu: grafik önbelleği, açık şalterler, etki hedefi (proje / çizim değişmez) */
export const S = { G: null, stale: true, doc: null, papers: null, psig: null, open: new Set(), target: null, rep: null, sim: null };

// ---------------- kayıtlar ----------------
registerCommand(['ETKI', 'ETKİ', 'IMPACT', 'ETKIANALIZI', 'ETKİANALİZİ'], 'impact');
registerCommand(['SALTERIAC', 'ŞALTERİAÇ', 'ŞALTERIAÇ', 'SALTERAC', 'BREAKEROPEN', 'BREAKERTOGGLE'], 'breakeropen');
registerCommand(['SALTERKAPAT', 'ŞALTERKAPAT', 'BREAKERCLOSE'], 'breakerclose');
registerCommand(['ETKILISTE', 'ETKİLİSTE', 'IMPACTLIST', 'SALTERLISTE', 'ŞALTERLİSTE'], 'impactlist');
registerCommand(['ETKIKAPAT', 'ETKİKAPAT', 'IMPACTCLEAR'], 'impactclear');
registerCommand(['NETDENETIM', 'NETDENETİM', 'NETCHECK', 'BAGLANTIDENETIM', 'BAĞLANTIDENETİM'], 'netcheck');

registerAction('impact', (ed) => {
  if (ed.sel.size === 1) {
    const G = graph();
    const key = keyOfId(G, [...ed.sel][0]);
    if (key) { showImpact(key); return; }
  }
  ed.run('impactpick');
});
registerTool('impactpick', (ed) => pickTool(ed, 'impact'));
registerTool('breakeropen', (ed) => pickTool(ed, 'toggle'));
registerAction('breakerclose', (ed) => { const n = S.open.size; S.open.clear(); refresh(); ed.app.message?.(n ? t('{n} açık şalter kapatıldı — simülasyon sıfırlandı', { n }) : t('Açık şalter yok')); });
registerAction('impactclear', (ed) => { S.target = null; S.rep = null; S.open.clear(); refresh(); ed.app.message?.(t('Etki vurgusu ve şalter simülasyonu kaldırıldı')); });
registerAction('impactlist', () => guard(listDialog));
registerAction('netcheck', () => guard(issuesDialog));
registerMenuItem({ label: t('Etki analizi — ETKI / IMPACT'), kbd: 'ETKI', run: () => getHost().editor.run('impact') });
registerMenuItem({ label: t('Şalteri aç simülasyonu — SALTERIAC'), kbd: 'SALTERIAC', run: () => getHost().editor.run('breakeropen') });
registerMenuItem({ label: t('Şalter ağacı / etki listesi — ETKILISTE'), run: () => getHost().editor.run('impactlist') });
registerMenuItem({ label: t('Bağlantı denetimi — NETDENETIM'), run: () => getHost().editor.run('netcheck') });

function guard(fn) {
  const H = getHost();
  Promise.resolve().then(fn).catch((err) => { console.error(err); H.toast(t('Etki analizi: {message}', { message: err.message }), true); });
}

// ---------------- grafik ----------------
/** Abone olunan pafta belgeleri */
const watched = new WeakSet();
/** Pano projesinin içerik imzası (grafik önbelleğini geçersiz kılmak için) */
function projectSig(p) {
  try { return JSON.stringify(p ?? null); } catch { return String(Math.random()); }
}
/** Etkin sayfa: 'Model' ya da pafta adı */
function curSheet(H = getHost()) {
  if (!H.app.inLayout) return 'Model';
  return H.modelDoc.layouts?.[H.app.layoutIndex]?.name || H.modelDoc.layouts?.find((L) => L._doc === H.doc)?.name || 'Model';
}
/** Bağlantı grafiği (çizim veya proje değişince yeniden kurulur; açık şalter ve hedef anahtarları UID'li olduğu için korunur) */
function graph(force = false) {
  const H = getHost();
  const model = H.modelDoc;
  const papers = (model.layouts || []).map((L) => L._doc || null);
  const papersChanged = !S.papers || papers.length !== S.papers.length || papers.some((d, i) => d !== S.papers[i]);
  // pafta belgelerindeki düzenlemeler de grafiği eskitir (yalnız model belgesine abone olunuyordu)
  for (const d of papers) if (d && typeof d.on === 'function' && !watched.has(d)) { watched.add(d); d.on((k) => { if (k === 'change' || k === 'load') S.stale = true; }); }
  // pano düzenleyicisindeki değişiklikler (devre ekle / sil, pano adı / üst pano) çizim olayı üretmez: proje imzası karşılaştırılır
  const project = H.project();
  const psig = projectSig(project);
  if (force || S.stale || !S.G || S.doc !== model || papersChanged || psig !== S.psig) {
    S.G = buildNetGraph(model, project);
    S.doc = model; S.papers = papers; S.stale = false; S.psig = psig;
    for (const k of [...S.open]) if (!S.G.nodes.has(k)) S.open.delete(k);
    if (S.target && !S.G.nodes.has(S.target)) { S.target = null; S.rep = null; }
    recompute();
  }
  return S.G;
}
function recompute() {
  const G = S.G;
  if (!G) return;
  S.rep = S.target && G.nodes.has(S.target) ? impact(G, S.target, { open: [...S.open].filter((k) => k !== breakerOf(G, S.target)) }) : null;
  S.sim = S.open.size ? simulateOpen(G, [...S.open]) : null;
}
function refresh() { recompute(); getHost()?.renderer?.request(); }

/** Çizim nesnesi → grafik düğümü (linye etiket yazısı → devresi) */
function keyOfId(G, id) {
  const H = getHost();
  const k = nodeOfEntity(G, id, curSheet(H));
  if (k) return k;
  const e = H.doc.items.get(id)?.e;
  if (e?.type === 'TEXT') { const k = labelKey(e.text); if (k) return resolveTarget(G, k); }
  return null;
}

// ---------------- komut satırı aracı ----------------
function pickTool(ed, mode) {
  const name = mode === 'impact' ? 'ETKI (IMPACT)' : t('ŞALTERİ AÇ (BREAKEROPEN)');
  const opts = mode === 'impact' ? t('[Liste(L)/Bulgular(B)/Temizle(T)] <Liste>') : t('[Liste(L)/Hepsini kapat(K)] <bitir>');
  let done = 0;
  const act = (key) => {
    const G = graph();
    if (mode === 'impact') { tool.finish(true); showImpact(key); return; }
    const b = breakerOf(G, key);
    if (!b) { ed.app.message?.(t('{node}: şalteri yok (kaynağa bağlı değil)', { node: nodeLabel(G, key) }), true); return; }
    toggle(b);
    done++;
    const s = S.sim;
    ed.app.message?.(t('{node} {state} — açık {n} şalter, enerjisiz: {off}', { node: nodeLabel(G, b), state: S.open.has(b) ? tc('şalter', 'AÇILDI') : tc('şalter', 'kapatıldı'), n: S.open.size, off: s ? t('{n} yük sembolü, {circuits} devre, {kW}', { n: s.deenergized.n, circuits: s.deenergized.circuits.length, kW: kw(s.deenergized.kW) }) : t('yok') }));
  };
  const tool = {
    picking: true,
    prompt: t('{name} — Pano, devre, güzergâh veya yük sembolü seçin ya da ad yazın (TP-1, TP-1/3, ADP/>TP-1, TRAFO) {opts}:', { name, opts }),
    onPoint(p) {
      const G = graph();
      let key = null;
      for (const c of ed.hitCandidates(p[0], p[1], ed.tol(8))) { key = keyOfId(G, c.id); if (key) break; }
      if (!key) { ed.app.message?.(t('Elektrik bağlantı grafiğinde nesne yok — pano / yük sembolü, linye güzergâhı veya etiketine tıklayın'), true); return; }
      act(key);
    },
    onValue(s) {
      const v = up(s);
      if (/^(L|LISTE|LIST)$/.test(v)) { tool.finish(true); guard(listDialog); return true; }
      if (mode === 'impact' && /^(B|BULGULAR|BULGU|ISSUES)$/.test(v)) { tool.finish(true); guard(issuesDialog); return true; }
      if (mode === 'impact' && /^(T|TEMIZLE|CLEAR)$/.test(v)) { tool.finish(true); ed.run('impactclear'); return true; }
      if (mode === 'toggle' && /^(K|KAPAT|HEPSINIKAPAT|CLOSE|CLOSEALL)$/.test(v)) { S.open.clear(); refresh(); ed.app.message?.(t('Tüm şalterler kapatıldı')); return true; }
      const key = resolveTarget(graph(), s);
      if (!key) {
        // ad değilse: OSNAP geçersiz kılma (PER, MID, FROM…) ya da yazılan koordinat — diğer seçim istemleri gibi
        if (ed.inputHook?.(s)) return true;
        const p = ed.parsePoint?.(s);
        if (p) { tool.onPoint(p); return true; }
      }
      if (!key) { ed.app.message?.(t('"{s}" bulunamadı — pano adı (TP-1), devre (TP-1/3), tali besleme (ADP/>TP-1) ya da TRAFO yazın', { s }), true); return true; }
      act(key);
      return true;
    },
    finish(silent = false) {
      ed.finishTool();
      if (silent === true) return;
      if (mode === 'impact') guard(listDialog);
      else if (!done) guard(listDialog);
    },
  };
  return tool;
}

function toggle(b) {
  if (S.open.has(b)) S.open.delete(b); else S.open.add(b);
  refresh();
}

// ---------------- kaplama ----------------
function drawRefs(ctx, r, doc, refs, sheet, { color, width = 3, dash = null, cross = false }, budget) {
  const path = new Path2D(), marks = [];
  for (const ref of refs) {
    if (ref.sheet !== sheet || ref.id == null) continue;
    const it = doc.items.get(ref.id);
    if (!it?.prims) continue;
    if (budget.n-- <= 0) break;
    for (const p of forView(it.prims, r)) {
      const rings = p.t === 'pl' ? [p.pts] : p.t === 'fill' ? p.rings : [];
      for (const g of rings) { if (!g || g.length < 2) continue; const [a, b] = r.toScreen(g[0], g[1]); path.moveTo(a, b); for (let i = 2; i < g.length; i += 2) { const [x, y] = r.toScreen(g[i], g[i + 1]); path.lineTo(x, y); } }
    }
    if (cross && it.e?.type === 'INSERT' && it.e.insertionPoint) marks.push(r.toScreen(...insXY(it.e)));
  }
  ctx.save();
  ctx.strokeStyle = color; ctx.lineWidth = width; ctx.lineJoin = 'round';
  if (dash) ctx.setLineDash(dash);
  ctx.stroke(path);
  ctx.setLineDash([]);
  ctx.lineWidth = 2;
  for (const [x, y] of marks) { ctx.beginPath(); ctx.moveTo(x - 9, y - 9); ctx.lineTo(x + 9, y + 9); ctx.moveTo(x - 9, y + 9); ctx.lineTo(x + 9, y - 9); ctx.stroke(); }
  ctx.restore();
}
function drawOverlay(ctx, r) {
  const H = getHost();
  if (!S.G || (!S.rep && !S.sim)) return;
  // pafta ilk kez açıldıysa (pafta belgesi kimlikleri) grafik yeniden kurulur; çizim düzenlemesinde değil (gecikmeli kurulur)
  if (H.app.inLayout && !(S.papers || []).includes(H.doc)) graph();
  const sheet = curSheet(H), doc = H.doc, budget = { n: 20000 };
  if (S.rep) {
    drawRefs(ctx, r, doc, S.rep.affected.refs, sheet, { color: 'rgba(255,176,32,.9)', width: 3.5 }, budget);
    const tg = S.G.nodes.get(S.target);
    if (tg) drawRefs(ctx, r, doc, tg.refs, sheet, { color: 'rgba(0,200,255,.95)', width: 4 }, budget);
  }
  if (S.sim) {
    drawRefs(ctx, r, doc, S.sim.deenergized.refs, sheet, { color: 'rgba(255,77,79,.95)', width: 2.5, dash: [7, 4], cross: true }, budget);
    // açık şalterin panosu: pano sembolü kırmızı halka
    for (const b of S.open) {
      const n = S.G.nodes.get(b);
      const pn = n && (n.breaker === 'main' ? S.G.nodes.get(`P:${n.pano}`) : n.breaker === 'feeder' || n.breaker === 'circuit' ? S.G.nodes.get(`P:${n.pano}`) : null);
      for (const ref of pn?.refs || []) {
        if (ref.sheet !== sheet || ref.id == null) continue;
        const e = doc.items.get(ref.id)?.e;
        if (!e?.insertionPoint) continue;
        const [x, y] = r.toScreen(...insXY(e));
        ctx.save(); ctx.strokeStyle = '#ff4d4f'; ctx.lineWidth = 2.5; ctx.beginPath(); ctx.arc(x, y, 16, 0, Math.PI * 2); ctx.stroke();
        ctx.fillStyle = '#ff4d4f'; ctx.font = 'bold 11px sans-serif'; ctx.fillText(n.breaker === 'main' ? tc('şalter', 'AÇIK') : t('AÇIK {circuit}', { circuit: n.devre ?? '→' + n.child }), x + 18, y - 10); ctx.restore();
      }
    }
  }
}

// ---------------- seçim / yakınlaşma ----------------
function liveIds(refs) {
  const H = getHost(), sheet = curSheet(H);
  return [...new Set(refs.filter((x) => x.sheet === sheet && x.id != null && H.doc.items.has(x.id)).map((x) => x.id))];
}
function selectRefs(refs, what) {
  const H = getHost(), { editor, renderer } = H;
  const ids = liveIds(refs);
  const other = [...new Set(refs.filter((x) => x.sheet !== curSheet(H)).map((x) => x.sheet))];
  editor.sel.clear();
  for (const id of ids) editor.sel.add(id);
  editor.selectionChanged();
  let b = null;
  for (const id of ids) { const bb = H.doc.items.get(id).bbox; if (bb) b = b ? [Math.min(b[0], bb[0]), Math.min(b[1], bb[1]), Math.max(b[2], bb[2]), Math.max(b[3], bb[3])] : [...bb]; }
  if (b) renderer.zoomBox(b, 0.2);
  renderer.request();
  H.toast(t('{n} nesne seçildi — {what}{other}', { n: ids.length, what, other: other.length ? t(' (ayrıca paftada: {other})', { other: other.join(', ') }) : '' }));
}

/** Diyalog genişliği (paylaşılan #dlg) */
function sized(H, width, build) {
  const dlg = H.$('#dlg');
  const prev = dlg.style.width;
  dlg.style.width = width;
  return H.openDlg(build).finally(() => { dlg.style.width = prev; });
}
const fileBase = () => String(drawingName() || 'cizim').replace(/\.[^.]+$/, '') || 'cizim';
function saveCsv(H, name, text) { H.saveBlob(name, text, 'text/csv', [{ name: 'CSV (Excel)', extensions: ['csv'] }]); }

// ---------------- etki sonucu ----------------
function showImpact(key) {
  const G = graph(true);
  S.target = key;
  recompute();
  getHost().renderer.request();
  guard(() => impactDialog());
}

async function impactDialog() {
  const H = getHost(), { h } = H;
  const G = graph();
  const R = S.rep;
  if (!R) return;
  const A = R.affected, b = R.breaker;
  const label = nodeLabel(G, R.target);
  H.app.message?.(t('ETKI {label}: {n} yük sembolü, {circuits} devre, {kW}{sheets}', { label, n: A.n, circuits: A.circuits.length, kW: kw(A.kW), sheets: A.sheets.length ? t(' — pafta: {sheets}', { sheets: A.sheets.join(', ') }) : '' }));
  return sized(H, 'min(860px, 97vw)', (f, resolve, close) => {
    const end = () => { resolve(null); close(); };
    const td = (v, n = false) => h('td', n ? { class: 'n' } : {}, v);
    const circRows = A.circuits.map((c) => h('tr', { title: t('Devrenin nesnelerini seç'), onclick: () => { end(); selectRefs([...c.refs, ...c.children.flatMap((k) => G.nodes.get(k)?.refs || [])], c.ck); } },
      td(c.ck), td(c.desc || ''), td(String(c.loads || 0), true), td(nf(c.kW, 3), true), td(c.kWDrawing != null && c.kW === c.kWDrawing ? t('çizim ΣGUC') : t('cetvel P')), td(c.missingRow ? t('cetvelde yok') : '')));
    const ph = R.path.map((k) => nodeLabel(G, k)).join(' → ');
    f.append(
      h('h2', {}, t('Etki analizi — {label}', { label })),
      h('p', { class: 'muted', style: 'font-size:12px' }, R.path.connected ? t('Besleme yolu: {ph}', { ph }) : t('Kaynağa bağlı değil: {ph}', { ph })),
      R.alreadyOff ? h('p', { style: 'color:var(--danger);font-size:12px' }, t('Bu eleman şu an zaten enerjisiz (üstte açık şalter var ya da kaynağa bağlı değil) — şalteri açmanın ek etkisi yok. Aşağıdaki toplam, şalterin altındaki tüm yüktür.')) : '',
      h('table', { class: 'count-table' }, h('tbody', {},
        h('tr', {}, td(t('Açılacak şalter')), td(b ? nodeLabel(G, b) : '—')),
        h('tr', {}, td(t('Enerjisi kesilecek bağlı yük')), td(h('b', {}, kw(R.alreadyOff ? R.total.kW : A.kW)))),
        h('tr', {}, td(t('Yük sembolü')), td(tn('{n} adet', R.alreadyOff ? R.total.n : A.n))),
        h('tr', {}, td(t('Devre')), td(String((R.alreadyOff ? R.total : A).circuits.length))),
        h('tr', {}, td(t('Pano')), td((R.alreadyOff ? R.total : A).panels.join(', ') || '—')),
        h('tr', {}, td(t('Pafta')), td((R.alreadyOff ? R.total : A).sheets.join(', ') || '—')))),
      h('div', { class: 'section-title' }, t('Etkilenen devreler')),

      A.circuits.length ? h('div', { style: 'max-height:40vh;overflow:auto' }, h('table', { class: 'count-table' },
        h('thead', {}, h('tr', {}, ...[t('Devre'), t('Açıklama'), t('Sembol'), 'kW', t('Kaynak'), ''].map((x) => h('th', {}, x)))), h('tbody', {}, ...circRows)))
        : h('div', { class: 'muted', style: 'font-size:12px' }, t('Etkilenen devre yok.')),
      h('p', { class: 'note' }, t('kW: bağlı (kurulu) güç; devrenin çizimde sembolü varsa ΣGUC × adet, yoksa pano cetvelindeki P. Eşzamanlılık uygulanmaz. Turuncu: enerjisi kesilecek nesneler, mavi: seçilen eleman. Çizim değişmez.')),
      h('div', { class: 'actions', style: 'flex-wrap:wrap' },
        b && b !== SRC ? h('button', { class: 'btn' + (S.open.has(b) ? ' danger' : ''), type: 'button', title: t('Simülasyonda bu şalteri aç / kapat (yalnız kaplama)'), onclick: () => { toggle(b); end(); H.toast(t('{node} {state} (simülasyon)', { node: nodeLabel(G, b), state: S.open.has(b) ? tc('şalter', 'açıldı') : tc('şalter', 'kapatıldı') })); } }, S.open.has(b) ? t('Şalteri kapat') : t('Şalteri aç')) : '',
        h('button', { class: 'btn', type: 'button', disabled: !liveIds(A.refs).length, onclick: () => { end(); selectRefs(A.refs, t('{label} etkisi', { label })); } }, t('Seç / göster')),
        h('button', { class: 'btn', type: 'button', onclick: () => saveCsv(H, `${fileBase()}_etki.csv`, impactCsv(G, { title: tOut('Etki analizi: {label}', { label }), summary: R.alreadyOff ? R.total : A, path: R.path, open: [...S.open] })) }, t('CSV')),
        h('button', { class: 'btn', type: 'button', onclick: () => { end(); guard(listDialog); } }, t('Şalter listesi')),
        h('span', { style: 'flex:1' }),
        h('button', { class: 'btn', type: 'button', onclick: () => { S.target = null; refresh(); end(); } }, t('Vurguyu kaldır')),
        h('button', { class: 'btn primary', type: 'button', autofocus: true, onclick: end }, t('Kapat'))));
  });
}

// ---------------- şalter ağacı ----------------
async function listDialog() {
  const H = getHost(), { h } = H;
  const G = graph(true);
  const live = energized(G, S.open);
  const items = breakerList(G), totals = loadTotals(G);
  const cnt = issueCounts(G);
  return sized(H, 'min(940px, 97vw)', (f, resolve, close) => {
    const end = () => { resolve(null); close(); };
    const reopen = () => { end(); setTimeout(() => guard(listDialog), 0); };
    const rows = items.map(({ key, depth, node }) => {
      const isOpen = S.open.has(key);
      const on = live.has(key) && !isOpen;
      const L = totals.get(key) || { kW: 0, n: 0 };
      const st = isOpen ? h('span', { style: 'color:var(--danger);font-weight:700' }, tc('şalter', 'AÇIK')) : on ? h('span', { style: 'color:var(--ok)' }, t('kapalı · enerjili')) : h('span', { style: 'color:var(--danger)' }, t('kapalı · enerjisiz'));
      return h('tr', {},
        h('td', { style: `padding-left:${6 + depth * 16}px;white-space:nowrap` }, nodeLabel(G, key), node.missing ? h('span', { class: 'muted' }, t(' (cetvelde yok)')) : '', node.breaker === 'circuit' && G.nodes.get(`C:${node.pano}/${node.devre}`)?.desc ? h('span', { class: 'muted' }, ` ${G.nodes.get(`C:${node.pano}/${node.devre}`).desc}`) : ''),
        h('td', {}, st),
        h('td', { class: 'n' }, nf(L.kW, 3)),
        h('td', { class: 'n' }, String(L.n)),
        h('td', { style: 'white-space:nowrap;width:1%' },
          h('button', { class: 'btn small', type: 'button', onclick: () => { end(); showImpact(key); } }, t('Etki')), ' ',
          h('button', { class: 'btn small' + (isOpen ? ' danger' : ''), type: 'button', onclick: () => { toggle(key); reopen(); } }, isOpen ? tc('şalter', 'Kapat') : tc('şalter', 'Aç'))));
    });
    const sim = S.sim;
    f.append(
      h('h2', {}, t('Şalter ağacı — etki ve "şalteri aç" simülasyonu')),
      h('p', { class: 'muted', style: 'font-size:12px' }, sim
        ? t('Açık şalter: {n} — enerjisiz kalan: {loads} yük sembolü, {circuits} devre, {kW}{sheets}. Çizimde kırmızı kesikli gösterilir; çizim değişmez.', { n: S.open.size, loads: sim.deenergized.n, circuits: sim.deenergized.circuits.length, kW: kw(sim.deenergized.kW), sheets: sim.deenergized.sheets.length ? t(' (pafta: {sheets})', { sheets: sim.deenergized.sheets.join(', ') }) : '' })
        : t('Tüm şalterler kapalı. "Aç" ile bir şalteri simülasyonda açın; enerjisiz kalan yükler çizimde kırmızı gösterilir.')),
      h('div', { style: 'max-height:58vh;overflow:auto' }, h('table', { class: 'count-table' },
        h('thead', {}, h('tr', {}, ...[t('Şalter'), t('Durum'), t('Bağlı yük kW'), t('Sembol'), ''].map((x) => h('th', {}, x)))), h('tbody', {}, ...rows))),
      h('p', { class: 'note' }, t('Bağlı yük: şalterin altındaki devrelerin kurulu gücü (çizim ΣGUC, sembolü olmayan devrede cetvel P); eşzamanlılık uygulanmaz. Enerjisiz: kaynaktan kapalı şalterler üzerinden erişilemeyen elemanlar (pandapower unsupplied_buses yöntemi).')),
      h('div', { class: 'actions', style: 'flex-wrap:wrap' },
        h('button', { class: 'btn', type: 'button', onclick: () => { end(); guard(issuesDialog); } }, t('Bulgular ({errors}, {warnings})', { errors: tn('{n} hata', cnt.error), warnings: tn('{n} uyarı', cnt.warning) })),
        sim ? h('button', { class: 'btn', type: 'button', onclick: () => saveCsv(H, `${fileBase()}_salter_simulasyonu.csv`, impactCsv(G, { title: tOut('Şalteri aç simülasyonu — enerjisiz kalanlar'), summary: sim.deenergized, open: [...S.open] })) }, t('Simülasyon CSV')) : '',
        sim ? h('button', { class: 'btn', type: 'button', disabled: !liveIds(sim.deenergized.refs).length, onclick: () => { end(); selectRefs(sim.deenergized.refs, t('enerjisiz kalanlar')); } }, t('Enerjisizleri seç')) : '',
        S.open.size ? h('button', { class: 'btn', type: 'button', onclick: () => { S.open.clear(); refresh(); reopen(); } }, tc('şalter', 'Tümünü kapat')) : '',
        h('span', { style: 'flex:1' }),
        h('button', { class: 'btn primary', type: 'button', autofocus: true, onclick: end }, t('Kapat'))));
  });
}

// ---------------- bulgular ----------------
// Görünüm, kural motorunun "net" paketiyle aynı bulgulardır (src/rules/views.js netFindings): kod, öneri, kararlı kimlik,
// yok sayma (MESAJLAR ile ortak liste) ve çizim başvuruları paletteki ile aynıdır.
const SEV_COLOR = { error: 'var(--danger)', dimfail: 'var(--dimfail)', warning: 'var(--warn)', info: 'var(--muted)', unchecked: 'var(--unchecked)' };
async function issuesDialog() {
  const H = getHost(), { h } = H;
  const G = graph(true);
  const cnt = issueCounts(G);
  const loads = [...G.nodes.values()].filter((n) => n.kind === 'load' || n.kind === 'circuit').length;
  let RX = null, ign = null;
  try { RX = await import('./rules.js'); } catch { RX = null; }
  try { ign = RX ? RX.ignoreStore(H) : null; } catch { ign = null; }
  const list = netFindings(G, { ignored: ign });
  return sized(H, 'min(900px, 97vw)', (f, resolve, close) => {
    const end = () => { resolve(null); close(); };
    const reopen = () => { end(); setTimeout(() => guard(issuesDialog), 0); };
    const rows = list.map((x) => {
      const refs = x.refs.ents;
      const n = liveIds(refs).length;
      const sheets = [...new Set(refs.map((r) => r.sheet))];
      const off = x.state === 'ignored';
      return h('tr', { title: `${x.code}${x.clause ? ' · ' + x.clause : ''}${x.fix ? t('\nÖneri: {fix}', { fix: x.fix }) : ''}\n${x.id}`, style: off ? 'opacity:max(.55, var(--dim-min))' : '' },
        h('td', { style: `color:${SEV_COLOR[x.severity] || 'inherit'};white-space:nowrap;width:1%` }, SEVERITY_TR[x.severity] || x.severity),
        h('td', { style: 'white-space:normal;font-family:inherit' }, x.message, sheets.length && !(sheets.length === 1 && sheets[0] === curSheet(H)) ? h('span', { class: 'muted' }, ` [${sheets.join(', ')}]`) : '',
          h('div', { class: 'muted', style: 'font-size:11px' }, [x.code, x.fix ? t('Öneri: {fix}', { fix: x.fix }) : '', off ? t('yok sayıldı') : ''].filter(Boolean).join(' · '))),
        h('td', { style: 'white-space:nowrap;width:1%' },
          h('button', { class: 'btn small', type: 'button', disabled: !n, onclick: () => { end(); selectRefs(refs, x.message.slice(0, 60)); } }, n ? t('Seç ({n})', { n }) : t('çizimde yok')), ' ',
          h('button', { class: 'btn small', type: 'button', title: off ? t('Yok saymayı geri al') : t('Bulguyu yok say (MESAJLAR ile ortak liste; .vcad / DXF ile saklanır)'),
            onclick: () => {
              try { if (!RX) throw new Error(t('kural motoru yüklenemedi')); if (off) RX.unignore(x); else RX.ignore(x); if (RX.R.everRun) RX.runCheck({ quiet: true }); } catch (err) { H.toast(t('Yok sayma: {message}', { message: err.message }), true); }
              reopen();
            } }, off ? t('Geri al') : t('Yok say'))));
    });
    f.append(
      h('h2', {}, t('Bağlantı denetimi — {summary}', { summary: G.issues.length ? [tn('{n} hata', cnt.error), tn('{n} uyarı', cnt.warning), tn('{n} bilgi', cnt.info), ...(cnt.unchecked ? [tn('{n} kontrol edilemedi', cnt.unchecked)] : [])].join(', ') : loads ? t('sorun yok') : t('denetlenecek bağlantı yok') })),
      list.length ? h('div', { style: 'max-height:62vh;overflow:auto' }, h('table', { class: 'count-table' }, h('tbody', {}, ...rows)))
        : h('p', { class: 'muted' }, !loads ? t('Çizimde yük sembolü, pano projesinde devre yok: denetim yapılmadı.') : t('Tüm yükler kaynağa bağlı; döngü, sürücü çakışması ve sahipsiz sembol yok.')),
      h('p', { class: 'note' }, t('Grafik: {counts} (bağlantı toleransı {tol} birim). Sürücü önceliği: kaynak > trafo > pano barası > devre; aynı ağda iki farklı devre "sürücü çakışması"dır (KiCad CONNECTION_GRAPH yöntemi). Bulgular kural motorunun "net" paketiyle aynıdır (MESAJLAR / KURALDENETIM).', { counts: [tn('{n} pano', [...G.nodes.values()].filter((n) => n.kind === 'panel').length), tn('{n} devre', [...G.nodes.values()].filter((n) => n.kind === 'circuit').length), tn('{n} yük sembolü', [...G.nodes.values()].filter((n) => n.kind === 'load').length), tn('{n} linye ağı', G.nets.length)].join(', '), tol: nf(G.tol, 6) })),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => { end(); guard(listDialog); } }, t('Şalter ağacı')),
        h('button', { class: 'btn', type: 'button', title: t('Tüm kural bulgularını MESAJLAR paletinde göster'), onclick: () => { end(); H.editor?.run?.('messages'); } }, t('Mesajlar')),
        h('span', { style: 'flex:1' }),
        h('button', { class: 'btn primary', type: 'button', autofocus: true, onclick: end }, t('Kapat'))));
  });
}

// ---------------- başlatma ----------------
let timer = 0;
registerInit((H) => {
  if (!H?.renderer || typeof H.modelDoc?.on !== 'function') return;
  const prev = H.renderer.overlay;
  H.renderer.overlay = (ctx, r) => { prev?.(ctx, r); try { drawOverlay(ctx, r); } catch (err) { console.warn('Etki kaplaması', err); } };
  onActiveDoc((k) => {
    if (k === 'load') { S.open.clear(); S.target = null; S.rep = null; S.sim = null; }
    if (k !== 'change' && k !== 'load') return;
    S.stale = true;
    if (!S.rep && !S.sim) return;
    clearTimeout(timer);
    timer = setTimeout(() => { try { graph(); getHost()?.renderer?.request(); } catch (err) { console.warn('Bağlantı grafiği', err); } }, 300);
  }, H);
});
