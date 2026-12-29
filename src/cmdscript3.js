// Komut satırı sözdizimiyle çalışan komutlar, üçüncü bölüm (ortak kurallar: src/cmdscript.js): RECTANG seçenekleri, BREAK,
// OVERKILL, CIRCLE Ttr ve nesne adını koruyan parçalama. AutoCAD istem sırasını izler: docs/features/autolisp.md
import { LispError } from './lisp.js';
import { newItemId as newId } from './document.js';
import { rectVertices } from './editor.js';
import { breakEntity } from './modify.js';
import { breakAt, breakCurve, ttrCircle } from './cmdgeom.js';
import { runHygiene, commitHygiene } from './hygiene.js';
import { t } from './i18n.js';

const D2R = Math.PI / 180, dist = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]), ang = (a, b) => Math.atan2(b[1] - a[1], b[0] - a[0]);

/**
 * Nesnenin yerine parçaları: ilk parça aynı nesne kalır (ad, tutamaç, ek veri), ötekiler yenidir. Rutinler BREAK / TRIM
 * sonrasında eski adı kullanmayı sürdürür. Geometrik kısıtı olan nesnede eski yol (sil + ekle): kısıt yanlış uca bağlanmasın.
 */
export function splitChanges(D, id, parts) {
  const e = D.items.get(id).e, before = structuredClone(e), bound = (D.constraints || []).some((c) => [c.a, c.b, c.m].some((x) => x?.id === id));
  const fresh = (x) => { const y = { ...x }; delete y.uid; delete y.handle; return { id: newId(), before: null, after: y }; };
  if (bound || !parts.length) return [{ id, before, after: null }, ...parts.map(fresh)];
  const first = { ...parts[0] }; for (const k of ['uid', 'handle']) if (e[k] === undefined) delete first[k]; else first[k] = e[k];
  return [{ id, before, after: first }, ...parts.slice(1).map(fresh)];
}

// ------------------------------------------------------------------ KOPAR
const BREAKABLE = ['LINE', 'ARC', 'CIRCLE', 'LWPOLYLINE', 'POLYLINE2D', 'ELLIPSE', 'SPLINE'];
async function breakCmd(eng, pick) {
  const D = eng.doc, s = await pick(eng, t('Nesne seçin: '), { types: BREAKABLE });
  if (s.id == null) { eng.say(t('Seçilen noktada nesne yok.')); return; }
  let p = s.p, r = await eng.ask(t('İkinci kopma noktasını belirtin'), { base: p, kws: ['First point'] });
  if (r.kw) { p = await eng.point(null, t('İlk kopma noktasını belirtin')); r = await eng.ask(t('İkinci kopma noktasını belirtin'), { base: p }); }
  if (!r.p) return;
  const it = D.items.get(s.id), e = it.e;
  if (D.isLocked(it)) { eng.say(t('Kilitli katmandaki nesne değiştirilemez.')); return; }
  const same = dist(p, r.p) < 1e-9, parts = !BREAKABLE.includes(e.type) ? null : same ? breakAt(e, p) : /^(ELLIPSE|SPLINE)$/.test(e.type) ? breakCurve(e, p, r.p) : breakEntity(e, p, r.p);
  if (!parts?.length) { eng.say(t('Nesne koparılamadı: noktalar aynı ya da nesnenin ucunda. Nesne üzerinde başka nokta gösterin.')); return; }
  D.commit(t('Kopar'), splitChanges(D, s.id, parts));
}

// ------------------------------------------------------------------ DİKDÖRTGEN
async function rectang(eng) {
  // ekrandaki RECTANG ile ortak, oturum boyunca hatırlanan ayarlar (AutoCAD gibi)
  const app = eng.host.app || {}, o = (app.rectOpts ||= {}); for (const [k, v] of Object.entries({ fillet: 0, ch1: 0, ch2: 0, width: 0, len: 10, wid: 10, rot: 0, elev: 0, thick: 0, area: 100 })) o[k] ??= v;
  const min0 = async (msg, def) => { const v = await eng.val(msg, { def }); if (!(v >= 0)) throw new LispError(t('değer negatif olamaz')); return v; }, pos = async (msg, def) => { const v = await eng.val(msg, { def }); if (!(v > 0)) throw new LispError(t('değer sıfırdan büyük olmalı')); return v; };
  let a = null;
  while (!a) {
    const r = await eng.ask(t('İlk köşe: '), { kws: ['Chamfer', 'Elevation', 'Fillet', 'Thickness', 'Width'] }); if (r.end) return;
    if (r.p) a = r.p;
    else if (r.kw === 'Chamfer') { const x = await min0(t('Dikdörtgenler için ilk pah mesafesini belirtin'), o.ch1), y = await min0(t('Dikdörtgenler için ikinci pah mesafesini belirtin'), o.ch2 || x); Object.assign(o, { ch1: x, ch2: y, fillet: 0 }); }
    else if (r.kw === 'Fillet') { o.fillet = await min0(t('Dikdörtgenler için yuvarlatma yarıçapını belirtin'), o.fillet); if (o.fillet) o.ch1 = o.ch2 = 0; }
    else if (r.kw === 'Width') o.width = await min0(t('Dikdörtgenler için çizgi genişliğini belirtin'), o.width);
    else if (r.kw === 'Elevation') o.elev = await eng.val(t('Dikdörtgenler için kotu belirtin'), { def: o.elev });
    else o.thick = await eng.val(t('Dikdörtgenler için kalınlığı belirtin'), { def: o.thick });
  }
  const w = () => o.rot * D2R + eng.ucsA, toF = (p) => { const c = Math.cos(w()), s = Math.sin(w()), x = p[0] - a[0], y = p[1] - a[1]; return w() ? [x * c + y * s, -x * s + y * c] : [x, y]; };
  const fromF = (u) => { const c = Math.cos(w()), s = Math.sin(w()); return w() ? [a[0] + u[0] * c - u[1] * s, a[1] + u[0] * s + u[1] * c] : [a[0] + u[0], a[1] + u[1]]; };
  let u = null;
  while (!u) {
    const r = await eng.ask(t('Diğer köşe noktasını belirtin'), { base: a, kws: ['Area', 'Dimensions', 'Rotation'] }); if (r.end) return;
    if (r.p) u = toF(r.p);
    else if (r.kw === 'Dimensions') { o.len = await pos(t('Dikdörtgenlerin uzunluğunu belirtin'), o.len); o.wid = await pos(t('Dikdörtgenlerin genişliğini belirtin'), o.wid); const q = toF(await eng.point(a, t('Diğer köşe noktasını belirtin'))); u = [q[0] < 0 ? -o.len : o.len, q[1] < 0 ? -o.wid : o.wid]; }
    else if (r.kw === 'Rotation') { const q = await eng.ask(t('Döndürme açısını belirtin'), { base: a, num: true, angle: 'dir', kws: ['Pick points'] }); if (q.kw) { const f = await eng.point(), g = await eng.point(f); o.rot = (ang(f, g) - eng.ucsA) / D2R; } else if (q.p) o.rot = (ang(a, q.p) - eng.ucsA) / D2R; else if (q.n != null) o.rot = q.n - eng.ucsA / D2R; }
    else {
      o.area = await pos(t('Geçerli birimlerde dikdörtgenin alanını girin'), o.area); const A = o.area + (o.fillet ? (4 - Math.PI) * o.fillet ** 2 : 2 * o.ch1 * o.ch2); // kesilen köşeler hesaba katılır
      if (/^W/.test(eng.opt(await eng.str(t('Dikdörtgen boyutları neye göre hesaplansın?'), { def: 'L' })))) { o.wid = await pos(t('Dikdörtgenin genişliğini girin'), o.wid); o.len = A / o.wid; } else { o.len = await pos(t('Dikdörtgenin uzunluğunu girin'), o.len); o.wid = A / o.len; }
      u = [o.len, o.wid];
    }
  }
  if (Math.abs(u[0]) < 1e-12 || Math.abs(u[1]) < 1e-12) { eng.say(t('Dikdörtgenin kenarı sıfır olamaz')); return; }
  const { vertices, note } = rectVertices([[a[0], a[1]], fromF([u[0], 0]), fromF(u), fromF([0, u[1]])], o); if (note) eng.say(note);
  eng.add(t('Dikdörtgen'), [{ type: 'LWPOLYLINE', ...eng.props(), flag: 1, constantWidth: o.width || 0, vertices, ...(o.elev ? { elevation: o.elev } : {}), ...(o.thick ? { thickness: o.thick } : {}) }]);
}

/** CIRCLE Ttr: iki nesneye teğet, verilen yarıçapta daire → {center, radius} */
export async function circleTtr(eng, pick) {
  const obj = async (msg) => { const s = await pick(eng, msg); if (s.id == null) throw new LispError(t('Seçilen noktada nesne yok.')); return { e: eng.doc.items.get(s.id).e, p: s.p }; };
  const A = await obj(t('Dairenin ilk teğeti için nesne üzerinde bir nokta belirtin')), B = await obj(t('Dairenin ikinci teğeti için nesne üzerinde bir nokta belirtin'));
  const r = await eng.val(t('Yarıçap: '), { def: Number(eng.getVar('CIRCLERAD')) || undefined }); if (!(r > 0)) throw new LispError(t('yarıçap sıfırdan büyük olmalı'));
  const c = ttrCircle(A.e, A.p, B.e, B.p, r); if (!c) { eng.say(t('Bu yarıçapla teğet daire yok')); return null; }
  return { center: c.c, radius: r };
}

// ------------------------------------------------------------------ OVERKILL: yalnız seçilen nesnelerde
async function overkill(eng) {
  const D = eng.doc, ids = await eng.selection(), o = {};
  for (;;) {
    if (await eng.scriptEnd()) break;
    const raw = await eng.str(t('OVERKILL seçeneği [tOlerance/Done] <Done>: '), { def: '' }), k = eng.opt(raw);
    if (k === '' || /^D(ONE)?$/.test(k)) break;
    if (/^(O|TOLERANCE)$/.test(k)) { o.tol = await eng.val(t('Tolerans: '), { def: 1e-6 }); if (!(o.tol >= 0)) throw new LispError(t('değer negatif olamaz')); } else throw new LispError(t('{name}: betikte desteklenmeyen seçenek "{tok}"', { name: 'OVERKILL', tok: raw }));
  }
  if (!ids.length) return;
  const n0 = D.items.size, res = runHygiene(D, { audit: false, degenerate: false, emptyText: false, gaps: false, joinPlines: false, purge: false, standards: false, overkill: true, overkillOpts: o, blocks: false }, { ids });
  commitHygiene(D, res, { label: t('Overkill ({v})', { v: t('seçim') }) });
  eng.say(t('{n} çift/sıfır uzunluklu nesne silindi (seçimde)', { n: n0 - D.items.size }));
}

/** pick: src/cmdscript2.js nesne seçimi */
export const scriptCmds3 = (pick) => ({
  BREAK: (eng) => breakCmd(eng, pick), BR: (eng) => breakCmd(eng, pick), RECTANG: rectang, RECTANGLE: rectang, REC: rectang, OVERKILL: overkill,
});
