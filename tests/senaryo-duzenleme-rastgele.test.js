// Rastgele düzenleme oturumları (sabit tohumlar): her komuttan sonra belge tutarlı, geri al / yinele birebir, kilitli katman korunur,
// KIRP / UZAT / KOPAR / BİRLEŞTİR / PARÇALA sonucu kaynak geometrinin üstünde. Uzun arama: VOLTCAD_TOHUM=1-5000 node --test <bu dosya>
import test from 'node:test';
import { session } from './senaryo/kos.mjs';

console.warn = () => {};
const [a, b] = (process.env.VOLTCAD_TOHUM || '1-60').split('-').map(Number);
const GEO = ['TRIM', 'BREAK', 'BREAKATPOINT', 'EXTEND', 'JOIN', 'REVERSE', 'EXPLODE', 'BURST', 'ERASE', 'OVERKILL', 'FILLET'];
const PANO = ['COPY', 'MIRROR', 'ARRAYRECT', 'GROUP', 'UNGROUP', 'COPYCLIP', 'PASTECLIP', 'PASTEORIG', 'PASTEBLOCK', 'CUTCLIP', 'ERASE', 'OOPS', 'TRIM', 'SPLINEDIT'];

test(`rastgele oturum: bütün komutlar (tohum ${a}–${b})`, async () => { for (let s = a; s <= b; s++) await session(s); });
test('rastgele oturum: geometri komutları', async () => { for (let s = a; s <= b; s++) await session(s, { cmds: GEO }); });
test('rastgele oturum: kopya, pano, grup, OOPS', async () => { for (let s = a; s <= b; s++) await session(s, { cmds: PANO }); });
// daha önce hata bulan tohumlar
test('rastgele oturum: bulunan hataların tohumları', async () => { for (const s of [283, 303, 798, 990, 1225, 2718, 2915, 10052, 10403]) { await session(s); await session(s, { cmds: GEO }); } });
// art arda kırpılan yay ve elips yayında açıklığı ~0 kalan parça tam elips / daire olarak çiziliyordu
test('rastgele oturum: art arda KIRP, kısalan yaylar', async () => {
  for (let s = 40; s <= 70; s++) await session(s, { cmds: ['TRIM', 'TRIM', 'TRIM', 'MIRROR', 'BREAK', 'OOPS', 'EXTEND', 'SCALE', 'ROTATE'], steps: 20, types: ['earc', 'ellipse', 'poly2d', 'line', 'arc', 'pline', 'spline', 'splineFit'], at: [0, 0] });
});
