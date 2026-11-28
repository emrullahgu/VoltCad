// Fotometri testleri için spesifikasyona uygun küçük sentetik EULUMDAT / IES LM-63 metinleri

/** EULUMDAT spesifikasyonuna uygun sentetik dosya (satır düzeni: 1–26 başlık, 26a–26f lamba seti, 10 DR, C, γ, cd/klm) */
export function ldtText({ Isym, Mc, Dc, cAngles, gAngles, planes, flux = 1000, cfli = 1, name = 'TEST ARMATUR', sets = null }) {
  const set = (s) => [String(s.count ?? 1), s.type ?? 'LED', String(s.flux), '4000K', '80', String(s.watt ?? 36)];
  const ls = sets || [{ flux }];
  return [
    'VoltCAD test', '1', String(Isym), String(Mc), String(Dc), String(gAngles.length), String(gAngles[1] - gAngles[0]),
    'R-001', name, 'VC-1', 'test.ldt', '2026-01-01/VoltCAD',
    '600', '600', '50', '580', '580', '0', '0', '0', '0', // 13–21 boyutlar
    '100', '80', String(cfli), '0', String(ls.length), ...ls.flatMap(set),
    ...Array(10).fill('0.500'), ...cAngles.map(String), ...gAngles.map(String), ...planes.flat().map((v) => v.toFixed(3)),
  ].join('\r\n') + '\r\n';
}
export const G19 = Array.from({ length: 19 }, (_, i) => i * 10); // 0…180°, 10° aralık
export const C24 = Array.from({ length: 24 }, (_, i) => i * 15);

/** IES LM-63 sentetik dosya (varsayılan LM-63-2002). second: balast faktöründen sonraki alan (sürüme göre anlamı değişir) */
export function iesText({ nLamps = 1, lm = 1000, mult = 1, v, hz, cd, bf = 1, second = '1', tilt = 'NONE', ptype = 1, lumName = 'TEST IES', header = 'IESNA:LM-63-2002' }) {
  return [
    header, '[TEST] VoltCAD', '[MANUFAC] Test', `[LUMINAIRE] ${lumName}`, '[MORE] ek satır', `TILT=${tilt}`,
    `${nLamps} ${lm} ${mult} ${v.length} ${hz.length} ${ptype} 2 0.6 0.6 0.05`,
    `${bf} ${second} 36`,
    v.join(' '), hz.join(' '), ...cd.map((row) => row.join(' ')),
  ].join('\n') + '\n';
}

