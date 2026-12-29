// Devre açıklamasından yük türü sözcükleri (13 arayüz dili): panel.js kindOf, demand.js classify, net/protection.js loadTypeOf.
// Metin önce foldDesc'ten geçer; kalıplar bu yüzden küçük harfli, aksansız ve noktalı i'lidir (ı → i, ł → l, ß → ss, й → и, أ → ا, ئ → ي).
// S(...) sözcük başında, A(...) her yerde arar: A yalnız bileşik yazılan (Umwälzpumpe, Außensteckdose, электродвигатель) ya da
// boşluksuz dillerdeki, başka sözcüğün içinde geçmeyen kökler içindir. "karışık" ışık, "cooled" led, "hotspot" spot değildir.

/** Karşılaştırma metni: büyük/küçük harf, aksan, noktalı/noktasız i ve tam/yarım genişlik farkı kalkar */
export function foldDesc(s) {
  return String(s ?? '').normalize('NFC')
    .replace(/(elev|vent[iİ]l)at(ör)/giu, '$1at_$2').replace(/kompress(ör)/giu, 'kompress_$1') // Türkçe yazım; İngilizce/Almanca elevator, Ventilator değil
    .normalize('NFKD').replace(/[\u0300-\u036f\u064b-\u0655\u0640]/g, '').toLowerCase()
    .replace(/[\u0300-\u036f]/g, '').replace(/ı/g, 'i').replace(/ł/g, 'l').replace(/ß/g, 'ss').normalize('NFC');
}
const rx = (start, any) => new RegExp(`(?<!\\p{L})(?:${start})${any ? `|${any}` : ''}`, 'u');
const E = '(?!\\p{L})'; // sözcük sonu

/** LED: "ledli", "LED'ler", "40WLED" evet; "cooled", "ledger", "Leder" hayır */
export const LED_RX = /(?:(?<!\p{L})|(?<=rgbw?|\dw|\dm))led(?!g|er)/u;

// Priz olmayan "outlet / toma / prise" (hava, su, gaz ağzı) dışarıda kalır; istisna dar tutulur: yanlış elenen priz 30 mA KAK denetimini atlar
const SOCKET = rx(
  `receptacle|power ?points?${E}|plugs?(?!\\p{L}|-in)|(?<!(?<!\\p{L})(?:air|water|gas|steam|oil|duct|drain|exhaust) )outlets?(?!\\p{L}| (?:store|mall|cent|shop|avm|mag|valve|damper|temp(?:erature)?s?${E}))`
  + `|prises?(?!\\p{L}| de terre| d.(?:air(?! (?:cond|clim))|eau)${E})|tomas?(?!\\p{L}| de (?:tierra|agua|aire(?! acond)))|tomacorr|tomadas?${E}|enchufe|pres[ae](?!\\p{L}| d.(?:aria(?! cond)|acqua))|gniazd|gniezdz|schuko|(?:ال)?(?:افياش|فيش(?!\\p{L}))`,
  'priz(?!ma|ren)|socket|steckdose|розет|مقبس|مقابس|ماخذ|بريز[ةا]|برايز|插座|コンセント|콘센트');
const LIGHT = rx(
  `isik|spot(?! ?(?:weld|schwei))|light(?!n|we|er|-?dut| dut)|lamp(?!rec|oon)|lumina[ir]|lumiere|lumineu|lustres?${E}|baes${E}|fluoresc|floresc|chandelier|bulbs?${E}`
  + `|licht(?!bog|schr|ung|ruf|kuppel)|strahler|eclairag|plafon(?:nier|ier)|appliques?${E}|projecteur|illumina[tz]|ilumina[cr]|alumbrad|apliques?${E}`
  + `|bombilla|lu[zc]${E}|lu[zc]es${E}|luc[ei]${E}|focos?${E}|proyector|apparecchi(?:o)? (?:di )?(?:emergenza|illumin)|farett[oi]|proiettor|refletor|projetor|arandela`
  + `|opraw|swiatl(?!owod)|zarowk|kinkiet|zyrandol|reflektor(?:y|ow)${E}|свет(?!к|л|оф)|ламп|люстр|люминесц|бра${E}`,
  'aydinlat|armatur|lamba|projektor|(?:down|flood|spot|street|flash|head|high|up)lights?|streetlamp|leucht|scheinwerfer|lampen?(?!\\p{L})|(?:aussen|innen|decken|flur|not|treppen)licht|(?<!pf|sch)licht(?!\\p{L})'
  + '|o?swietl|освещ|подсвет|светильник|прожектор|انارة|اضاءة|مصباح|مصابيح|كشاف|ثريا|لمب[ةا]|سبوت'
  + '|照明|[灯燈](?!油)|(?<!フ)ライト(?!ニング)|(?<!ク)ランプ|投光器|スポット|ブラケット|조명|전등|등기구|(?:형광|가로|비상|유도|보안|외|센서|정원|거실|현관|벽)등(?!급|록)|(?<!클)램프|투광|스폿|스포트|(?<!플)라이트(?!닝)');
const MOTOR = rx(
  `fan(?!ta|te[zs]|fa|cy|us|ila)|lifts?${E}|elevator|elevador|escalators?${E}|hoists?${E}|extract?or|extracteur|estrattor|montacarga|(?:electro|moto)(?:bomba|pompe)s?${E}|exaustor|aufzug|bombas?${E}|pompes?${E}|pomp[ey]?${E}|pompow|dzwig|wind[ay]${E}|лифт|팬(?!트|시|티)`,
  '(?<!pro|loco)motor(?!in(?!\\p{L})|cu)|jetfan|pompa|kompress?or|asansor|vantilator|aspirator|pump(?!kin|ern)|compress?(?:or|eur)|ventila(?:tor|teur|dor)|wentylator'
  + '|lufter(?!\\p{L})|geblase|verdichter|aufzug|moteur|surpresseur|ascenseur|ascensor|monte-charge|montacarichi|silnik|sprezark'
  + '|двигател|мотор|насос|вентилятор|компрессор|محرك|مضخ|مروحة|مراوح|ضاغط|شفاط|مصعد|مصاعد|电动机|(?<!发)电机|马达|泵|风机|风扇|压缩机|电梯'
  + '|電動機|モータ|ポンプ|ファン(?!シ|タ|デ)|圧縮機|コンプレッサ|エレベータ|昇降機|送風機|換気扇|전동기|모터|펌프|(?:배기|급기|환기|냉각|송풍)팬|압축기|컴프레서|엘리베이터|승강기|송풍기|환풍기');

export const isLightText = (folded) => LIGHT.test(folded) || LED_RX.test(folded);
/** Açıklamadan devre türü ya da null. Birden çok tür geçerse koruması sıkı olan: priz (30 mA KAK), aydınlatma (düşük %e), motor */
export function kindFromText(desc) {
  const d = foldDesc(desc);
  return SOCKET.test(d) ? 'priz' : isLightText(d) ? 'aydinlatma' : MOTOR.test(d) ? 'motor' : null;
}

const ROW_KINDS = new Set(['aydinlatma', 'priz', 'motor', 'diger']);
/** Cetvel satırının devre türü: seçilen tür; "oto" (boş) ise açıklamadan; bulunamazsa 'diger' */
export const rowKind = (r) => (ROW_KINDS.has(r?.kind) ? r.kind : kindFromText(r?.desc) || 'diger');

/**
 * Numarasız cetvel satırının hesaplardaki adı: "?3" = 3. satır. Satır yük taşır; numarası yok diye hiçbir hesaptan düşmez.
 * Hesaplanmış satır (panel.js computePanel) bu adı noKey alanında taşır.
 */
export const rowKey = (r, i) => String(r?.no ?? '') || r?.noKey || (i >= 0 ? `?${i + 1}` : '');
/** Hesaptaki devre adının cetvel satırı (tali pano satırları hariç) */
export const findRow = (rows, devre) => (rows || []).find((r, i) => r && !r.virtual && rowKey(r, i) === String(devre));

/** Açıklamada priz geçiyor mu (türü henüz bulunmamış ham satır için; kindFromText zaten prizi önce seçer) */
export const mentionsSocket = (desc) => SOCKET.test(foldDesc(desc));

/** Yalnız "yedek devre" demek olan açıklama (Türkçe/İngilizce dışındaki diller; "Reserve pump" yedek devre değildir) */
const SPARE = /^\s*(?:circuit de |circuito (?:di |de )?|obwod )?(?:reserve|reserva|riserva|rezerwa|rezerwowy|резерв|резервная линия|احتياطي|دارة احتياطية|备用|备用回路|予備|予備回路|예비|예비 ?회로)(?:stromkreis| circuit)?\s*\d*\s*$/u;
export const isSpareText = (desc) => SPARE.test(foldDesc(desc));

// ---- Talep sınıfları: Türkçe dışındaki diller (Türkçe kalıplar demand.js'te) ----
const COOK = rx(
  `ovens?${E}|stoves?${E}|mikrowelle|mikrofal|микроволн|электроплит|(?<=(?:du|au|des|les?) )fours?${E}|(?<=^\\s*)fours?(?=\\s*\\d*\\s*$| (?:elec|encas|mural|vapeur|pizza))|cookers?${E}|cooktop|hobs?${E}|dishwash|microwave|backofen|herd${E}|kochfeld|geschirrspul|spulmaschine|dunstabzug|lave-vaisselle|cuisiniere|plaques? (?:de cuisson|a induction)|micro-?ondes`
  + `|hornos?${E}|lavavajillas|microondas|vitroceramica|forn[oi]${E}|lavastoviglie|piano cottura|fogao|lava-loucas|piekarnik|zmywark|kuchenk|plyta (?:indukc|grzewc)|духов|посудомо|варочн`,
  'فرن|افران|جلاي|ميكروويف|食器洗|غسالة صحون|غسالة اطباق|烤箱|洗碗机|电磁炉|微波炉|オーブン|食洗|電子レンジ|오븐|식기 ?세척기|인덕션|전자레인지');
const KITCHEN = rx(`kitchen|kuche|cuisine|cocina|cucina|cozinha|kuchni|кухн`, 'مطبخ|厨房|キッチン|주방');
const HVAC = rx(
  `air ?-?condition|aircon|hlk${E}|cvc${E}|ventilation|heat ?pump|luftung|warmepumpe|climatis|climatiz|pompes? a chaleur|aires? acondicionad|bombas? de calor|ventilaci|ventilaca|ventilazion|condizionat|pomp[ae] di calore`
  + `|ar(?:es)?[- ]condicionad|pomp[ay] ciepla|wentylacj|кондицион|теплов\\p{L}+ насос|вентиляц|климат`,
  'مكيف|تكييف|تهوية|مضخة حرارية|空调|热泵|通风|冷水机|エアコン|空調|ヒートポンプ|換気(?!扇)|에어컨|공조|공기조화|냉난방|히트 ?펌프|환기(?!팬)');
const HEAT = rx(
  `heaters?${E}|(?:space|water|floor|underfloor|electric) heat|heating|boilers?${E}|heiz|fussbodenheiz|durchlauferhitzer|warmwasser|chauff(?:age|e-eau)|radiateur|radiators?${E}|chaudiere|электрокот|calefac|calentador|termos?${E}|radiador|riscald|scaldabagn|scaldacqua|caldaia`
  + `|aquec[ei]|chuveiro|ogrzewa|grzejnik|bojler|podgrzewacz|grzalk|отоплен|обогрев|водонагрев|котел|боилер|нагревател`,
  'سخان|تدفية|電熱|电热|加热|供暖|采暖|热水器|电暖|暖房|ヒーター|給湯|温水器|난방|히터|온수기|보일러');
const LIFT = rx(`lifts?${E}|elevator|elevador|escalator|rolltreppe|dzwig|wind[ay]${E}|лифт|эскалатор`,
  'aufzug|ascenseur|ascensor|مصعد|مصاعد|电梯|扶梯|エレベータ|昇降機|エスカレータ|엘리베이터|승강기|에스컬레이터');
const HOME = rx(`apartment|flats?(?=\\s*\\d)|dwelling|residen[ct]ial|wohnung|logement|appartement|vivienda|apartamento|appartament|abitazion|moradia|mieszkan|mieszkaln|квартир|жил(?:ои|ая|ое|ые)${E}`,
  'شقة|شقق|سكني|住宅|公寓|住戸|세대|주택|아파트');
/** Açıklamadan talep sınıfı (katlanmış metin); socket: priz devresi — yalnız cihaz adı sayılır, yer adı (kitchen) sayılmaz */
export function demandClassFromText(folded, socket = false) {
  if (socket) return COOK.test(folded) ? 'mutfak' : HVAC.test(folded) ? 'hvac' : HEAT.test(folded) ? 'isitma' : null;
  return LIFT.test(folded) ? 'asansor' : COOK.test(folded) || KITCHEN.test(folded) ? 'mutfak' : HVAC.test(folded) ? 'hvac' : HEAT.test(folded) ? 'isitma' : HOME.test(folded) ? 'konut' : null;
}

// ---- KAK tipi için yük türü (Türkçe kalıplar net/protection.js'te) ----
const TYPES = [
  ['vfd', rx(`[av]sd${E}|(?:variable|adjustable) (?:speed|frequency)|frequency (?:convert|inver|drive)|variateur|variador|conver\\p{L}+ d[ei] fre[qc]uen|inversor de frequen|przemiennik|falownik(?! pv)|чрп|частотн|преобразовател\\p{L}* частот`,
    'umrichter|frequenzumform|变频|インバータ|周波数変換|인버터|주파수 ?변환|(?:محول|مغير) (?:ال)?تردد')],
  ['ev', rx(`electric (?:vehicle|cars?${E})|(?:ev|car|vehicle)[- ]charg|charging (?:station|point)|elektrofahrzeug|elektroauto|e-auto|ladestation|ladepunkt|ladesaule|vehicules? electri|bornes? de (?:re)?charge|vehiculos? electri|(?:puntos?|pontos?|estaci(?:on|ones)|estac(?:ao|oes)) de recarga|stazion[ei] di ricarica|veicol[io] elettric|colonnin|veiculos? eletric`
    + `|pojazd\\p{L}* elektr|stacj\\p{L}* ladowan|ladowark\\p{L}* (?:samochod|pojazd|ev${E})|электромобил|электрозаправ|зарядн\\p{L}+ станц`, 'شحن (?:ال)?(?:مركب|سيار)|شاحن سيار|(?:سيار|مركب)[^ ]* (?:ال)?كهرب|ev ?充電|充電器.*ev|ev ?충전|充电站|电动车|电动汽车|充电桩|電気自動車|充電スタンド|전기 ?(?:자동)?차|충전소')],
  ['pv', rx('photovolt|fotovolt|fotowolt|фотоэлектр|солнечн', 'كهروضويي|شمسي|光伏|太阳能|太陽光|태양광')],
  ['ups', rx(`usv${E}|sai${E}|gruppo di continuita|no-?break|ибп${E}`, '不间断电源|無停電|무정전')],
  ['electronic', rx('computer|ordinateur|ordenador|serveur|servidor|komputer|serwer|компьютер|сервер', 'حاسوب|كمبيوتر|计算机|电脑|服务器|コンピュ|サーバ|컴퓨터|서버')],
];
const TYPE_RX = Object.fromEntries(TYPES);
export const loadTypeText = (type, folded) => TYPE_RX[type].test(folded);
