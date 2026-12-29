// GESDC: otomatik DC kesitleri toplam gerilim düşümü sınırını da sağlar (rc.8)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { INV, MOD, SITE } from './pvstrings-fixtures.js';
import { analyzePvElec } from '../src/pv/elecdesign.js';
import { SECTIONS } from '../src/pv/dccable.js';

const TAS = (ns, np) => ({ id: 'fv-1', name: 'A', module: MOD, inverter: { ...INV, inputsPerMppt: 2 }, site: SITE, config: { ns, np, nInv: 1 } });
let s = 20261229;
const rnd = (a, b) => { s = (s * 1103515245 + 12345) % 2147483648; return a + (b - a) * (s / 2147483648); };
const sec = (a) => a[Math.floor(rnd(0, a.length))];
const kod = (r, c) => r.checks.filter((k) => k.code === c);

test('toplam ΔU: otomatik kesitler sınırı sağlar, elle girilen kesit ve sınır içindeki tasarım değişmez, bakır en azdır', () => {
  let grown = 0, kept = 0, none = 0;
  for (let i = 0; i < 500; i++) {
    const np = Math.round(rnd(1, 12)), cfg = { combiner: sec(['auto', 'yes', 'none']), nSub: Math.round(rnd(1, 3)), string: { L: rnd(5, 160), S: rnd(0, 1) < 0.2 ? sec([4, 6, 10]) : null }, main: { L: rnd(5, 250), S: rnd(0, 1) < 0.2 ? sec([25, 50, 95]) : null },
      vd: { string: rnd(0.4, 2), main: rnd(0.4, 2), total: rnd(0.4, 2.5) }, sub: { mode: sec(['auto', 'none', 'yes']) }, ac: { L: 10 } };
    const D = TAS(Math.round(rnd(12, 18)), np), r = analyzePvElec(D, cfg, { sit: { lps: false } }), q = analyzePvElec(D, { ...cfg, vd: { ...cfg.vd, total: 100 } }, { sit: { lps: false } });
    if (!r.groups.length) continue;
    r.groups.forEach((g, n) => {
      const h = q.groups[n], a = g.strCable, b = g.mainCable, a0 = h.strCable, b0 = h.mainCable;
      if (cfg.string.S != null) assert.equal(a.S, cfg.string.S);
      if (b && cfg.main.S != null) assert.equal(b.S, cfg.main.S);
      if (h.vdTotal == null) return;
      const asar = h.vdTotal > cfg.vd.total + 1e-6;
      if (!asar) { assert.deepEqual([a.S, b?.S], [a0.S, b0?.S], 'sınır içinde kesit değişmez'); kept++; return; }
      const oneOk = a0.okVd === true && a0.okIz !== false && (!b0 || (b0.okVd === true && b0.okIz !== false));
      if (!oneOk) { assert.deepEqual([a.S, b?.S], [a0.S, b0?.S]); return; }
      const cu = (x, y) => x * cfg.string.L * np + (b ? y * cfg.main.L * g.layout.boxes : 0);
      if (g.vdTotal <= cfg.vd.total + 1e-6) {
        assert.ok(a.S > a0.S || b?.S > b0?.S); assert.ok(a.okIz !== false && a.okVd && (!b || (b.okIz !== false && b.okVd)));
        for (const k of kod(r, 'PVE.VD.TOTAL')) if (k.mppt === g.mppt) assert.notEqual(k.ok, false, k.message);
        assert.ok(r.notes.some((x) => /için büyütüldü/.test(x)));
        grown++;
        if (grown > 15) return;
        // bağımsız arama: elle verilen her kesit çiftinden daha az bakırlısı yok
        for (const x of cfg.string.S != null ? [a.S] : SECTIONS.filter((v) => v >= a0.S)) for (const y of !b ? [null] : cfg.main.S != null ? [b.S] : SECTIONS.filter((v) => v >= b0.S)) {
          if (cu(x, y) >= cu(a.S, b?.S) - 1e-6) continue;
          const e = analyzePvElec(D, { ...cfg, string: { ...cfg.string, S: x }, main: { ...cfg.main, S: y ?? cfg.main.S } }, { sit: { lps: false } }).groups[n];
          assert.ok(e.vdTotal > cfg.vd.total || e.strCable.okVd === false || e.strCable.okIz === false || e.mainCable?.okVd === false || e.mainCable?.okIz === false, `${x}/${y} daha az bakırla yeter: ${a.S}/${b?.S}`);
        }
      } else { assert.deepEqual([a.S, b?.S], [a0.S, b0?.S], 'çözüm yoksa kesit değişmez'); assert.ok(kod(r, 'PVE.VD.TOTAL').some((k) => k.ok === false)); none++; }
    });
  }
  assert.ok(grown > 25 && kept > 50 && none > 2, [grown, kept, none].join());
});
