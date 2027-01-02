// Çapraz kontrol işçisi: düz listeleri parça parça alır, okur ve karşılaştırır; pencere bu sırada donmaz. Metin üretmez (çeviri ana iş parçacığında).
// İletiler: {head: S} yeni çizim alanı · {key, items} o alanın dizisine ekle · {go: {project, areas, raw}} başla (raw: yalnız belgeler). Yanıt: {stage, k, n} · {result} · {error}
import { checkSteps, docSteps } from './read.js';

const spaces = [];
self.onmessage = (ev) => {
  const m = ev.data;
  if (m.head) { spaces.push(m.head); return; }
  if (m.key) { const l = spaces[spaces.length - 1][m.key]; for (const x of m.items) l.push(x); return; }
  try {
    const g = (m.go.raw ? docSteps : checkSteps)(spaces, m.go);
    for (;;) { const r = g.next(); if (r.done) { self.postMessage({ result: r.value }); return; } self.postMessage(r.value); }
  } catch (err) { self.postMessage({ error: String(err?.message || err) }); }
};
