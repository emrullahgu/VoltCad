// Aynı sonuç tek sözle yazılır: "kontrol edilemedi". "BAYAT" geçen rapor metni ne demek olduğunu söyler.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { loadCatalogs } from '../tools/i18n-extract.mjs';

// rc.7 metin düzeltme tablosunun değiştireceği anahtarlar (tablo uygulanınca katalogda kalmaz)
const TABLO = /^(?:\{bad\} uygun değil \/|Kesme kapasitesi |Geçersiz pano değeri, sonuç |Hat boyu girilmedi: (?:otomatik kesme|gerilim düşümü) |Kaynaktan Σ%e denetlenemedi: panoda yükü|Değişiklik yok — bazı|Kesit değiştirilmedi — kesiti|TT: KAK olmayan devrelerde)/;

test('"denetlenemedi" kullanıcı metninde ve yardımda yok: terim "kontrol edilemedi"', () => {
  const keys = Object.keys(loadCatalogs(process.cwd()).en.merged).filter((k) => /denetlenem/i.test(k) && !TABLO.test(k));
  assert.deepEqual(keys, []);
  const docs = fs.readdirSync('docs/features').filter((f) => /denetlenem/i.test(fs.readFileSync(`docs/features/${f}`, 'utf8')));
  assert.deepEqual(docs, []);
});

test('"BAYAT sonuç" metni nedenini söyler', () => {
  const keys = Object.keys(loadCatalogs(process.cwd()).en.merged).filter((k) => /^BAYAT sonuç/.test(k));
  assert.ok(keys.length >= 2); for (const k of keys) assert.match(k, /hesaptan sonra değişti/);
  assert.match(fs.readFileSync('docs/features/denetim-yargisi.md', 'utf8'), /\| BAYAT \| Çizim ya da ayarlar hesaptan sonra değişti/);
});

test('kullanıcı metninde iç alan, modül ve dosya deseni adı yok', () => {
  const ic = /IndexedDB\)|\(_circuit|kullanici_dogruladi: |unsupplied_buses|CONNECTION_GRAPH|panelMerge|issues alanı|DecompressionStream|vfdload\)|internalArc|mech\.cutout|forms\/(?:emergency|pv|sartname)\/|\(UID \{rm\}/;
  const form = JSON.parse(fs.readFileSync(new URL('../forms/malzeme-listesi.vform', import.meta.url), 'utf8')).notes; // şablonun kendi notu, seçeneğinin adını söyler
  assert.deepEqual(Object.keys(loadCatalogs(process.cwd()).en.merged).filter((k) => ic.test(k) && !form.includes(k)), []);
});

test('ön kontrol: çalışırken hata veren madde "uygulanmadı" değil "kontrol edilemedi" yazar', async () => {
  const { registerPrecheckCheck, runPrecheck } = await import('../src/precheck.js'), { buildPrecheckPdf } = await import('../src/precheckreport.js'), { CadDocument } = await import('../src/document.js');
  const { readPdf } = await import('./_pdfread.js');
  const off = registerPrecheckCheck({ code: 'PRE.X.HATA', cat: 'title', severity: 'warning', title: 'Deneme maddesi', run() { throw new Error('x'); } });
  try {
    const res = runPrecheck({ doc: new CadDocument(), project: { list: [] } }), pdf = await readPdf(await buildPrecheckPdf(res)), s = pdf.pages.map((p) => p.text).join('\n');
    assert.match(s, /KONTROL\s+EDİLEMEDİ/); assert.equal(res.checks.find((c) => c.code === 'PRE.X.HATA').error, 'x');
  } finally { off(); }
});

test('EN 12464-1 kural tablosunun raporda görünen adı ve maddesi 12 dile çevrilidir', () => {
  const j = JSON.parse(fs.readFileSync('src/rules/en12464-1.json', 'utf8')), C = loadCatalogs(process.cwd());
  for (const k of [j.etiket, j.izgara.madde]) for (const l of Object.keys(C)) assert.ok(C[l].merged[k] && C[l].merged[k] !== k, `${l}: ${k}`);
});
