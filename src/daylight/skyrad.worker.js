// Gök radyozitesi işçisi (Dalga 4, dl-skyrad): kutu odada gök kaynaklı radyozite çözümü ve gün ışığı katsayıları ana iş
// parçacığı dışında. İstemci: src/daylight/skyrad.js createSkyradClient (işçi yoksa aynı kod ana iş parçacığında zaman
// dilimli çalışır). Protokol (skyrad.js createSkyradHandler): gelen {id, cmd:'solve'|'coefficients', room, opts?} |
// {id, cmd:'cancel'}; giden {id, type:'progress', stage, done, total} … {id, type:'done', result} | {id, type:'error',
// error}. Sonuçtaki tipli diziler aktarılır. Belge: docs/features/daylight-radiosity.md
import { createSkyradHandler } from './skyrad.js';

self.onmessage = createSkyradHandler((msg, transfer) => self.postMessage(msg, transfer || []));
