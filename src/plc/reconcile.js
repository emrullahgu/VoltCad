// PLC atama listesini tablodan (XLSX / CSV) geri okuma ve fark (reconcile) — saf mantık, DOM yok.
// Arayüz: src/ext/plcpages.js (PLCGERIOKU / PLCRECONCILE) · Model: src/plc.js · Belge: docs/features/plcpages.md
//
// Akış:
//   1. Dışa aktarılan atama listesinde (PLCDISA → XLSX, ya da bu birimin kimlikli listesi) her satırın "Kimlik" sütunu
//      vardır: kullanılan kanalda noktanın kalıcı UID'si, boş kanalda "kartUID/kanal". Kullanıcı tabloyu Excel'de düzenler.
//   2. readSheet: çalışma kitabı (src/xlsx.js readWorkbook) ya da CSV satırları okunur; sütunlar başlık adıyla eşlenir.
//   3. diffSheet: her satır UID ile modeldeki kanala eşlenir (Kimlik sütunu yoksa ya da boşsa adresle; bu durum bildirilir)
//      ve alan alan karşılaştırılır. Satırı tabloda olmayan kanal değişmez (tablodan silmek kanalı boşaltmaz; boşaltmak için
//      hücreleri temizleyin).
//   4. diffOps: farklar UID anahtarlı işlem listesine çevrilir ({op:'mod', uid, patch} · {op:'add', card, ch, patch} ·
//      {op:'del', uid}) — src/ops.js işlem biçiminin PLC modeline uyarlaması.
//   5. applyPlcOps: işlemler atomik doğrulanır; dryRun'da model değişmez, özet ve ters işlemler üretilir (önizleme). Üretilmiş
//      PLC sayfalarındaki metinler için ayrıca belge işlemleri (src/ops.js applyOps, dryRun) hazırlanır: pageTextOps.
import { LIST_COLUMNS, allocate, assignmentRows, channelFinder, deviceIndex, normalizeModel, cloneModel, cardByUid, pointKeep, pointIsEmpty, parseAddress, identProblem, cardLabel, DATA_TYPES, CARD_KINDS, SIG_TYPES } from '../plc.js';
import { readWorkbook, parseCsv } from '../xlsx.js';
import { newUid, validUid } from '../uid.js';
import { scanPages, parseMarker, validField, channelValues, normalizeState, PAGE } from './pages.js';
import { pageHash } from '../schemgen.js';
import { isCardPin } from './marks.js';
import { getTag, DT_TAG } from '../devtag.js';
import { setAttr, BN_TAG } from '../devices.js';
import { t, tOut } from '../i18n.js';

/** Karşılaştırılan alanlar: model alanı → tablo başlıkları (küçük harf, Türkçe / İngilizce) */
export const FIELDS = {
  symbol: { label: t('Sembol'), heads: ['sembol', 'symbol', 'tag', 'name'] },
  address: { label: t('Adres'), heads: ['adres', 'address'] },
  dataType: { label: t('Veri tipi'), heads: ['veri tipi', 'datatype', 'data type', 'type', 'tip'] },
  comment: { label: t('Açıklama'), heads: ['açıklama', 'aciklama', 'comment', 'description'] },
  commentEn: { label: t('Açıklama (EN)'), heads: ['açıklama (en)', 'aciklama (en)', 'comment (en)', 'description (en)'] },
  device: { label: t('Cihaz (DT)'), heads: ['cihaz (dt)', 'cihaz', 'device', 'dt'] },
  terminal: { label: t('Klemens'), heads: ['klemens', 'terminal'] },
  core: { label: t('Damar'), heads: ['damar', 'core', 'wire'] },
  spare: { label: t('Yedek'), heads: ['yedek', 'spare', 'reserve'] },
  sigType: { label: t('Sinyal'), heads: ['sinyal', 'sinyal türü', 'sinyal turu', 'signal', 'signal type', 'sigtype'] },
};
export const ID_HEADS = ['kimlik', 'uid', 'id', 'kimlik (uid)'];
/** Alanın kabul edilen başlıkları: Türkçe / İngilizce ile arayüz ve çıktı dilindeki adı (listenin kendisi çıktı dilinde yazılır) */
const headsOf = (k) => { const s = LIST_COLUMNS.find((c) => c[0] === k)[1]; return [...FIELDS[k].heads, norm(tOut(s)), norm(t(s))]; };
/** Kimliksiz boş kanalın anahtarı */
export const channelId = (cardUid, ch) => `${cardUid}/${ch}`;
export function parseChannelId(s) {
  const m = /^([A-Za-z0-9_-]{4,64})\/(\d{1,3})$/.exec(String(s ?? '').trim());
  return m ? { card: m[1], ch: +m[2] } : null;
}
const norm = (s) => String(s ?? '').trim().toLocaleLowerCase('tr').replace(/\s+/g, ' ');
const cell = (v) => (v == null ? '' : typeof v === 'object' && 'v' in v ? String(v.v ?? '') : String(v)).trim();
const truthy = (s) => /^(evet|e|yes|y|x|1|true|doğru|dogru|var|✓)$/i.test(String(s ?? '').trim()) || (!!norm(s) && norm(s) === norm(tOut('evet')));
/** Satır kimliği: nokta UID'si ya da boş kanal anahtarı */
export const rowId = (r) => r.point?.uid || channelId(r.card.uid, r.ch);
/** Dışa aktarılan listelerin kimlik sütunu başlığı */
export const ID_COLUMN = 'Kimlik';

// ---------------------------------------------------------------- tablo okuma

/**
 * Çalışma kitabı baytları ya da CSV metni / satırları → başlık eşlemeli tablo.
 * Sayfa seçimi: adı "Atama listesi" olan, yoksa Kimlik ya da Adres sütunu bulunan ilk sayfa.
 * @param {Uint8Array|string|any[][]} src
 * @returns {{sheet: string, head: string[], cols: Object<string, number>, idCol: number, rows: {line: number, cells: string[]}[]}}
 */
export function readSheet(src) {
  let sheets;
  if (Array.isArray(src)) sheets = [{ name: 'Tablo', rows: src }];
  else if (typeof src === 'string') sheets = [{ name: 'CSV', rows: parseCsv(src) }];
  else sheets = readWorkbook(src).sheets;
  const headOf = (s) => (s.rows[0] || []).map((h) => norm(cell(h)));
  const idx = (head, names) => head.findIndex((h) => names.includes(h));
  // Sayfa adı tOut('Atama listesi') ile çıktı diline çevrilir; Türkçe değilse Kimlik/Adres başlığına düşülür (bkz. tests/plcpages.test.js)
  const pick = sheets.find((s) => norm(s.name) === 'atama listesi') || sheets.find((s) => { const h = headOf(s); return idx(h, ID_HEADS) >= 0 || idx(h, headsOf('address')) >= 0; }) || sheets[0];
  if (!pick) throw new Error(t('Tablo boş'));
  const head = headOf(pick);
  const cols = {};
  for (const k of Object.keys(FIELDS)) { const i = idx(head, headsOf(k)); if (i >= 0) cols[k] = i; }
  const idCol = idx(head, ID_HEADS);
  if (idCol < 0 && cols.address == null) throw new Error(t('Tabloda "Kimlik" ya da "Adres" sütunu yok'));
  const rows = [];
  (pick.rows || []).slice(1).forEach((r, i) => { const cells = (r || []).map(cell); if (cells.some((c) => c !== '')) rows.push({ line: i + 2, cells }); });
  return { sheet: pick.name, head, cols, idCol, rows };
}

// ---------------------------------------------------------------- fark

/**
 * Tablo ↔ model farkı.
 * @param {object} m  PLC modeli
 * @param {ReturnType<readSheet>} table
 * @param {{alloc?, rows?}} o
 * @returns {{diffs: {id, uid, key, card, ch, line, label, address, kind: 'mod'|'add'|'del', fields: Object<string, [any, any]>}[],
 *   warnings: string[], unknown: {line, id}[], byAddress: number, matched: number}}
 */
export function diffSheet(m, table, o = {}) {
  const alloc = o.alloc || allocate(m);
  const rows = (o.rows || assignmentRows(m, { alloc })).filter((r) => !r.out);
  const byId = new Map(), find = channelFinder(rows, table.head);
  for (const r of rows) {
    byId.set(rowId(r), r);
    if (r.point?.uid) byId.set(channelId(r.card.uid, r.ch), r); // dışa aktarmadan sonra dolan kanal da eşlensin
  }
  const diffs = [], warnings = [], unknown = [];
  const seen = new Set();
  let byAddress = 0, matched = 0;
  for (const { line, cells } of table.rows) {
    const get = (k) => (table.cols[k] != null ? cells[table.cols[k]] ?? '' : undefined);
    const id = table.idCol >= 0 ? cells[table.idCol] || '' : '';
    let r = id ? byId.get(id) : null;
    if (!r && id) {
      if (validUid(id) || parseChannelId(id)) { unknown.push({ line, id }); warnings.push(t('Satır {line}: "{id}" kimlikli kanal modelde yok (kart silinmiş ya da başka projenin listesi)', { line, id })); continue; }
    }
    if (!r) {
      const a = String(get('address') ?? '').trim().toUpperCase();
      r = a ? find(a, cells) : null;
      if (Array.isArray(r)) { warnings.push(t('Satır {line}: "{a}" adresi birden çok kanalda ({list}) — satır atlandı; Kimlik ya da İstasyon, Kart ve Kanal sütunu gerekli', { line, a, list: r.map((x) => `${cardLabel(m, x.card)} k${x.ch}`).join(', ') })); continue; }
      if (!r) { if (a || id) { unknown.push({ line, id: id || a }); warnings.push(a ? t('Satır {line}: "{a}" adresli kanal bulunamadı', { line, a }) : t('Satır {line}: kimliksiz kanal bulunamadı', { line })); } continue; }
      byAddress++;
    }
    const key = r.key;
    if (seen.has(key)) { warnings.push(t('Satır {line}: {m} kanal {ch} tabloda birden çok kez geçiyor — ilk satır kullanıldı', { line, m: cardLabel(m, r.card), ch: r.ch })); continue; }
    seen.add(key);
    matched++;
    const fields = {};
    const cmp = (k, cur, next) => { if (next !== undefined && next !== cur) fields[k] = [cur, next]; };
    cmp('symbol', r.symbol, get('symbol'));
    cmp('comment', r.comment, get('comment'));
    cmp('commentEn', r.commentEn, get('commentEn'));
    cmp('device', r.device, get('device'));
    cmp('terminal', r.terminal, get('terminal'));
    cmp('core', r.core, get('core'));
    const sp = get('spare');
    if (sp !== undefined && truthy(sp) !== !!r.spare) fields.spare = [!!r.spare, truthy(sp)];
    const dt = get('dataType');
    if (dt !== undefined) {
      const ty = dt.toUpperCase();
      if (ty && ty !== r.dataType) { if (DATA_TYPES[ty]) fields.dataType = [r.dataTypeSet ? r.dataType : '', ty]; else warnings.push(t('Satır {line}: "{dt}" bilinen bir veri tipi değil — atlandı', { line, dt })); }
      else if (!ty && r.dataTypeSet) fields.dataType = [r.dataType, ''];
    }
    // sinyal türü: tabloda kanalın etkin değeri (nokta, yoksa kart) yazılır; kartınkine eşitse nokta kartı izler (boş)
    const sg = get('sigType');
    if (sg !== undefined) {
      const raw = sg.trim();
      const cur = r.point?.sigType || '';
      if (raw && raw.toLowerCase() !== String(r.sigType || '').toLowerCase()) {
        const st = Object.keys(SIG_TYPES).find((k) => k.toLowerCase() === raw.toLowerCase());
        if (!st) warnings.push(t('Satır {line}: "{raw}" bilinen bir sinyal türü değil ({SIG_TYPES}) — atlandı', { line, raw, SIG_TYPES: Object.keys(SIG_TYPES).join(', ') }));
        else {
          const want = st === r.card.sigType ? '' : st;
          if (want !== cur) fields.sigType = [cur, want];
          if (r.card.sigType && SIG_TYPES[st] !== SIG_TYPES[r.card.sigType]) warnings.push(t('Satır {line}: {sig} sinyali {sigType} kartına uymuyor (PLC denetimi uyarır)', { line, sig: st, sigType: r.card.sigType }));
        }
      } else if (!raw && cur) fields.sigType = [cur, ''];
    }
    const ad = get('address');
    if (ad !== undefined) {
      const a = ad.trim();
      const curManual = r.point?.addr || '';
      if (a && a.toUpperCase() !== String(r.address || '').toUpperCase()) {
        if (a.toUpperCase() === String(r.autoAddress || '').toUpperCase()) fields.addr = [curManual, ''];
        else if (parseAddress(a)) fields.addr = [curManual, a];
        else warnings.push(t('Satır {line}: "{a}" geçerli bir doğrudan adres değil (IEC 61131-3 6.5.5) — atlandı', { line, a }));
      } else if (!a && curManual) fields.addr = [curManual, ''];
    }
    if (fields.symbol && fields.symbol[1] && identProblem(fields.symbol[1])) warnings.push(t('Satır {line}: "{symbol}" geçerli tanımlayıcı değil ({symbol2})', { line, symbol: fields.symbol[1], symbol2: identProblem(fields.symbol[1]) }));
    if (!Object.keys(fields).length) continue;
    // ortaya çıkacak noktanın boş olup olmadığı → işlem türü
    const base = r.point ? { ...r.point } : { symbol: '', comment: '', commentEn: '', device: '', fnUid: '', terminal: '', core: '', spare: false, addr: '', dataType: '', sigType: '', current: null, dir: null };
    const nextP = { ...base };
    for (const [k, [, v]] of Object.entries(fields)) nextP[k] = v;
    const kind = !r.point ? 'add' : pointIsEmpty(nextP) && !pointKeep(r.card, nextP) ? 'del' : 'mod';
    if (kind === 'add' && pointIsEmpty(nextP)) continue;
    diffs.push({ id: rowId(r), uid: r.point?.uid || '', key, card: r.card.uid, ch: r.ch, line, label: `${cardLabel(m, r.card)} k${r.ch}`, address: r.address, kind, fields });
  }
  return { diffs, warnings, unknown, byAddress, matched };
}

/** Farklar → UID anahtarlı işlem listesi */
export function diffOps(diffs) {
  return diffs.map((d) => {
    const patch = Object.fromEntries(Object.entries(d.fields).map(([k, [, v]]) => [k, v]));
    if (d.kind === 'add') return { op: 'add', card: d.card, ch: d.ch, patch };
    if (d.kind === 'del') return { op: 'del', uid: d.uid };
    return { op: 'mod', uid: d.uid, patch };
  });
}

// ---------------------------------------------------------------- işlemler (atomik, dryRun)

const PATCH_KEYS = new Set(['symbol', 'dataType', 'comment', 'commentEn', 'device', 'fnUid', 'terminal', 'core', 'spare', 'addr', 'sigType', 'current', 'dir']);
const blankPoint = (card, ch) => ({ uid: newUid(), card, ch, dir: null, symbol: '', dataType: '', comment: '', commentEn: '', device: '', fnUid: '', terminal: '', core: '', spare: false, addr: '', sigType: '', current: null });

/**
 * PLC noktalarına işlem listesi uygular (saf: girdi model değişmez). Toplu işlem atomiktir: tek hata varsa model döndürülmez.
 * @param {object} m  model
 * @param {object[]} ops  {op:'mod', uid, patch} · {op:'add', card, ch, patch, uid?} · {op:'del', uid}
 * @param {{dryRun?: boolean}} opts
 * @returns {{ok, dryRun, noop, model?, summary: {added, modified, deleted, fields: Object<string, number>}, inverse: object[], errors?: object[]}}
 */
export function applyPlcOps(m, ops, opts = {}) {
  const errors = [];
  if (!Array.isArray(ops)) return { ok: false, errors: [{ index: -1, message: t('ops bir dizi olmalı') }] };
  const n = cloneModel(m);
  const byUid = new Map(n.points.map((p) => [p.uid, p]));
  const at = new Map(n.points.map((p) => [`${p.card}|${p.ch}`, p]));
  const summary = { added: 0, modified: 0, deleted: 0, fields: {} };
  const inverse = [];
  const count = (patch) => { for (const k of Object.keys(patch)) summary.fields[k] = (summary.fields[k] || 0) + 1; };
  const checkPatch = (patch) => {
    if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw new Error(t('patch bir nesne olmalı'));
    for (const k of Object.keys(patch)) if (!PATCH_KEYS.has(k)) throw new Error(t('Bilinmeyen alan: {k}', { k }));
    if (patch.dataType && !DATA_TYPES[String(patch.dataType).toUpperCase()]) throw new Error(t('Geçersiz veri tipi: {dataType}', { dataType: patch.dataType }));
    if (patch.addr && !parseAddress(patch.addr)) throw new Error(t('Geçersiz adres: {addr}', { addr: patch.addr }));
  };
  ops.forEach((o, i) => {
    try {
      if (!o || typeof o !== 'object') throw new Error(t('işlem bir nesne olmalı'));
      if (o.op === 'mod') {
        const p = byUid.get(o.uid);
        if (!p) throw new Error(t('Nokta bulunamadı: {uid}', { uid: o.uid }));
        checkPatch(o.patch);
        const back = {};
        for (const k of Object.keys(o.patch)) back[k] = p[k];
        Object.assign(p, o.patch);
        inverse.unshift({ op: 'mod', uid: p.uid, patch: back });
        summary.modified++; count(o.patch);
      } else if (o.op === 'add') {
        const c = cardByUid(n, o.card);
        if (!c || !CARD_KINDS[c.kind].io) throw new Error(t('G/Ç kartı bulunamadı: {card}', { card: o.card }));
        const ch = o.ch;
        if (!Number.isInteger(ch) || ch < 0 || ch >= c.channels) throw new Error(t('Kanal kart dışında: {ch}', { ch }));
        if (at.has(`${c.uid}|${ch}`)) throw new Error(`Kanal dolu: ${cardLabel(n, c)} k${ch}`);
        checkPatch(o.patch);
        if (o.uid != null && (!validUid(o.uid) || byUid.has(o.uid))) throw new Error(t('Geçersiz ya da kullanılan UID: {uid}', { uid: o.uid }));
        const p = { ...blankPoint(c.uid, ch), ...(o.uid ? { uid: o.uid } : {}), ...o.patch };
        n.points.push(p); byUid.set(p.uid, p); at.set(`${c.uid}|${ch}`, p);
        inverse.unshift({ op: 'del', uid: p.uid });
        summary.added++; count(o.patch);
      } else if (o.op === 'del') {
        const p = byUid.get(o.uid);
        if (!p) throw new Error(t('Nokta bulunamadı: {uid}', { uid: o.uid }));
        n.points = n.points.filter((x) => x !== p);
        byUid.delete(p.uid); at.delete(`${p.card}|${p.ch}`);
        const { uid, card, ch, ...rest } = p;
        inverse.unshift({ op: 'add', uid, card, ch, patch: Object.fromEntries(Object.entries(rest).filter(([k]) => PATCH_KEYS.has(k))) });
        summary.deleted++;
      } else throw new Error(t('Bilinmeyen işlem: {op}', { op: o.op }));
    } catch (err) { errors.push({ index: i, op: o?.op ?? null, message: err.message }); }
  });
  if (errors.length) return { ok: false, dryRun: !!opts.dryRun, errors, summary, inverse: [] };
  // boşalan noktalar atılır (setPoint ile aynı kural)
  n.points = n.points.filter((p) => pointKeep(cardByUid(n, p.card), p));
  const model = normalizeModel(n);
  const noop = JSON.stringify(model) === JSON.stringify(normalizeModel(m));
  // dryRun: `model` verilmez (yanlışlıkla yazılmasın); önizleme için `preview` her zaman döner
  return { ok: true, dryRun: !!opts.dryRun, noop, summary, inverse, ...(opts.dryRun ? {} : { model }), preview: model };
}

/** Özet metni: "3 değişiklik (2 sembol, 1 açıklama) · 1 yeni · 0 silinen" */
export function describeSummary(s) {
  const f = Object.entries(s.fields || {}).map(([k, v]) => `${v} ${(FIELDS[k] || { label: k === 'addr' ? 'adres' : k }).label.toLocaleLowerCase('tr')}`).join(', ');
  return t('{modified} değişen{f} · {added} yeni · {deleted} boşaltılan kanal', { modified: s.modified, f: f ? ` (${f})` : '', added: s.added, deleted: s.deleted });
}

// ---------------------------------------------------------------- üretilmiş sayfa metinleri

const paperOf = (md, L) => (typeof md.paperDoc === 'function' ? md.paperDoc(L) : L._doc);
/**
 * Yeni modele göre üretilmiş PLC sayfalarındaki tek değerli metinlerin (_plcf), kart ucu adlarının (BN) ve başlıktaki adres aralığının güncellenmesi:
 * belge başına src/ops.js işlemleri ({op:'mod', uid, patch:{text | attribs}}) ve ham değişiklikler.
 * Yapısal değişiklik (yedek işareti, kanal türü) metinle güncellenemez → `stale` sayfalar (PLCSAYFA ile yeniden üretin).
 * @returns {{docs: {L, pd, pid, ops: object[], changes: object[]}[], stale: string[], texts: number}}
 */
export function pageTextOps(md, next) {
  const alloc = allocate(next);
  const all = assignmentRows(next, { alloc, devices: deviceIndex(md) }); // cihazsız okunursa sayfadaki "sayfa/sütun" başvuruları silinirdi
  const rows = new Map(all.map((r) => [`${r.card.uid}|${r.ch}`, r]));
  const byCard = new Map();
  for (const r of all) { if (!byCard.has(r.card.uid)) byCard.set(r.card.uid, []); byCard.get(r.card.uid).push(r); }
  const docs = [], stale = new Set();
  let texts = 0;
  for (const p of scanPages(md)) {
    if (!p.card) continue;
    const pd = paperOf(md, p.L);
    const ops = [], changes = [];
    const spareSeen = new Map();
    const own = (byCard.get(p.card) || []).filter((r) => !r.out && r.ch >= (p.from ?? 0) && r.ch <= (p.to ?? -1)), a0 = own[0]?.address, a1 = own[own.length - 1]?.address;
    for (const id of pd.order || []) {
      const it = pd.items.get(id);
      const e = it?.e;
      const mk = parseMarker(e?._plcpg);
      if (!mk || mk.pid !== p.pid) continue;
      const push = (patch, after) => {
        if (!validUid(e.uid)) { stale.add(p.L.name); return; }
        ops.push({ op: 'mod', uid: e.uid, patch }); changes.push({ id, before: structuredClone(e), after }); texts++;
      };
      if (mk.ch == null) { // başlığın alt satırı: "… ilk adres…son adres …"
        if (e.type !== 'TEXT' || Math.abs((e.startPoint?.y ?? 0) - PAGE.subY) > 1e-6 || !a0 || !a1) continue;
        const v = String(e.text ?? '').replace(/\S+…\S+/, () => `${a0}…${a1}`);
        if (v !== e.text) push({ text: v }, { ...structuredClone(e), text: v });
        continue;
      }
      const r = rows.get(`${p.card}|${mk.ch}`);
      if (!r) { stale.add(p.L.name); continue; }
      if (e.type === 'TEXT' && e.text === 'YEDEK') spareSeen.set(mk.ch, true);
      if (isCardPin(e)) { // kullanıcı makrosundaki saha klemensi (başka DT) kart ucu değildir
        const vals = channelValues(next, r), after = structuredClone(e);
        if (getTag(e, DT_TAG) === vals.KARTDT && getTag(e, BN_TAG) !== vals.UC && setAttr(after, BN_TAG, vals.UC)) push({ attribs: after.attribs }, after);
        continue;
      }
      if (!validField(e._plcf)) continue;
      const v = channelValues(next, r)[e._plcf];
      if (v === undefined || String(e.text ?? '') === v) continue;
      push({ text: v }, { ...structuredClone(e), text: v });
    }
    // yedek işareti değişen kanal → yapı değişir
    for (const r of byCard.get(p.card) || []) if (r.ch >= (p.from ?? 0) && r.ch <= (p.to ?? -1) && !!r.spare !== !!spareSeen.get(r.ch)) stale.add(p.L.name);
    if (ops.length) docs.push({ L: p.L, pd, pid: p.pid, ops, changes });
  }
  return { docs, stale: [...stale], texts };
}

/** Değişiklik sonrası sayfa içerik özetleri (kayıtlardaki hash güncellensin: elle değişmiş sayılmasın). Zaten elle değiştirilmiş sayfanın özeti kalır: koruması sürer */
export function hashesAfter(md, docs) {
  const st = normalizeState(md.vcPlcPages);
  for (const d of docs) {
    const items = new Map(d.pd.items);
    for (const c of d.changes) items.set(c.id, { ...items.get(c.id), e: c.after });
    const rec = st.pages.find((r) => r.pid === d.pid);
    if (rec && rec.hash === pageHash(d.pd)) rec.hash = pageHash({ order: d.pd.order, items });
  }
  return st;
}
