// Hesap modüllerinin (harmonik, OG/AG koruma, yıldırımdan korunma) bulgu bağdaştırıcıları — saf mantık, DOM yok,
// İÇE AKTARMA YOK (src/harmonics.js ve src/ext/*.js rapor bölümleri döngüsel bağımlılık olmadan kullanır).
// Belge: docs/features/findings.md · Testler: tests/findings.test.js
//
// Her bağdaştırıcı, hesap sonucundan kural motoru bulgu şemasındaki (src/rules.js §4.3) ham bulguları üretir:
//   {code, severity, message, clause, fix, key, data?}
// "message" metinleri elektrik hesap raporunun "4. Sonuç" listesine yazılan eski uygunsuzluk metinleriyle BİREBİR aynıdır
// (rapor çıktısı ve mevcut testler değişmez). report: false (varsayılan) iken rapora girmeyen bilgi / denetlenemedi
// bulguları da eklenir (MESAJLAR paleti için); report: true yalnız raporun uygunsuzluklarını verir.
// Madde numaraları kendi ifademizle verilir; standart metni kopyalanmaz.

/** Rapor sayı biçimi (tr-TR, en çok d ondalık) — rapor bölümleri ctx.f vermezse kullanılan biçimle aynı */
export const fmtF = (v, d = 2) => (v == null || !Number.isFinite(+v) ? '—' : (+v).toLocaleString('tr-TR', { maximumFractionDigits: d }));
/** Harmonik raporunun öntanımlı biçimi (src/harmonics.js fmtTR ile aynı: ∞ desteği) */
export const fmtH = (v, d = 2) => (v === Infinity ? '∞' : v == null || !Number.isFinite(+v) ? '—' : (+v).toLocaleString('tr-TR', { minimumFractionDigits: 0, maximumFractionDigits: d }));

/**
 * Bulgu kodları: şiddet, madde, düzeltme önerisi, başlık (kural paketleri ve rapor ortak kullanır).
 * Şiddet: rapordaki uygunsuzluklar 'error'; rezonans yakınlığı 'warning' (risk); girdisi eksik hesap 'unchecked'.
 */
export const CALC_CODES = {
  // ---- harmonik (IEEE 519-2022, IEEE C57.110)
  'HARM.TDD': { severity: 'error', title: 'TDD sınırı aşılıyor', clause: 'IEEE 519-2022 5.2, Tablo 2 (TDD, Isc/IL sınıfı)', fix: 'Filtre (pasif/aktif), çok darbeli sürücü ya da daha yüksek Isc/IL ile TDD\'yi düşürün' },
  'HARM.IH': { severity: 'error', title: 'Bireysel akım harmoniği sınırı aşılıyor', clause: 'IEEE 519-2022 5.2, Tablo 2 (bireysel harmonik akımları)', fix: 'İlgili mertebeye ayarlı filtre ya da daha düşük bozulmalı sürücü seçin' },
  'HARM.THDV': { severity: 'error', title: 'THDv sınırı aşılıyor', clause: 'IEEE 519-2022 5.1, Tablo 1 (THD gerilim)', fix: 'Kaynak empedansını düşürün (Sk büyüt) ya da harmonik akımlarını azaltın' },
  'HARM.VH': { severity: 'error', title: 'Bireysel gerilim harmoniği sınırı aşılıyor', clause: 'IEEE 519-2022 5.1, Tablo 1 (bireysel gerilim harmoniği)', fix: 'Rezonansı kaydırın (reaktörlü kademe) ya da harmonik akımını azaltın' },
  'HARM.RES': { severity: 'warning', title: 'Paralel rezonans akım bulunan harmoniğe yakın', clause: 'h_r = √(Xc/(X1 + XL)); ±%10 yakınlık proje kabulü', fix: 'Reaktörlü (filtreli) kompanzasyon kullanın ya da kademe gücünü değiştirin' },
  'HARM.TRAFO': { severity: 'error', title: 'Trafo harmonik yük azaltma sınırı aşılıyor', clause: 'IEEE C57.110 (Imax = √(PLL-R/(1 + FHL·PEC-R)))', fix: 'Daha büyük ya da K-faktörlü trafo seçin; harmonik akımlarını azaltın' },
  'HARM.INPUT': { severity: 'unchecked', title: 'Harmonik analizi yapılamadı', clause: '', fix: 'HARMONIK diyaloğunda eksik / hatalı girdileri tamamlayın' },
  'HARM.NOTE': { severity: 'info', title: 'Harmonik analizi notu', clause: '', fix: null },
  // ---- OG/AG koruma koordinasyonu (IEC 60255-151, IEC 60076-5)
  'PROT.CTI': { severity: 'error', title: 'Koordinasyon aralığı (CTI) sağlanmıyor', clause: 'IEC 60255-151:2009 4.4.1.3 denklem (1); Δt = t_üst − t_alt ≥ CTI (proje kabulü)', fix: 'Üst rölenin TMS / t> değerini büyütün (KORUMA → TMS öner) ya da alt cihazı hızlandırın' },
  'PROT.INRUSH': { severity: 'error', title: 'OG koruması mıknatıslanma ani akımında açıyor', clause: 'Mıknatıslanma ani akımı noktası (proje kabulü; üretici verisiyle değiştirin)', fix: 'OG koruma ani/sabit zaman kademesini mıknatıslanma noktasının üstüne alın' },
  'PROT.WITHSTAND': { severity: 'error', title: 'Trafo ısıl dayanım noktası korunmuyor', clause: 'IEC 60076-5:2006 4.1.2–4.1.3 (I = U/(√3·(Zt+Zs)), 2 s)', fix: 'OG korumasının ayarını ısıl dayanım süresinden önce açacak şekilde düşürün' },
  'PROT.INPUT': { severity: 'unchecked', title: 'Koruma koordinasyonu girdisi eksik', clause: '', fix: 'KORUMA düzenleyicisinde eksik cihaz verilerini girin' },
  'PROT.NOTE': { severity: 'info', title: 'Koruma koordinasyonu notu', clause: '', fix: null },
  // ---- yıldırımdan korunma (IEC 62305-3:2010 numaralandırması)
  'LPS.PLAN': { severity: 'error', title: 'Çatıda korunmayan alan var (yuvarlanan küre)', clause: 'IEC 62305-3:2010 5.2.2, Tablo 2, Ek A (yuvarlanan küre)', fix: 'Yakalama çubuğu ekleyin ya da çubuk yüksekliğini artırın (YKCUBUK, YKPLAN)' },
  'LPS.SECT': { severity: 'error', title: 'Kesitte küre yapıya değiyor', clause: 'IEC 62305-3:2010 5.2.2, Tablo 2, Ek A (yuvarlanan küre)', fix: 'Değme noktalarına yakalama ucu ekleyin (YKUC, YKKESIT)' },
  'LPS.MESH': { severity: 'error', title: 'Ağ (göz) koşulu sağlanmıyor', clause: 'IEC 62305-3:2010 5.2.2, Tablo 2 (göz boyutu w × w)', fix: 'Göz boyutunu küçültün ya da çatı kenarını iletkenle örtün (YKAG)' },
  'LPS.DOWN': { severity: 'error', title: 'İniş iletkeni sayısı yetersiz', clause: 'IEC 62305-3:2010 5.3.3, Tablo 4 (n = max(2; P/d))', fix: 'İniş iletkeni ekleyin (YKINIS)' },
  'LPS.SEP': { severity: 'error', title: 'Ayırma mesafesi sağlanmıyor', clause: 'IEC 62305-3:2010 6.3, denklem (4), Tablo 10–12 (s = ki·(kc/km)·l)', fix: 'Uzaklığı s değerinin üstüne çıkarın, iniş sayısını artırın ya da eş potansiyel bağlantı yapın' },
};

/**
 * Rapor bölümü bağlamına uygunsuzluk ekler: metin ctx.issues'a (eski davranış, geriye uyumlu), şemalı bulgu ctx.findings'e
 * (elektrik hesap raporu verir; "at" = metnin ctx.issues'taki sırası). src/rules/report.js issueFindings ile okunur.
 * @param {{issues?: string[], findings?: object[]}} ctx
 */
export function reportFinding(ctx, raw) {
  if (!ctx || !raw) return;
  ctx.issues?.push(raw.message);
  if (Array.isArray(ctx.findings)) ctx.findings.push({ ...raw, at: Array.isArray(ctx.issues) ? ctx.issues.length - 1 : -1 });
}

/** Kod tanımından ham bulgu */
function mk(code, message, key, extra = {}) {
  const c = CALC_CODES[code] || {};
  return { code, severity: c.severity || 'warning', message, clause: c.clause || '', fix: c.fix ?? null, key, ...extra };
}

/**
 * Harmonik analizi (src/harmonics.js analyze() sonucu) → ham bulgular.
 * Sıra, harmonicsReport'un uygunsuzluk sırasıdır: rezonans, trafo, TDD, bireysel akım, THDv, bireysel gerilim.
 * @param {object} r analyze() sonucu
 * @param {{f?: Function, report?: boolean}} o
 */
export function harmFindings(r, { f = fmtH, report = false } = {}) {
  const out = [];
  if (!r || !r.ok) {
    const errs = (r?.errors || []).filter(Boolean);
    out.push(mk('HARM.INPUT', report || !errs.length ? 'Harmonik analizi: girdiler eksik/hatalı' : `Harmonik analizi: girdiler eksik/hatalı (${errs.join('; ')})`, 'input', { data: { errors: errs } }));
    return out;
  }
  const ie = r.ieee || {};
  const rs = r.res;
  if (rs?.near?.length) out.push(mk('HARM.RES', `Harmonik: paralel rezonans h_r = ${f(rs.hr, 2)} — ${rs.near.join(', ')}. harmoniğe yakın`, 'res', { data: { hr: rs.hr, near: [...rs.near] } }));
  const t = r.tr || {};
  if (t.Imax != null && Number.isFinite(t.Imax) && t.ok === false) out.push(mk('HARM.TRAFO', `Harmonik: trafo yükü Irms/IR = ${f(t.loadPu, 2)} > Imax = ${f(t.Imax, 2)} pu (IEEE C57.110)`, 'trafo', { data: { loadPu: t.loadPu, Imax: t.Imax } }));
  if (ie.cls && !ie.tddOk) out.push(mk('HARM.TDD', `Harmonik: TDD = %${f(r.TDD, 2)} > %${f(ie.cls.tdd, 1)} (IEEE 519)`, 'tdd', { data: { TDD: r.TDD, lim: ie.cls.tdd } }));
  if (ie.cls && !ie.indIok) out.push(mk('HARM.IH', `Harmonik: ${ie.badI.join(', ')}. akım harmonikleri IEEE 519 sınırını aşıyor`, 'ih', { data: { h: [...ie.badI] } }));
  if (ie.vlim && !ie.thdvOk) out.push(mk('HARM.THDV', `Harmonik: THDv = %${f(r.THDv, 2)} > %${f(ie.vlim.thd, 1)} (IEEE 519)`, 'thdv', { data: { THDv: r.THDv, lim: ie.vlim.thd } }));
  if (ie.vlim && !ie.indVok) out.push(mk('HARM.VH', `Harmonik: ${ie.badV.join(', ')}. gerilim harmonikleri IEEE 519 sınırını aşıyor`, 'vh', { data: { h: [...ie.badV] } }));
  if (!report) for (const w of r.warnings || []) out.push(mk('HARM.NOTE', `Harmonik: ${w}`, `note:${w}`));
  return out;
}

/**
 * Koruma koordinasyonu (src/mvprot.js coordinate() sonucu) → ham bulgular.
 * Sıra, rapor bölümünün sırasıdır: tüm çiftlerin uygunsuz durumları, ardından trafo kontrolleri.
 */
export function protFindings(coord, { f = fmtF, report = false } = {}) {
  const out = [];
  if (!coord) return out;
  const idOf = (d) => String(d?.id ?? d?.name ?? '?');
  for (const p of coord.pairs || []) for (const c of p.cases || []) {
    if (c.status !== 'bad') continue;
    out.push(mk('PROT.CTI', `Koruma koordinasyonu: ${p.up.name} → ${p.down.name}, ${c.label}: t_üst − t_alt = ${f(c.dt, 3)} s < CTI ${f(coord.cti, 3)} s`,
      `cti:${idOf(p.up)}>${idOf(p.down)}:${c.label}`, { data: { up: p.up.name, down: p.down.name, dt: c.dt, cti: coord.cti } }));
  }
  for (const t of coord.trafos || []) for (const c of t.checks || []) {
    if (c.status !== 'bad') continue;
    // anahtar kararlı kontrol kimliğiyle (c.key: inrush / th3 / th1): etiket tk değerini içerir, tk değişince yok sayma kaybolmasın
    const ck = c.key || c.label;
    const code = (c.key ? c.key === 'inrush' : /^Mıknatıslanma/.test(c.label)) ? 'PROT.INRUSH' : 'PROT.WITHSTAND';
    out.push(mk(code, `Koruma koordinasyonu: ${t.tr.name} ${c.label} sağlanmıyor`, `tr:${idOf(t.tr)}:${ck}`, { data: { trafo: t.tr.name, prot: t.prot?.name ?? null } }));
  }
  if (!report) {
    for (const e of coord.errors || []) out.push(mk('PROT.INPUT', `Koruma koordinasyonu: ${e}`, `err:${e}`));
    for (const t of coord.trafos || []) if (t.error) out.push(mk('PROT.INPUT', `Koruma koordinasyonu: ${t.error}`, `tr:${idOf(t.tr)}:err`));
    for (const w of coord.warns || []) out.push(mk('PROT.NOTE', `Koruma koordinasyonu: ${w}`, `warn:${w}`));
  }
  return out;
}

/** Yıldırım bulgularının çizimdeki çıktı katmanları (MESAJLAR'da yakınlaş / seç) — src/lightning.js LAYERS adları */
export const LPS_LAYERS = {
  'LPS.PLAN': ['YK-KORUNMAYAN'], 'LPS.SECT': ['YK-KESIT-TEMAS'], 'LPS.MESH': ['YK-AG-HATA'], 'LPS.DOWN': ['YK-INIS'], 'LPS.SEP': ['YK-INIS', 'YK-ILETKEN'],
};

/**
 * Yıldırımdan korunma (ext.lightning durumu; son analizler st.last) → ham bulgular.
 * @param {object} st proje verisi ({last: {plan, section, mesh, down}})
 * @param {object|null} sep separationDistance() sonucu (çağıran hesaplar; yoksa ayırma mesafesi atlanır)
 */
export function lpsFindings(st, sep = null, { f = fmtF } = {}) {
  const out = [];
  const L = st?.last || {};
  const lay = (code) => ({ data: { layers: LPS_LAYERS[code] } });
  if (L.plan && !L.plan.protected) out.push(mk('LPS.PLAN', `Yıldırımdan korunma (plan): korunmayan çatı alanı ${f(L.plan.area, 2)} m²`, 'plan', lay('LPS.PLAN')));
  if (L.section && !L.section.protected) out.push(mk('LPS.SECT', `Yıldırımdan korunma (kesit): küre yapıya ${L.section.nStruct} yerde değiyor`, 'section', lay('LPS.SECT')));
  if (L.mesh && !L.mesh.pass) out.push(mk('LPS.MESH', 'Yıldırımdan korunma (ağ): göz boyutu/örtü koşulu sağlanmıyor', 'mesh', lay('LPS.MESH')));
  if (L.down && L.down.n < L.down.nReq) out.push(mk('LPS.DOWN', `Yıldırımdan korunma: iniş sayısı ${L.down.n} < gerekli ${L.down.nReq}`, 'down', lay('LPS.DOWN')));
  if (sep?.ok && sep.pass === false) out.push(mk('LPS.SEP', `Yıldırımdan korunma: ayırma mesafesi d = ${f(sep.dist, 3)} m < s = ${f(sep.s, 3)} m`, 'sep', lay('LPS.SEP')));
  return out;
}
