// IFC4 dışa aktarma (Dalga 3D, ifcout): sınıf eşlemesi, standart özellik kümeleri (Pset_*), miktar kümeleri (Qto_*) ve
// VoltCAD'e özgü küme. Saf mantık (DOM yok). Belge: docs/features/ifcout.md §4–5
//
// Kaynak: IFC4 ADD2 TC1 (ISO 16739-1:2018) — IfcElectricalDomain / IfcSharedBldgServiceElements varlıkları ve
// numaralandırmaları, özellik ve miktar kümesi tanımları (Pset_*, Qto_*). Yalnız küme / özellik ADLARI ve veri TÜRLERİ kullanılır (standart metni kopyalanmadı; açıklamalar kendi
// ifademizdir). Numaralandırmalı özellikler IfcPropertyEnumeratedValue + IfcPropertyEnumeration olarak yazılır.
//
// "Pset_" öneki buildingSMART kümelerine ayrılmıştır; plan gereği VoltCAD kümesinin adı yine de 'Pset_VoltCAD'dir
// (ayarlardan değiştirilebilir, bkz. belge §5.3).

import { N_, t } from '../i18n.js';

export const CUSTOM_PSET = 'Pset_VoltCAD';

const STATUS = ['NEW', 'EXISTING', 'DEMOLISH', 'TEMPORARY', 'OTHER', 'NOTKNOWN', 'UNSET'];
const E = (values) => ({ enum: values });

/**
 * Elektrik sınıfları: IFC sınıfı → tip sınıfı, izinli PredefinedType değerleri (IFC4 *TypeEnum numaralandırmaları), Türkçe etiket
 * (ileti kimliği: IFC dosyasına tOut, arayüzde t ile çevrilir).
 * cls büyük/küçük harf: STEP'e büyük harfle yazılır.
 */
export const IFC_CLASSES = Object.freeze({
  IfcLightFixture: { type: 'IfcLightFixtureType', pre: ['POINTSOURCE', 'DIRECTIONSOURCE', 'SECURITYLIGHTING', 'USERDEFINED', 'NOTDEFINED'], label: N_('Armatür') },
  IfcOutlet: { type: 'IfcOutletType', pre: ['AUDIOVISUALOUTLET', 'COMMUNICATIONSOUTLET', 'POWEROUTLET', 'DATAOUTLET', 'TELEPHONEOUTLET', 'USERDEFINED', 'NOTDEFINED'], label: N_('Priz') },
  IfcSwitchingDevice: { type: 'IfcSwitchingDeviceType', pre: ['CONTACTOR', 'DIMMERSWITCH', 'EMERGENCYSTOP', 'KEYPAD', 'MOMENTARYSWITCH', 'SELECTORSWITCH', 'STARTER', 'SWITCHDISCONNECTOR', 'TOGGLESWITCH', 'USERDEFINED', 'NOTDEFINED'], label: N_('Anahtar') },
  IfcElectricDistributionBoard: { type: 'IfcElectricDistributionBoardType', pre: ['CONSUMERUNIT', 'DISTRIBUTIONBOARD', 'MOTORCONTROLCENTRE', 'SWITCHBOARD', 'USERDEFINED', 'NOTDEFINED'], label: N_('Pano') },
  IfcProtectiveDevice: { type: 'IfcProtectiveDeviceType', pre: ['CIRCUITBREAKER', 'EARTHLEAKAGECIRCUITBREAKER', 'EARTHINGSWITCH', 'FUSEDISCONNECTOR', 'RESIDUALCURRENTCIRCUITBREAKER', 'RESIDUALCURRENTSWITCH', 'VARISTOR', 'USERDEFINED', 'NOTDEFINED'], label: N_('Koruma cihazı') },
  IfcCableSegment: { type: 'IfcCableSegmentType', pre: ['BUSBARSEGMENT', 'CABLESEGMENT', 'CONDUCTORSEGMENT', 'CORESEGMENT', 'USERDEFINED', 'NOTDEFINED'], label: N_('Kablo') },
  IfcCableCarrierSegment: { type: 'IfcCableCarrierSegmentType', pre: ['CABLELADDERSEGMENT', 'CABLETRAYSEGMENT', 'CABLETRUNKINGSEGMENT', 'CONDUITSEGMENT', 'USERDEFINED', 'NOTDEFINED'], label: N_('Kablo taşıyıcı') },
  IfcFlowMeter: { type: 'IfcFlowMeterType', pre: ['ENERGYMETER', 'GASMETER', 'OILMETER', 'WATERMETER', 'USERDEFINED', 'NOTDEFINED'], label: N_('Sayaç') },
  IfcJunctionBox: { type: 'IfcJunctionBoxType', pre: ['DATA', 'POWER', 'USERDEFINED', 'NOTDEFINED'], label: N_('Buat') },
  IfcSensor: { type: 'IfcSensorType', pre: ['SMOKESENSOR', 'HEATSENSOR', 'MOVEMENTSENSOR', 'LIGHTSENSOR', 'USERDEFINED', 'NOTDEFINED'], label: N_('Algılayıcı') },
  IfcAudioVisualAppliance: { type: 'IfcAudioVisualApplianceType', pre: ['CAMERA', 'DISPLAY', 'MICROPHONE', 'PLAYER', 'PROJECTOR', 'RECEIVER', 'SPEAKER', 'SWITCHER', 'TELEPHONE', 'TUNER', 'USERDEFINED', 'NOTDEFINED'], label: N_('Görsel-işitsel cihaz') },
  IfcBuildingElementProxy: { type: 'IfcBuildingElementProxyType', pre: ['COMPLEX', 'ELEMENT', 'PARTIAL', 'PROVISIONFORVOID', 'PROVISIONFORSPACE', 'USERDEFINED', 'NOTDEFINED'], label: N_('Genel katı (VSOLID)') },
});

/** Geçerli PredefinedType ya da NOTDEFINED */
export function predefinedOf(cls, v) {
  const C = IFC_CLASSES[cls];
  const u = String(v || '').toUpperCase();
  return C && C.pre.includes(u) ? u : 'NOTDEFINED';
}

/**
 * Özellik kümesi tanımları: küme adı → {applies: IFC sınıfları, props: {ad: IFC veri türü | {enum: [...]}}, qto?: true}
 * Qto kümelerinde tür IfcQuantityLength / Area / Volume'dur.
 */
export const PSETS = Object.freeze({
  Pset_LightFixtureTypeCommon: {
    applies: ['IfcLightFixture', 'IfcLightFixtureType'],
    props: {
      Reference: 'IFCIDENTIFIER', Status: E(STATUS), NumberOfSources: 'IFCINTEGER', TotalWattage: 'IFCPOWERMEASURE',
      LightFixtureMountingType: E(['CABLESPANNED', 'FREESTANDING', 'POLE_SIDE', 'POLE_TOP', 'RECESSED', 'SURFACE', 'SUSPENDED', 'TRACKMOUNTED', 'OTHER', 'NOTKNOWN', 'UNSET']),
      LightFixturePlacingType: E(['CEILING', 'FLOOR', 'FURNITURE', 'POLE', 'WALL', 'OTHER', 'NOTKNOWN', 'UNSET']),
      MaintenanceFactor: 'IFCREAL',
    },
  },
  Pset_OutletTypeCommon: { applies: ['IfcOutlet', 'IfcOutletType'], props: { Reference: 'IFCIDENTIFIER', Status: E(STATUS), IsPluggableOutlet: 'IFCLOGICAL', NumberOfSockets: 'IFCINTEGER' } },
  Pset_SwitchingDeviceTypeCommon: {
    applies: ['IfcSwitchingDevice', 'IfcSwitchingDeviceType'],
    props: { Reference: 'IFCIDENTIFIER', Status: E(STATUS), NumberOfGangs: 'IFCINTEGER', SwitchFunction: E(['ONOFFSWITCH', 'INTERMEDIATESWITCH', 'DOUBLETHROWSWITCH', 'OTHER', 'NOTKNOWN', 'UNSET']), HasLock: 'IFCBOOLEAN', IsIlluminated: 'IFCBOOLEAN', Legend: 'IFCLABEL' },
  },
  Pset_ElectricDistributionBoardTypeCommon: { applies: ['IfcElectricDistributionBoard', 'IfcElectricDistributionBoardType'], props: { Reference: 'IFCIDENTIFIER', Status: E(STATUS) } },
  Pset_ProtectiveDeviceTypeCommon: { applies: ['IfcProtectiveDevice', 'IfcProtectiveDeviceType'], props: { Reference: 'IFCIDENTIFIER', Status: E(STATUS) } },
  Pset_ProtectiveDeviceTypeResidualCurrentCircuitBreaker: { applies: ['IfcProtectiveDevice', 'IfcProtectiveDeviceType'], props: { Sensitivity: 'IFCELECTRICCURRENTMEASURE' } },
  Pset_CableSegmentTypeCommon: { applies: ['IfcCableSegment', 'IfcCableSegmentType'], props: { Reference: 'IFCIDENTIFIER', Status: E(STATUS) } },
  Pset_CableSegmentTypeCableSegment: { applies: ['IfcCableSegment', 'IfcCableSegmentType'], props: { Standard: 'IFCLABEL', NumberOfCores: 'IFCINTEGER', OverallDiameter: 'IFCPOSITIVELENGTHMEASURE' } },
  Pset_CableCarrierSegmentTypeCommon: { applies: ['IfcCableCarrierSegment', 'IfcCableCarrierSegmentType'], props: { Reference: 'IFCIDENTIFIER', Status: E(STATUS) } },
  Pset_CableCarrierSegmentTypeCableTraySegment: { applies: ['IfcCableCarrierSegment', 'IfcCableCarrierSegmentType'], props: { NominalWidth: 'IFCPOSITIVELENGTHMEASURE', NominalHeight: 'IFCPOSITIVELENGTHMEASURE', NominalThickness: 'IFCPOSITIVELENGTHMEASURE', HasCover: 'IFCBOOLEAN' } },
  Pset_CableCarrierSegmentTypeCableLadderSegment: { applies: ['IfcCableCarrierSegment', 'IfcCableCarrierSegmentType'], props: { NominalWidth: 'IFCPOSITIVELENGTHMEASURE', NominalHeight: 'IFCPOSITIVELENGTHMEASURE' } },
  Pset_CableCarrierSegmentTypeCableTrunkingSegment: { applies: ['IfcCableCarrierSegment', 'IfcCableCarrierSegmentType'], props: { NominalHeight: 'IFCPOSITIVELENGTHMEASURE', NominalLength: 'IFCPOSITIVELENGTHMEASURE', NumberOfCompartments: 'IFCINTEGER' } },
  Pset_ElectricalDeviceCommon: {
    applies: ['IfcDistributionElement'],
    props: { RatedCurrent: 'IFCELECTRICCURRENTMEASURE', RatedVoltage: 'IFCELECTRICVOLTAGEMEASURE', PowerFactor: 'IFCNORMALISEDRATIOMEASURE', NumberOfPoles: 'IFCINTEGER', HasProtectiveEarth: 'IFCBOOLEAN', IP_Code: 'IFCLABEL' },
  },
  Pset_FlowMeterTypeCommon: { applies: ['IfcFlowMeter', 'IfcFlowMeterType'], props: { Reference: 'IFCIDENTIFIER', Status: E(STATUS) } },
  Pset_JunctionBoxTypeCommon: { applies: ['IfcJunctionBox', 'IfcJunctionBoxType'], props: { Reference: 'IFCIDENTIFIER', Status: E(STATUS) } },
  Pset_SensorTypeCommon: { applies: ['IfcSensor', 'IfcSensorType'], props: { Reference: 'IFCIDENTIFIER', Status: E(STATUS) } },
  Pset_AudioVisualApplianceTypeCommon: { applies: ['IfcAudioVisualAppliance', 'IfcAudioVisualApplianceType'], props: { Reference: 'IFCIDENTIFIER', Status: E(STATUS) } },
  Pset_BuildingElementProxyCommon: { applies: ['IfcBuildingElementProxy'], props: { Reference: 'IFCIDENTIFIER', Status: E(STATUS) } },
  Pset_SpaceCommon: { applies: ['IfcSpace'], props: { Reference: 'IFCIDENTIFIER', IsExternal: 'IFCBOOLEAN', GrossPlannedArea: 'IFCAREAMEASURE', NetPlannedArea: 'IFCAREAMEASURE', PubliclyAccessible: 'IFCBOOLEAN', HandicapAccessible: 'IFCBOOLEAN' } },
  Qto_SpaceBaseQuantities: {
    applies: ['IfcSpace'], qto: true,
    props: { Height: 'IFCQUANTITYLENGTH', FinishCeilingHeight: 'IFCQUANTITYLENGTH', GrossPerimeter: 'IFCQUANTITYLENGTH', GrossFloorArea: 'IFCQUANTITYAREA', NetFloorArea: 'IFCQUANTITYAREA', GrossVolume: 'IFCQUANTITYVOLUME' },
  },
});

/** VoltCAD kümesi özellikleri (ad → tür); belge §5.3 */
export const CUSTOM_PROPS = Object.freeze({
  UID: 'IFCIDENTIFIER', Kaynak: 'IFCLABEL', Blok: 'IFCLABEL', Katman: 'IFCLABEL',
  Pano: 'IFCLABEL', Devre: 'IFCLABEL', DevreNo: 'IFCLABEL', DevreTuru: 'IFCLABEL', Faz: 'IFCLABEL', Guc: 'IFCPOWERMEASURE',
  DT: 'IFCIDENTIFIER', Islev: 'IFCLABEL', Konum: 'IFCLABEL', KatalogKimligi: 'IFCIDENTIFIER', ArmaturTipi: 'IFCLABEL',
  Kablo: 'IFCLABEL', Kesit_mm2: 'IFCREAL', Uzunluk: 'IFCPOSITIVELENGTHMEASURE', EgriTipi: 'IFCLABEL', Icn_kA: 'IFCREAL',
  TavaTuru: 'IFCLABEL', Genislik_mm: 'IFCREAL', Yukseklik_mm: 'IFCREAL', MontajYuksekligi: 'IFCLENGTHMEASURE', Hacim: 'IFCVOLUMEMEASURE',
});

const STATUS_OK = new Set(STATUS);

/**
 * Bir kümenin özellik listesi: tanımdaki türlerle, boş değerler atılarak.
 * @returns {{name, qto?: boolean, props: {name, type?: string, enum?: string[], value}[]}|null}
 */
export function buildPset(name, values, def = PSETS[name] || (name === CUSTOM_PSET ? { props: CUSTOM_PROPS } : null)) {
  if (!def) throw new Error(t('Bilinmeyen özellik kümesi: {name}', { name }));
  const props = [];
  for (const [k, t] of Object.entries(def.props)) {
    let v = values?.[k];
    if (v == null || v === '' || (typeof v === 'number' && !Number.isFinite(v))) continue;
    if (t.enum) {
      v = String(v).toUpperCase();
      if (!t.enum.includes(v)) v = t.enum.includes('OTHER') ? 'OTHER' : t.enum[t.enum.length - 1];
      props.push({ name: k, enum: t.enum, value: v });
    } else props.push({ name: k, type: t, value: v });
  }
  return props.length ? { name, qto: !!def.qto, props } : null;
}

// ---------------------------------------------------------------- öğe → kümeler

const posNum = (v) => (Number.isFinite(+v) && +v > 0 ? +v : null);

/**
 * Bir dışa aktarma öğesinin (src/ifc/collect.js) kümeleri.
 * @param {object} it öğe {cls, pre, p: {…}}
 * @param {{status?: string, customName?: string, custom?: boolean}} o
 * @returns {object[]} buildPset çıktıları (boşlar atılmış)
 */
export function psetsFor(it, { status = 'NEW', customName = CUSTOM_PSET, custom = true } = {}) {
  const p = it.p || {};
  const st = STATUS_OK.has(String(status).toUpperCase()) ? String(status).toUpperCase() : 'NEW';
  const ref = p.reference || p.catalogId || p.block || null;
  const out = [];
  const add = (n, v) => { const s = buildPset(n, v); if (s) out.push(s); };
  const elec = { RatedCurrent: posNum(p.ratedCurrent), RatedVoltage: posNum(p.ratedVoltage), PowerFactor: p.cos > 0 && p.cos <= 1 ? +p.cos : null, NumberOfPoles: posNum(p.poles), HasProtectiveEarth: p.earth ?? null, IP_Code: p.ip || null };
  switch (it.cls) {
    case 'IfcLightFixture':
      add('Pset_LightFixtureTypeCommon', { Reference: ref, Status: st, NumberOfSources: posNum(p.sources) ?? 1, TotalWattage: posNum(p.powerW), LightFixtureMountingType: p.mounting || 'SURFACE', LightFixturePlacingType: p.placing || 'CEILING', MaintenanceFactor: p.mf > 0 && p.mf <= 1 ? +p.mf : null });
      add('Pset_ElectricalDeviceCommon', elec);
      break;
    case 'IfcOutlet':
      add('Pset_OutletTypeCommon', { Reference: ref, Status: st, IsPluggableOutlet: it.pre === 'POWEROUTLET' ? true : null, NumberOfSockets: posNum(p.sockets) });
      add('Pset_ElectricalDeviceCommon', elec);
      break;
    case 'IfcSwitchingDevice':
      add('Pset_SwitchingDeviceTypeCommon', { Reference: ref, Status: st, NumberOfGangs: posNum(p.gangs), SwitchFunction: p.switchFn || null });
      add('Pset_ElectricalDeviceCommon', elec);
      break;
    case 'IfcElectricDistributionBoard':
      add('Pset_ElectricDistributionBoardTypeCommon', { Reference: ref, Status: st });
      add('Pset_ElectricalDeviceCommon', elec);
      break;
    case 'IfcProtectiveDevice':
      add('Pset_ProtectiveDeviceTypeCommon', { Reference: ref, Status: st });
      if (posNum(p.sensitivity)) add('Pset_ProtectiveDeviceTypeResidualCurrentCircuitBreaker', { Sensitivity: posNum(p.sensitivity) });
      add('Pset_ElectricalDeviceCommon', elec);
      break;
    case 'IfcCableSegment':
      add('Pset_CableSegmentTypeCommon', { Reference: ref || p.cable || null, Status: st });
      add('Pset_CableSegmentTypeCableSegment', { NumberOfCores: posNum(p.cores), OverallDiameter: posNum(p.od) });
      break;
    case 'IfcCableCarrierSegment':
      add('Pset_CableCarrierSegmentTypeCommon', { Reference: ref, Status: st });
      if (it.pre === 'CABLELADDERSEGMENT') add('Pset_CableCarrierSegmentTypeCableLadderSegment', { NominalWidth: posNum(p.trayW), NominalHeight: posNum(p.trayH) });
      else if (it.pre === 'CABLETRUNKINGSEGMENT') add('Pset_CableCarrierSegmentTypeCableTrunkingSegment', { NominalHeight: posNum(p.trayH), NominalLength: posNum(p.length) });
      else add('Pset_CableCarrierSegmentTypeCableTraySegment', { NominalWidth: posNum(p.trayW), NominalHeight: posNum(p.trayH), HasCover: p.cover ?? null });
      break;
    case 'IfcFlowMeter': add('Pset_FlowMeterTypeCommon', { Reference: ref, Status: st }); break;
    case 'IfcJunctionBox': add('Pset_JunctionBoxTypeCommon', { Reference: ref, Status: st }); break;
    case 'IfcSensor': add('Pset_SensorTypeCommon', { Reference: ref, Status: st }); break;
    case 'IfcAudioVisualAppliance': add('Pset_AudioVisualApplianceTypeCommon', { Reference: ref, Status: st }); break;
    case 'IfcBuildingElementProxy': add('Pset_BuildingElementProxyCommon', { Reference: ref, Status: st }); break;
    case 'IfcSpace':
      add('Pset_SpaceCommon', { Reference: p.reference || null, IsExternal: false, NetPlannedArea: posNum(p.area) });
      add('Qto_SpaceBaseQuantities', { Height: posNum(p.height), FinishCeilingHeight: posNum(p.height), GrossPerimeter: posNum(p.perimeter), GrossFloorArea: posNum(p.area), NetFloorArea: posNum(p.area), GrossVolume: p.area > 0 && p.height > 0 ? p.area * p.height : null });
      break;
    default: break;
  }
  if (custom) {
    const s = buildPset(customName, {
      UID: p.uid, Kaynak: p.source, Blok: p.block, Katman: p.layer, Pano: p.panel, Devre: p.circuit, DevreNo: p.circuitNo, DevreTuru: p.circuitKind, Faz: p.phase,
      Guc: posNum(p.powerW), DT: p.dt, Islev: p.fn, Konum: p.loc, KatalogKimligi: p.catalogId, ArmaturTipi: p.lumType, Kablo: p.cable,
      Kesit_mm2: posNum(p.S), Uzunluk: posNum(p.length), EgriTipi: p.curve, Icn_kA: posNum(p.icn), TavaTuru: p.trayKind,
      Genislik_mm: posNum(p.trayW) ? p.trayW * 1000 : null, Yukseklik_mm: posNum(p.trayH) ? p.trayH * 1000 : null, MontajYuksekligi: Number.isFinite(p.mountH) ? p.mountH : null, Hacim: posNum(p.volume),
    }, { props: CUSTOM_PROPS });
    if (s) out.push(s);
  }
  return out;
}
