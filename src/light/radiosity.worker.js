// Radyozite işçisi (Dalga 2d-L9): oda yamalarında doğrudan bileşen + ilerlemeli iyileştirme ana iş parçacığı dışında.
// İstemci: src/light/radiosity.js createRadiositySolver (işçi yoksa aynı kod ana iş parçacığında zaman dilimli çalışır).
// Protokol (radiosity.js createWorkerHandler): gelen {id, cmd:'solve', room, groups, opts} | {id, cmd:'cancel'};
// giden {id, type:'progress', …} … {id, type:'done', result} | {id, type:'error', error}. Sonuç tipli dizileri aktarılır.
import { createWorkerHandler } from './radiosity.js';

self.onmessage = createWorkerHandler((msg, transfer) => self.postMessage(msg, transfer || []));
