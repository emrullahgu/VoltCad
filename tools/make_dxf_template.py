"""DXF 2004 (AC1018) iskelet şablonu üretir -> src/dxf-template.js
Kullanım: python3 tools/make_dxf_template.py   (ezdxf gerekir; çıktı depoya eklenir, çalışma zamanında Python gerekmez)"""
import io, json, ezdxf
doc = ezdxf.new('R2004', setup=False)
doc.header['$DWGCODEPAGE'] = 'ANSI_1254'
doc.header['$INSUNITS'] = 4
doc.header['$MEASUREMENT'] = 1
s = io.StringIO()
doc.write(s)
txt = s.getvalue()
with open('src/dxf-template.js', 'w', encoding='utf-8') as f:
    f.write('// Otomatik üretildi: tools/make_dxf_template.py (ezdxf %s) — elle düzenlemeyin\n' % ezdxf.__version__)
    f.write('export const DXF2004_TEMPLATE = ' + json.dumps(txt) + ';\n')
print(len(txt), 'bayt')
