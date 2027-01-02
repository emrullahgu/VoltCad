// On yerli pano düzeni (tek hat ve cetvel) ve ölçer: okunan her hücre çizilen doğru değerle karşılaştırılır. Okuyucudan bağımsız yazılır.
import { sampleDoc, line, text, put } from '../src/samples/common.js';
import { newTable, setText, mergeCells } from '../src/table/model.js';
import { tableInsert } from '../src/table/geom.js';
import { startCheck } from '../src/crosscheck/run.js';
import { buildProposal } from '../src/readpanel.js';

export function rng(a) { return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const P90 = Math.PI / 2, tr = (v) => String(v).replace('.', ',');
/** Rastgele, ama alışılmış bir pano */
export function board(r, name, n) {
  const pick = (a) => a[Math.floor(r() * a.length)], rows = [];
  for (let i = 1; i <= n; i++) {
    const k = r() < 0.25 ? 'm' : r() < 0.45 ? 'a' : r() < 0.15 ? 'y' : 'p';
    const S = k === 'm' ? pick([2.5, 4, 6]) : k === 'a' ? 1.5 : 2.5;
    rows.push({ no: i, three: k === 'm', ph: k === 'm' ? 0 : ((i - 1) % 3) + 1, S, cores: k === 'm' ? 5 : 3, spare: k === 'y',
      desc: k === 'y' ? 'YEDEK' : k === 'm' ? pick(['Klima dış ünite', 'Hidrofor', 'Kazan dairesi pompa', 'Fırın']) : k === 'a' ? pick(['Ofis aydınlatma', 'Koridor aydınlatma', 'Depo aydınlatma', 'Bahçe aydınlatması']) : pick(['Ofis prizleri', 'Mutfak prizleri', 'Bilgisayar prizleri', 'Depo prizleri']),
      P: k === 'y' ? null : k === 'm' ? pick([3, 4, 5.5, 7.5]) : k === 'a' ? pick([0.6, 0.8, 1, 1.2]) : pick([1.5, 1.8, 2, 2.4]),
      In: k === 'm' ? pick([16, 20, 25, 32]) : k === 'a' ? 10 : 16, curve: k === 'm' ? 'C' : 'B', rcd: k === 'p' ? 30 : 0, L: 8 + Math.floor(r() * 50) });
  }
  return { name, rows, main: pick([40, 63, 80]), feed: { S: pick([10, 16]), L: 10 + Math.floor(r() * 40) } };
}

class Sheet {
  constructor() { this.doc = sampleDoc('duzen', 4, []); this.to = null; this.row = null; this.of = new Map(); }
  add(e) { if (this.to) this.to.push(e); else this.of.set(put(this.doc, [e])[0], this.row); }
  t(s, x, y, h = 2.5, o = {}) { if (s !== '' && s != null) this.add(text('YAZI', s, x, y, h, o.ha || 0, o.v ? { rotation: P90 } : {})); }
  l(a, b, c, d) { this.add(line('CIZGI', a, b, c, d)); }
  box(a, b, c, d) { this.l(a, b, c, b); this.l(c, b, c, d); this.l(c, d, a, d); this.l(a, d, a, b); }
  mt(s, x, y, h = 2.5) { this.add({ type: 'MTEXT', layer: 'YAZI', colorIndex: 256, text: s, insertionPoint: { x, y, z: 0 }, textHeight: h, attachmentPoint: 1, rotation: 0 }); }
  /** Çizilenleri bloğa koyar ve ekler; attribs: [[etiket, yazı, x, y]] */
  block(name, x, y, draw, attribs = [], h = 2.5) {
    const keep = this.to; this.to = [];
    draw(); const ents = this.to; this.to = keep;
    if (!this.doc.blocks.has(name)) this.doc.blocks.set(name, { name, basePoint: { x: 0, y: 0, z: 0 }, entities: ents });
    this.add({ type: 'INSERT', layer: '0', colorIndex: 256, name, insertionPoint: { x, y, z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0, attribs: attribs.filter((a) => a[1] !== '' && a[1] != null).map(([tag, s, dx, dy]) => ({ type: 'ATTRIB', layer: 'YAZI', tag, flags: 0, text: String(s), startPoint: { x: x + dx, y: y + dy }, textHeight: h, rotation: 0, xScale: 1, halign: 0, valign: 0 })) });
  }
}
const brk = (r) => `${r.three ? 3 : 1}x${r.In}A`, sw = (sh, x, y) => { sh.l(x, y, x + 2.5, y - 5); };

/** Her düzen: (sh, b) çizer, yazdığı alanları döndürür */
export const LAYOUTS = {
  /** 1. Düşey tek hat: kolun solunda dik yazılar, "1x16A" ile "B" ayrı yazı, altta yuvarlak içinde numara */
  duseyDik(sh, b) {
    const W = 22, n = b.rows.length;
    sh.t(`${b.name} PANOSU TEK HAT ŞEMASI`, 0, 60, 4); sh.l(-5, 40, n * W, 40); sh.l(-3, 40, -3, 56); sh.t(`3x${b.main}A TMŞ`, 0, 46);
    b.rows.forEach((r, i) => { const x = i * W + 8;
      sh.l(x, 40, x, 32); sw(sh, x, 32); sh.l(x, 27, x, -40); sh.t(brk(r), x + 3.5, 30); sh.t(r.curve, x + 3.5, 26); if (r.rcd) sh.t('30mA', x + 3.5, 22);
      if (!r.spare) { sh.t(`NHXMH ${r.cores}x${r.S}`, x - 1, -20, 2.5, { v: 1 }); sh.t(`${r.P} kW`, x - 1, -38, 2.5, { v: 1 }); }
      sh.t(r.desc, x + 4, -38, 2.5, { v: 1 }); sh.t(r.no, x, -46, 2.5, { ha: 1 }); });
    return ['no', 'In', 'curve', 'rcd', 'cable', 'P', 'desc', 'main'];
  },
  /** 2. Yatay tek hat: bara düşey, kol üstünde "C25/3" ve "NYM-J 3G2,5", uçta ad ve güç */
  yataySag(sh, b) {
    const H = 12, n = b.rows.length;
    sh.t(`TEK HAT ŞEMASI - ${b.name}`, 0, 24, 4); sh.l(0, 14, 0, -n * H); sh.l(-40, 5, 0, 5); sh.t(`ANA ŞALTER 3x${b.main}A`, -40, 7);
    b.rows.forEach((r, i) => { const y = -i * H;
      sh.t(r.no, 4, y + 1); sh.l(0, y, 14, y); sh.l(14, y, 20, y + 2.5); sh.l(20, y, 110, y); sh.t(`${r.curve}${r.In}/${r.three ? 3 : 1}`, 14, y + 4); if (r.rcd) sh.t('30mA', 30, y + 1);
      if (!r.spare) { sh.t(`NYM-J ${r.cores}G${tr(r.S)}`, 50, y + 1); sh.t(`L=${r.L}m`, 84, y + 1); sh.t(`${tr(r.P)} kW`, 160, y - 1); }
      sh.t(r.desc, 113, y - 1); });
    return ['no', 'In', 'curve', 'rcd', 'cable', 'L', 'P', 'desc', 'main'];
  },
  /** 3. Çizgili cetvel: "25A C"; KAK hücresi art arda prizlerde düşey birleşik; R S T sütunları */
  cizgiliBirlesik(sh, b) {
    const X = [0, 14, 60, 76, 92, 108, 130, 150, 186], H = 6, head = ['LİNYE NO', 'AÇIKLAMA', 'R (W)', 'S (W)', 'T (W)', 'SİGORTA', 'K.A.K.', 'KABLO'];
    sh.t(`${b.name} PANOSU YÜKLEME CETVELİ`, 0, 6, 4);
    const rows = b.rows, yb = -H * (rows.length + 1);
    head.forEach((s, c) => sh.t(s, X[c] + 1, -4, 2));
    X.forEach((x) => sh.l(x, 0, x, yb)); sh.l(0, 0, 186, 0); sh.l(0, -H, 186, -H);
    for (let i = 0; i < rows.length;) {
      let j = i; while (rows[j + 1] && rows[j + 1].rcd === rows[i].rcd && rows[i].rcd) j++;
      for (let k = i; k <= j; k++) { const r = rows[k], y = -H * (k + 1) - 4;
        sh.t(r.no, 2, y); sh.t(r.desc, 15, y); if (!r.spare) { if (r.three) for (const c of [2, 3, 4]) sh.t(Math.round(r.P * 1000 / 3), X[c] + 1, y); else sh.t(r.P * 1000, X[r.ph + 1] + 1, y); sh.t(`${r.cores}x${r.S} NHXMH`, 151, y); }
        sh.t(`${r.In}A ${r.curve}`, 109, y); const yl = -H * (k + 2); if (k < j) { sh.l(0, yl, 130, yl); sh.l(150, yl, 186, yl); } else sh.l(0, yl, 186, yl); }
      sh.t(rows[i].rcd ? '30 mA' : '-', 131, -H * (i + 1) - H * (j - i + 1) / 2 - 1); i = j + 1;
    }
    return ['no', 'In', 'curve', 'rcd', 'cable', 'P', 'phase', 'desc'];
  },
  /** 4. TABLE nesnesi: aynı kablo art arda satırlarda tek birleşik hücre; birleşik iki satırlı başlık */
  tabloBirlesik(sh, b) {
    const H = ['NO', 'YÜKÜN CİNSİ', 'GÜÇ', 'KORUMA', '', 'KABLO', 'BOY'], U = ['', '', '(kW)', 'SİGORTA', 'KAÇAK AKIM', '(mm²)', '(m)'], n = b.rows.length, T = newTable({ rows: n + 3, cols: 7 });
    setText(T, 0, 0, `${b.name} YÜK TABLOSU`); mergeCells(T, { r1: 0, c1: 0, r2: 0, c2: 6 });
    H.forEach((s, c) => setText(T, 1, c, s)); U.forEach((s, c) => setText(T, 2, c, s)); mergeCells(T, { r1: 1, c1: 3, r2: 1, c2: 4 });
    for (const c of [0, 1]) mergeCells(T, { r1: 1, c1: c, r2: 2, c2: c });
    const cab = (r) => (r.spare ? '-' : `NYM ${r.cores}x${tr(r.S)}`);
    b.rows.forEach((r, i) => [r.no, r.desc, r.P == null ? '-' : tr(r.P), `${brk(r)} ${r.curve}`, r.rcd ? '30mA' : '-', cab(r), r.spare ? '-' : r.L].forEach((s, c) => setText(T, i + 3, c, String(s))));
    for (let i = 0; i < n;) { let j = i; while (b.rows[j + 1] && cab(b.rows[j + 1]) === cab(b.rows[i])) j++; if (j > i) mergeCells(T, { r1: i + 3, c1: 5, r2: j + 3, c2: 5 }); i = j + 1; }
    put(sh.doc, [tableInsert(sh.doc, T, [0, 0], { layer: 'YAZI' })]);
    return ['no', 'In', 'curve', 'rcd', 'cable', 'L', 'P', 'desc'];
  },
  /** 5. Düşey tek hat: her çıkış öznitelikli bir blok (sigorta, kablo, güç, ad, numara) */
  blokCikis(sh, b) {
    const W = 34, n = b.rows.length;
    sh.t(`${b.name} TEK HAT ŞEMASI`, 0, 30, 4); sh.l(-10, 20, n * W, 20); sh.t(`GİRİŞ ŞALTERİ 4x${b.main}A`, -10, 24);
    b.rows.forEach((r, i) => sh.block('CIKIS', i * W, 20, () => { sh.l(0, 0, 0, -6); sh.l(0, -6, 2.5, -11); sh.l(0, -11, 0, -40); },
      [['SIG', `${brk(r)} ${r.curve}`, 3, -9], ['KAK', r.rcd ? '30mA' : '', 3, -14], ['KABLO', r.spare ? '' : `${r.cores}x${r.S} NHXMH`, 2, -24], ['GUC', r.spare ? '' : `${Math.round(r.P * 1000)} W`, 2, -30], ['AD', r.desc, 0, -46], ['NO', `L${r.no}`, 0, -52]]));
    return ['no', 'In', 'curve', 'rcd', 'cable', 'P', 'desc', 'main'];
  },
  /** 6. Cetvelin her satırı bir blok; bütün cetvel ayrıca blok içinde */
  blokSatir(sh, b) {
    const X = [0, 12, 30, 52, 72, 108, 124, 170], H = 6, names = ['Devre No', 'Faz', 'Otomat', 'Güç (kW)', 'Kablo Kesiti', 'Boy (m)', 'Açıklama'];
    sh.block(`CETVEL_${b.name}`, 300, 100, () => {
      sh.t(`PANO: ${b.name}`, 0, 3, 3.5); names.forEach((s, c) => sh.t(s, X[c] + 1, -4, 2)); sh.l(0, 0, 170, 0);
      X.forEach((x) => sh.l(x, 0, x, -H));
      b.rows.forEach((r, i) => sh.block('SATIR', 0, -H * (i + 1), () => { X.forEach((x) => sh.l(x, 0, x, -H)); sh.l(0, 0, 170, 0); sh.l(0, -H, 170, -H); },
        [['NO', r.no, 2, -4], ['FAZ', r.three ? 'RST' : ' RST'[r.ph], 13, -4], ['SIG', `${r.curve}${r.In}A`, 31, -4], ['GUC', r.P == null ? '' : tr(r.P), 53, -4], ['KAB', r.spare ? '' : `${r.cores}x${tr(r.S)} mm²`, 73, -4], ['BOY', r.spare ? '' : r.L, 109, -4], ['ACK', r.desc, 125, -4]]));
    });
    return ['no', 'In', 'curve', 'cable', 'L', 'P', 'phase', 'desc'];
  },
  /** 7. Düşey tek hat, altta değer şeridi: satır başlıkları solda, sütunlar çıkışların altında */
  altSerit(sh, b) {
    const W = 20, n = b.rows.length, R = ['LİNYE NO', 'GÜÇ (W)', 'KABLO KESİTİ', 'FAZ', 'AÇIKLAMA'], Y = [-20, -26, -32, -38, -44, -70];
    sh.t(`${b.name} PANOSU TEK HAT ŞEMASI`, -30, 60, 4); sh.l(0, 40, n * W, 40); sh.t(`ANA ŞALTER 3x${b.main}A`, 0, 48);
    Y.forEach((y) => sh.l(-32, y, n * W, y)); sh.l(-32, -20, -32, -70); R.forEach((s, k) => sh.t(s, -31, Y[k] - 4.2));
    for (let i = 0; i <= n; i++) sh.l(i * W, -20, i * W, -70);
    b.rows.forEach((r, i) => { const x = i * W + W / 2; sh.l(x, 40, x, 30); sw(sh, x, 30); sh.l(x, 25, x, -20); sh.t(`${r.In}A ${r.curve}`, x + 2, 20); if (r.rcd) sh.t('0,03A', x + 2, 12);
      [r.no, r.spare ? '' : Math.round(r.P * 1000), r.spare ? '' : `${r.cores}x${tr(r.S)}`, r.three ? 'RST' : ' RST'[r.ph]].forEach((s, k) => sh.t(s, x, Y[k] - 4.2, 2.5, { ha: 1 })); sh.t(r.desc, x + 1, -69, 2, { v: 1 }); });
    return ['no', 'In', 'curve', 'rcd', 'cable', 'P', 'phase', 'desc', 'main'];
  },
  /** 8. Düşey tek hat: çıkışın altında tek çok satırlı yazı */
  cokSatirli(sh, b) {
    const W = 32, n = b.rows.length;
    sh.t(`${b.name} TEK HAT`, 0, 30, 4); sh.l(0, 20, n * W, 20); sh.t(`3x${b.main}/${b.main}A KOMPAKT ŞALTER`, 0, 24);
    b.rows.forEach((r, i) => { const x = i * W + 4; sh.l(x, 20, x, 14); sw(sh, x, 14); sh.l(x, 9, x, 0);
      sh.mt([`Linye ${r.no}`, `${r.curve}${r.In}/${r.three ? 3 : 1}`, ...(r.spare ? [] : [`NHXMH ${r.cores}x${r.S}`, `${r.P} kW`]), r.desc].join('\\P'), x, -2); });
    return ['no', 'In', 'curve', 'cable', 'P', 'desc', 'main'];
  },
  /** 9. Çizgisiz iki yanlı cetvel: tek numaralar solda, çift numaralar sağda */
  ikiYanli(sh, b) {
    const H = ['NO', 'AÇIKLAMA', 'GÜÇ(W)', 'SİGORTA', 'KABLO'], X = [0, 10, 52, 74, 96];
    sh.t(`${b.name} PANO CETVELİ`, 0, 8, 4);
    for (const s of [0, 1]) H.forEach((t, c) => sh.t(t, s * 140 + X[c], 0));
    b.rows.forEach((r, i) => { const s = i % 2, y = -6 * (1 + (i >> 1)); [r.no, r.desc, r.P == null ? '' : Math.round(r.P * 1000), `${r.three ? 3 : 1}x${r.curve}${r.In}`, r.spare ? '' : `${r.cores}x${tr(r.S)} NYM`].forEach((t, c) => sh.t(t, s * 140 + X[c], y)); });
    return ['no', 'In', 'curve', 'cable', 'P', 'desc'];
  },
  /** 10. Yatay tek hat: KAK grubu ikinci bara ile; kablo kolun altında; "1. Ofis prizleri" */
  yatayKakGrubu(sh, b) {
    const H = 12, n = b.rows.length;
    sh.t(`${b.name} PANOSU PRENSİP ŞEMASI`, -20, 24, 4); sh.l(0, 10, 0, -(n - 1) * H - 4); sh.t(`3x${b.main}A`, -24, 12); sh.l(-26, 10, 0, 10);
    let i = 0;
    while (i < n) { let j = i; while (b.rows[j + 1] && b.rows[i].rcd && b.rows[j + 1].rcd) j++;
      const group = j > i; if (group) { const ym = -((i + j) / 2) * H; sh.l(0, ym, 30, ym); sh.l(30, -i * H + 1, 30, -j * H - 1); sh.t('4x40A 30mA', 3, ym + 1); }
      for (let k = i; k <= j; k++) { const r = b.rows[k], y = -k * H; sh.l(group ? 30 : 0, y, 110, y); sh.t(`${r.three ? 3 : 1}x${r.In}A ${r.curve}${!group && r.rcd ? ' 30mA' : ''}`, 40, y + 1); if (!r.spare) { sh.t(`${r.cores}x${tr(r.S)} NHXMH`, 75, y - 3.5); sh.t(`${tr(r.P)}kW`, 170, y - 1); } sh.t(`${r.no}. ${r.desc}`, 113, y - 1); }
      i = j + 1; }
    return ['no', 'In', 'curve', 'rcd', 'cable', 'P', 'desc', 'main'];
  },
};

/** Bozma: yazıların bir bölümü silinir (başlık kalır), bir bölümü biraz kayar */
export const damage = (r, drop, shift = 0) => (sh) => {
  const title = (e) => +e.textHeight >= 3.5;
  for (const id of [...sh.doc.order]) { const e = sh.doc.items.get(id).e;
    if (e.type === 'TEXT' && !title(e)) { if (r() < drop) { sh.doc.items.delete(id); sh.doc.order.splice(sh.doc.order.indexOf(id), 1); } else if (shift) for (const p of [e.startPoint, e.endPoint]) { p.x += (r() - 0.5) * shift; p.y += (r() - 0.5) * shift; } }
    if (e.attribs?.length) e.attribs = e.attribs.filter(() => r() >= drop); }
};
/** Çizer, okur, ölçer → {cells: {ok, ask, miss}, wrong: [kesin yanlış], doubt: [onay isteyen yanlış], lost: okunmayan satır, ghost: çizimde olmayan satır} */
export async function measure(name, b, spoil = null) {
  const sh = new Sheet(), rows = new Proxy(b.rows, { get(a, k) { if (typeof k === 'string' && /^[0-9]+$/.test(k) && a[k]) sh.row = a[k].no; return a[k]; } }), shown = LAYOUTS[name](sh, { ...b, rows }); // her nesnenin hangi satır için çizildiği
  spoil?.(sh);
  const P = buildProposal((await startCheck(sh.doc, { raw: true, spaces: [''] }).done).docs);
  const out = { boards: P.boards.length, ok: 0, ask: 0, miss: {}, wrong: [], doubt: [], lost: [], ghost: [], P };
  const see = (at, c, good, field, want) => {
    if (!c || c.state === 'none' || c.v == null) { if (want) out.miss[field] = (out.miss[field] || 0) + 1; return; }
    if (good === null) { out.miss[field] = (out.miss[field] || 0) + 1; return; }
    if (good) { out[c.state === 'ok' ? 'ok' : 'ask']++; return; }
    (c.state === 'ok' ? out.wrong : out.doubt).push(`${at} ${field}: "${c.text}" → ${JSON.stringify(c.v)}`);
  };
  const left = new Set(b.rows);
  for (const B of P.boards) {
    see('pano', B.name, B.name.v === b.name, 'name', true);
    see('pano', B.head.main, B.head.main?.v?.In === b.main, 'main', shown.includes('main'));
    for (const k of ['mainRcd', 'feedCable', 'feedL', 'feedBreaker', 'parent', 'volt']) see('pano', B.head[k], false, k, false); // bu düzenlerde yazmaz
    for (const q of B.rows) {
      // satır, yazılarının hangi satır için çizildiğinden bulunur (çoğunluk); bütünü tek nesne olan cetvelde numarasından
      const votes = {}; for (const c of Object.values(q.cells)) for (const id of c.v == null ? [] : c.ids) { const n = sh.of.get(id); if (n != null) votes[n] = (votes[n] || 0) + 1; }
      const whole = name === 'tabloBirlesik' || name === 'blokSatir', no = whole ? +q.cells.no.v : +Object.entries(votes).sort((x, y) => y[1] - x[1])[0]?.[0], r = b.rows.find((x) => x.no === no);
      if (!r || !left.has(r)) { out.ghost.push(JSON.stringify(Object.fromEntries(Object.entries(q.cells).filter(([, c]) => c.v != null).map(([k, c]) => [k, c.text])))); continue; }
      left.delete(r);
      const c = q.cells, at = `${r.no}`, has = (f) => shown.includes(f);
      see(at, c.no, +String(c.no.v).replace(/^L/, '') === r.no, 'no', true);
      see(at, c.desc, r.spare ? /^YEDEK$/i.test(c.desc.v) : String(c.desc.v).trim() === r.desc, 'desc', !r.spare);
      see(at, c.breaker, c.breaker.v?.In == null ? null : c.breaker.v.In === r.In && (c.breaker.v.curve == null || c.breaker.v.curve === r.curve), 'In', has('In'));
      if (c.breaker.v?.In != null && c.breaker.v.curve == null && has('curve')) out.miss.curve = (out.miss.curve || 0) + 1;
      see(at, c.rcd, c.rcd.v?.idn === r.rcd, 'rcd', has('rcd') && r.rcd > 0);
      see(at, c.cable, !r.spare && c.cable.v?.S === r.S && (c.cable.v.cores == null || c.cable.v.cores === r.cores), 'cable', !r.spare);
      see(at, c.P, !r.spare && Math.abs(c.P.v - r.P) < 0.002, 'P', !r.spare);
      see(at, c.L, !r.spare && c.L.v === r.L, 'L', has('L') && !r.spare);
      see(at, c.phase, c.phase.v?.n === (r.three ? 3 : 1) && (!c.phase.v?.ph || r.three || c.phase.v.ph === `L${r.ph}`), 'phase', has('phase'));
    }
  }
  out.lost = [...left].map((r) => r.no);
  return out;
}
