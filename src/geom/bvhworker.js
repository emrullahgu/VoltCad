// Ortak BVH ışın sorgu işçisi (Dalga 3, bvhcommon): sahne → BVH önbelleği; raycast / closest / plane sorguları ana iş
// parçacığı dışında. Protokol ve istemci: src/geom/bvhservice.js (createBvhHandler / createBvhClient). Sonuç tipli
// dizileri transfer listesiyle (kopyasız) döner. Belge: docs/features/bvhcommon.md
import { createBvhHandler } from './bvhservice.js';

self.onmessage = createBvhHandler((msg, transfer) => self.postMessage(msg, transfer || []));
