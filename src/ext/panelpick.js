// "Karşılaştır" sekmesinin Panolar bölümü: başka .vcad kopyasından / sürümden pano alma.
// Mantık: src/panelmerge.js · karşılaştırma: src/ext/compare.js · belge: docs/features/compare.md
// Ayrı eklentidir: salt okunur görüntüleyicinin paketine girmez (src/viewer/manifest.js).
import { t, tn } from '../i18n.js';
import { registry, getHost as H, isExtStart } from '../ext-api.js';
import { fmtValue, KIND_COLOR } from '../compare.js';
import { fieldLabel } from '../panelfields.js';
import { panelChoices, looseDiffs, takePanels, commitTakenPanels } from '../panelmerge.js';
import { _compareState as S, _runCompare as runCompare, _msg as msg } from './compare.js';

const model = () => H()?.modelDoc || H()?.doc;
/** Ayar bölümünün görünen adı (bilinmeyen bölüm kendi anahtarıyla) */
const SECTION = { net: t('Ağ modeli'), busbar: t('Bara'), thermal: t('Isıl hesap'), cabinet: t('Pano yerleşimi'), vwire: t('Sanal kablolama'), loadflow: t('Yük akışı'), arcflash: t('Ark parlaması'), tcc: t('Seçicilik'), losses: t('Kayıplar'), faultsim: t('Arıza simülasyonu'), dimension: t('Boyutlandırma'), motorstart: t('Motor kalkışı'), harmflow: t('Harmonik'), demand: t('Talep') };
/** Ağ verisi alanlarının ve şalter durumlarının görünen adı (saklanan anahtar İngilizcedir) */
const PART = { couplings: t('Kuplajlar'), sources: t('Kaynaklar'), modes: t('İşletme modları'), normal: t('Normal durum'), bus: t('Bara') }, STATE = { open: t('açık'), closed: t('kapalı') };
const part = (x) => (Object.hasOwn(PART, x) ? PART[x] : x);
const choices = () => { const P = H()?.project?.(); return P?.list && S.otherPanels ? panelChoices(P, model()?.net, S.otherPanels, S.otherNet, { skip: isExtStart }) : []; };
/** İşaretli panoları karşı kopyadaki hâline getirir (tek geri alma adımı) */
export async function takeMarked() {
  const h0 = H(), m = model(), P = h0?.project?.();
  if (!m || !P?.list || !S.otherPanels) { msg(t('Önce karşılaştırma yapın (KARSILASTIR)'), true); return false; }
  if (h0.app?.inLayout) { msg(t('Model sekmesine geçin'), true); return false; }
  const list = choices().filter((d) => S.take.has(d.name) && !d.blocked), names = list.map((d) => d.name), of = (k) => list.filter((d) => d.kind === k).map((d) => d.name).join(', ') || '—';
  if (!names.length) { msg(t('Alınacak panoyu listede işaretleyin'), true); return false; }
  const other = S.otherPanels, otherNet = S.otherNet;
  const trial = structuredClone({ list: P.list, ext: P.ext }), net0 = JSON.stringify(m.net ?? null), was = JSON.stringify([trial.list, trial.ext || {}]);
  const { notes, net } = takePanels(trial, structuredClone(m.net ?? null), other, otherNet, names, { doc: m }); // deneme: eksik başvurular önceden söylenir
  // kuplaj gibi iki panoyu ilgilendiren farkın yalnız bir ucu işaretlendi: değişen bir şey yok, boş geri alma adımı yazılmaz
  if (JSON.stringify([trial.list, trial.ext || {}]) === was && JSON.stringify(net) === net0) { msg([t('Hiçbir şey alınmadı, proje değişmedi.'), ...notes].join(' '), true); return false; }
  const ok = await h0.confirm(t('Panoları al'), t('Eklenecek: {added}. Değişecek: {modified}. Silinecek: {deleted}. Değişen panonun bütün devreleri ve ayarları karşıdaki hâline döner. Tek geri alma adımıdır (U).', { added: of('added'), modified: of('modified'), deleted: of('deleted') }) + (notes.length ? ` ${t('Uyarı')}: ${notes.join('. ')}.` : ''), t('Panoları al'));
  if (!ok || S.otherPanels !== other || model() !== m) return false;
  const save = () => { if (h0.setProject) h0.setProject(h0.project()); else h0.saveProject?.(); };
  const r = commitTakenPanels({ project: () => h0.project(), doc: m, active: h0.doc || m, other, otherNet, names, save });
  if (r.vetoed) return false; // inceleme (salt okunur) modu: kendi iletisini verir
  S.take.clear(); S.takeNotes = r.notes;
  runCompare();
  msg(tn('{n} pano alındı — geri almak için U', names.length) + (r.notes.length ? ` · ${r.notes.join(' · ')}` : ''), r.notes.length > 0);
  return true;
}
/** "Panolar" bölümü: işaret kutulu pano farkları (bu projedeki → karşıdaki) */
registry.panelPicker = function panelPicker(h, btn) {
  const EFFECT = { added: t('yalnız karşıda: işaretlenirse eklenir'), deleted: t('yalnız bu projede: işaretlenirse silinir'), modified: t('farklı: işaretlenirse karşıdaki hâline döner') };
  const COLOR = { added: KIND_COLOR.added, deleted: KIND_COLOR.deleted, modified: KIND_COLOR.modified };
  const L = choices(), line = (s) => h('div', { class: 'muted', style: 'overflow-wrap:anywhere' }, s), v = (x) => (x === undefined ? '—' : fmtValue(x));
  const src = (P) => JSON.stringify(P?.source ?? null), P = H().project(), loose = looseDiffs(P, model()?.net, S.otherPanels, S.otherNet);
  const cut = (rows, max) => [...rows.slice(0, max), ...(rows.length > max ? [line(tn('… {n} fark daha', rows.length - max))] : [])];
  const row = (d) => h('div', { style: `border-left:4px solid ${COLOR[d.kind]};padding-left:4px;margin:2px 0` },
    h('label', { class: 'chk' }, h('input', { type: 'checkbox', 'data-pano': d.name, checked: S.take.has(d.name) && !d.blocked, disabled: !!d.blocked, onchange: (e) => { if (e.target.checked) S.take.add(d.name); else S.take.delete(d.name); } }), h('b', {}, d.name), ` — ${d.blocked ? t('aynı adlı birden çok pano var: önce yeniden adlandırın') : EFFECT[d.kind]}`),
    ...cut([
      ...d.rows.added.map((r) => line(`+ ${r.no} ${r.desc ?? ''}`)), ...d.rows.deleted.map((r) => line(`− ${r.no} ${r.desc ?? ''}`)),
      ...d.rows.changed.map((c) => line(`~ ${c.no} ${fieldLabel(c.field)}: ${v(c.from)} → ${v(c.to)}`)), ...d.props.map((f) => line(`~ ${fieldLabel(f.key)}: ${v(f.from)} → ${v(f.to)}`)),
      ...d.settings.map((f) => line(`~ ${[SECTION[f.path[0]] || f.path[0], ...f.path.slice(1).filter((x) => x !== 'panels' && x !== d.name).map(part)].join(' / ')}: ${STATE[f.from] ?? v(f.from)} → ${STATE[f.to] ?? v(f.to)}`)),
    ], 150));
  return [h('h4', { style: 'margin:8px 0 2px' }, t('Panolar ({n})', { n: L.length })),
    h('div', { class: 'muted' }, t('Değerler: bu projedeki → karşıdaki. İşaretlenen pano devreleri, ayarları ve ağ verisiyle alınır; işaretlenmeyene dokunulmaz. Hak ediş geçmişi ve proje geneli ayarlar alınmaz.')),
    src(P) !== src(S.otherPanels) ? h('div', { style: 'color:var(--warn)' }, t('Kaynak (şebeke / trafo) verisi iki kopyada farklı ve alınmaz: kısa devre ve gerilim düşümü sonuçları öteki kopyadakinden farklı çıkabilir.')) : '',
    loose.length ? h('div', { style: 'color:var(--warn)' }, t('Kimliği olmayan kayıtlar iki kopyada farklı ve alınmaz, elle denetleyin: {list}', { list: loose.join(', ') })) : '',
    ...S.takeNotes.map((n) => h('div', { style: 'color:var(--warn)' }, n)),
    ...(L.length ? [...L.map(row), btn(t('İşaretli panoları al'), t('İşaretli panoları karşı kopyadaki hâline getir (tek geri alma adımı)'), () => takeMarked().catch((err) => { console.error(err); msg(t('Alınamadı: {err}', { err: err.message }), true); }))] : [line(t('Pano farkı yok'))])];
};
