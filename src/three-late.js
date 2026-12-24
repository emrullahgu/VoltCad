// three.js, 3B görünüm (src/view3d.js, dinamik yüklenir) açılınca verilir. Görünüm yokken çalışmayan 3B seçim ve tutamaç modülleri
// motoru buradan alır; kendileri içe aktarsaydı 0,4 MB'lık motor her açılışta (web görüntüleyicide de) inerdi.
export let THREE = null;
export const setThree = (m) => { THREE = m; };
