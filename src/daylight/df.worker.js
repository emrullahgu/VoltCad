// Gün ışığı faktörü işçisi (Dalga 4, dl-df-splitflux): ızgara noktalarında gök bileşeni (SC) ve dış yansıyan bileşen
// (ERC) ana iş parçacığı dışında. İstemci: src/daylight/df.js createDfClient (işçi yoksa aynı kod ana iş parçacığında
// zaman dilimli çalışır). Protokol (df.js createDfHandler): gelen {id, cmd:'grid', points, normal?, windows, irc?,
// obstructions?, opts?} | {id, cmd:'cancel'}; giden {id, type:'progress', done, total} … {id, type:'done', result} |
// {id, type:'error', error}. Sonuçtaki tipli diziler aktarılır. Belge: docs/features/daylight-df.md
import { createDfHandler } from './df.js';

self.onmessage = createDfHandler((msg, transfer) => self.postMessage(msg, transfer || []));
