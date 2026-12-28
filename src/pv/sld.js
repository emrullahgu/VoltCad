// FV tek hat şeması üretici (Dalga 2e-9): DC (stringler → [gPV] → birleştirici kutu → ana DC kablosu → DC SPD → DC yük ayırıcı →
// evirici MPPT girişleri) ve AC (evirici → çıkış kesicisi / AC SPD → FV AC dağıtım barası → ana kesici → çift yönlü sayaç →
// [trafo] → şebeke bağlantı noktası). Saf mantık, DOM yok: çizim nesneleri (INSERT / LINE / TEXT) ve gerekli blok adları döner;
// blokları belgeye ekleyen ve nesneleri tek geri alma adımında çizen taraf src/ext/pvelec.js'dir (GESSLD).
// Kablo tipleri / kesitleri ve koruma cihazları GESDC sonucundan (src/pv/elecdesign.js analyzePvElec), düzen STRING'den gelir.
// Semboller: src/symbols.js (VC_FV_*, VC_SAYAC_CIFT, VC_SEBEKE; mevcut VC_SIGORTA, VC_PARAFUDR, VC_MCB, VC_TRAFO, VC_TOPRAKLAMA).
import { cableLabelOut as cableLabel, fmtOut as f } from './dccable.js';
import { elecWorst } from './elecdesign.js';

import { tOut, t, N_, LANGS, getOutLang, withOutLang } from '../i18n.js';
import { pctOut } from '../i18nout.js';
import { tagDrawing } from '../panelmark.js';
export const SLD_LAYERS = Object.freeze({ sym: 'FV-TEKHAT', wire: 'FV-TEKHAT-HAT', text: 'FV-TEKHAT-YAZI' });
export const SLD_LAYER_COLORS = Object.freeze({ 'FV-TEKHAT': '#ffff00', 'FV-TEKHAT-HAT': '#ffffff', 'FV-TEKHAT-YAZI': '#00ffff' });
export const SLD_BLOCKS = Object.freeze({
  string: 'VC_FV_STRING', box: 'VC_FV_BIRLESTIRICI', inv: 'VC_FV_EVIRICI', dcsw: 'VC_FV_DC_AYIRICI', meter: 'VC_SAYAC_CIFT', grid: 'VC_SEBEKE',
  fuse: 'VC_SIGORTA', spd: 'VC_PARAFUDR', brk: 'VC_MCB', trafo: 'VC_TRAFO', earth: 'VC_TOPRAKLAMA',
});

/** Şema nesnelerinin sayımı: yazı metnine, sembol adına ve nesne türüne göre */
const tally = (m, e) => { const k = e.type === 'TEXT' ? `T:${e.text}` : e.type === 'INSERT' ? `I:${e.name}` : e.type; return m.set(k, (m.get(k) || 0) + 1); };
/**
 * Çizimdeki tek hat şemasının yazı, sembol ve hatları güncel hesapla aynı mı (şema sıradan çizim nesnesidir, kendiliğinden yenilenmez).
 * @param {CadDocument} doc · @param {object} res analyzePvElec sonucu
 * @returns {boolean|null} true: farklı · false: aynı · null: çizimde bu tasarımın (izli) şeması yok
 */
export function sldDrift(doc, res) {
  const id = res?.design?.id, drawn = new Map();
  for (const k of doc?.order || []) {
    const e = doc.items.get(k)?.e, p = typeof e?.pvSld === 'string' ? e.pvSld.lastIndexOf('|') : -1;
    if (p < 0 || e.pvSld.slice(0, p) !== id) continue;
    if (!drawn.has(e.pvSld)) drawn.set(e.pvSld, new Map());
    tally(drawn.get(e.pvSld), e);
  }
  if (!drawn.size) return null;
  if (!res.groups?.length) return true;
  for (const [tag, have] of drawn) {
    const same = () => {
      const want = buildPvSld(res, { maxInv: +tag.slice(tag.lastIndexOf('|') + 1) || 4 }).ents.reduce(tally, new Map());
      const [k0, n0] = [...want][0], m = have.get(k0) / n0; // m: şemanın çizimdeki eksiksiz kopya sayısı
      return Number.isInteger(m) && want.size === have.size && [...want].every(([k, n]) => have.get(k) === m * n);
    };
    // çıktı dili şema çizildikten sonra değişmiş olabilir: yazılar başka dilde diye hesap farklı sayılmaz
    if (!same() && !LANGS.some((l) => l.code !== getOutLang() && withOutLang(l.code, same))) return true;
  }
  return false;
}
export const SLD_STALE = N_('Çizimdeki tek hat şeması güncel hesaptan farklı ya da eksik (kesit, koruma, düzen değişti ya da sembol, hat, yazı silindi) — SEMAGUNCELLE ile yenileyin (eski sürümde çizilmişse silip GESSLD ile yeniden çizin)');

/**
 * Tek hat şeması nesneleri.
 * @param {object} res analyzePvElec sonucu (ok olmasa da groups / ac varsa çizilir)
 * @param {{s?: number, origin?: [number, number], maxInv?: number, title?: string, th?: number}} o
 *   s sembol boyu (çizim birimi), origin sol üst köşe, maxInv ayrı çizilecek en çok evirici (fazlası "× n özdeş")
 * @returns {{ents: object[], blocks: string[], bbox: {x0, y0, x1, y1}, counts: object}}
 */
export function buildPvSld(res, o = {}) {
  if (!res?.groups?.length) throw new Error(t('Tek hat şeması için hesaplanmış FV tasarımı gerekli (STRING + GESDC)'));
  const u = o.s > 0 ? +o.s : 10;
  const th = o.th > 0 ? +o.th : u * 0.16;
  const [X0, Y0] = o.origin || [0, 0];
  const maxInv = Math.max(1, Math.round(o.maxInv ?? 4));
  const d = res.design, cfg = res.cfg || {}, mod = d.module || {}, inv = d.inverter || {}, ac = res.ac || {};
  const nInv = d.config?.nInv || 1;
  const drawInv = nInv <= maxInv ? nInv : 1;
  const tag = `${d.id}|${maxInv}`; // şemanın bütün nesneleri tasarımı ve çizim biçimini taşır: sldDrift güncel hesapla karşılaştırır
  const ents = [], blocks = new Set(), counts = { inserts: 0, lines: 0, texts: 0, byBlock: {} };
  let bx0 = Infinity, by0 = Infinity, bx1 = -Infinity, by1 = -Infinity;
  const grow = (x, y) => { bx0 = Math.min(bx0, x); by0 = Math.min(by0, y); bx1 = Math.max(bx1, x); by1 = Math.max(by1, y); };
  const P = (x, y) => ({ x: X0 + x * u, y: Y0 + y * u, z: 0 });
  const ins = (key, x, y, rot = 0) => {
    const name = SLD_BLOCKS[key];
    blocks.add(name);
    const p = P(x, y);
    ents.push({ type: 'INSERT', layer: SLD_LAYERS.sym, colorIndex: 256, name, insertionPoint: p, xScale: u, yScale: u, zScale: u, rotation: rot, columnCount: 1, rowCount: 1, pvSld: tag });
    counts.inserts++; counts.byBlock[name] = (counts.byBlock[name] || 0) + 1;
    grow(p.x - 0.7 * u, p.y - 0.7 * u); grow(p.x + 0.7 * u, p.y + 0.7 * u);
  };
  const ln = (x1, y1, x2, y2) => {
    const a = P(x1, y1), b = P(x2, y2);
    ents.push({ type: 'LINE', layer: SLD_LAYERS.wire, colorIndex: 256, startPoint: a, endPoint: b, pvSld: tag });
    counts.lines++; grow(a.x, a.y); grow(b.x, b.y);
  };
  const tx = (x, y, s, h = th, right = false) => { // right: yazı bu noktada biter (sağa dayalı)
    const p = P(x, y);
    ents.push({ type: 'TEXT', layer: SLD_LAYERS.text, colorIndex: 256, text: String(s), startPoint: { x: p.x, y: p.y }, endPoint: { x: p.x, y: p.y }, textHeight: h, rotation: 0, xScale: 1, halign: right ? 2 : 0, valign: 0, pvSld: tag });
    counts.texts++; grow(p.x, p.y); grow(p.x + String(s).length * h * 0.6 * (right ? -1 : 1), p.y + h);
  };
  const lines = (x, y, arr) => arr.filter(Boolean).forEach((s, i) => tx(x, y - (i * th * 1.45) / u, s, th));

  // ---- yerleşim ölçüleri (u biriminde) ----
  const groups = res.groups;
  const colW = 4.6, invGap = 1.6;
  const invW = groups.length * colW;
  const Y = { str: 0, fuse: -2.1, box: -3.6, spd: -5.3, sw: -6.9, port: -8.4, inv: -9.4, acCab: -11, brk: -12.1, acSpd: -12.1, bus: -13.6,
    main: -14.7, mainSpd: -14.7, meter: -16.4, trafo: -18.3, grid: -20.3 };
  const hasTrafo = cfg.ac?.connection === 'OG';
  if (!hasTrafo) Y.grid = -18.3;

  // başlık
  const T = res.totals || {};
  tx(0, 2.2, tOut('FV TEK HAT ŞEMASI — {name}', { name: d.name || d.id || tOut('FV tasarımı') }), th * 1.6);
  tx(0, 1.55, tOut('{v} kWp DC / {v2} kW AC · {nInv} evirici · modül {Pmax_W} Wp · dizi topraklaması: {v3}', { v: f((T.Pdc_W ?? 0) / 1000, 2), v2: f((res.strings?.totals?.Pac_W ?? T.Pac_W ?? 0) / 1000, 2), nInv, Pmax_W: f(mod.Pmax_W, 0), v3: cfg.earthing === 'neg' ? tOut('eksi kutup topraklı') : cfg.earthing === 'pos' ? tOut('artı kutup topraklı') : tOut('topraklanmamış (yüzen)') }), th);

  const invCenters = [];
  for (let k = 0; k < drawInv; k++) {
    const xb = k * (invW + invGap);
    const xInv = xb + (invW - colW) / 2;
    invCenters.push(xInv);
    groups.forEach((g, j) => {
      const x = xb + j * colW;
        // string
      ins('string', x, Y.str);
      lines(x + 0.75, Y.str + 0.25, [`${g.np} × string (${g.ns} × ${f(mod.Pmax_W, 0)} Wp)`, `Voc,maks ${f(g.vocMax, 0)} V`, `ISC MAX ${f(g.iscMax)} A`, groups.length > 1 || (inv.nMppt || 1) > 1 ? `MPPT ${g.mppt + 1}` : null]);
      // string kablosu
      const sc = g.strCable;
      let y = Y.str - 0.5;
      const yFuseTop = g.fuse?.provided ? Y.fuse + 0.5 : g.combinerUsed ? Y.box + 0.5 : Y.spd;
      ln(x, y, x, yFuseTop);
      lines(x + 0.2, (y + yFuseTop) / 2 + 0.15, [sc?.S ? `${cableLabel(sc.S)}, ${f(sc.L, 0)} m` : tOut('string kablosu ?'), sc?.drop?.pct != null ? `ΔU ${pctOut(f(sc.drop.pct))}` : null]);
      y = yFuseTop;
      if (g.fuse?.provided) {
        ins('fuse', x, Y.fuse);
        lines(x + 0.35, Y.fuse + 0.1, [`gPV ${g.fuse.In != null ? f(g.fuse.In, 0) + ' A' : '? A'} × ${tOut('{n} kutup', { n: g.fuse.poles })}`, `Un ≥ ${f(g.fuse.UnReq, 0)} V`]);
        y = Y.fuse - 0.5;
        const next = g.combinerUsed ? Y.box + 0.5 : Y.spd;
        ln(x, y, x, next); y = next;
      }
      if (g.combinerUsed) {
        ins('box', x, Y.box);
        lines(x + 0.55, Y.box + 0.15, [tOut('Birleştirici kutu × {boxes}', { boxes: g.layout.boxes }), tOut('{inputs} giriş{v}', { inputs: g.layout.inputs.join('/'), v: g.fuse?.provided ? tOut(', {v} sigorta', { v: g.layout.fuses.reduce((a, b) => a + b, 0) }) : '' })]);
        y = Y.box - 0.5;
        ln(x, y, x, Y.spd); y = Y.spd;
        const mc = g.mainCable;
        if (mc?.S) lines(x + 0.2, (Y.box - 0.5 + Y.spd) / 2 + 0.1, [`${cableLabel(mc.S)}, ${f(mc.L, 0)} m`, mc.drop?.pct != null ? `ΔU ${pctOut(f(mc.drop.pct))}` : null, g.sub?.provided ? tOut('alt dizi koruması {In} A', { In: f(g.sub.In, 0) }) : null]);
      }
      // DC SPD dalı
      const sp = cfg.spd?.dc;
      ln(x, Y.spd, x + 1.1, Y.spd);
      ins('spd', x + 1.1, Y.spd - 0.5);
      ins('earth', x + 1.1, Y.spd - 1.4);
      lines(x + 1.45, Y.spd - 0.3, [tOut('DC SPD Tip {type}{v}', { type: sp?.type || g.spd?.req?.type || '2', v: sp ? '' : tOut(' (öngörülmeli)') }), `Ucpv ≥ ${f(g.vocMax, 0)} V`, g.spd?.needNear ? tOut('+ modül tarafı SPD') : null]);
      // DC yük ayırıcı
      ln(x, Y.spd, x, Y.sw + 0.5);
      ins('dcsw', x, Y.sw);
      lines(x + 0.2, Y.sw - 0.62, [tOut('DC yük ayırıcı{v}', { v: cfg.sw?.integrated !== false ? tOut(' (evirici içi)') : '' }), `Ue ≥ ${f(g.sw?.UeReq, 0)} V, Ie ≥ ${f(g.sw?.IeReq, 1)} A`]);
      ln(x, Y.sw - 0.5, x, groups.length > 1 ? Y.port : Y.inv + 0.5);
      if (groups.length > 1) tx(x + 0.1, Y.port - 0.25, `MPPT ${g.mppt + 1}`);
    });
    if (groups.length > 1) { // MPPT girişleri bağımsızdır: her kol evirici gövdesinde kendi girişinde biter, kollar birleşmez
      const a = P(xb - 0.5, Y.port), b = P(xb + invW - colW + 1.2, Y.inv - 0.5);
      ents.push({ type: 'LWPOLYLINE', layer: SLD_LAYERS.sym, colorIndex: 256, flag: 1, constantWidth: 0, vertices: [[a.x, a.y], [b.x, a.y], [b.x, b.y], [a.x, b.y]].map(([x, y]) => ({ x, y, bulge: 0 })), pvSld: tag });
      grow(a.x, a.y); grow(b.x, b.y);
    }
    ins('inv', xInv, Y.inv);
    lines(xInv + 0.6, Y.inv + 0.2, [tOut('Evirici {v}', { v: drawInv < nInv ? tOut('× {nInv} (özdeş)', { nInv }) : k + 1 }), `${f((inv.Pac_nom_W ?? 0) / 1000, 1)} kW AC, ${inv.nMppt || 1} MPPT`, inv.Vdc_max_V ? `Udc,maks ${f(inv.Vdc_max_V, 0)} V` : null]);
    // AC çıkışı
    ln(xInv, Y.inv - 0.5, xInv, Y.brk + 0.5);
    lines(xInv + 0.2, (Y.inv - 0.5 + Y.brk + 0.5) / 2 + 0.1, [`${ac.label || tOut('AC kablosu ?')}${ac.L != null ? `, ${f(ac.L, 0)} m` : ''}`, ac.vd != null ? `ΔU ${pctOut(f(ac.vd))}` : null]);
    ins('brk', xInv, Y.brk);
    lines(xInv + 0.35, Y.brk + 0.1, [`${ac.In != null ? f(ac.In, 0) + ' A' : '? A'} ${ac.ph === 1 ? '2P' : '4P'}`, ac.Iac != null ? `Ib ${f(ac.Iac, 1)} A` : null]);
    if (cfg.ac?.spdInv || ac.spd?.needInv) {
      // evirici uçlarında, çıkış kesicisinden önce
      ln(xInv, Y.inv - 0.7, xInv - 1.1, Y.inv - 0.7);
      ins('spd', xInv - 1.1, Y.inv - 1.2);
      ins('earth', xInv - 1.1, Y.inv - 2.1);
      tx(xInv - 1.4, Y.inv - 0.9, tOut('AC SPD Tip {type}{v}', { type: cfg.ac?.spdInv?.type || '2', v: cfg.ac?.spdInv ? '' : tOut(' (öngörülmeli)') }), th, true);
    }
    ln(xInv, Y.brk - 0.5, xInv, Y.bus);
  }
  // AC bara ve bağlantı
  const xs = invCenters;
  const xMid = (xs[0] + xs[xs.length - 1]) / 2;
  ln(Math.min(...xs) - 0.6, Y.bus, Math.max(...xs) + 0.6, Y.bus);
  tx(Math.max(...xs) + 0.9, Y.bus - 0.05, tOut('FV AC dağıtım panosu · {v}', { v: ac.ph === 1 ? `${f(ac.U0 ?? 230, 0)} V` : `${f(ac.U ?? 400, 0)} V 3F` }), th);
  ln(xMid, Y.bus, xMid, Y.main + 0.5);
  ins('brk', xMid, Y.main);
  lines(xMid + 0.35, Y.main + 0.1, [tOut('Ana kesici {v}', { v: ac.mainIn != null ? f(ac.mainIn, 0) + ' A' : '? A' }), ac.Itot != null ? `ΣI ${f(ac.Itot, 1)} A` : null]);
  ln(xMid, Y.main - 0.5, xMid, Y.meter + 0.5);
  // ana pano AC SPD dalı
  const msp = cfg.ac?.spd;
  ln(xMid, Y.main - 0.9, xMid - 1.1, Y.main - 0.9);
  ins('spd', xMid - 1.1, Y.main - 1.4);
  ins('earth', xMid - 1.1, Y.main - 2.3);
  tx(xMid - 1.4, Y.main - 1.3, tOut('AC SPD Tip {type}{v}', { type: msp?.type || ac.spd?.reqType || '2', v: msp ? '' : tOut(' (öngörülmeli)') }), th, true);
  ins('meter', xMid, Y.meter);
  lines(xMid + 0.45, Y.meter + 0.1, [tOut('Çift yönlü sayaç'), tOut('üretim / tüketim (mahsuplaşma)')]);
  if (hasTrafo) {
    ln(xMid, Y.meter - 0.5, xMid, Y.trafo + 0.7);
    ins('trafo', xMid, Y.trafo);
    lines(xMid + 0.5, Y.trafo + 0.1, [tOut('Dağıtım trafosu{v}', { v: cfg.ac?.trafo_kVA ? ` ${f(cfg.ac.trafo_kVA, 0)} kVA` : '' }), 'OG / AG']);
    ln(xMid, Y.trafo - 0.7, xMid, Y.grid + 0.5);
  } else ln(xMid, Y.meter - 0.5, xMid, Y.grid + 0.5);
  ins('grid', xMid, Y.grid);
  lines(xMid + 0.5, Y.grid + 0.1, [tOut('Dağıtım şebekesi bağlantı noktası ({v})', { v: hasTrafo ? 'OG' : 'AG' }), tOut('EDAŞ bağlantı görüşüne göre')]);
  // not
  lines(0, Y.grid - 1.4, [
    tOut('Kablo kesitleri ve koruma değerleri GESDC hesabından (IEC 62548-1:2023, IEC 60364-7-712, IEC 61643-32 esaslı ön tasarım); madde numaraları ve kablo verisi doğrulanmalıdır.'),
    tOut('Oluşturan: VoltCAD GESSLD · {v}', { v: res.ok ? (elecWorst(res) === 'ok' ? tOut('denetimler uygun') : tOut('denetimler uygun — UYARILARLA (GESDC): {v}', { v: [...new Set(res.checks.filter((k) => k.ok === false && k.severity !== 'error').map((k) => k.code))].join(', ') })) : res.ok == null ? tOut('denetim EKSİK — uygunluk kontrol edilemedi (GESDC)') : tOut('UYGUN OLMAYAN denetimler var — MESAJLAR / GESDC') }),
  ]);
  if (!(o.th > 0)) tagDrawing(ents, [X0, Y0], u, `ges|00|${tag}`); // SEMAGUNCELLE yerinde yeniler
  return { ents, blocks: [...blocks], bbox: { x0: bx0, y0: by0, x1: bx1, y1: by1 }, counts };
}
