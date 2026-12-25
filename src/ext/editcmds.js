// Ü3.4 — Düzenleme komutları: BREAKATPOINT, BLEND, BURST. Araçlar: src/commands/ (modify.js, blend.js, explode.js)
// Belge: docs/features/duzenleme-secenekleri.md
import { registerCommand, registerTool, registerAction, registerCommitHook } from '../ext-api.js';
import { breakTool } from '../commands/modify.js';
import { blendTool } from '../commands/blend.js';
import { explodeCommand } from '../commands/explode.js';
import { splineditTool } from '../commands/splinedit.js';
import { oops, trackErased } from '../oops.js';
import { endCommand } from '../selection.js';

registerCommand(['BREAKATPOINT', 'NOKTADANKOPAR'], 'breakatpoint');
registerTool('breakatpoint', (ed) => breakTool(ed, true));
registerCommand(['BLEND', 'GECISEGRISI'], 'blend');
registerTool('blend', (ed) => blendTool(ed));
registerCommand(['BURST', 'YAZIYAPARCALA'], 'burst');
registerAction('burst', (ed) => { const ids = [...ed.sel]; endCommand(ed); explodeCommand(ed, ids, { burst: true }); }, { needsSel: true });
registerCommand(['SPLINEDIT', 'SPE', 'SPLINEDUZENLE'], 'splinedit');
registerTool('splinedit', (ed) => splineditTool(ed));
// OOPS: son SİL / BLOK / WBLOCK ile silinenler geri gelir, sonraki işlemler korunur
registerCommand(['OOPS', 'SILINENIGETIR'], 'oops');
registerAction('oops', (ed, app) => oops(ed, app));
registerCommitHook(trackErased);
