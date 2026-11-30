// Kural paketi "panel": pano cetveli denetimleri (boyutlandırma, koruma, gerilim düşümü) — saf mantık, DOM yok.
// Satır kuralları src/rules/panel-rows.js'teki tek tanımdan gelir (panel.js rowIssues ile ortak); pano düzeyi
// kurallarının bir kısmı bildirime dayalıdır (facet), bir kısmı küçük check işlevidir. Belge: docs/features/rules.md
import { ROW_RULES } from './panel-rows.js';
import { rowRuleContext } from '../panel.js';
import { levelText } from '../selectivity.js';

const nf = (v, d = 2) => (v == null || !Number.isFinite(+v) ? '?' : (+v).toLocaleString('tr-TR', { minimumFractionDigits: 0, maximumFractionDigits: d }));
/** "Iz′ elle girilmeli" denetlenemeyen durumdur (§4.3 'unchecked'); diğer satır kuralları tablodaki şiddeti korur */
const SEVERITY = { IzEl: 'unchecked' };
const SEL_CLAUSE = 'IEC 60364-5-53 koruma cihazları arası seçicilik; IEC 60898-1 / IEC 60947-2 açma bantları';

export default {
  id: 'panel', name: 'Pano cetveli', version: '1', source: 'dim',
  desc: 'Devre ve pano denetimleri: Ib ≤ In ≤ Iz′, gerilim düşümü, otomatik kesme (Zs·Ia), KAK, motor kalkışı, kesme kapasitesi, seçicilik',
  rules: [
    ...ROW_RULES.map((r) => ({
      code: r.code, scope: 'circuit', severity: SEVERITY[r.kind] || r.severity, clause: r.clause, fix: r.fix,
      check: (t) => {
        const x = rowRuleContext(t.pn, t.row);
        return r.when(x) ? { message: r.text(x), data: { kind: r.kind } } : null;
      },
    })),
    {
      // bildirime dayalı: warnMain = true olmamalı (IDS "prohibited" kardinalitesi)
      code: 'PNL.MAIN', scope: 'panel', severity: 'error', clause: 'IEC 60364-4-43 433.1 (Ib ≤ In)',
      fix: 'Ana şalter anma akımını talep akımının üstüne çıkarın',
      requirements: [{ facet: 'prop', name: 'warnMain', value: true, cardinality: 'prohibited' }],
      message: 'Ana şalter {main} A < talep akımı (Ib = {It:1} A, en yüklü faz {Imax:1} A)',
    },
    {
      code: 'PNL.FEEDIZ', scope: 'panel', severity: 'error', clause: 'IEC 60364-4-43 433.1 (In ≤ Iz)',
      fix: 'Besleme kablosu kesitini büyütün',
      requirements: [{ facet: 'prop', name: 'feedAmp.okIz', value: false, cardinality: 'prohibited' }],
      message: 'Besleme kablosu {feeder.cable}: ana şalter {main} A > Iz′ {feedAmp.IzC:1} A',
    },
    {
      code: 'PNL.ICN', scope: 'panel', severity: 'error', clause: 'IEC 60364-4-43 434.5.1 (kesme kapasitesi ≥ beklenen kısa devre akımı)',
      fix: 'Daha yüksek kesme kapasiteli cihaz seçin ya da kaskadı üretici tablosuyla doğrulayın',
      check: (t) => (t.res.Ik3 > 0 && !(+t.pn.Icn >= t.res.Ik3)
        ? { message: `Kesme kapasitesi: Ik3 ${nf(t.res.Ik3, 2)} kA > Icn ${nf(t.pn.Icn || 0, 1)} kA${t.res.ik3Auto ? ' (Ik3 IEC 60909 zincirinden)' : ''}` } : null),
    },
    {
      code: 'PNL.MAINSEL', scope: 'panel', severity: 'info', clause: SEL_CLAUSE,
      fix: 'Üst çıkış cihazını büyütün ya da eğrisini değiştirin; üretici seçicilik tablosuyla doğrulayın',
      check: (t) => (t.res.mainSel?.level === 'yok' ? { message: `${t.res.mainSelUp} → ana şalter: ${levelText(t.res.mainSel)}` } : null),
    },
    {
      code: 'PNL.SEL', scope: 'circuit', severity: 'info', clause: SEL_CLAUSE,
      fix: 'Ana şalter ile devre cihazı arasındaki anma akımı / eğri oranını büyütün',
      check: (t) => (t.row.sel?.level === 'yok' ? { message: `Ana şalterle ${levelText(t.row.sel)}` } : null),
    },
    {
      code: 'PNL.CALC', scope: 'project', severity: 'error', clause: '',
      fix: 'Pano projesinde üst pano (besleme) ilişkilerini düzeltin',
      check: (t, ctx) => {
        ctx.panels();
        if (!ctx.panelError) return null;
        const sk = ctx.panelSkipped || [];
        return { message: `Pano hesabı yapılamadı: ${ctx.panelError.message}${sk.length ? ` — ${sk.join(', ')} hesaba katılmadı (diğer panolar denetlendi)` : ''}` };
      },
    },
  ],
};
