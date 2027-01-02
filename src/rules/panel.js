// Kural paketi "panel": pano cetveli denetimleri (boyutlandırma, koruma, gerilim düşümü) — saf mantık, DOM yok.
// Satır kuralları src/rules/panel-rows.js'teki tek tanımdan gelir (panel.js rowIssues ile ortak); pano düzeyi
// kurallarının bir kısmı bildirime dayalıdır (facet), bir kısmı küçük check işlevidir. Belge: docs/features/rules.md
import { ROW_RULES, BW_FIX, cableConflictText } from './panel-rows.js';
import { PANEL_LEVEL, panelLevelIssues, icnStatus, icnBadText, mainCircuitText, mainModeText, mainAmp, feedBwText } from './panel-level.js';
import { rowRuleContext } from '../panel.js';
import { levelText } from '../selectivity.js';
import { t, numLocale, localeNum } from '../i18n.js';
import * as i18n from '../i18n.js';

const nf = (v, d = 2) => (v == null || v === '' || !Number.isFinite(+v) ? '?' : localeNum(+v, numLocale(), d));
const SEL_CLAUSE = t('IEC 60364-5-53 koruma cihazları arası seçicilik; IEC 60898-1 / IEC 60947-2 açma bantları');

export default {
  id: 'panel', name: t('Pano cetveli'), version: '1', source: 'dim',
  desc: t('Devre ve pano denetimleri: Ib ≤ In ≤ Iz′, gerilim düşümü, otomatik kesme (Zs·Ia), KAK, motor kalkışı, kesme kapasitesi, seçicilik'),
  rules: [
    ...ROW_RULES.filter((r) => !r.own).map((r) => ({
      code: r.code, scope: 'circuit', severity: r.severity, clause: r.clause, fix: r.fix,
      check: (t) => {
        const x = rowRuleContext(t.pn, t.row);
        return r.when(x) ? { message: r.text(x), data: { kind: r.kind }, ...(t.row.busway && r.bwFix ? { fix: r.bwFix, fixCmd: 'BARAKANALI' } : {}) } : null;
      },
    })),
    {
      code: 'PNL.MAIN', scope: 'panel', severity: 'error', clause: 'IEC 60364-4-43 433.1 (Ib ≤ In)',
      fix: t('Ana şalter anma akımını talep akımının üstüne çıkarın'),
      check: (x) => (!x.res.warnMain ? null : { message: x.res.warnMainBy === 'mode' ? mainModeText(x.res, nf, i18n.t) : x.res.warnMainBy === 'circuit' ? mainCircuitText(x.res, nf, i18n.t) : i18n.t('Ana şalter {main} A < talep akımı (Ib = {It:1} A, en yüklü faz {Imax:1} A)').replace('{main}', mainAmp(x.res, nf)).replace('{It:1}', nf(x.res.It, 1)).replace('{Imax:1}', nf(x.res.Imax, 1)) }),
    },
    ...[['PNL.TRAFO', t('Daha büyük trafo seçin, yükü azaltın ya da ikinci trafoyu AGMODELI ile tanımlayın')], ['PNL.TRAFOQ', t('Kompanzasyonla yüklenmeyi YUKAKISI ile denetleyin ya da daha büyük trafo seçin')],
      ['PNL.PDATA', t('Pano alanlarındaki eksi, kesirli ya da sayı olmayan değerleri düzeltin')], ['PNL.MAINLF', t('Kesiti büyütün ya da hat boyunu kısaltın')], ['PNL.MAINCB', t('Ana şalteri en büyük çıkış korumasına eşit ya da daha büyük seçin')], ['PNL.NOMAIN', t('Yükü birden çok panoya bölün ya da ana şalteri elle girin')], ['PNL.FEEDUNK', t('Besleme kablosunun Iz′ değerini elle girin')], ['PNL.FEEDCABLE', t('Kablo adını ya da hesap kesitini düzeltin: metraj ve tek hat adı, hesap kesiti kullanır')], ['PNL.FEEDVD', t('Besleme kablosu kesitini büyütün')], ['PNL.ICNMOT', t('Kısa devre akımını motor katkısıyla hesaplayın (KISADEVRE) ya da kesme kapasitesini büyütün')],
      ['PNL.ZENET', t('Panodaki Ze değerini ölçümle doğrulayın ya da alanı boşaltın (ağdan hesaplanır)')], ...['PNL.RECORD', 'PNL.MAINPOLE', 'PNL.MAINREC'].map((c) => [c, t('Cihazı katalogdan yeniden seçin ya da kaydı kataloğa içe aktarın')]), ['PNL.WSTUNK', t('PANO penceresinde devrenin, tali pano beslemesinde o panonun "Besleme koruması" bölümünün enerji sınıfını (şalterin üzerindeki küçük karenin içindeki 1, 2 ya da 3) ya da üreticinin I²t değerini girin; Ik3, Icn ya da Ii boşsa onları da girin')], ['PNL.LFUNK', t('YUKAKISI penceresini açın: kaynak, hat boyu, kesit ve yük değerlerini düzeltin')], ['PNL.LOADUNK', t('Devrelerin güç ve cos φ değerlerini girin')], ['PNL.LOOPUNK', t('Ze (TT\'de RA) değerini girin ya da kaynak / trafo verilerini tanımlayın')], ['PNL.ICNUNK', t('Ik3 ve Icn değerlerini kA olarak girin')], ['PNL.SUMUNK', t('Besleme şeklini seçin ve besleme hattının boyunu girin')]].map(([code, fix]) => ({
      code, scope: 'panel', severity: PANEL_LEVEL[code].severity, clause: PANEL_LEVEL[code].clause, fix,
      check: (x) => { const q = panelLevelIssues(x.pn, x.res, nf, i18n.t, cableConflictText).find((y) => y.code === code); return q ? { message: q.text, ...(q.bw ? { fix: BW_FIX[1], fixCmd: 'BARAKANALI' } : {}), ...(q.alt ? { fix: t('İletide adı geçen kaynağın eksik verisini ya da işletme modunu girin; TN-S ve TN-C-S sistemde KAK ile korunan devrede bu denetim kaynağa bağlı değildir'), fixCmd: q.alt === 'data' ? 'AGMODELI' : 'ISLETMEMODU' } : {}), ...(q.src ? { fix: t('İletide adı geçen kaynağın eksik verisini girin'), fixCmd: 'AGMODELI' } : {}), ...(q.noMode ? { fix: t('Kuplajın kapalı olduğu işletme modunu ekleyin'), fixCmd: 'ISLETMEMODU' } : q.lock ? { fix: t('İşletme modunu ya da şalterin kilidini düzeltin'), fixCmd: 'ISLETMEMODU' } : {}) } : null; },
    })),
    {
      code: 'PNL.FEEDIZ', scope: 'panel', severity: 'error', clause: 'IEC 60364-4-43 433.1 (In ≤ Iz)',
      fix: t('Besleme kablosu kesitini büyütün'),
      check: (x) => (x.res?.feedAmp?.okIz !== false ? null : x.pn.feeder?.busway ? { message: feedBwText(x.pn, x.res, nf, i18n.t), fix: BW_FIX[0], fixCmd: 'BARAKANALI' } : { message: i18n.t('Besleme kablosu {feeder.cable}: ana şalter {main} A > Iz′ {feedAmp.IzC:1} A').replace('{main}', mainAmp(x.res, nf)).replace('{feedAmp.IzC:1}', nf(x.res.feedAmp.IzH ?? x.res.feedAmp.IzC, 1)).replace('{feeder.cable}', () => x.pn.feeder?.cable ?? '—') }),
    },
    {
      code: 'PNL.ICN', scope: 'panel', severity: 'error', clause: t('IEC 60364-4-43 434.5.1 (kesme kapasitesi ≥ beklenen kısa devre akımı)'),
      fix: t('Daha yüksek kesme kapasiteli cihaz seçin ya da kaskadı üretici tablosuyla doğrulayın'),
      check: (t) => (icnStatus(t.pn, t.res).ok === false
        ? { message: icnBadText(t.pn, t.res, nf, i18n.t, t.res.ik3Mode ? '' : t.res.IkNet ? i18n.t(' (Ik3 ağ kısa devre hesabından, KISADEVRE)') : t.res.ik3Auto ? i18n.t(' (Ik3 IEC 60909 zincirinden)') : '') } : null),
    },
    {
      code: 'PNL.MAINSEL', scope: 'panel', severity: 'info', clause: SEL_CLAUSE,
      fix: t('Üst çıkış cihazını büyütün ya da eğrisini değiştirin; üretici seçicilik tablosuyla doğrulayın'),
      check: (t) => (t.res.mainSel?.level === 'yok' ? { message: i18n.t('{mainSelUp} → ana şalter: {v1}', { mainSelUp: t.res.mainSelUp, v1: levelText(t.res.mainSel) }) } : null),
    },
    {
      code: 'PNL.SEL', scope: 'circuit', severity: 'info', clause: SEL_CLAUSE,
      fix: t('Ana şalter ile devre cihazı arasındaki anma akımı / eğri oranını büyütün'),
      check: (t) => (t.row.sel?.level === 'yok' ? { message: i18n.t('Ana şalterle {v1}', { v1: levelText(t.row.sel) }) } : null),
    },
    {
      code: 'PNL.CALC', scope: 'project', severity: 'error', clause: '',
      fix: t('Pano projesinde üst pano (besleme) ilişkilerini ve yinelenen pano adlarını düzeltin'),
      check: (t, ctx) => {
        ctx.panels();
        if (!ctx.panelError) return null;
        const sk = ctx.panelSkipped || [];
        return { message: i18n.t('Pano hesabı yapılamadı: {message}{v1}', { message: ctx.panelError.message, v1: sk.length ? i18n.t(' — {sk} hesaba katılmadı (diğer panolar denetlendi)', { sk: sk.join(', ') }) : '' }) };
      },
    },
  ],
};
