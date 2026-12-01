# -*- coding: utf-8 -*-
"""VoltCAD yük akışı (2c-5 / 2e-3) çapraz doğrulama — İSTEĞE BAĞLI, OpenDSS (OpenDSSDirect.py) ve pandapower ile.

Kullanım:  node tools/validate/make_cases.mjs                 (kurgusal örnekleri üretir: tools/validate/out)
           python -I tools/validate/lf_compare.py [klasör]      (varsayılan tools/validate/out)
AGEXPORT ile kaydedilen kendi ağınızı da karşılaştırabilirsiniz: aynı ada sahip .json (vcnet, "sonuçları göm" açık),
.dss ve .py dosyalarını bir klasöre koyun.

Gereksinim (VoltCAD'in bağımlılığı DEĞİLDİR; yalnız geliştirici doğrulaması):
  pip install opendssdirect.py      (BSD-3; OpenDSS motoru — 4 iletkenli dengesiz model, VoltCAD ile birebir)
  pip install pandapower            (BSD-3; dengeli runpp — yalnız tümü 3F yüklü ağlarda birebir)
Hiçbiri kurulu değilse betik bilgi verip 0 ile çıkar.

Ölçüt: bara faz-nötr gerilim genliği farkı (V). OpenDSS için sıkı (%0,1 · 230 V), pandapower dengeli için yalnız vcnet'te
tek fazlı yük yoksa sıkı; aksi halde bilgi amaçlı yazdırılır.
"""
import importlib.util
import json
import os
import sys

TOL_DSS = 0.001 * 230.0
TOL_PP = 0.001 * 230.0


def voltcad_vln(V):
    """vcnet sonuçları → {bara: [|U1n|, |U2n|, |U3n|]}"""
    out = {}
    for k, r in ((V.get("results") or {}).get("buses") or {}).items():
        out[k] = [x[0] for x in r["V"]]
    return out


def run_dss(path):
    try:
        import opendssdirect as dss
    except ImportError:
        return None, "OpenDSSDirect.py kurulu değil (pip install opendssdirect.py)"
    dss.Text.Command("Clear")
    dss.Text.Command('Redirect "%s"' % os.path.abspath(path))
    if not dss.Solution.Converged():
        return None, "OpenDSS yakınsamadı"
    out = {}
    for b in dss.Circuit.AllBusNames():
        dss.Circuit.SetActiveBus(b)
        nodes = list(dss.Bus.Nodes())
        v = list(dss.Bus.Voltages())
        ph = {n: complex(v[2 * i], v[2 * i + 1]) for i, n in enumerate(nodes)}
        vn = ph.get(4, 0j)
        out[b.lower()] = [abs(ph[p] - vn) if p in ph else float("nan") for p in (1, 2, 3)]
    return out, None


def run_pp(path, V):
    try:
        import pandapower as pp  # noqa: F401
    except ImportError:
        return None, "pandapower kurulu değil (pip install pandapower)"
    spec = importlib.util.spec_from_file_location("vcnet_case", path)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    net = mod.build(False)
    import pandapower as pp
    pp.runpp(net)
    return mod.results(net, False), None


def compare(name, ref, got, tol, strict, label):
    bad, worst = 0, 0.0
    for k, v in ref.items():
        g = got.get(k) or got.get(k.lower())
        if g is None:
            continue
        for i in range(3):
            d = abs(g[i] - v[i])
            worst = max(worst, d)
            if strict and d > tol:
                bad += 1
                print("  FARK %-24s L%d  VoltCAD %.3f V  %s %.3f V  (Δ %.4f V)" % (k, i + 1, v[i], label, g[i], d))
    print("  %-10s en büyük |ΔU| = %.5f V  %s" % (label, worst, "(sıkı)" if strict else "(bilgi)"))
    return bad


def main(argv):
    try:
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass
    folder = argv[0] if argv else os.path.join("tools", "validate", "out")
    files = sorted(f for f in os.listdir(folder) if f.endswith(".json")) if os.path.isdir(folder) else []
    if not files:
        print("vcnet (.json) bulunamadı: %s — önce node tools/validate/make_cases.mjs" % folder)
        return 0
    bad = 0
    for f in files:
        with open(os.path.join(folder, f), encoding="utf-8") as fh:
            V = json.load(fh)
        if V.get("format") != "vcnet":
            continue
        name = f[:-5]
        ref = voltcad_vln(V)
        print("%s: %d bara (VoltCAD %s, yakınsadı=%s)" % (name, len(V["buses"]), (V.get("results") or {}).get("solver"), (V.get("results") or {}).get("converged")))
        if not ref:
            print("  sonuç gömülmemiş — karşılaştırma yok")
            continue
        if (V.get("results") or {}).get("diversity"):
            print("  UYARI: gömülü sonuçlar ks (eşzamanlılık) uygulanmış çözümdür; dış araçlar yükleri anma değeriyle çözer — farklar beklenir")
        dss_path = os.path.join(folder, name + ".dss")
        if os.path.exists(dss_path):
            got, err = run_dss(dss_path)
            if err:
                print("  OpenDSS: " + err)
            else:
                bad += compare(name, ref, got, TOL_DSS, True, "OpenDSS")
        py_path = os.path.join(folder, name + ".py")
        if os.path.exists(py_path):
            got, err = run_pp(py_path, V)
            if err:
                print("  pandapower: " + err)
            else:
                balanced = all(d["conn"] == "3F" for d in V["loads"])
                bad += compare(name, ref, got, TOL_PP, balanced, "pandapower")
    print("Sonuç: %s" % ("UYUMLU" if bad == 0 else "%d FARK" % bad))
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
