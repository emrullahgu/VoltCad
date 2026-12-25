import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { kindOf, rowLimits, isSpare, computeProject, newPanel, rowIssues } from '../src/panel.js';
import { classify } from '../src/demand.js';
import { loadTypeOf } from '../src/net/protection.js';
import { foldDesc } from '../src/loadwords.js';
import { SYMBOLS } from '../src/symbols.js';

const LANGS = ['en', 'de', 'fr', 'es', 'it', 'pt-BR', 'pl', 'ru', 'ar', 'zh-CN', 'ja', 'ko'];
const cat = Object.fromEntries(LANGS.map((l) => {
  const o = {}, dir = new URL(`../src/locales/${l}/`, import.meta.url);
  const add = (x) => { for (const [k, v] of Object.entries(x || {})) if (typeof v === 'string') o[k] = v; else if (v && typeof v === 'object') add(v); };
  for (const f of readdirSync(dir)) add(JSON.parse(readFileSync(new URL(f, dir), 'utf8')));
  return [l, o];
}));
const kind = (desc) => kindOf({ desc });
const each = (want, list) => { for (const d of list) assert.equal(kind(d), want, d); };

test('programın kendi adları 12 dilde doğru devre türünü verir', () => {
  const names = { priz: ['Priz', 'Prizler'], aydinlatma: ['Aydınlatma', 'Armatür', 'Acil aydınlatma', 'Acil armatür'], motor: ['Motor', 'Motorlar', 'Motor / pompa', 'Asansör', 'Hidrofor pompası (VFD)'] };
  for (const s of SYMBOLS) if (names[s.cat] && s.cat !== 'motor') names[s.cat].push(s.label);
  const bad = [];
  for (const l of LANGS) for (const [k, list] of Object.entries(names)) for (const n of list) {
    const v = cat[l][n]; assert.ok(v, `${l}: ${n}`);
    for (const d of [v, v.toUpperCase(), v.toLowerCase(), `2 ${v}`]) if (kind(d) !== k) bad.push(`${l} ${d} → ${kind(d)} (${k})`);
  }
  assert.deepEqual(bad, []);
});

test('İngilizce priz devresinde eksik 30 mA KAK bildirilir, %e sınırı priz sınırıdır', () => {
  const c = (desc) => ({ no: '1', desc, phase: 'L1', P: 2, cos: 0.9, L: 25, cable: 'NYM 3x2,5', S: 2.5, curve: 'B', In: 16, rcd: false });
  const issues = (desc) => { const pn = { ...newPanel(), circuits: [c(desc)] }; const r = computeProject([pn]); const row = [...r.values()][0].rows[0]; return rowIssues(pn, row).map((i) => i.kind); };
  const tr = issues('Priz');
  assert.ok(tr.some((k) => /rcd/i.test(k)), tr.join());
  for (const d of ['Socket outlet', 'PRIZ', 'PRİZ', 'Außensteckdosen Küche', 'Prises cuisine']) assert.deepEqual(issues(d), tr, d);
  assert.equal(rowLimits({ limitLight: 1, limitSocket: 2, limit: 3 }, { desc: 'Lighting' }).lim, 1);
  assert.equal(rowLimits({ limitLight: 1, limitSocket: 2, limit: 3 }, { desc: 'SOCKETS' }).lim, 2);
});

test('sözcük içi eşleşme yok; iki tür geçerse koruması sıkı olan', () => {
  each('diger', ['Cooled room', 'chilled water unit', 'Ledger room', 'Lederfabrik', 'Hotspot', 'Lightning protection', 'Infant room', 'Karışık yük', 'Pflichtenraum', 'Local pompiers', 'Bomberos', 'Enterprise server', '发电机', 'Window unit', 'Air outlet damper', '']);
  each('aydinlatma', ['LED', "LED'li tabela", 'Ledli tabela', 'RGBLED şerit', '40WLED', 'LIGHTS', 'Lights and extract fan', 'Außenlicht', 'ＬＥＤ', 'OŚWIETLENIE']);
  each('priz', ['Lighting and sockets', 'Socket for pump', 'PRIZLER', 'Motorsteckdose']);
  each('motor', ['Umwälzpumpe', 'WATER PUMP', 'Электродвигатель', 'Lüfter WC', 'Sump pumps']);
});

test('Türkçe sonuçlar eskisiyle aynı', () => {
  const old = (desc) => {
    const d = desc.toLocaleLowerCase('tr');
    if (/aydınlat|aydinlat|armatür|armatur|lamba|spot|projektör|ışık|isik|led/.test(d)) return 'aydinlatma';
    if (/motor|pompa|fan|kompresör|kompresor|asansör|asansor|vantilatör|aspiratör/.test(d)) return 'motor';
    return /priz/.test(d) ? 'priz' : 'diger';
  };
  for (const s of ['Prizler', 'Mutfak prizleri', 'Etanj priz', 'Salon prizi', 'Data prizi', 'Koridor aydınlatması', 'Dış aydınlatma', 'AYDINLATMA', 'Armatürler', 'Lambalar', 'Spotlar', 'Projektörler', 'Işıklı tabela', 'Bahçe ışıkları', 'Led panel',
    'Motorlu perde', 'Hidrofor pompası', 'Isı pompası', 'Yangın pompaları', 'Sirkülasyon pompası', 'Egzoz fanı', 'Fanlar', 'Fancoil', 'Kompresörler', 'Asansör makine dairesi', 'ASANSÖR', 'Vantilatör', 'Aspiratörü',
    'Klima', 'Fırın', 'Ocak', 'Bulaşık makinesi', 'Çamaşır makinesi', 'Kombi', 'Termosifon', 'Isıtıcı', 'Şofben', 'Sunucu', 'Yedek', 'Kapı zili', 'Yangın paneli', 'Kamera sistemi', 'UPS beslemesi', 'Elevatör', 'Ventilatör', 'Aplik', 'Floresan', 'Jeneratör', 'Tali pano', 'Kazan dairesi', 'Elektrikli araç şarjı', 'Panjur', 'Pres', 'Torna tezgahı', 'Kaynak makinesi', 'Vinç', 'Konveyör', 'Tomruk hattı', 'Lüks oda', 'Alüminyum doğrama', 'Outlet mağaza']) {
    assert.equal(kind(s), old(s), s);
  }
  assert.equal(kindOf({ desc: 'Priz', kind: 'motor' }), 'motor');
});

test('talep sınıfı: büyük harf ve öbür diller; Türkçe sınıflar aynı', () => {
  const c = (desc) => classify({ desc });
  for (const [d, k] of [['ISITICI', 'isitma'], ['KLIMA', 'hvac'], ['SPLIT KLİMA', 'hvac'], ['FIRIN', 'mutfak'], ['Mutfak prizi', 'priz'], ['Fırın prizi', 'mutfak'], ['Kazanı', 'isitma'], ['Asansör', 'asansor'], ['Yedek', 'yedek'], ['Daire 3', 'konut'], ['Mutfak aydınlatma', 'aydinlatma'], ['Pompa', 'motor'], ['Torna', 'diger'],
    ['Lift', 'asansor'], ['Kitchen', 'mutfak'], ['Kitchen sockets', 'priz'], ['Oven socket', 'mutfak'], ['Air conditioner', 'hvac'], ['WATER HEATER', 'isitma'], ['Reserve', 'yedek'], ['Reserve pump', 'motor'], ['Lighting', 'aydinlatma'], ['Pumpe', 'motor']]) assert.equal(c(d), k, d);
  for (const l of LANGS) for (const [n, k] of [['Asansör', 'asansor'], ['Klima', 'hvac'], ['Isıtma', 'isitma'], ['Mutfak', 'mutfak'], ['Yedek', 'yedek'], ['Konut (daire)', 'konut'], ['Priz', 'priz'], ['Aydınlatma', 'aydinlatma'], ['Motor', 'motor']]) assert.equal(c(cat[l][n]), k, `${l} ${cat[l][n]}`);
});

test('KAK tipi yük türü ve yedek devre: öbür diller', () => {
  const lt = (desc) => loadTypeOf({ desc });
  for (const [d, k] of [['Cooled room', 'general'], ['LED', 'electronic'], ['INVERTER', 'vfd'], ['Sürücü', 'vfd'], ['LED sürücü', 'electronic'], ['EV PRİZ', 'general'], ['EV charger', 'ev'], ['Güneş paneli', 'pv'], ['لوح كهروضوئي', 'pv'], ['Computer room', 'electronic'], ['Lighting', 'general'], ['Priz', 'general']]) assert.equal(lt(d), k, d);
  for (const l of LANGS) for (const [n, k] of [['Frekans çevirici', 'vfd'], ['Elektrikli araç şarjı', 'ev']]) assert.equal(lt(cat[l][n]), k, `${l} ${cat[l][n]}`);
  for (const l of LANGS) assert.ok(isSpare({ desc: cat[l].Yedek, P: 0 }), `${l} ${cat[l].Yedek}`);
  assert.ok(!isSpare({ desc: 'Reserve pump', P: 0 })); assert.ok(!isSpare({ desc: 'Reserve', P: 1 }));
  assert.equal(foldDesc('IŞIK ışık İ'), 'isik isik i');
});

test('denetimde bulunan açıklamalar: bileşik adlar, günlük sözcükler, benzer görünen başka sözcükler', () => {
  each('priz', ['Socket pump room', 'أفياش', 'فيش', 'برايز', 'Prise de courant extérieure', 'ｺﾝｾﾝﾄ']);
  each('aydinlatma', ['Badlicht', 'KELLERLICHT', 'Gartenlicht', 'Lustre salon', 'Points lumineux', 'BAES', 'Luzes', 'LUZES', 'Żyrandol', 'Reflektory', 'ثريا', '외등', '센서등', '라이트']);
  each('motor', ['Motorised blind', 'Fancoil', 'Extracteur', 'Montacargas', 'Electrobomba', 'Motobomba', 'Motopompe', 'Estrattore', 'شفاط', 'ファン', 'ファンコイル']);
  each('diger', ['Spot welder', 'Lichtruf', 'Lichtbogen', 'Pflicht', 'ファンシー雑貨', '플라이트', 'تفتيش', 'Cooker', 'Server', 'Spare', 'EV charger', 'Reflektör']);
  const lt = (desc) => loadTypeOf({ desc });
  assert.equal(lt("Variateur d'éclairage"), 'general'); assert.equal(lt('Variateur pompe'), 'vfd');
  assert.equal(lt('EV充電器'), 'ev'); assert.equal(lt('شاحن سيارة كهربائية'), 'ev'); assert.equal(lt('Serwer'), 'electronic');
  // "Réserve" depo da demektir: gücü girilmişse talepten düşmez
  assert.equal(classify({ desc: 'Réserve', P: 0 }), 'yedek'); assert.equal(classify({ desc: 'Réserve', P: 2 }), 'diger');
});

test('dil incelemesinden taşınan sözcükler: KAK tipi, mutfak / ısıtma sınıfı ve priz olmayan "prise / outlet"', () => {
  const lt = (desc) => loadTypeOf({ desc }), c = (desc) => classify({ desc });
  for (const d of ['Conversor de frequência', 'Convertidor de frecuencia', 'Frequenzumformer', 'محول التردد', 'Adjustable speed drive']) assert.equal(lt(d), 'vfd', d);
  for (const d of ['Borne de charge', 'Estación de recarga', 'Ponto de recarga', 'Stazione di ricarica', 'Ładowarka samochodowa', 'Электрозаправка', '充电站', 'EV 충전기', 'سيارة كهربائية']) assert.equal(lt(d), 'ev', d);
  assert.equal(lt('Fotowoltaika'), 'pv');
  for (const [d, k] of [['Four électrique', 'mutfak'], ['Prise du four', 'mutfak'], ['Four pumps', 'motor'], ['Микроволновка', 'mutfak'], ['Radiator', 'isitma'], ['Chaudière', 'isitma'], ['HLK', 'hvac'], ['Forklift', 'diger']]) assert.equal(c(d), k, d);
  each('motor', ['Hoist', 'Escalator', 'Jetfan', '昇降機']);
  each('diger', ["Prise d'eau", 'Toma de agua', 'Gas outlet valve', "Presa d'aria"]);
  each('priz', ['Prise de courant', 'Toma de corriente', 'Pump outlet']);
});

test('priz olmayan "outlet / toma / prise" istisnası gerçek prizi yutmaz: klima prizi, "stair", "temporary"', () => {
  // istisnaya giren priz devresi 30 mA KAK denetimini sessizce atlar: kuşkulu durumda priz sayılır
  const rcd = (desc) => [...computeProject([{ ...newPanel(), circuits: [{ no: '1', desc, phase: 'L1', P: 2, cos: 0.9, L: 10, S: 2.5, cable: 'NYM 3x2,5', curve: 'B', In: 16, rcd: false }] }]).values()][0].rows.map((r) => rowIssues(newPanel(), r).some((i) => i.kind === 'rcd'))[0];
  for (const d of ['Toma de aire acondicionado', 'Tomas de aire acondicionado', "Prise d'air conditionné", "Presa d'aria condizionata", 'Toma de tensión 230 V', 'Stair outlets', 'Repair outlets', 'Outlets temporary site', 'Las Vegas outlets']) {
    assert.equal(kindOf({ desc: d }), 'priz', d);
    assert.equal(rcd(d), true, d);
  }
  assert.equal(classify({ desc: 'Toma de aire acondicionado' }), 'hvac');
  each('diger', ['Toma de aire', "Prise d'air", "Presa d'aria", 'Toma de agua', 'Air outlet', 'Gas outlet', 'Outlet temp sensor', 'Outlet temperature', 'Outlet valves']);
});

test("elektrikli araç şarjı: dil incelemesinin tanıdığı yazımlar kaybolmaz (KAK tipi buna göre istenir)", () => {
  for (const d of ['充電器 EV', 'شحن سيارات', 'شحن مركبات', 'مركبة كهربائية', '전기 차 충전', '전기차', '전기 자동차']) assert.equal(loadTypeOf({ desc: d }), 'ev', d);
});
