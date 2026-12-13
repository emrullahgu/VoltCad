# -*- coding: utf-8 -*-
"""VoltCAD kısa devre (2c-6) çapraz doğrulama — İSTEĞE BAĞLI, pandapower (BSD-3) ile.

Kullanım:  python -I tools/validate/sc_pandapower.py
Gereksinim: pip install pandapower  (VoltCAD'in bağımlılığı DEĞİLDİR; yalnız geliştirici doğrulaması içindir)

Örnek ağ tests/sc60909-multi.test.js "radyal trafo ağı" testiyle aynıdır (KURGUSAL veri):
  OG sonsuz (çok büyük S"kQ) → trafo 1000 kVA, uk %6, Pk 10 kW (ukr %1), Dyn, Z0 = Z1
  AGP (trafo AG uçları) → 50 m kablo 95/50 mm² Cu (R = 1000/(56·95) Ω/km, X = 0,08 Ω/km,
  R0 = R + 3·R_PE, X0 = 4·X) → TP
VoltCAD beklenen değerleri (elle türetildi; test dosyasındaki yorumlara bakın) aşağıdadır. pandapower en büyük akımda
trafo KT düzeltmesini uygular; en küçük akımda KT ve kaynak varsayımları VoltCAD'den farklı olabileceği için yalnız bilgi
amaçlı yazdırılır. Tolerans %1 (en büyük akımlar).
"""
import sys

VOLTCAD = {  # kA
    "AGP": {"ikss3_max": 26.2212, "ikss1_max": 26.2212},
    "TP": {"ikss3_max": 14.5468, "ip3_max": 22.7447, "ikss1_max": 7.5186, "ikss3_min": 11.6115, "ikss1_min": 5.5583},
}


def main():
    try:
        import pandapower as pp
        import pandapower.shortcircuit as sc
    except ImportError:
        print("pandapower kurulu değil — doğrulama atlandı (pip install pandapower)")
        return 0
    net = pp.create_empty_network(sn_mva=1.0)
    b_mv = pp.create_bus(net, vn_kv=10.0, name="OG")
    b_lv = pp.create_bus(net, vn_kv=0.4, name="AGP")
    b_tp = pp.create_bus(net, vn_kv=0.4, name="TP")
    pp.create_ext_grid(net, b_mv, s_sc_max_mva=1e7, s_sc_min_mva=1e7, rx_max=0.1, rx_min=0.1, x0x_max=1.0, r0x0_max=0.1, x0x_min=1.0, r0x0_min=0.1)
    pp.create_transformer_from_parameters(
        net, b_mv, b_lv, sn_mva=1.0, vn_hv_kv=10.0, vn_lv_kv=0.4, vk_percent=6.0, vkr_percent=1.0, pfe_kw=0.0, i0_percent=0.0,
        vector_group="Dyn", vk0_percent=6.0, vkr0_percent=1.0, mag0_percent=100.0, mag0_rx=0.0, si0_hv_partial=0.9)
    r = 1000.0 / (56.0 * 95.0)
    rpe = 1000.0 / (56.0 * 50.0)
    pp.create_line_from_parameters(
        net, b_lv, b_tp, length_km=0.05, r_ohm_per_km=r, x_ohm_per_km=0.08, c_nf_per_km=0.0, max_i_ka=1.0,
        r0_ohm_per_km=r + 3.0 * rpe, x0_ohm_per_km=0.32, c0_nf_per_km=0.0, endtemp_degree=80.0)
    out = {}
    sc.calc_sc(net, case="max", fault="3ph", ip=True, lv_tol_percent=10)
    for b, n in ((b_lv, "AGP"), (b_tp, "TP")):
        out.setdefault(n, {})["ikss3_max"] = float(net.res_bus_sc.ikss_ka.at[b])
        out[n]["ip3_max"] = float(net.res_bus_sc.ip_ka.at[b])
    sc.calc_sc(net, case="max", fault="1ph", lv_tol_percent=10)
    for b, n in ((b_lv, "AGP"), (b_tp, "TP")):
        out[n]["ikss1_max"] = float(net.res_bus_sc.ikss_ka.at[b])
    sc.calc_sc(net, case="min", fault="3ph", lv_tol_percent=10)
    out["TP"]["ikss3_min"] = float(net.res_bus_sc.ikss_ka.at[b_tp])
    sc.calc_sc(net, case="min", fault="1ph", lv_tol_percent=10)
    out["TP"]["ikss1_min"] = float(net.res_bus_sc.ikss_ka.at[b_tp])
    bad = 0
    for n, vals in VOLTCAD.items():
        for k, v in vals.items():
            got = out[n].get(k)
            d = (got - v) / v * 100.0 if got else float("nan")
            strict = k.endswith("_max")
            ok = abs(d) <= 1.0 or not strict
            bad += 0 if ok else 1
            print(f"{n:4s} {k:10s} VoltCAD {v:9.4f} kA  pandapower {got:9.4f} kA  fark {d:+6.2f} %{'' if strict else ' (bilgi)'}{'' if ok else '  <-- FARK'}")
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
