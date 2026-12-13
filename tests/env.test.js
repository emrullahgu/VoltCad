// tests/_env.js yardımcılarının kendisi: saf JS PDF sayfa okuyucu, süre çarpanı, geçici dizin, araç algılama.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pdfPageInfo, budget, TIME_FACTOR, bestOf, tmpDir, tmpFile, hasTool, hasPoppler, lf, SYMLINK_DENIED, requireTool } from './_env.js';

// En küçük geçerli yapıda iki sayfalı PDF: sayfa 2 MediaBox'ı üst /Pages'ten devralır.
const PDF = `%PDF-1.4
1 0 obj
<< /Type /Catalog /Pages 2 0 R >>
endobj
2 0 obj
<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 /MediaBox [0 0 595.276 841.89] >>
endobj
3 0 obj
<< /Type /Page /Parent 2 0 R /MediaBox [0 0 1190.551 841.89] /Contents 5 0 R >>
endobj
4 0 obj
<< /Type /Page /Parent 2 0 R >>
endobj
5 0 obj
<< /Length 26 >>
stream
/Type /Page sahte akış
endstream
endobj
trailer
<< /Root 1 0 R /Size 6 >>
%%EOF
`;

test('_env pdfPageInfo: /Count, sayfa MediaBox ve devralma; akış içeriği sayılmaz; CRLF de okunur', () => {
  for (const txt of [PDF, PDF.replace(/\n/g, '\r\n')]) {
    const r = pdfPageInfo(Buffer.from(txt, 'latin1'));
    assert.equal(r.count, 2);
    assert.equal(r.pages.length, 2);
    assert.deepEqual(r.pages.map((p) => [Math.round(p.w * 1000) / 1000, Math.round(p.h * 100) / 100]), [[1190.551, 841.89], [595.276, 841.89]]);
  }
  assert.deepEqual(pdfPageInfo(Buffer.from('%PDF-1.4\n%%EOF\n')), { count: 0, pages: [] });
});

test('_env budget/bestOf: çarpan ≥ 1, eşik ölçeklenir; en iyi süre negatif değil', () => {
  assert.ok(TIME_FACTOR >= 1);
  assert.equal(budget(50), 50 * TIME_FACTOR);
  const r = bestOf(3, () => 42);
  assert.equal(r.result, 42);
  assert.ok(r.ms >= 0 && Number.isFinite(r.ms));
});

test('_env tmpDir/tmpFile: os.tmpdir() altında, benzersiz, yazılabilir', () => {
  const a = tmpDir('vc-env-'), b = tmpDir('vc-env-');
  assert.notEqual(a, b);
  for (const d of [a, b]) assert.equal(path.relative(os.tmpdir(), d).startsWith('..'), false, d);
  const f = tmpFile('x.txt');
  fs.writeFileSync(f, 'ok');
  assert.equal(fs.readFileSync(f, 'utf8'), 'ok');
  assert.equal(path.dirname(tmpFile('y.txt')), path.dirname(f), 'aynı dosya için ortak dizin');
});

test('_env araç algılama: olmayan komut false (ENOENT fırlatmaz), node true; satır sonu ve bağ kodları', () => {
  assert.equal(hasTool('vc-boyle-bir-arac-yok-12345', ['--version']), false);
  assert.equal(hasPoppler('vc-boyle-bir-arac-yok-12345'), false);
  assert.equal(hasTool(process.execPath, ['-e', '0']), true);
  assert.equal(hasTool(process.execPath, ['-e', 'process.exit(3)']), false);
  assert.equal(hasTool(process.execPath, ['-e', 'process.exit(99)'], { okStatus: [0, 99] }), true);
  assert.equal(lf('a\r\nb\rc\n'), 'a\nb\nc\n');
  assert.ok(SYMLINK_DENIED.has('EPERM'));
});

test('_env requireTool: VC_REQUIRE_TOOLS içindeki araç yoksa fırlatır, yoksa değeri aynen döndürür', () => {
  assert.equal(requireTool('ezdxf', null, {}), null, 'liste boş: atla (null)');
  assert.equal(requireTool('ezdxf', false, { VC_REQUIRE_TOOLS: 'poppler' }), false, 'başka araç istenmiş');
  assert.equal(requireTool('ezdxf', 'python3', { VC_REQUIRE_TOOLS: 'ezdxf' }), 'python3', 'bulunduysa aynen');
  assert.throws(() => requireTool('ezdxf', null, { VC_REQUIRE_TOOLS: 'poppler, EZDXF' }), /ezdxf gerekli/);
  assert.throws(() => requireTool('soffice', null, { VC_REQUIRE_TOOLS: 'all' }), /soffice gerekli/);
});
