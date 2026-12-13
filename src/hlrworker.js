// HLR modül işçisi (FLATSHOT / DUZGORUNUS): src/hlr.js computeHLR'yi ana iş parçacığı dışında çalıştırır.
// İleti: {id, input} → {id, ok, result | error}. İstemci: src/hlr.js createHlrClient.
import { handleHlrMessage } from './hlr.js';

self.onmessage = (e) => handleHlrMessage(e.data, (m) => self.postMessage(m));
