import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { CadDocument } from '../src/document.js';
import { frameEntities, scaleText, TB_TAGS } from '../src/titleblock.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { ezdxfPython, tmpFile } from './_env.js';

test('antet: çerçeve ISO 5457 boşlukları, öznitelikler, ölçek metni, DXF', () => {
  const doc = new CadDocument();
  const [frame, ins] = frameEntities(doc, 420, 297, { PROJE: 'Deneme', OLCEK: '1/50' });
  assert.deepEqual(frame.vertices.map((v) => [v.x, v.y]), [[20, 10], [410, 10], [410, 287], [20, 287]]);
  assert.equal(ins.attribs.length, TB_TAGS.length);
  const pr = ins.attribs.find((a) => a.tag === 'PROJE');
  assert.equal(pr.text, 'Deneme');
  // antet sağ alt köşede: taban noktası sağ alt (410,10); PROJE yazısı x = 410-180+1,5
  assert.ok(Math.abs(pr.startPoint.x - (410 - 180 + 1.5)) < 1e-9);
  assert.equal(scaleText([{ viewHeight: 10, height: 200 }], 1000), '1/50');
  doc.layouts.push({ name: 'P1', tab: 1, min: { x: 0, y: 0 }, max: { x: 420, y: 297 }, entities: [frame, ins], viewports: [] });
  const dxf = writeDxf2004(doc);
  const EZPY = ezdxfPython(); const ez = !!EZPY;
  if (!ez) return;
  const file = tmpFile('vc_tb.dxf');
  fs.writeFileSync(file, dxf);
  const r = JSON.parse(execFileSync(EZPY, ['-c', `import ezdxf,json,sys
from ezdxf import recover
d,a=recover.readfile(sys.argv[1])
l=d.layouts.get('P1')
i=[e for e in l.query('INSERT')][0]
print(json.dumps({"err":[x.message for x in a.errors],"att":{t.dxf.tag:t.dxf.text for t in i.attribs},"defs":len([e for e in d.blocks.get('VC_ANTET') if e.dxftype()=='ATTDEF'])}))`, file]).toString());
  assert.deepEqual(r.err, []);
  assert.equal(r.att.PROJE, 'Deneme');
  assert.equal(r.defs, TB_TAGS.length);
});
