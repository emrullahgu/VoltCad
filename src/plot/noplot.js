/** Katman çizdirilir mi: "Yazdırma" kapalı katmanlar ve DEFPOINTS çizdirilmez (AutoCAD) */
export const isPlotLayer = (name, L) => !(L?.plot === false || /^defpoints$/i.test(String(name ?? '')));
