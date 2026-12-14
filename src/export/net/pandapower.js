// pandapower Python betiği dışa aktarıcı (Dalga 2e-3) — vcnet'ten (core.js). Saf mantık, DOM yok.
// Belge: docs/features/netsolver.md · Doğrulama: tools/validate/lf_compare.py
//
// Betik vcnet JSON'unu GÖMER (tek dosya; pandapower'ın kendi JSON biçimi sürüme bağlı olduğundan ağ, kararlı create_*
// işlevleriyle kurulur). Çalıştırma:  python -I ag.py            dengeli yük akışı (pp.runpp)
//                                     python -I ag.py --3ph      dengesiz (pp.runpp_3ph; asimetrik yükler)
//                                     python -I ag.py --json x   kurulan ağı pandapower JSON olarak kaydeder (pp.to_json)
// Eşleme:
//   Kaynak: ext_grid (vm_pu = |E|, va_degree = ∠E); Zs ≠ 0 ise ext_grid bir iç baraya konur ve Zs bir hat (1 km, Ω/km = Ω)
//           olarak eklenir (pandapower yük akışında ext_grid iç empedansı kullanılmaz). Sıfır bileşen Z0 = Zs.
//   Dal: create_line_from_parameters (length_km = 1, r/x Ω/km = dal Ω, c = 0); r0 = R + 3·Rn, x0 = X + 3·Xn (nötr dönüşlü
//        4 telli hattın sıfır bileşen yaklaşığı — runpp_3ph için; çok noktadan topraklı nötr kabulü, VoltCAD'den farklı).
//        Sıfır empedanslı dal → bara-bara anahtarı (create_switch et='b', kapalı).
//   Yük: dengeli: create_load (tek fazlılar 3 fazlı eşdeğer); --3ph: 1F → create_asymmetric_load (yıldız), 3F → create_load.
//        Model Z / I → const_z / const_i yüzdesi (pandapower sürümüne göre sütun adı seçilir).
import { oneLine } from './core.js';
import { tOut } from '../../i18n.js'; // betik başlığı ve iletileri: çıktı dili

const pyStr = (s) => JSON.stringify(String(s)); // Python dizgi değişmezi (JSON dizgisi geçerli Python dizgisidir)

/** Python belge dizesi ("""…""") içine güvenli tek satır: ters eğik çizgi ve çift tırnak kaçışlanır, satır sonları boşluk olur */
export const pyDoc = (s) => oneLine(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"');

/**
 * @param {object} V vcnet
 * @returns {string} Python betiği
 */
export function toPandapower(V) {
  const json = JSON.stringify(V, null, 1).replace(/'/g, '\\u0027');
  return `# -*- coding: utf-8 -*-
"""${pyDoc(tOut('VoltCAD ağ dışa aktarımı — pandapower betiği (vcnet sürüm {v}).', { v: V.version }))}

${tOut('Ad: {name}{mode}', { name: pyDoc(V.title || V.name), mode: V.mode ? tOut(' · İşletme modu: {mode}', { mode: pyDoc(V.mode) }) : '' })}
${pyDoc(tOut('{buses} bara, {lines} dal, {loads} yük, {sources} kaynak. Birimler: kV, Ω, kW, kVAr.', { buses: V.buses.length, lines: V.lines.length, loads: V.loads.length, sources: V.sources.length }))}
${pyDoc(tOut('Kullanım:  python -I {file}.py [--3ph] [--json dosya.json]', { file: V.name }))}
${pyDoc(tOut('Gereksinim: pip install pandapower  (VoltCAD\'in bağımlılığı DEĞİLDİR; pandapower BSD-3 lisanslıdır)'))}
${pyDoc(tOut('Veriler proje kullanıcısınındır; VoltCAD örnekleri KURGUSALDIR.'))}
"""
import json
import sys

VCNET = json.loads(r'''
${json}
''')


def _load_kwargs(net, model):
    """Yük modeli (P / I / Z) → pandapower yüzde sütunları (sürüme göre ad)."""
    cols = set(net.load.columns)
    if "const_z_p_percent" in cols:  # pandapower >= 3
        if model == "Z":
            return {"const_z_p_percent": 100.0, "const_z_q_percent": 100.0}
        if model == "I":
            return {"const_i_p_percent": 100.0, "const_i_q_percent": 100.0}
        return {}
    if model == "Z":
        return {"const_z_percent": 100.0}
    if model == "I":
        return {"const_i_percent": 100.0}
    return {}


def build(unbalanced=False):
    import pandapower as pp
    V = VCNET
    net = pp.create_empty_network(name=V["name"], f_hz=V["f"], sn_mva=1.0)
    bus = {}
    for b in V["buses"]:
        bus[b["key"]] = pp.create_bus(net, vn_kv=b["kV"], name=b["key"], in_service=bool(b["energized"]))
    for s in V["sources"]:
        if s["bus"] not in bus or not s.get("connected", True):
            continue
        at = bus[s["bus"]]
        if not s["ideal"]:
            at = pp.create_bus(net, vn_kv=s["kV"], name=s["key"] + "_E")
            pp.create_line_from_parameters(
                net, at, bus[s["bus"]], length_km=1.0, r_ohm_per_km=s["R"], x_ohm_per_km=s["X"], c_nf_per_km=0.0, max_i_ka=99.0,
                r0_ohm_per_km=s["R"], x0_ohm_per_km=s["X"], c0_nf_per_km=0.0, name=${pyStr(tOut('{key} iç empedans'))}.replace("{key}", s["key"]))
        pp.create_ext_grid(net, at, vm_pu=s["Epu"], va_degree=s["angle"], name=s["key"],
                           s_sc_max_mva=1e6, s_sc_min_mva=1e6, rx_max=0.1, rx_min=0.1, x0x_max=1.0, r0x0_max=0.1)
    for l in V["lines"]:
        a, b = bus[l["from"]], bus[l["to"]]
        if l["zero"]:
            pp.create_switch(net, a, b, et="b", closed=True, name=l["key"])
            continue
        pp.create_line_from_parameters(
            net, a, b, length_km=1.0, r_ohm_per_km=max(l["R"], 1e-9), x_ohm_per_km=l["X"], c_nf_per_km=0.0, max_i_ka=99.0,
            r0_ohm_per_km=max(l["R"] + 3.0 * l["Rn"], 1e-9), x0_ohm_per_km=l["X"] + 3.0 * l["Xn"], c0_nf_per_km=0.0, name=l["key"])
    for d in V["loads"]:
        if d["bus"] not in bus or (not d["P"] and not d["Q"]):
            continue
        p, q = d["P"] / 1e3, d["Q"] / 1e3
        if unbalanced and d["conn"] != "3F":
            ph = {"L1": "a", "L2": "b", "L3": "c"}[d["conn"]]
            kw = {"p_%s_mw" % ph: p, "q_%s_mvar" % ph: q}
            pp.create_asymmetric_load(net, bus[d["bus"]], type="wye", name=d["key"], **kw)
        else:
            pp.create_load(net, bus[d["bus"]], p_mw=p, q_mvar=q, name=d["key"], **_load_kwargs(net, d["model"]))
    return net


def results(net, unbalanced=False):
    """Bara faz-nötr gerilimleri [V] (dengeli: L1 = L2 = L3)."""
    out = {}
    for i, row in net.bus.iterrows():
        kv = row.vn_kv * 1e3 / 3 ** 0.5
        if unbalanced:
            r = net.res_bus_3ph.loc[i]
            out[row["name"]] = [r.vm_a_pu * kv, r.vm_b_pu * kv, r.vm_c_pu * kv]
        else:
            r = net.res_bus.loc[i]
            out[row["name"]] = [r.vm_pu * kv] * 3
    return out


def main(argv):
    try:  # Windows konsolu: Türkçe karakterler
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass
    try:
        import pandapower as pp
    except ImportError:
        print(${pyStr(tOut('pandapower kurulu değil — pip install pandapower'))})
        return 0
    unbalanced = "--3ph" in argv
    net = build(unbalanced)
    if "--json" in argv:
        path = argv[argv.index("--json") + 1]
        pp.to_json(net, path)
        print(${pyStr(tOut('pandapower JSON yazıldı:'))}, path)
    if unbalanced:
        pp.runpp_3ph(net)
    else:
        pp.runpp(net)
    res = results(net, unbalanced)
    ref = (VCNET.get("results") or {}).get("buses") or {}
    print("%-28s %10s %10s %10s   %s" % (${pyStr(tOut('bara'))}, "U1 (V)", "U2 (V)", "U3 (V)", "VoltCAD U1/U2/U3"))
    for k, v in res.items():
        r = ref.get(k)
        rv = "/".join("%.2f" % x[0] for x in r["V"]) if r else "—"
        print("%-28s %10.2f %10.2f %10.2f   %s" % (k, v[0], v[1], v[2], rv))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
`;
}
