// Yeniden üretilen şema sayfasında (SEMAURET, PLCSAYFA) tel numaraları — saf mantık, DOM yok.
// Tel numarası sayfayı "elle değiştirilmiş" yapmaz (src/schemgen.js pageHash), sayfa bu yüzden yeniden üretilir. Numara taşınmasaydı
// sessizce silinir, "koru" ile numaralama aynı tele başka numara verirdi (basılmış tel etiketleri ve listelerle uyuşmaz).
import { newUid } from './uid.js';

const q = (v) => Math.round((+v || 0) * 1e3) / 1e3 + 0;
const pointsOf = (e) => (e?.type === 'LINE' ? [e.startPoint, e.endPoint] : /^(LW)?POLYLINE$/.test(e?.type || '') ? e.vertices : null);

/** Sayfadaki çizgiler, sahibine göre (own: nesne → 'devre / kanal anahtarı' | '' (sayfa donatısı) | null (üretilmemiş)) */
function groupsOf(pd, own) {
  const out = new Map(), labels = new Map();
  for (const id of pd?.order || []) {
    const e = pd.items.get(id)?.e;
    if (e?._wno != null) { labels.set(String(e._wno), [...(labels.get(String(e._wno)) || []), e]); continue; }
    const pts = pointsOf(e), k = pts?.length ? own(e) : null;
    if (k == null) continue;
    if (!out.has(k)) out.set(k, { x: Infinity, lines: [] });
    const g = out.get(k);
    if (k) for (const p of pts) g.x = Math.min(g.x, p.x); else g.x = 0; // donatı her sayfada aynı yerdedir
    g.lines.push({ e, pts });
  }
  for (const g of out.values()) for (const l of g.lines) l.sig = `${l.e.layer}|${l.pts.map((p) => `${q(p.x - g.x)},${q(p.y)}`).join(' ')}`;
  return { groups: out, labels };
}

/**
 * Kaldırılan sayfalardaki tel numaralarını ve tel etiketlerini yeni sayfalardaki aynı tellere yazar. Aynı tel: aynı devrenin (kanalın) aynı
 * geometrideki çizgisi; devrenin çizimi (makrosu) değişmişse hiçbir numarası taşınmaz (numara başka tele geçmesin).
 * @param {{pd: object, group: string}[]} from kaldırılan sayfalar
 * @param {{pd: object, group: string}[]} to   yeni sayfalar (henüz belgeye işlenmemiş)
 * @param {(e: object) => string|null} own nesnenin sahibi ('' donatı)
 * @returns {number} yeni sayfada devresi duran, ama taşınamayan numaralı tel sayısı
 */
export function carryWireNumbers(from, to, own) {
  const old = new Map(), count = new Map(); // grup|sahip → {sigs, nos: imza → [{page, no, x, labels}]}; page: grubun kaçıncı sayfası
  const pageOf = (group) => { const n = count.get(group) || 0; count.set(group, n + 1); return n; };
  for (const p of from) {
    const { groups, labels } = groupsOf(p.pd, own), page = pageOf(p.group);
    for (const [k, g] of groups) {
      const key = `${p.group}|${k}`, o = old.get(key) || { sigs: [], nos: new Map() };
      old.set(key, o);
      for (const l of g.lines) {
        o.sigs.push(l.sig);
        const no = String(l.e._wire?.no ?? '').trim();
        if (no) o.nos.set(l.sig, [...(o.nos.get(l.sig) || []), { page, no, x: g.x, labels: labels.get(String(l.e.uid)) || [] }]);
      }
    }
  }
  if (![...old.values()].some((o) => o.nos.size)) return 0;
  count.clear();
  let lost = 0;
  for (const p of to) {
    const page = pageOf(p.group);
    let add = false;
    for (const [k, g] of groupsOf(p.pd, own).groups) {
      const o = old.get(`${p.group}|${k}`);
      if (!o?.nos.size) continue;
      if (k && [...o.sigs].sort().join('\n') !== g.lines.map((l) => l.sig).sort().join('\n')) { lost += o.nos.size; continue; }
      for (const l of g.lines) {
        // donatı (bara, L+ / M): aynı sıradaki sayfanın numarası; yeni eklenen sayfada bütün sayfalarda aynıysa o
        const list = o.nos.get(l.sig) || [], w = (k ? null : list.find((x) => x.page === page)) || (list.every((x) => x.no === list[0].no) ? list[0] : null);
        if (!w) continue;
        l.e._wire = { ...(l.e._wire || {}), no: w.no };
        for (const t of w.labels) { // etiket metni teliyle birlikte kayar
          const e = structuredClone(t), dx = g.x - w.x;
          e.uid = newUid(); e._wno = l.e.uid;
          for (const f of ['startPoint', 'endPoint', 'insertionPoint']) if (e[f]) e[f] = { ...e[f], x: e[f].x + dx };
          p.pd._insert(e); add = true;
        }
      }
    }
    if (add) p.pd.reindex?.();
  }
  return lost;
}
