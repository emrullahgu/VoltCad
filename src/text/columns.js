// SPDX-License-Identifier: GPL-3.0-or-later
// DXF 2004: ilk sekiz yükseklik eski _mtcol kaydında, kalanlar sıralı ek kayıtlarda.
const CHUNK = 8;

export function columnData(e, put) {
  if (e.type !== 'MTEXT' || !(e.columnType > 0 || e.columnCount > 1)) return;
  const heights = e.columnHeights || [];
  const header = [e.columnType || 1, e.columnCount || 0, e.columnGutter || 0, e.columnWidth || 0];
  for (let i = CHUNK; i < heights.length; i += CHUNK) put('_mtcol' + i / CHUNK, heights.slice(i, i + CHUNK).join(' '));
  return header.concat(heights.slice(0, CHUNK)).join(' ');
}

export function restoreColumns(e, v, data) {
  if (e.type !== 'MTEXT') return;
  const a = String(v).split(' ').map(Number);
  if (a.length < 4 || !a.every(Number.isFinite)) return;
  e.columnType = a[0];
  if (a[1]) e.columnCount = a[1];
  e.columnGutter = a[2];
  e.columnWidth = a[3];
  if (a.length <= 4) return;
  e.columnHeights = a.slice(4);
  for (let i = 1; data?.has('_mtcol' + i); i++) {
    const more = String(data.get('_mtcol' + i)).split(' ').map(Number);
    if (!more.every(Number.isFinite)) break;
    e.columnHeights.push(...more);
  }
}
