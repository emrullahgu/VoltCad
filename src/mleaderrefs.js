// MULTILEADER / LEADER nesnesinin başvurduğu bloklar: yerel içerik bloğu (e._ml), dosyadan okunan içerik ve ok bloğu (e._mlr, e._lar).
// Temizleme, blok yazma, kopyalama ve silme denetimleri kullanır; yazılı ada göre blok yoksa çağıran atlar.
// SPDX-License-Identifier: GPL-3.0-or-later
export const mlBlockRefs = (e) => (e && (e._ml || e._mlr || e._lar) ? [...new Set([e._ml?.ins?.name, e._ml?.block, e._mlr?.ins?.name, e._mlr?.block, e._mlr?.arrow, e._lar?.b].filter((x) => typeof x === 'string' && x))] : []);
