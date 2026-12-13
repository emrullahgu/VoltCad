// IFC içe aktarma işçisi (Dalga 3, ifcin): STEP okuma, geometri, mahal ayak izleri ve kat kesiti ana iş parçacığı dışında.
// Protokol ve istemci: src/ifc/loader.js (createIfcHandler / createIfcClient). Ağlar transfer listesiyle (kopyasız) döner.
// Belge: docs/features/ifcin.md
import { createIfcHandler } from './loader.js';

self.onmessage = createIfcHandler((msg, transfer) => self.postMessage(msg, transfer || []), { slice: 50 });
