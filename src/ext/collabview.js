// Ortak çalışma varlık görünümü (collab-presence, Dalga 4C): uzak eşlerin imleci, seçimi, etkin komutu; görünüm takibi;
// yumuşak kilit uyarısı. Saf mantık src/collab/presence.js'te. Ayrıntı: docs/features/collab-presence.md
//
// Oturumu bu modül AÇMAZ: oturum arayüzü (collab-session-ui, 4D) eşitleme sağlayıcısını kurduktan sonra
//   import { attachPresence } from './collabview.js';  const pv = attachPresence(provider);  …  pv.detach();
// çağırır. Oturum yokken modül hiçbir şey yayınlamaz ve çizmez.
//
// KVKK (md. 4; plan §6 K-C9): görünen ad varsayılan olarak boştur, eşler takma adla ("Katılımcı 1A2B") görünür. Ad
// yalnız kullanıcı GORUNENAD ile girerse gönderilir; yalnız bu modülün belleğinde durur, hiçbir yere kaydedilmez,
// oturum bitince (detach) silinir. İşlem günlüğü yine yalnız oturum takma adlarını (peer-1…) yazar.
import { registerCommand, registerAction, getHost } from '../ext-api.js';
import { t, tn } from '../i18n.js';
import { connectPresence, summarizeSelection, pseudonymCode, peerColor, LOCK_MAX } from '../collab/presence.js';

/** Etkin oturumun varlık görünümü (tek oturum) */
let active = null;
const hooked = new WeakSet();

/** Eşin ekranda görünen etiketi: görünen ad ya da takma ad */
export function peerLabel(peer, state) {
  return state?.name || t('Katılımcı {code}', { code: pseudonymCode(peer) });
}

/** Geçerli alan: '' model alanı, yoksa açık paftanın adı */
export function currentSpace(H) {
  const L = H?.renderer?.layout;
  return L ? String(L.name ?? '') : '';
}

/** Görünümü dünya birimine çevirir: [cx, cy, yarım genişlik, yarım yükseklik] */
export function viewOf(r) {
  const v = r?.view;
  if (!v || !(v.s > 0) || !(r.W > 0) || !(r.H > 0)) return null;
  return [v.cx, v.cy, r.W / 2 / v.s, r.H / 2 / v.s];
}

/** Uzak görünüm → yakınlaştırma kutusu */
export function viewBox(view) {
  if (!Array.isArray(view) || view.length !== 4) return null;
  const [cx, cy, hw, hh] = view;
  return [cx - hw, cy - hh, cx + hw, cy + hh];
}

/** Editör seçimi → [{uid, bbox}] (UID'siz nesne atlanır; seçim kimlikleri oturuma özeldir, ağdan UID gider) */
export function selectionEntries(ed) {
  const out = [];
  if (!ed?.sel?.size) return out;
  for (const id of ed.sel) {
    const it = ed.doc?.items?.get(id);
    const uid = it?.e?.uid;
    if (uid) out.push({ uid, bbox: it.bbox && isFinite(it.bbox[0]) ? it.bbox : null });
  }
  return out;
}

/** Yerel varlık durumu (imleç dışında): seçim, komut, alan, görünüm */
export function localSnapshot(H) {
  const ed = H?.editor;
  const entries = selectionEntries(ed);
  return {
    space: currentSpace(H),
    sel: summarizeSelection(entries),
    cmd: ed?.tool?.name && ed.tool.name !== 'lispask' ? String(ed.tool.name) : null,
    view: viewOf(H?.renderer),
  };
}

/** Yumuşak kilit adayları: etkin komut + seçim (ya da tutamaç sürükleme). LOCK_MAX aşılırsa boş. */
export function lockCandidates(H) {
  const ed = H?.editor;
  if (!ed) return [];
  if (ed.drag?.kind === 'grip' && ed.drag.grip?.id != null) {
    const uid = ed.doc?.items?.get(ed.drag.grip.id)?.e?.uid;
    return uid ? [uid] : [];
  }
  if (!ed.tool || ed.tool.name === 'lispask' || !ed.sel?.size || ed.sel.size > LOCK_MAX) return [];
  return selectionEntries(ed).map((e) => e.uid);
}

/** UID → öğe dizini (belge değişince yeniden kurulur; yalnız uzak seçim/kilit çizilirken) */
function uidIndex(state, doc) {
  if (state.index && state.indexDoc === doc && state.indexRev === state.rev) return state.index;
  const m = new Map();
  for (const [id, it] of doc?.items || []) if (it?.e?.uid) m.set(it.e.uid, it);
  state.index = m; state.indexDoc = doc; state.indexRev = state.rev;
  return m;
}

function strokeBox(ctx, r, b, pad = 3) {
  const [a, c] = r.toScreen(b[0], b[3]), [d, e] = r.toScreen(b[2], b[1]);
  ctx.strokeRect(Math.round(a) - pad + 0.5, Math.round(c) - pad + 0.5, d - a + 2 * pad, e - c + 2 * pad);
}

function label(ctx, x, y, text, color) {
  ctx.font = '11px system-ui, sans-serif';
  const w = ctx.measureText(text).width + 8;
  ctx.fillStyle = color; ctx.fillRect(x, y, w, 16);
  ctx.fillStyle = '#fff'; ctx.fillText(text, x + 4, y + 12);
}

/**
 * Kaplama: aynı alandaki eşlerin imleci (+ ad, komut), seçimi (UID kutuları ya da özet kutu) ve başkasının kilitlediği
 * nesneler (kesikli). Dönüş: çizilen eş sayısı (sınama için).
 */
export function drawPresence(ctx, r, pv, H) {
  if (!pv || pv.presence.closed) return 0;
  const space = currentSpace(H);
  const doc = H?.doc;
  const peers = pv.presence.peers();
  const W = r.W, Hh = r.H;
  let drawn = 0;
  ctx.save();
  // başkalarının kilitlediği nesneler
  const locks = pv.presence.lockTable();
  if (locks.size && doc) {
    const idx = uidIndex(pv, doc);
    ctx.setLineDash([4, 3]); ctx.lineWidth = 2;
    for (const [uid, l] of locks) {
      if (l.peer === pv.presence.peerId) continue;
      const it = idx.get(uid);
      if (!it?.bbox || !isFinite(it.bbox[0])) continue;
      ctx.strokeStyle = peerColor(l.peer);
      strokeBox(ctx, r, it.bbox, 5);
    }
    ctx.setLineDash([]);
  }
  for (const { peer, state, color } of peers) {
    if ((state.space || '') !== space) continue;
    drawn++;
    ctx.strokeStyle = color; ctx.lineWidth = 1.5;
    if (state.sel?.uids && doc) {
      const idx = uidIndex(pv, doc);
      for (const uid of state.sel.uids) { const it = idx.get(uid); if (it?.bbox && isFinite(it.bbox[0])) strokeBox(ctx, r, it.bbox); }
    } else if (state.sel?.bbox) {
      ctx.setLineDash([8, 4]); strokeBox(ctx, r, state.sel.bbox, 0); ctx.setLineDash([]);
      const [sx, sy] = r.toScreen(state.sel.bbox[0], state.sel.bbox[3]);
      label(ctx, sx, sy - 18, tn('{n} nesne seçili', state.sel.n), color);
    }
    if (state.cursor) {
      const [x, y] = r.toScreen(state.cursor[0], state.cursor[1]);
      if (x < -40 || y < -40 || x > W + 40 || y > Hh + 40) continue;
      ctx.fillStyle = color; ctx.beginPath();
      ctx.moveTo(x, y); ctx.lineTo(x + 3, y + 14); ctx.lineTo(x + 6.5, y + 9.5); ctx.lineTo(x + 12, y + 9); ctx.closePath(); ctx.fill();
      ctx.strokeStyle = '#000'; ctx.lineWidth = 0.75; ctx.stroke();
      const text = peerLabel(peer, state) + (state.cmd ? ' · ' + state.cmd.toUpperCase() : '');
      label(ctx, x + 12, y + 12, text, color);
    }
  }
  ctx.restore();
  return drawn;
}

/** Eş çubuğu (tuval sağ üstü): renkli rozetler; tıklama → izle / bırak */
function renderBar(pv) {
  if (typeof document === 'undefined') return;
  const wrap = document.getElementById('canvasWrap');
  if (!wrap) return;
  let bar = pv.bar;
  if (!bar) {
    bar = pv.bar = document.createElement('div');
    bar.className = 'vc-presence';
    bar.setAttribute('role', 'toolbar');
    bar.style.cssText = 'position:absolute;top:6px;right:8px;z-index:27;display:flex;gap:4px;flex-wrap:wrap;justify-content:flex-end;max-width:60%;pointer-events:auto;font:12px system-ui,sans-serif';
    wrap.append(bar);
  }
  bar.setAttribute('aria-label', t('Ortak çalışma katılımcıları'));
  bar.textContent = '';
  const me = document.createElement('span');
  me.textContent = t('Siz: {name}', { name: peerLabel(pv.presence.peerId, pv.presence.getLocal()) });
  me.style.cssText = `padding:2px 6px;border-radius:9px;border:2px solid ${peerColor(pv.presence.peerId)};background:var(--bg2,#222);color:inherit`;
  me.title = t('Görünen adı değiştir (yalnız bu oturum, kaydedilmez): GORUNENAD');
  bar.append(me);
  for (const { peer, state, color } of pv.presence.peers()) {
    const b = document.createElement('button');
    const following = pv.following === peer;
    b.type = 'button';
    b.textContent = peerLabel(peer, state) + (following ? ' ◉' : '');
    b.style.cssText = `padding:2px 8px;border-radius:9px;border:0;background:${color};color:#fff;cursor:pointer;font:inherit${following ? ';outline:2px solid #fff' : ''}`;
    const where = state.space ? t('pafta: {name}', { name: state.space }) : t('model alanı');
    b.title = [state.cmd ? t('Komut: {cmd}', { cmd: state.cmd.toUpperCase() }) : t('Komut yok'), where, following ? t('Tıklayın: izlemeyi bırak') : t('Tıklayın: görünümünü izle')].join(' — ');
    b.setAttribute('aria-pressed', following ? 'true' : 'false');
    b.addEventListener('click', () => (following ? pv.unfollow() : pv.follow(peer)));
    bar.append(b);
  }
}

function msg(H, text, err = false) { if (H?.app?.message) H.app.message(text, err); else H?.toast?.(text); }

/** Uygulama kancaları bir kez kurulur ve etkin oturuma yönlendirilir (zincir korunur) */
function installHooks(H) {
  if (!H?.app || hooked.has(H.app)) return;
  hooked.add(H.app);
  const app = H.app;
  const prevCur = app.onCursor;
  app.onCursor = (c, snap) => { prevCur?.(c, snap); active?.onCursor(c); };
  const prevSel = app.onSelection;
  app.onSelection = (...a) => { prevSel?.(...a); active?.onState(); };
  const prevTool = app.onTool;
  app.onTool = (...a) => { prevTool?.(...a); active?.onTool(a[0]); };
  if (H.renderer) {
    const prevOv = H.renderer.overlay;
    H.renderer.overlay = (ctx, r) => { prevOv?.(ctx, r); if (active) { try { active.onRender(ctx, r); } catch (err) { console.warn('Varlık kaplaması', err); } } };
  }
  H.modelDoc?.on?.(() => { if (active) active.rev++; });
}

/**
 * Varlık bilgisini eşitleme sağlayıcısına bağlar ve görünümü etkinleştirir.
 *   provider  createSyncProvider çıktısı
 *   opts      {host, hz, timeout, now, timers} (connectPresence'e geçer)
 * Dönüş: {presence, follow(peer), unfollow(), setName(name), refresh(), detach()}. Önceki oturum varsa kapatılır.
 */
export function attachPresence(provider, opts = {}) {
  const H = opts.host || getHost();
  active?.detach();
  installHooks(H);
  const presence = connectPresence(provider, opts);
  const pv = {
    presence, following: null, bar: null, rev: 0, index: null, lastView: null, warned: '',
    onCursor(c) { if (Array.isArray(c)) presence.setLocal({ cursor: [c[0], c[1]], space: currentSpace(H) }); pv.syncLocks(); },
    onState() { presence.setLocal(localSnapshot(H)); pv.syncLocks(); },
    onTool() { pv.onState(); },
    /** Yumuşak kilit: komut/tutamaç düzenlemesindeki nesneleri duyur; başkası tutuyorsa bir kez uyar */
    syncLocks() {
      const uids = lockCandidates(H);
      if (!uids.length) { presence.releaseLocks(); pv.warned = ''; return; }
      presence.claimLocks(uids);
      const other = presence.lockedByOthers(uids);
      const key = other.map((o) => o.uid).join(',');
      if (other.length && key !== pv.warned) {
        pv.warned = key;
        const who = [...new Set(other.map((o) => peerLabel(o.peer, presence.get(o.peer))))].join(', ');
        msg(H, tn('Uyarı: {n} nesne şu anda {who} tarafından düzenleniyor (yumuşak kilit). Değişiklikleriniz çakışabilir.', other.length, { who }), true);
      } else if (!other.length) pv.warned = '';
    },
    onRender(ctx, r) {
      // kendi görünümümüz: her çizimde karşılaştır (ucuz); izlemedeysek ve kullanıcı görünümü değiştirdiyse izlemeyi bırak
      const v = viewOf(r);
      if (pv.following && pv.lastView && v && v.some((x, i) => Math.abs(x - pv.lastView[i]) > 1e-9 * Math.max(1, Math.abs(x)))) {
        pv.following = null; pv.lastView = null; presence.setLocal({ follow: null }); renderBar(pv);
        msg(H, t('Görünüm takibi bırakıldı'));
      }
      presence.setLocal({ view: v });
      drawPresence(ctx, r, pv, H);
    },
    /** Eşin görünümünü izle (o kaydırdıkça/yakınlaştırdıkça bizim görünüm de değişir) */
    follow(peer) {
      if (!presence.get(peer)) { msg(H, t('Katılımcı bulunamadı'), true); return false; }
      pv.following = peer; pv.lastView = null;
      presence.setLocal({ follow: peer });
      pv.applyFollow();
      renderBar(pv);
      msg(H, t('{name} izleniyor — kaydırınca ya da yakınlaştırınca takip biter', { name: peerLabel(peer, presence.get(peer)) }));
      return true;
    },
    unfollow() { if (!pv.following) return; pv.following = null; pv.lastView = null; presence.setLocal({ follow: null }); renderBar(pv); },
    applyFollow() {
      const st = pv.following && presence.get(pv.following);
      if (!st) { if (pv.following) pv.unfollow(); return; }
      const box = viewBox(st.view);
      if (!box || !H?.renderer?.zoomBox) return;
      if ((st.space || '') !== currentSpace(H)) return; // farklı alanda: alan değiştirmeyi kullanıcıya bırak
      H.renderer.zoomBox(box, 0);
      pv.lastView = viewOf(H.renderer);
    },
    setName(name) { const n = presence.setName(name); renderBar(pv); return n; },
    refresh() { renderBar(pv); H?.renderer?.requestOverlay?.(); },
    detach() {
      if (active === pv) active = null;
      offChange();
      try { presence.detach(); } catch { /* yok say */ }
      pv.bar?.remove?.(); pv.bar = null; pv.index = null;
      H?.renderer?.requestOverlay?.();
    },
  };
  const offChange = presence.on('change', (ch) => {
    if (pv.following && (ch.updated.includes(pv.following) || ch.added.includes(pv.following))) pv.applyFollow();
    if (pv.following && ch.removed.includes(pv.following)) { pv.unfollow(); msg(H, t('İzlenen katılımcı ayrıldı')); }
    if (ch.added.length || ch.removed.length) renderBar(pv);
    H?.renderer?.requestOverlay?.();
  });
  active = pv;
  pv.onState();
  renderBar(pv);
  return pv;
}

/** Etkin varlık görünümü (yoksa null) */
export function activePresence() { return active; }

// ---------------- komutlar ----------------
function needActive(H) {
  if (active) return true;
  msg(H, t('Ortak çalışma oturumu yok — önce bir oturuma katılın'), true);
  return false;
}

registerCommand(['KATILIMCILAR', 'COLLABPEERS', 'PEERS'], 'collabpeers');
registerAction('collabpeers', () => {
  const H = getHost();
  if (!needActive(H)) return;
  const list = active.presence.peers();
  if (!list.length) { msg(H, t('Oturumda başka katılımcı yok')); return; }
  const rows = list.map(({ peer, state }, i) => `${i + 1}. ${peerLabel(peer, state)}${state.cmd ? ' · ' + state.cmd.toUpperCase() : ''}${state.space ? ' · ' + state.space : ''}`);
  msg(H, tn('{n} katılımcı: {list}', list.length, { list: rows.join('; ') }));
  active.refresh();
});

registerCommand(['TAKIPET', 'TAKİPET', 'COLLABFOLLOW'], 'collabfollow');
registerAction('collabfollow', async (ed) => {
  const H = getHost();
  if (!needActive(H)) return;
  const list = active.presence.peers();
  if (!list.length) { msg(H, t('Oturumda başka katılımcı yok')); return; }
  let s;
  try { s = await ed.ask('string', t('TAKIPET — İzlenecek katılımcı numarası (1–{n}) veya B=Bırak:', { n: list.length })); } catch { return; }
  s = String(s || '').trim();
  if (!s) return;
  if (/^(b|bırak|birak|stop|s)$/iu.test(s)) { active.unfollow(); msg(H, t('Görünüm takibi bırakıldı')); return; }
  const i = parseInt(s, 10);
  if (!(i >= 1 && i <= list.length)) { msg(H, t('Geçersiz katılımcı numarası'), true); return; }
  active.follow(list[i - 1].peer);
});

registerCommand(['GORUNENAD', 'GÖRÜNENAD', 'COLLABNAME'], 'collabname');
registerAction('collabname', async (ed) => {
  const H = getHost();
  if (!needActive(H)) return;
  let s;
  try { s = await ed.ask('string', t('GORUNENAD — Diğer katılımcılara gösterilecek ad (boş: takma ad). Yalnız bu oturumda kullanılır, kaydedilmez:'), null, { spaces: true }); } catch { return; }
  const n = active.setName(s);
  msg(H, n ? t('Görünen ad: {name} (yalnız bu oturum)', { name: n }) : t('Takma ad kullanılıyor: {name}', { name: peerLabel(active.presence.peerId, null) }));
});

export const _internal = { installHooks, renderBar, uidIndex };
