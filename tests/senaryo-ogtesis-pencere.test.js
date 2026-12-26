// OG müşteri tesisi senaryosunun pencere tarafı: KORUMA eskiyen akım düğmesi, REAKTIFCEZA eksik okuma, TRAFOYASLANMA yük yokken
import test from 'node:test';
import assert from 'node:assert/strict';
import { setup, openDialog, change, settle } from './_diyalog.js';
import { newPanel } from '../src/panel.js';
import { exampleState } from '../src/mvprot.js';
import { openEditor } from '../src/ext/mvprot.js';
import { _openDialog as cezaPenceresi, reactiveStore } from '../src/ext/reactivepenalty.js';
import { openAging, thermState } from '../src/ext/thermeq.js';

function ortam() {
  const H = setup([{ ...newPanel(), name: 'ADP', supply: 'trafo', feeder: { cable: '8x(4x240)', n: 8, L: 10, S: 240, Spe: 240, mat: 'Cu' }, circuits: [] }]), P = H.project();
  P.source = { SkQ: 500, Sr: 1600, uk: 6, Pk: 14, P0: 1.7, Ur: 400, c: 1.1 }; P.ext = {};
  return { H, P };
}

test('KORUMA: kaynak seçilince akım alınır, S"k değişince uyarı ve yenileme düğmesi çıkar, basınca kaybolur', async () => {
  const { H, P } = ortam(), st = P.ext.mvprot = exampleState(), ag = st.devices[2].id;
  let f = await openDialog(H, () => openEditor());
  const src = f.querySelectorAll('select').find((s) => s.querySelectorAll('option').some((o) => o.value === 'bus'));
  await change(src, 'bus'); const once = st.pairs[ag].Imax; assert.equal(st.pairs[ag].src, 'bus'); assert.doesNotMatch(f.textContent, /Ik maks eski/);
  P.source.SkQ = 250; f = await openDialog(H, () => openEditor()); assert.match(f.textContent, /Ik maks eski/);
  f.querySelectorAll('button').find((b) => /Ik maks yenile/.test(b.textContent)).fire('click'); await settle();
  assert.ok(st.pairs[ag].Imax < once); assert.doesNotMatch(f.textContent, /Ik maks eski/); assert.ok(!f.querySelectorAll('button').some((b) => /Ik maks yenile/.test(b.textContent)));
});

test('REAKTIFCEZA: endüktif okuma boşken "Sınır aşılmadı" yazmaz', async () => {
  const { H } = ortam(), st = reactiveStore(); st.rows = [{ period: 'Ocak', Wa: 1000, Wri: null, Wrc: 0 }];
  let f = await openDialog(H, () => cezaPenceresi()); assert.doesNotMatch(f.textContent, /Sınır aşılmadı/); assert.match(f.textContent, /kontrol edilemedi: 1 dönemde/);
  st.rows[0].Wri = 50; f = await openDialog(H, () => cezaPenceresi()); assert.match(f.textContent, /Sınır aşılmadı/);
});

test('TRAFOYASLANMA: yük yokken örnek profile yeşil işaret konmaz', async () => {
  const { H } = ortam(); thermState();
  let f = await openDialog(H, () => openAging()); assert.match(f.textContent, /yükü bilinmiyor/); assert.doesNotMatch(f.textContent, /✓/);
  thermState().tx.peakKVA = 1200; f = await openDialog(H, () => openAging()); assert.doesNotMatch(f.textContent, /yükü bilinmiyor/); assert.match(f.textContent, /✓/);
});
