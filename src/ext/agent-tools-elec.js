// Ajan elektrik araçlarının kaydı (saf mantık: src/agent/tools/elec-*.js; belge: docs/features/agent-tools-elec.md)
//   AJANELEKTRIK, AJANELEKTRİK, AGENTELEC   ajan elektrik araçlarının listesi, kaynak maddeler ve "ön tasarım" uyarısı
// Araçlar uygulama geneli ajan araç kaydına (registerAgentTool) yüklenirken kaydedilir; ajan döngüsünü agent-ui çalıştırır.
// Ağ erişimi yoktur; araçlar yerel hesap modüllerini (panel, ampacity, calc, autocircuit, light, sc60909) çağırır.
// Öneri araçları (elec_circuit_propose, elec_light_propose) çizimi değiştirmez: öneri yalnız kullanıcı onayıyla uygulanır.
import { registerAgentTool, registerCommand, registerAction, registerMenuItem, getHost } from '../ext-api.js';
import { createElecSizeTool, DISCLAIMER, SRC } from '../agent/tools/elec-size.js';
import { createElecPanelTool } from '../agent/tools/elec-panel.js';
import { createElecCircuitTools } from '../agent/tools/elec-autocircuit.js';
import { createElecLightTools } from '../agent/tools/elec-light.js';
import { createElecAuditTool } from '../agent/tools/elec-audit.js';
import { createElecScTool } from '../agent/tools/elec-sc.js';
import { typesFromLibrary } from '../light/phfile.js';
import { t } from '../i18n.js';

const H = () => getHost();

// ---------------- bağımlılıklar (yalnız okur) ----------------
const getDoc = () => H()?.doc ?? null;
const getProject = () => { try { return H()?.project?.() ?? null; } catch { return null; } };
/** Yüklü fotometri tipleri (FOTOMETRİ kütüphanesi). extData kullanılmaz: o, eksik anahtarı projeye yazar. */
const getTypes = () => {
  try { const ph = getProject()?.ext?.photometry; return ph?.types?.length ? typesFromLibrary(ph).types : []; } catch { return []; }
};
/** Editör seçimi → UID listesi (ajan görünümü seçim vermezse yedek) */
const getSelection = () => {
  try {
    const sel = H()?.editor?.sel, doc = getDoc();
    if (!sel || !doc) return [];
    return [...sel].map((id) => doc.items.get(id)?.e?.uid).filter((u) => typeof u === 'string');
  } catch { return []; }
};

// ---------------- kayıt ----------------
export const TOOLS = [
  createElecSizeTool(),
  createElecPanelTool({ getProject, getDoc: () => H()?.modelDoc ?? getDoc() }),
  ...createElecCircuitTools({ getDoc, getProject, getSelection }),
  ...createElecLightTools({ getDoc, getTypes }),
  createElecAuditTool({ getDoc, getProject }),
  createElecScTool({ getProject }),
];
const offs = [];
for (const def of TOOLS) {
  try { offs.push(registerAgentTool(def)); } catch (err) { console.warn('Ajan elektrik aracı kaydedilemedi', def.name, err); }
}

// ---------------- AJANELEKTRIK diyaloğu ----------------
function toolsDialog() {
  const host = H();
  if (!host?.openDlg) return null;
  return host.openDlg((f, resolve, close) => {
    const { h } = host;
    const cell = 'border-bottom:1px solid var(--line);padding:2px 6px 2px 0;vertical-align:top';
    f.append(
      h('h2', {}, t('Ajan elektrik araçları')),
      h('p', {}, t('Yapay zekâ ajanının elektrik tasarım araçları: kablo kesiti, pano çizelgesi, otomatik devre, aydınlatma yerleşimi, tesisat denetimi ve kısa devre. Sayılar VoltCAD\'in hesap modüllerinden gelir; ajan kendisi hesaplamaz. Her sonuçta varsayımlar, uyarılar, kaynak maddeler ve hesap motoru listelenir.')),
      h('p', { class: 'muted' }, t(DISCLAIMER)),
      h('table', { style: 'border-collapse:collapse;font-size:12px;width:100%' },
        h('thead', {}, h('tr', {}, ...[t('Araç'), t('Ad'), t('Tür')].map((c) => h('th', { style: 'text-align:left;' + cell }, c)))),
        h('tbody', {}, ...TOOLS.map((d) => h('tr', {},
          h('td', { style: cell }, d.title), h('td', { style: cell }, h('code', {}, d.name)),
          h('td', { style: cell }, d.kind === 'propose' ? t('Öneri') : t('Okuma')))))),
      h('div', { class: 'section-title' }, t('Kaynak maddeler')),
      h('ul', { style: 'font-size:12px;margin:0;padding-left:18px' }, ...Object.values(SRC).map((s) => h('li', {}, t(s)))),
      h('p', { class: 'muted' }, t('Öneri araçları çizimi değiştirmez: değişiklik önizlenir ve yalnız "Uygula" derseniz tek geri alma adımıyla uygulanır. Pano cetveli ajan tarafından değiştirilmez.')),
      h('div', { class: 'actions' }, h('button', { class: 'btn primary', type: 'button', autofocus: true, onclick: () => { resolve(null); close(); } }, t('Kapat'))),
    );
  });
}

registerCommand(['AJANELEKTRIK', 'AJANELEKTRİK', 'AGENTELEC'], 'agentelec');
registerAction('agentelec', () => { toolsDialog(); });
registerMenuItem({ label: t('Ajan elektrik araçları…'), kbd: 'AJANELEKTRIK', run: () => toolsDialog() });

/** Testler ve eklenti kaldırma için: bu birimin araç kayıtlarını siler */
export function unregisterElecTools() { while (offs.length) { try { offs.pop()(); } catch { /* yok say */ } } }
