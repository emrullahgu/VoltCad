// Devre açıklamasından yük türü kestirimi: arayüzün bütün dillerinde sözcükler — saf mantık, DOM yok.
// Program "+ Devre" ile açıklamayı belgenin çıktı dilinde yazar ("Priz", "Socket-outlet", "コンセント"); tür "oto" iken
// aynı sözcük geri tanınmazsa priz devresinin 30 mA KAK denetimi ve %e sınırı sessizce atlanır.
// Kısa sözcükler (led, fan, spot, lift…) sözcük sınırıyla aranır: "cooled" LED değildir.

const strip = (s) => s.normalize('NFD').replace(/[\u0300-\u036f\u064b-\u0655]/g, '').normalize('NFC');
/** Karşılaştırma biçimi: küçük harf, aksansız, ı → i, ł → l ("PRIZ" = "PRİZ" = "priz", "Éclairage" → "eclairage") */
export const foldWord = (s) => strip(String(s ?? '').normalize('NFKC').toLocaleLowerCase('tr')).replace(/ı/g, 'i').replace(/ł/g, 'l');

const B = '(?<!\\p{L})', E = '(?!\\p{L})';
const rx = (...p) => new RegExp(strip(p.join('|')), 'u');

const RX_LIGHT = rx(
  'aydinlat|armatur|lamba|projektor', `${B}isik|${B}spot`,
  `${B}led(?:s|li|ler|leri|lerin|panel|serit|spot|strip)?${E}`,
  `${B}(?:flood|spot|down|up|street|high|flash)?light(?:s|ing)?${E}`, `${B}lamp`, `${B}luminair`, // en
  'beleucht|leuchte|flutlicht|scheinwerfer|lampe(?:n)?(?!\\p{L})|(?<![fp])licht(?!\\p{L})', // de
  `eclairag|${B}lumiere|${B}projecteur`, // fr
  `${B}alumbrad|${B}ill?umina|${B}luminari|${B}(?:luz|luces|luzes|luce|luci)${E}|${B}proyector|${B}bombill|${B}refletor|${B}proiettor|${B}farett`, // es, pt, it
  `oswietl|${B}opraw|naswietlacz`, // pl
  'освещ|светильник|прожектор|светодиод', `${B}ламп|${B}свет${E}`, // ru
  'انار|اضاء|مصباح|مصابيح|كشاف', '照明|灯|燈|ランプ|スポットライト|ダウンライト|投光', '조명|램프|투광|전등|등기구',
);
const RX_MOTOR = rx(
  'motor|pompa|kompresor|asansor|vantilator|aspirator', `fan(?:s|i|in|lar|lari|larin| ?coil)?${E}`,
  `${B}pump(?:s|ing)?${E}|compressor|${B}(?:lifts?|elevators?|escalators?|hoists?)${E}`, // en
  'pumpe|kompressor|ventilator|lufter|aufzug', // de
  `moteur|pompe(?:s)?${E}|compresseur|ventilateur|ascenseur`, // fr
  `${B}bombas?${E}|compresor|ventilador|ventilatore|ascensor|elevador`, // es, pt, it
  `silnik|${B}pomp(?:y|ie|ow)${E}|wentylator|sprezark|${B}dzwig|${B}wind[ay]${E}`, // pl
  `двигател|мотор|насос|вентилятор|компрессор|${B}лифт`, // ru
  'محرك|مضخ|مروحة|مراوح|ضاغط|مصعد|مصاعد', '电动机|电机|马达|水泵|风机|风扇|压缩机|电梯',
  '電動機|モータ|ポンプ|送風機|ファン(?!ヒータ)|コンプレッサ|圧縮機|エレベータ|昇降機', '전동기|모터|펌프|송풍기|압축기|엘리베이터|승강기', `(?<!재)팬${E}`,
);
const RX_SOCKET = rx(
  'priz(?!m)', `${B}sockets?${E}|receptacle`,
  `(?<!\\p{L}|(?:air|gas|water|steam|oil|duct|drain|exhaust|pump|fan) )outlets?${E}(?! (?:valve|damper|pump|fan|temp))`, // en
  'steckdose|schuko', // de
  `${B}prises?${E}(?! d.(?:air|eau))`, // fr
  `${B}tomas?${E}(?! de (?:tierra|agua|aire|tension))|tomacorriente|${B}enchufe|${B}tomadas?${E}|${B}pres[ae]${E}(?! d.(?:aria|acqua))`, // es, pt, it
  `${B}gniazd|${B}gniezdz`, `${B}розет`, // pl, ru
  'مقبس|مقابس|ماخذ (?:ال)?(?:كهرب|تيار)|بريزة', '插座|コンセント|콘센트',
);

/** Açıklamada priz geçiyor mu (tür "oto" iken başka yük sözcüğü baskın olsa da: "Pompa odası prizleri") */
export const mentionsSocket = (desc) => RX_SOCKET.test(foldWord(desc));

/** Açıklamadan devre türü (panel.js KINDS anahtarı) ya da null */
export function kindFromText(desc) {
  const d = foldWord(desc);
  return RX_LIGHT.test(d) ? 'aydinlatma' : RX_MOTOR.test(d) ? 'motor' : RX_SOCKET.test(d) ? 'priz' : null;
}

/** Yük sınıfı sözcükleri (demand.js classify): [sınıf, düzenli ifade], sırayla; foldWord uygulanmış metinde aranır */
const RX_HVAC = rx(
  `klima|split|${B}vr[fv]${E}|chiller|fan ?coil|iklimlendir|havalandirma|${B}(?:hvac|hlk|cvc)${E}|isi pompasi|${B}kst${E}`,
  `air.?condition|${B}ventilation|${B}heat pump`, 'luftung|warmepumpe', 'climatis|pompe a chaleur',
  'climatiz|aire? acondicionado|ar.condicionado|condizionator|bomba de calor|pompa di calore', 'klimatyz|wentylacj|pompa ciepla',
  'кондицион|вентиляц|тепловой насос', 'مكيف|تكييف', '空调|空調|エアコン|热泵|ヒートポンプ', '에어컨|공기조화|공조|히트펌프',
);
const HEAT = [
  'isitici|kombi(?!n)|termosifon|sofben|boyler|rezistans|radyator|elektrikli isit',
  `${B}(?:heater|heating|boiler|radiator)s?${E}`, 'heizung|heizer|heizkorper|durchlauferhitzer|warmwasser', 'chauffage|chauffe|radiateur|chaudiere',
  'calefaccion|calentador|aquecimento|aquecedor|chuveiro|riscaldament|scaldabagn|scaldacqua|caldaia', 'ogrzew|grzejnik|podgrzewacz',
  'отоплен|обогрев|водонагрев|электрокот', 'تدفئة|سخان', '供暖|加热|电热|热水器|暖房|電熱|ヒーター|給湯', '난방|히터|온수기|보일러',
];
const KITCHEN = [
  'firin|ocak|bulasik|davlumbaz|kuzine|set ustu|mikrodalga', `${B}(?:ovens?|cookers?|cooktops?|hobs?|stoves?|dishwashers?|microwaves?)${E}`,
  'backofen|kochfeld|spulmaschine|geschirrspul|mikrowelle|dunstabzug', `${B}fours?${E}|plaques? de cuisson|lave.vaisselle|micro.onde`,
  `${B}hornos?${E}|vitroceramica|lavavajillas|microonda|${B}fornos?${E}|${B}forn[oi]${E}|lava.loucas|lavastoviglie|piano cottura|cooktop`,
  'piekarnik|zmywark|plyta indukcyjna|mikrofal', 'духов|электроплит|посудомо|микроволн', 'فرن|جلاي|ميكروويف',
  '烤箱|洗碗机|微波炉|电磁炉|オーブン|食洗機|食器洗|電子レンジ', '오븐|식기세척기|전자레인지|인덕션',
];
const RX_SPARE = rx(`${B}(?:yedek|rezerv|spare|reserve|reserva|riserva|rezerwa|резерв)${E}|^yedek|احتياطي|备用|予備`, '예비');
export const CLASS_WORDS = [
  ['yedek', RX_SPARE],
  ['asansor', rx(`asansor|yuruyen merdiven|${B}(?:lifts?|elevators?|escalators?)${E}`, 'aufzug|rolltreppe|ascenseur|ascensor|elevador', `${B}dzwig|${B}wind[ay]${E}|${B}лифт|مصعد|مصاعد|电梯|エレベータ|昇降機|엘리베이터|승강기`)],
  ['mutfak', rx('mutfak', ...KITCHEN, `${B}kitchen|kuche|${B}cuisine|${B}cocina|${B}cozinha|${B}cucina|${B}kuchni|кухн|مطبخ|厨房|주방`)],
  ['hvac', RX_HVAC],
  ['isitma', rx(...HEAT, `isitma|kazan${E}`)],
  ['konut', rx(`${B}daire${E}|konut|mesken`, `${B}(?:dwellings?|apartments?)${E}|wohnung|${B}logements?${E}|${B}viviendas?${E}|${B}mieszkan|квартир`)],
];
/** Priz devresinde cihaz adı sayılan sözcükler (yer adları — mutfak, asansör, kazan dairesi, daire — sayılmaz) */
export const EQUIP_WORDS = [['mutfak', rx(...KITCHEN)], ['hvac', RX_HVAC], ['isitma', rx(...HEAT)]];

/** KAK tipini belirleyen yük sözcükleri (net/protection.js loadTypeOf) */
export const RX_VFD = rx(
  'frekans|inverter|invertor|vfd|hiz kontrol|soft ?start', `${B}(?:vsd|asd)${E}|frequency (?:converter|drive|inverter)|(?:variable|adjustable).(?:speed|frequency)`,
  'frequenzumrichter|frequenzumformer', 'variateur|convertisseur de frequence', 'variador|convers?or de frequencia|conver(?:tidor|sor) de frecuencia|convertitore di frequenza',
  'falownik|przemiennik czestotliwosci', 'частотн|частотник|преобразовател[а-я]* част', '(?:محول|مغير) (?:ال)?تردد', '变频|インバータ|周波数変換', '인버터|주파수 ?변환',
);
export const RX_EV = rx(
  'sarj|elektrikli arac|wallbox', `electric (?:vehicle|car)|(?:vehicle|car|${B}ev).charg|charging (?:station|point)`, 'ladestation|ladesaule|ladepunkt|elektrofahrzeug|elektroauto',
  'bornes? de (?:re)?charge|vehicules? electrique', 'puntos? de recarga|vehiculos? electrico|estac(?:ion|ao) de recarga|pontos? de recarga|veiculos? eletrico|stazion[ei] di ricarica|colonnin|veicol[oi] elettric',
  'stacj[aei] ladowania|ladowark[ai] (?:samochod|pojazd|ev)|pojazd[a-z]* elektryczn', 'зарядн[а-я]* станц|электромобил|электрозаправ', 'شحن (?:ال)?(?:سيار|مركب)|(?:سيار|مركب)[^ ]* (?:ال)?كهرب',
  '充电桩|充电站|电动汽?车|電気自動車|充電スタンド|充電器.*ev|ev.*充電', '전기 ?(?:자동)?차|ev ?충전',
);
export const RX_PV = rx(`${B}(?:fv|pv)${E}|gunes|solar|photovolt|fotovolt|fotowolt|солнечн|фотоэлектр|شمسي|كهروضوئ|光伏|太陽光|태양광`);
