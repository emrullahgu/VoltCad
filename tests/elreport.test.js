import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { newPanel } from '../src/panel.js';
import { electricalReport } from '../src/elreport.js';

let hasPoppler = true;
try { execFileSync('pdftotext', ['-v'], { stdio: 'pipe' }); } catch { hasPoppler = false; }

test('elektrik hesap raporu PDF: kapak, özet, cetveller, ayrıntılar, uygunsuzluklar', { skip: !hasPoppler && 'poppler yok' }, async () => {
  const a = newPanel(); a.name = 'ADP'; a.Ze = 0.2; a.Ik3 = 8; a.Icn = 6;
  const b = newPanel(); b.name = 'TP-1'; b.parent = 'ADP'; b.feeder = { cable: 'NYY 5x10', L: 30, S: 10, mat: 'Cu' };
  b.circuits[1].In = 32; // 2,5 mm² için Iz′ yetersiz
  const bytes = await electricalReport([a, b], { project: 'Örnek Konut Şişli', author: 'Elk. Müh.', date: '27.11.2026' });
  const file = '/tmp/vc_report.pdf';
  fs.writeFileSync(file, bytes);
  const info = execFileSync('pdfinfo', [file]).toString();
  const pages = +/Pages:\s+(\d+)/.exec(info)[1];
  assert.ok(pages >= 3, info);
  const txt = execFileSync('pdftotext', ['-layout', file, '-']).toString();
  for (const s of ['HESAP RAPORU', 'Örnek Konut Şişli', 'Genel kabuller', 'Proje özeti', 'ADP panosu', 'TP-1 panosu', 'Devre hesap ayrıntıları', 'Uygun değil', 'Ik3 8 kA > Icn 6 kA', 'Sayfa 1 /'])
    assert.ok(txt.includes(s), `eksik: ${s}`);
  assert.ok(/TP-1 \/ devre 2 .*In > Iz/.test(txt), 'Iz uygunsuzluğu listelenir');
});
