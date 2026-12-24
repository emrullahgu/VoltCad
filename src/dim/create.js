// SPDX-License-Identifier: GPL-3.0-or-later
// DIMASSOC yalnız yeni ölçüleri etkiler. Kopyalama, yapıştırma ve dosya açma bu yoldan geçmez.
import { getHost, getSysvar } from '../ext-api.js';
import { effectiveStyle } from '../dimstyle.js';
import { moveDimText } from './edit.js';
import { explodeEntity } from '../modify.js';
import { t } from '../i18n.js';

export function manualTextPosition(ed, e) {
  const doc = getHost()?.modelDoc || ed.doc;
  return !!doc._dimStyles && !!effectiveStyle(doc).DIMUPT && (!e.text || !!e.text.trim());
}

export function positionedText(e, p) {
  return moveDimText(structuredClone(e), { x: p[0], y: p[1] });
}

/** Yeni ölçülerin belgeye girecek nesneleri: DIMASSOC 0'da parçaları */
export function dimEntities(doc, dims) {
  if (getSysvar('DIMASSOC', 2) !== 0) return dims;
  const entities = [];
  for (const dim of dims) {
    const parts = explodeEntity(doc, dim);
    if (!parts?.length) throw new Error(t('Ölçü parçalanamadı.'));
    entities.push(...parts);
  }
  return entities;
}

export const addDimensions = (doc, label, dims) => doc.addEntities(label, dimEntities(doc, dims));
