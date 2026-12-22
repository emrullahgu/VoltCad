// Ü2.11 gidiş-dönüş raporu: runAll sonucundan Markdown.
// Rapor geliştirici/sahip aracıdır (arayüz metni değil); dil Türkçe, sade cümleler.
const esc = (s) => String(s ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
const VERDICT_NOTE = {
  KAYIPSIZ: 'envanter aynı',
  'DÖNÜŞÜMLÜ': 'kayıp yok; bazı nesneler başka türe çevrildi (temsil değişimi ya da biçimin zorunlu kıldığı indirgeme)',
  KAYIPLI: 'veri kaybı var',
  HATA: 'kayıt ya da yeniden açma başarısız',
  ATLANDI: 'çalıştırılmadı',
};
const odaCell = (o) => (!o ? '—' : o.status === 'pass' ? 'GEÇTİ' : o.status === 'skip' ? 'atlandı' : 'KALDI');

/** Rapor verisi → Markdown metni */
export function toMarkdown(report, { baseline = null, title = 'VoltCAD gidiş-dönüş raporu' } = {}) {
  const L = [];
  const runs = report.results.flatMap((r) => r.runs.map((x) => ({ r, x })));
  const count = (v) => runs.filter(({ x }) => x.verdict === v).length;
  L.push(`# ${title}`, '');
  L.push(`- Tarih: ${report.date}`);
  L.push(`- Dosya sayısı: ${report.results.length}; koşu: ${runs.length} (kayıpsız ${count('KAYIPSIZ')}, dönüşümlü ${count('DÖNÜŞÜMLÜ')}, kayıplı ${count('KAYIPLI')}, hata ${count('HATA')}, atlandı ${count('ATLANDI')})`);
  L.push(`- Geometri toleransı: ${report.tol}${report.strict ? '; katı kip (dönüşüm de kayıp sayılır)' : ''}${report.allowConversions ? '; --allow-conversions: bütün indirgemeler dönüşüm sayıldı (kapı için kanıt değildir)' : ''}`);
  L.push('- İndirgeme (ölçü → blok, LEADER → çizgi, öznitelik → metin, katı → çizgi…) kayıptır; yalnız hedef sürümün o türü hiç taşıyamadığı durumda dönüşüm sayılır.');
  L.push(`- ODA File Converter: ${report.oda?.exe ? `\`${report.oda.exe}\`` : (report.oda?.reason || 'kullanılmadı')}`);
  L.push('- Okuyucu: kaynak ve çıktı aynı LibreDWG ile okunur. LibreDWG\'nin göremediği kayıp bu raporda görünmez; bağımsız denetim için ODA sütununa bakın.');
  L.push('');
  if (baseline) {
    L.push('## Taban çizgisi', '');
    if (!baseline.regressions.length && !baseline.improvements.length) L.push('Taban çizgisiyle aynı.');
    for (const s of baseline.regressions) L.push(`- **GERİLEME:** ${esc(s)}`);
    for (const s of baseline.improvements) L.push(`- İyileşme: ${esc(s)}`);
    L.push('');
  }
  L.push('## Özet', '');
  L.push('| Dosya | Kaynak | Biçim | Sonuç | Kayıp | Dönüşüm | Uyarı | Yeniden açma | ODA |');
  L.push('|---|---|---|---|---|---|---|---|---|');
  for (const r of report.results) {
    const src = r.error ? 'OKUNAMADI' : `${r.source.version || r.kind.toUpperCase()}, ${r.source.entities} varlık`;
    if (r.error || !r.runs.length) { L.push(`| ${esc(r.label)} | ${esc(src)} | — | HATA | — | — | — | — | — |`); continue; }
    for (const x of r.runs) {
      const n = (a) => (a ? a.reduce((s, l) => s + l.count, 0) : '—');
      const reo = x.reopen ? (x.reopen.ok ? `${x.reopen.items} öğe` : 'BAŞARISIZ') : '—';
      L.push(`| ${esc(r.label)} | ${esc(src)} | ${x.saver} | **${x.verdict}** | ${n(x.losses)} | ${n(x.conversions)} | ${x.warnings ? x.warnings.length : '—'} | ${reo} | ${odaCell(x.oda)} |`);
    }
  }
  L.push('', 'Sonuç anlamları: ' + Object.entries(VERDICT_NOTE).map(([k, v]) => `**${k}** ${v}`).join('; ') + '.', '');
  L.push('## Ayrıntı', '');
  for (const r of report.results) {
    L.push(`### ${esc(r.label)}`, '');
    if (r.error) { L.push(`- ${esc(r.error)}`, ''); continue; }
    const s = r.source;
    L.push(`- Kaynak: ${r.kind.toUpperCase()} ${s.version || ''}, ${(r.size / 1024).toFixed(1)} KB; ${s.entities} varlık (${s.types} tür), ${s.layers} katman, ${s.blocks} blok, ${s.texts} metin, XDATA'lı ${s.xdata} varlık, OLE ${s.ole}, proxy ${s.proxy}, ${s.objects} nesne${s.error ? `; LibreDWG okuma kodu ${s.error}` : ''}`);
    L.push(`- VoltCAD'de açılış: ${r.open?.ok ? `${r.open.items} öğe` : `BAŞARISIZ (${esc(r.open?.error)})`}`);
    for (const x of r.runs) {
      L.push('', `#### ${x.saver}: ${x.verdict}`, '');
      L.push(`${esc(x.label)}.`);
      if (x.note) L.push(`- Not: ${esc(x.note)}`);
      if (x.error) L.push(`- Hata: ${esc(x.error)}`);
      if (x.output && !x.output.fatal) L.push(`- Çıktı: ${x.output.version || ''}, ${(x.size / 1024).toFixed(1)} KB, ${x.ms} ms; ${x.output.entities} varlık, ${x.output.layers} katman, ${x.output.blocks} blok, ${x.output.texts} metin`);
      if (x.file) L.push(`- Dosya: \`${esc(x.file)}\``);
      const list = (name, arr) => {
        if (!arr || !arr.length) return;
        L.push(`- ${name}:`);
        for (const l of arr.slice(0, 40)) L.push(`  - ${l.cat}${l.downgrade ? ' (biçim zorunlu indirgeme)' : ''}: ${esc(l.subject)} ×${l.count}${l.detail ? ` (${esc(l.detail)})` : ''}`);
        if (arr.length > 40) L.push(`  - … ${arr.length - 40} satır daha`);
      };
      list('Kayıplar', x.losses);
      list('Dönüşümler', x.conversions);
      list('Uyarılar', x.warnings);
      if (x.oda) {
        L.push(`- ODA: ${odaCell(x.oda)}${x.oda.message ? ` — ${esc(x.oda.message)}` : ''}${x.oda.exitCode != null ? ` (çıkış kodu ${x.oda.exitCode})` : ''}`);
        for (const e of x.oda.errors || []) L.push(`  - ${esc(e.file)}: ${esc(e.text.slice(0, 300))}`);
        if (x.oda.reread) {
          const rl = x.oda.reread.losses || [];
          L.push(`  - ODA çıktısının LibreDWG ile okunuşu: ${x.oda.reread.summary.fatal ? 'okunamadı' : `${x.oda.reread.summary.entities} varlık`}${rl.length ? `; VoltCAD çıktısına göre fark: ${rl.map((l) => `${l.cat}:${esc(l.subject)}×${l.count}`).slice(0, 10).join(', ')}` : '; fark yok'}`);
        }
      }
    }
    L.push('');
  }
  return L.join('\n') + '\n';
}

/** Kısa konsol özeti */
export function toConsole(report) {
  const out = [];
  for (const r of report.results) {
    if (r.error) { out.push(`${r.label}: ${r.error}`); continue; }
    out.push(`${r.label}: ` + r.runs.map((x) => `${x.saver}=${x.verdict}${x.losses?.length ? `(${x.losses.length})` : ''}${x.oda ? `/ODA:${odaCell(x.oda)}` : ''}`).join('  '));
  }
  return out.join('\n');
}
