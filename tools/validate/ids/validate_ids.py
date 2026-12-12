# -*- coding: utf-8 -*-
"""VoltCAD IFC4 dışa aktarma — IDS doğrulaması, İSTEĞE BAĞLI, IfcOpenShell ifctester ile (yalnız geliştirici).

Kullanım:  node tools/validate/ids/export_sample.mjs              (kurgusal örnek IFC + yerleşik sonuç: tools/validate/out)
           python -I tools/validate/ids/validate_ids.py [ifc] [ids]
Varsayılan: tools/validate/out/ornek-elektrik.ifc ve tools/validate/ids/ornek-elektrik.ids. Kendi dosyalarınızı da
verebilirsiniz (IFCVER ile kaydedilen .ifc, projenizin .ids dosyası).

Gereksinim (VoltCAD'in bağımlılığı DEĞİLDİR):
  pip install ifcopenshell ifctester      (LGPL-3.0-or-later)
Kurulu değilse betik bilgi verip 0 ile çıkar.

Yapılanlar:
  1. ifcopenshell.validate ile şema denetimi (varlık / öznitelik türleri, WHERE kuralları kapsamı ifcopenshell'e bağlı).
  2. ifctester ile IDS doğrulaması (konsol raporu).
  3. VoltCAD yerleşik doğrulayıcısının sonucu (aynı klasörde *.voltcad-ids.json) varsa belirtim başına GEÇTİ / KALDI
     karşılaştırması; fark varsa 1 ile çıkar.
"""
import importlib.util
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.normpath(os.path.join(HERE, "..", "out"))


def main():
    ifc_path = sys.argv[1] if len(sys.argv) > 1 else os.path.join(OUT, "ornek-elektrik.ifc")
    ids_path = sys.argv[2] if len(sys.argv) > 2 else os.path.join(HERE, "ornek-elektrik.ids")
    if importlib.util.find_spec("ifcopenshell") is None or importlib.util.find_spec("ifctester") is None:
        print("IfcOpenShell / ifctester kurulu değil (pip install ifcopenshell ifctester) — doğrulama atlandı.")
        return 0
    if not os.path.exists(ifc_path):
        print("IFC dosyası yok: %s — önce: node tools/validate/ids/export_sample.mjs" % ifc_path)
        return 0
    import ifcopenshell
    import ifcopenshell.validate
    from ifctester import ids as ids_mod, reporter

    model = ifcopenshell.open(ifc_path)
    print("Şema: %s, %d örnek" % (model.schema, len(list(model))))

    logger = ifcopenshell.validate.json_logger()
    ifcopenshell.validate.validate(model, logger)
    errs = [s for s in logger.statements if s.get("level", "").lower() == "error"]
    print("ifcopenshell.validate: %d hata" % len(errs))
    for s in errs[:20]:
        print("  - %s" % (s.get("message") or s))

    spec = ids_mod.open(ids_path)
    spec.validate(model)
    reporter.Console(spec).report()

    rc = 1 if errs else 0
    mine = os.path.splitext(ifc_path)[0] + ".voltcad-ids.json"
    if os.path.exists(mine):
        with open(mine, encoding="utf-8") as f:
            vc = json.load(f)
        by_name = {s["name"]: s for s in vc.get("specs", [])}
        print("\nVoltCAD yerleşik doğrulayıcı ↔ ifctester:")
        for s in spec.specifications:
            theirs = "pass" if s.status else "fail"
            ours = by_name.get(s.name, {}).get("status")
            same = ours in (theirs, "skip")
            if not same:
                rc = 1
            print("  %-4s %-4s %s %s" % (ours, theirs, "=" if same else "≠", s.name))
    return rc


if __name__ == "__main__":
    sys.exit(main())
