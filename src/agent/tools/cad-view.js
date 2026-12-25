// Ajan CAD araçları — görünüm görüntüsü (saf mantık, DOM yok). Ayrıntı: docs/features/agent-tools-cad.md
//
//   render_view (read)  Çizimin bir bölgesini görüntüye çevirir ve modele EK olarak sunar.
//
// Gizlilik (K-A4: "Ayrı rızayla, varsayılan kapalı"): görüntü, metin tabanlı araç çıktılarından çok daha fazla bilgi
// taşır (antet, yerleşim). Bu yüzden render_view, sağlayıcının kendi çıkış izninden AYRI bir egress-gate hedefi
// (RENDER_VIEW_TARGET_ID, kapsam: proje) için rıza ister. Rıza yoksa araç hiçbir şey çizmez ve hata döner.
// Metinler varsayılan olarak görüntüye çizilmez (include_text ile açılır; KVKK md. 4(2)(ç) veri en aza indirme).
//
// Akış: viewToSvg (bu dosya, saf) → rasterize (arayüz: SVG → PNG, src/ext/agent-tools-cad.js) → ek deposu
// (createViewAttachments). Araç sonucu yalnız ek kimliği ve boyutları içerir; base64 veri token bütçesine girmez.
// Görüntü verisini sağlayıcı isteğine ekleyen taraf (agent-providers / agent-ui) takeViewAttachments({scope}) ile alır
// (yalnız kendi kapsamının ekleri; belge yüklenince depo boşaltılır) ve
// gönderimi kendi egress-gate hedefinden (önizleme + denetim kaydı) yapar.
//
// DURUM: o gönderim yolu HENÜZ YOK (sağlayıcılar ve loop.js görüntü içeriği taşımaz). Bu yüzden RENDER_VIEW_AVAILABLE
// false'tur: araç uygulama kaydına eklenmez, çıkış hedefi kaydedilmez, rıza sorulmaz. createRenderViewTool da
// deps.imagesSupported() true dönmedikçe rıza sormadan ve görüntü üretmeden hata verir (model, görmediği bir görüntüyü
// gördüğünü sanmasın; rıza diyaloğu var olmayan bir gönderimi vaat etmesin).
import { TOOL_SOURCE, MAX_RESULT_BYTES, r3 } from './cad-read.js';
import { validUid } from '../../uid.js';
import { t } from '../../i18n.js';
import { clipInfs } from '../../infline.js'; // XLINE / RAY

export const RENDER_VIEW_TARGET_ID = 'agent-render-view';
/** Görüntü eklerini sağlayıcı isteğine taşıyan yol (önizleme + denetim kaydı) var mı? Yokken araç kaydedilmez. */
export const RENDER_VIEW_AVAILABLE = false;
/** Görüntünün gidebileceği kökenler: CSP'deki bulut LLM kökenleri + yerel sunucular (src/privacy/egress.js CSP_CONNECT) */
export const RENDER_VIEW_ORIGINS = Object.freeze(['https://api.anthropic.com', 'https://api.openai.com', 'https://*.openai.azure.com', 'http://127.0.0.1:*', 'http://localhost:*']);
export const VIEW_MIN_PX = 256;
export const VIEW_MAX_PX = 1568; // uzun kenar; sağlayıcıların önerdiği üst sınırla uyumlu (doğrulanmalı: sağlayıcı belgesi değişebilir)
export const VIEW_DEFAULT_PX = 1024;
export const VIEW_MAX_POINTS = 400000;

/** egress-gate hedef tanımı (registerEgressTarget). Arayüz metinleri çağrı anında çevrilir. */
export function renderViewTarget() {
  return {
    id: RENDER_VIEW_TARGET_ID, kind: 'image', scope: 'project', consent: 'required',
    label: t('Yapay zekâ ajanı: görünüm görüntüsü'),
    purpose: t('Ajanın render_view aracı çizimin seçilen bölgesinin görüntüsünü yapay zekâ sağlayıcısına ek olarak gönderebilir. Sağlayıcının kendi izninden ayrıdır.'),
    origins: [...RENDER_VIEW_ORIGINS],
  };
}

/**
 * render_view rıza kapsamı (K-A1/K-A4: proje başına). Kapsam asla dosya adı değildir (aynı adlı iki proje rızayı
 * paylaşmasın): .vcad projesinde kalıcı belge UID'si; içe alınmış / yeni / kaydedilmemiş çizimde (DXF yüklemesi belge
 * UID'sini sıfırlamaz, eski projeninki kalabilir) yalnız o yükleme için üretilen oturum belirteci. Belirteç yoksa ''
 * döner ve '' kapsamı hiçbir zaman rıza sayılmaz.
 */
export function viewScope(doc, sessionToken = '') {
  if (!doc) return '';
  if (doc && validUid(doc.uid) && /\.vcad$/i.test(String(doc.name || ''))) return `doc:${doc.uid}`;
  return sessionToken ? `session:${sessionToken}` : '';
}

// XML 1.0'da geçersiz denetim karakterleri boşluk olur (yoksa SVG hiç açılmaz)
const esc = (s) => String(s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, ' ').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
/** Beyaz ve çok açık renkler beyaz zeminde siyaha çevrilir */
function ink(c) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(c || ''));
  if (!m) return '#000000';
  const n = parseInt(m[1], 16), r = n >> 16, g = (n >> 8) & 255, b = n & 255;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 200 ? '#000000' : `#${m[1].toLowerCase()}`;
}

/**
 * Belgenin bir bölgesini SVG'ye çevirir (ilkeller: çoklu çizgi, dolgu; isteğe bağlı metin). Belge değişmez.
 * opts: {bbox?: [x0,y0,x1,y1] (yoksa kapsam), width?: px (uzun kenar), includeText?: false, layer?: (ad) => bool}
 * Dönüş: {svg, width, height, bbox, prims, truncated} ya da boş çizimde {svg:null}
 */
export function viewToSvg(doc, opts = {}) {
  let bb = Array.isArray(opts.bbox) && opts.bbox.length === 4 ? opts.bbox.map(Number) : null;
  if (bb) bb = [Math.min(bb[0], bb[2]), Math.min(bb[1], bb[3]), Math.max(bb[0], bb[2]), Math.max(bb[1], bb[3])];
  else { const ex = doc.extents?.(true); bb = Array.isArray(ex) ? ex.slice(0, 4) : null; }
  if (!bb || !bb.every(Number.isFinite)) return { svg: null, width: 0, height: 0, bbox: null, prims: 0, truncated: false };
  let w = bb[2] - bb[0], hgt = bb[3] - bb[1];
  if (!(w > 0) && !(hgt > 0)) { w = hgt = 1; bb = [bb[0] - 0.5, bb[1] - 0.5, bb[2] + 0.5, bb[3] + 0.5]; }
  const pad = Math.max(w, hgt) * 0.02;
  bb = [bb[0] - pad, bb[1] - pad, bb[2] + pad, bb[3] + pad];
  w = bb[2] - bb[0]; hgt = bb[3] - bb[1];
  const longPx = Math.min(Math.max(Math.round(opts.width || VIEW_DEFAULT_PX), VIEW_MIN_PX), VIEW_MAX_PX);
  const k = longPx / Math.max(w, hgt);
  const W = Math.max(1, Math.round(w * k)), H = Math.max(1, Math.round(hgt * k));
  const X = (x) => ((x - bb[0]) * k).toFixed(1), Y = (y) => ((bb[3] - y) * k).toFixed(1);
  const parts = [];
  let points = 0, nPrims = 0, truncated = false;
  const ids = typeof doc.query === 'function' ? doc.query(bb[0], bb[1], bb[2], bb[3]) : [...doc.items.keys()];
  const idSet = new Set(ids);
  outer:
  for (const id of doc.order) {
    if (!idSet.has(id)) continue;
    const it = doc.items.get(id);
    if (!it?.prims || (doc.isVisible && !doc.isVisible(it))) continue;
    const ib = it.bbox;
    if (!it.inf && ib && (ib[0] > bb[2] || ib[2] < bb[0] || ib[1] > bb[3] || ib[3] < bb[1])) continue; // ızgara hücresi kaba eler
    if (opts.layer && !opts.layer(it.e?.layer ?? '0')) continue;
    const layerColor = doc.layers.get(it.e?.layer ?? '0')?.color;
    for (const p of clipInfs(it.prims, bb)) {
      const col = ink(p.color || (p.cl && doc.layers.get(p.cl)?.color) || layerColor);
      if (p.t === 'pl') {
        if (points + p.pts.length / 2 > VIEW_MAX_POINTS) { truncated = true; break outer; }
        let d = '';
        for (let i = 0; i < p.pts.length; i += 2) d += (i ? 'L' : 'M') + X(p.pts[i]) + ' ' + Y(p.pts[i + 1]);
        if (p.closed) d += 'Z';
        points += p.pts.length / 2;
        parts.push(`<path d="${d}" stroke="${col}" fill="none"/>`);
      } else if (p.t === 'fill') {
        let d = '';
        for (const r of p.rings) { for (let i = 0; i < r.length; i += 2) d += (i ? 'L' : 'M') + X(r[i]) + ' ' + Y(r[i + 1]); d += 'Z'; points += r.length / 2; }
        if (points > VIEW_MAX_POINTS) { truncated = true; break outer; }
        parts.push(`<path d="${d}" fill="${col}" fill-opacity="0.35" stroke="none" fill-rule="evenodd"/>`);
      } else if (p.t === 'text' && opts.includeText && p.str) {
        const fs = Math.max(1, p.h * k);
        const deg = -((p.rot || 0) * 180) / Math.PI;
        const anchor = p.ha === 'center' ? 'middle' : p.ha === 'right' ? 'end' : 'start';
        parts.push(`<text x="${X(p.x)}" y="${Y(p.y)}" font-size="${fs.toFixed(1)}" fill="${col}" text-anchor="${anchor}" transform="rotate(${deg.toFixed(2)} ${X(p.x)} ${Y(p.y)})" font-family="sans-serif">${esc(p.str)}</text>`);
      } else continue;
      nPrims++;
    }
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}"><rect width="100%" height="100%" fill="#ffffff"/><g stroke-width="1" stroke-linecap="round" stroke-linejoin="round">${parts.join('')}</g></svg>`;
  return { svg, width: W, height: H, bbox: bb.map(r3), prims: nPrims, truncated };
}

/** Görüntü ek deposu (oturum içi, bellekte; en çok max ek tutulur, en eski atılır) */
export function createViewAttachments({ max = 4 } = {}) {
  const items = new Map();
  let seq = 0;
  return {
    put(a) {
      const id = `view${++seq}`;
      items.set(id, Object.freeze({ id, ...a }));
      while (items.size > max) items.delete(items.keys().next().value);
      return id;
    },
    get: (id) => items.get(id) || null,
    /**
     * Ekleri alır ve depodan siler (sağlayıcı isteğine bir kez eklenir). scope zorunludur: yalnız o rıza kapsamında
     * üretilmiş ekler döner (A projesi için izin verilen görüntü B projesinin isteğine eklenmez). Boş kapsam → [].
     */
    take({ ids = null, scope = '' } = {}) {
      if (!scope) return [];
      const pool = ids ? ids.map((i) => items.get(i)).filter(Boolean) : [...items.values()];
      const list = pool.filter((a) => a.scope === scope);
      for (const a of list) items.delete(a.id);
      return list;
    },
    list: () => [...items.values()].map(({ id, media_type, width, height, bytes }) => ({ id, media_type, width, height, bytes })),
    clear() { items.clear(); },
    get size() { return items.size; },
  };
}

/** Uygulama geneli ek deposu (agent-providers / agent-ui buradan alır) */
export const viewAttachments = createViewAttachments();
/** {ids?, scope} — scope: isteği yapan oturumun rıza kapsamı (viewScope) */
export const takeViewAttachments = (opts) => viewAttachments.take(opts);

/**
 * render_view aracı. deps:
 *   getDoc       () => CadDocument (yalnız okunur)
 *   consent      {has: (scope) => bool, request?: async (info) => bool}  — RENDER_VIEW_TARGET_ID için ayrı rıza
 *   scope        () => proje kapsamı dizgisi (rıza proje başına; viewScope). Boşsa araç reddeder.
 *   rasterize    async ({svg, width, height}) => {media_type: 'image/png', data: base64, bytes}
 *   attachments  createViewAttachments() (varsayılan: viewAttachments)
 *   layerMatch?  (kalıp) => (ad) => bool
 *   imagesSupported  () => bool — ekleri sağlayıcı isteğine gerçekten taşıyan yol (egress önizleme + denetim) var mı.
 *                Yoksa / false ise araç rıza sormadan ve görüntü üretmeden hata döner.
 */
export function createRenderViewTool(deps = {}) {
  const store = deps.attachments || viewAttachments;
  return {
    name: 'render_view', title: t('Görünüm görüntüsü'), kind: 'read', source: TOOL_SOURCE, maxResultBytes: MAX_RESULT_BYTES, timeoutMs: 30000,
    description: 'Çizimin bir bölgesinin (bbox yoksa tamamının) görüntüsünü üretir ve görüntü ek deposuna koyar; araç sonucu yalnız ek kimliğini ve boyutları döndürür, görüntünün kendisini DEĞİL. Görüntüyü ancak sağlayıcı bağlantısı onu sana ayrıca iletirse görürsün; iletilmediyse görüntü hakkında yorum yapma. Kullanıcının ayrı görüntü gönderme izni gerekir; izin yoksa ya da görüntü ekleri desteklenmiyorsa hata döner, o zaman metin araçlarıyla (find_entities, get_entities) devam et. Metinler varsayılan olarak çizilmez (include_text).',
    input_schema: {
      type: 'object', additionalProperties: false,
      properties: {
        bbox: { type: 'array', items: { type: 'number' }, minItems: 4, maxItems: 4, description: '[x0, y0, x1, y1] çizim biriminde' },
        width: { type: 'integer', minimum: VIEW_MIN_PX, maximum: VIEW_MAX_PX, description: 'Uzun kenar piksel' },
        include_text: { type: 'boolean' },
        layer: { type: 'string', maxLength: 500, description: 'Yalnız bu katmanlar (wcmatch kalıbı)' },
      },
    },
    run: async (input, ctx) => {
      // gönderim yolu yoksa rıza da sorulmaz, görüntü de üretilmez (var olmayan bir gönderim için izin istenmez)
      if (!deps.imagesSupported?.()) throw new Error(t('render_view: görüntü ekleri henüz desteklenmiyor (sağlayıcı bağlantısı görüntü taşımıyor); görüntü üretilmedi. Metin araçlarıyla devam edin.'));
      const doc = deps.getDoc?.();
      if (!doc) throw new Error(t('Açık belge yok'));
      const scope = String(deps.scope?.() ?? '');
      // kapsamsız rıza genel olurdu (K-A1/K-A4 proje başına ister): kapsam yoksa ne sorulur ne üretilir
      if (!scope) throw new Error(t('render_view: proje kimliği belirlenemedi; görüntü izni istenmedi ve görüntü üretilmedi.'));
      let ok = !!deps.consent?.has?.(scope);
      if (!ok && deps.consent?.request) ok = !!(await deps.consent.request({ scope, tool: 'render_view' }));
      if (!ok) throw new Error(t('render_view için ayrı görüntü gönderme izni yok; görüntü üretilmedi. İzin Gizlilik sekmesinden ya da AJANARACLARI komutundan verilebilir.'));
      if (ctx?.signal?.aborted) throw Object.assign(new Error(t('İptal edildi')), { name: 'AbortError' });
      const v = viewToSvg(doc, { bbox: input.bbox, width: input.width, includeText: !!input.include_text, layer: input.layer && deps.layerMatch ? deps.layerMatch(input.layer) : null });
      if (!v.svg) throw new Error(t('Çizim boş: görüntülenecek bir şey yok'));
      if (typeof deps.rasterize !== 'function') throw new Error(t('Görüntü üretici yok (yalnız arayüzde kullanılabilir)'));
      const img = await deps.rasterize({ svg: v.svg, width: v.width, height: v.height });
      const id = store.put({ media_type: img.media_type, data: img.data, width: v.width, height: v.height, bytes: img.bytes ?? null, bbox: v.bbox, scope });
      return { attachment_id: id, media_type: img.media_type, width: v.width, height: v.height, bbox: v.bbox, primitives: v.prims, truncated: v.truncated, text_included: !!input.include_text };
    },
  };
}
