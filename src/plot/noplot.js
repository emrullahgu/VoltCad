/** Katman çizdirilir mi: "Yazdırma" kapalı katmanlar ve DEFPOINTS çizdirilmez (AutoCAD) */
export const isPlotLayer = (name, L) => !(L?.plot === false || /^defpoints$/i.test(String(name ?? '')));
/** İlkelin içinden geçtiği iç içe blok katmanlarından (geometry.js via) biri koşula uyuyor mu */
export const viaSome = (p, test) => (p.via === undefined ? false : typeof p.via === 'string' ? !!test(p.via) : p.via.some((n) => test(n)));
