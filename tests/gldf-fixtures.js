// GLDF / L3D testleri için SENTETİK kaplar (gerçek üretici verisi değildir; "Örnek Armatür AŞ" kurgusaldır).
// Öğe adları açık GLDF / L3D şemalarına göredir (github.com/globallightingdata, MIT).
import { zipSync, strToU8 } from 'three/examples/jsm/libs/fflate.module.js';
import { ldtText, iesText, G19, C24 } from './photometry-fixtures.js';

/** 600 × 600 × 50 mm kutu (OBJ, mm): 6 dörtgen yüz; yüz 0 = alt (z = −50), ışık yayan */
export function boxObj({ w = 600, l = 600, h = 50, mtl = true } = {}) {
  const a = w / 2, b = l / 2;
  return [
    '# sentetik kutu', mtl ? 'mtllib box.mtl' : '', 'o govde',
    `v ${-a} ${-b} ${-h}`, `v ${a} ${-b} ${-h}`, `v ${a} ${b} ${-h}`, `v ${-a} ${b} ${-h}`,
    `v ${-a} ${-b} 0`, `v ${a} ${-b} 0`, `v ${a} ${b} 0`, `v ${-a} ${b} 0`,
    mtl ? 'usemtl beyaz' : '',
    'f 1 4 3 2', // alt (yüz 0)
    'f 5 6 7 8', 'f 1 2 6 5', 'f 2 3 7 6', 'f 3 4 8 7', 'f 4 1 5 8',
  ].filter((x) => x !== '').join('\n') + '\n';
}
export const BOX_MTL = 'newmtl beyaz\nKd 0.9 0.9 0.9\n';

export function structureXml({ units = 'mm', withSurface = true, joint = false } = {}) {
  const leo = '<LightEmittingObjects><LightEmittingObject partName="LEO1"><Position x="0" y="0" z="-0.05"/><Rotation x="0" y="0" z="0"/><Rectangle sizeX="0.58" sizeY="0.56"/></LightEmittingObject></LightEmittingObjects>';
  const surf = withSurface ? '<LightEmittingSurfaces><LightEmittingSurface partName="LES1"><LightEmittingObjectReference lightEmittingPartName="LEO1"/><FaceAssignments><FaceAssignment faceIndex="0"/></FaceAssignments></LightEmittingSurface></LightEmittingSurfaces>' : '';
  const jointXml = joint ? `<Joints><Joint partName="mafsal"><Position x="0" y="0" z="-0.05"/><Rotation x="0" y="0" z="0"/>
      <XAxis><Min>-90</Min><Max>90</Max><Step>1</Step></XAxis><DefaultRotation x="90" y="0" z="0"/>
      <Geometries><Geometry partName="kafa"><Position x="0" y="0" z="0"/><Rotation x="0" y="0" z="0"/><GeometryReference geometryId="kafa"/>
        <LightEmittingObjects><LightEmittingObject partName="LEO2"><Position x="0" y="0" z="-0.1"/><Rotation x="0" y="0" z="0"/><Circle diameter="0.08"/></LightEmittingObject></LightEmittingObjects>
      </Geometry></Geometries></Joint></Joints>` : '';
  return `<?xml version="1.0" encoding="utf-8"?>
<Luminaire xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
  <Header><Name>Sentetik panel</Name><CreatedWithApplication>VoltCAD test</CreatedWithApplication><CreationTimeCode>2026-11-30T10:00:00</CreationTimeCode><FormatVersion major="0" minor="11"/></Header>
  <GeometryDefinitions>
    <GeometryFileDefinition id="govde" filename="box.obj" units="${units}"/>
    ${joint ? '<GeometryFileDefinition id="kafa" filename="kafa.obj" units="m"/>' : ''}
  </GeometryDefinitions>
  <Structure>
    <Geometry partName="panel"><Position x="0" y="0" z="0"/><Rotation x="0" y="0" z="0"/><GeometryReference geometryId="govde"/>
      ${jointXml}${leo}${surf}
    </Geometry>
  </Structure>
</Luminaire>`;
}

export function l3dBytes(o = {}) {
  const files = { 'structure.xml': strToU8(structureXml(o)), 'govde/box.obj': strToU8(boxObj({ mtl: o.mtl !== false })), 'govde/box.mtl': strToU8(BOX_MTL) };
  if (o.joint) files['kafa/kafa.obj'] = strToU8('v -0.05 -0.05 -0.1\nv 0.05 -0.05 -0.1\nv 0 0.05 -0.1\nf 1 2 3\n');
  return zipSync(files);
}

export const isoLdt = (I = 1000, flux = 3000) => ldtText({ Isym: 1, Mc: 24, Dc: 15, cAngles: C24, gAngles: G19, planes: [G19.map((g) => (g <= 90 ? I / 3 : 0))], flux, name: 'ORNEK PANEL 600' });
export const spotIes = () => iesText({ lm: -1, v: [0, 5, 10, 11, 90, 180], hz: [0], cd: [[1000, 1000, 1000, 0, 0, 0]], lumName: 'ORNEK ACIL' });

export function productXml({ urlPhotometry = false } = {}) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<Root xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:noNamespaceSchemaLocation="https://gldf.io/xsd/gldf/1.0.0-rc.3/gldf.xsd">
  <Header>
    <Manufacturer>Örnek Armatür AŞ (kurgusal)</Manufacturer>
    <FormatVersion major="1" minor="0" pre-release="3"/>
    <CreatedWithApplication>VoltCAD test</CreatedWithApplication>
    <GldfCreationTimeCode>2026-11-30T10:00:00Z</GldfCreationTimeCode>
    <UniqueGldfId>00000000-0000-0000-0000-000000000001</UniqueGldfId>
    <Author>test</Author>
  </Header>
  <GeneralDefinitions>
    <Files>
      <File id="ldt1" contentType="ldc/eulumdat" type="${urlPhotometry ? 'url' : 'localFileName'}">${urlPhotometry ? 'https://example.invalid/panel.ldt' : 'panel.ldt'}</File>
      <File id="ies1" contentType="ldc/ies" type="localFileName">acil.ies</File>
      <File id="geo1" contentType="geo/l3d" type="localFileName">panel.l3d</File>
      <File id="sen1" contentType="sensor/sens-ldt" type="localFileName">pir.ldt</File>
    </Files>
    <Sensors>
      <Sensor id="s1"><SensorFileReference fileId="sen1"/><DetectorTypes><DetectorType>PIR</DetectorType></DetectorTypes><DetectionMethods><DetectionMethod>Presence</DetectionMethod></DetectionMethods></Sensor>
    </Sensors>
    <Photometries>
      <Photometry id="ph1"><PhotometryFileReference fileId="ldt1"/><DescriptivePhotometry><LightOutputRatio>1</LightOutputRatio><LuminousEfficacy>120</LuminousEfficacy><CIE-FluxCode>45 76 95 100 100</CIE-FluxCode></DescriptivePhotometry></Photometry>
      <Photometry id="ph2"><PhotometryFileReference fileId="ies1"/></Photometry>
    </Photometries>
    <LightSources>
      <FixedLightSource id="ls1">
        <Name><Locale language="en">LED module</Locale><Locale language="tr">LED modül</Locale></Name>
        <RatedInputPower>28</RatedInputPower>
        <ColorInformation><ColorRenderingIndex>80</ColorRenderingIndex><CorrelatedColorTemperature>4000</CorrelatedColorTemperature></ColorInformation>
        <LightSourceMaintenance lifetime="50000"/>
      </FixedLightSource>
    </LightSources>
    <ControlGears>
      <ControlGear id="cg1">
        <Name><Locale language="en">DALI driver</Locale></Name>
        <NominalVoltage><VoltageRange><Min>220</Min><Max>240</Max></VoltageRange><Type>AC</Type><Frequency>50/60</Frequency></NominalVoltage>
        <StandbyPower>0.3</StandbyPower><Dimmable>true</Dimmable>
        <Interfaces><Interface>DALI-2</Interface></Interfaces>
      </ControlGear>
    </ControlGears>
    <Emitters>
      <Emitter id="em1"><FixedLightEmitter emergencyBehaviour="None"><PhotometryReference photometryId="ph1"/><LightSourceReference fixedLightSourceId="ls1"/><ControlGearReference controlGearId="cg1"/><RatedLuminousFlux>3600</RatedLuminousFlux></FixedLightEmitter></Emitter>
      <Emitter id="em2"><FixedLightEmitter emergencyBehaviour="Combined"><PhotometryReference photometryId="ph2"/><LightSourceReference fixedLightSourceId="ls1"/><RatedLuminousFlux>2000</RatedLuminousFlux><EmergencyBallastLumenFactor>0.15</EmergencyBallastLumenFactor></FixedLightEmitter></Emitter>
      <Emitter id="em3"><SensorEmitter><SensorReference sensorId="s1"/></SensorEmitter></Emitter>
    </Emitters>
    <Geometries>
      <SimpleGeometry id="sg1"><Cuboid><Width>300</Width><Length>100</Length><Height>40</Height></Cuboid><RectangularEmitter><Width>280</Width><Length>80</Length></RectangularEmitter></SimpleGeometry>
      <ModelGeometry id="mg1"><GeometryFileReference fileId="geo1" levelOfDetail="Medium"/></ModelGeometry>
    </Geometries>
  </GeneralDefinitions>
  <ProductDefinitions>
    <ProductMetaData>
      <ProductNumber><Locale language="en">OP-600</Locale></ProductNumber>
      <Name><Locale language="de">Beispielpanel</Locale><Locale language="en">Sample panel</Locale><Locale language="tr">Örnek panel</Locale></Name>
      <DescriptiveAttributes>
        <Mechanical><ProductSize><Length>600</Length><Width>600</Width><Height>50</Height></ProductSize></Mechanical>
        <Electrical><ElectricalSafetyClass>I</ElectricalSafetyClass><IngressProtectionIPCode>IP40</IngressProtectionIPCode><PowerFactor>0.95</PowerFactor></Electrical>
        <OperationsAndMaintenance><UsefulLifeTimes><UsefulLife>L80B10 50000h</UsefulLife></UsefulLifeTimes></OperationsAndMaintenance>
      </DescriptiveAttributes>
    </ProductMetaData>
    <Variants>
      <Variant id="v2" sortOrder="2">
        <ProductNumber><Locale language="en">OP-300-EM</Locale></ProductNumber>
        <Name><Locale language="en">Emergency bar</Locale></Name>
        <Geometry><SimpleGeometryReference geometryId="sg1" emitterId="em2"/></Geometry>
        <DescriptiveAttributes>
          <Mechanical><ProductSize><Length>100</Length><Width>300</Width><Height>40</Height></ProductSize></Mechanical>
          <Emergency><DurationTimeAndFlux><Flux hours="1">320</Flux><Flux hours="3">300</Flux></DurationTimeAndFlux><DedicatedEmergencyLightingType>Evacuation Light</DedicatedEmergencyLightingType></Emergency>
        </DescriptiveAttributes>
      </Variant>
      <Variant id="v1" sortOrder="1">
        <ProductNumber><Locale language="en">OP-600-840</Locale></ProductNumber>
        <Name><Locale language="en">Panel 600 840</Locale><Locale language="tr">Panel 600 840 (TR)</Locale></Name>
        <Geometry>
          <ModelGeometryReference geometryId="mg1"><EmitterReference emitterId="em1"><EmitterObjectExternalName>LEO1</EmitterObjectExternalName></EmitterReference><EmitterReference emitterId="em3"/></ModelGeometryReference>
        </Geometry>
      </Variant>
      <Variant id="v3" sortOrder="3"><Name><Locale language="en">Broken</Locale></Name><Geometry><EmitterReference emitterId="yok"/></Geometry></Variant>
    </Variants>
  </ProductDefinitions>
</Root>`;
}

export function gldfBytes(o = {}) {
  return zipSync({
    'product.xml': strToU8(productXml(o)),
    'ldc/panel.ldt': strToU8(isoLdt()),
    'ldc/acil.ies': strToU8(spotIes()),
    'geo/panel.l3d': l3dBytes(o.l3d || {}),
    'sensor/pir.ldt': strToU8('sentetik sensör verisi'),
  });
}
