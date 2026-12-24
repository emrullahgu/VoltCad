// Dosya açma sırası: komut satırı, ikinci örnek, Finder ve sürükle-bırak birden çok dosyayı art arda gönderir.
// Ayrıştırıcı işçi aynı anda tek dosyanın geometrisini hazırlar; koşut açılışlar birbirini kesip bekletirdi (ilk dosya
// sonuncudan sonra, saniyelerce gecikmeyle açılıyordu) ve aynı dosya iki sekmede açılabilirdi. Dosyalar geliş sırasıyla açılır.

/** fn çağrılarını sıraya koyar; biri hata verse de sıradaki çalışır. Dönüş, o çağrının kendi sonucudur. */
export function serialQueue() {
  let tail = Promise.resolve();
  return (fn) => {
    const run = tail.then(fn);
    tail = run.then(() => {}, () => {});
    return run;
  };
}
