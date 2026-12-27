// rc.6 son denemesinin düzeltmeleri: seçilmiş yük türünde ileti, kayıp listesinin adı, yazı kutusunun odağı
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { protectionCheck } from '../src/net/protection.js';
import { DXF_LACKS } from '../src/docdata.js';

const ileti = (x) => protectionCheck({ list: [{ name: 'TP', U: 400, U1: 230, sys: 'TN-S', circuits: [{ no: '1', desc: 'Hat', kind: 'diger', phase: 'L1', P: 2, cos: 1, In: 16, rcd: true, rcdType: 'A', ...x }] }] })
  .filter((i) => i.code === 'PROT.RCDTYPE' && i.severity === 'unchecked').map((i) => i.message);

test('KAK tipi: yük türü seçilmişse ileti yeniden seçmeyi istemez', () => {
  const secili = ileti({ loadType: 'pv' }), tahmin = ileti({ desc: 'İnverter klima' });
  assert.equal(secili.length, 1); assert.equal(tahmin.length, 1);
  assert.match(tahmin[0], /alanından türü seçin/); assert.doesNotMatch(secili[0], /alanından türü seçin/); assert.match(secili[0], /cihaz belgesini doğrulayın/);
});

test('DXF kayıp listesi: AYD kaydı yalnız acil aydınlatma diye anılmaz', () => assert.match(DXF_LACKS.lightauto.label, /^aydınlatma yerleşimi/));

test('MTEXT kutusu: fareyle açılınca odak, mousedown bittikten sonra yeniden verilir', () => {
  const s = fs.readFileSync(new URL('../src/text/editorui.js', import.meta.url), 'utf8');
  assert.match(s, /setTimeout\(\(\) => \{ if \(box\.isConnected && !box\.contains\(document\.activeElement\)\) ta\.focus\(\); \}, 0\)/);
});
