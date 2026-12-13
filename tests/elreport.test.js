import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { newPanel } from '../src/panel.js';
import { electricalReport } from '../src/elreport.js';
import { hasPdftotext, hasPdfinfo, pdfPageInfo, tmpFile } from './_env.js';

const hasPoppler = hasPdftotext();

test('elektrik hesap raporu PDF: kapak, özet, cetveller, ayrıntılar, uygunsuzluklar', { skip: !hasPoppler && 'poppler yok' }, async () => {
  const a = newPanel(); a.name = 'ADP'; a.Ze = 0.2; a.Ik3 = 8; a.Icn = 6;
  const b = newPanel(); b.name = 'TP-1'; b.parent = 'ADP'; b.feeder = { cable: 'NYY 5x10', L: 30, S: 10, mat: 'Cu' };
  b.circuits[1].In = 32; // 2,5 mm² için Iz′ yetersiz
  const bytes = await electricalReport([a, b], { project: 'Örnek Konut Şişli', author: 'Elk. Müh.', date: '27.11.2026' });
  const file = tmpFile('vc_report.pdf');
  fs.writeFileSync(file, bytes);
  const pages = pdfPageInfo(bytes).count;
  assert.ok(pages >= 3, `sayfa: ${pages}`);
  if (hasPdfinfo()) assert.equal(+/Pages:\s+(\d+)/.exec(execFileSync('pdfinfo', [file]).toString())[1], pages);
  const txt = execFileSync('pdftotext', ['-layout', file, '-']).toString();
  for (const s of ['HESAP RAPORU', 'Örnek Konut Şişli', 'Genel kabuller', 'Proje özeti', 'ADP panosu', 'TP-1 panosu', 'Devre hesap ayrıntıları', 'Uygun değil', 'Ik3 8 kA > Icn 6 kA', 'Sayfa 1 /'])
    assert.ok(txt.includes(s), `eksik: ${s}`);
  assert.ok(/TP-1 \/ devre 2 .*In 32 A > Iz/.test(txt), 'Iz uygunsuzluğu listelenir');
});

test('rapor: IEC 60909 kısa devre bölümü ve zincirden Ik3', { skip: !hasPoppler && 'poppler yok' }, async () => {
  const a = newPanel(); a.name = 'ADP'; a.Icn = 10; a.feeder = { cable: 'NYY 3x240+120', L: 20, S: 240, mat: 'Cu' };
  const b = newPanel(); b.name = 'TP-1'; b.parent = 'ADP'; b.Icn = 6; b.feeder = { cable: 'NYY 5x16', L: 30, S: 16, mat: 'Cu' };
  const bytes = await electricalReport([a, b], { project: 'Kısa devre' }, { SkQ: 500, Sr: 1000, uk: 6, Pk: 10, Ur: 400, c: 1.1 });
  const file = tmpFile('vc_report_sc.pdf');
  fs.writeFileSync(file, bytes);
  const txt = execFileSync('pdftotext', ['-layout', file, '-']).toString();
  assert.ok(txt.includes('Kısa devre hesabı (IEC 60909-0)'));
  assert.ok(/Trafo AG barası\s+I"k3 = 25,3/.test(txt), 'trafo barası 25,3 kA');
  assert.ok(/ADP: kesme kapasitesi Ik3 [\d,]+ kA > Icn 10 kA/.test(txt), 'ADP Icn yetersiz listelenir');
});
