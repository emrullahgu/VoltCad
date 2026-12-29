// Kural paketi "net": bağlantı grafiği (src/netgraph.js, NETDENETIM) bulgularını ortak bulgu şemasına taşır — saf mantık.
// Grafik bulgusu {kind, severity, text, keys, refs} → bulgu {code: 'NET.<KIND>', refs: {uids, panel, circuit, ents}}.
import { labelDrift, labelText, labelTitle, labelFix } from '../routelabel.js';
import { splitCircuitKey } from '../netgraph.js';
import { t } from '../i18n.js';
import * as i18n from '../i18n.js';

/** Bulgu türü → düzeltme önerisi */
const FIX = {
  missingParent: t('Pano düzenleyicisinde üst panoyu düzeltin ya da eksik panoyu ekleyin'),
  loop: t('Besleme döngüsünü kırın (üst pano alanları)'),
  duplicatePanel: t('Pano adlarını benzersiz yapın'),
  duplicateCircuit: t('Cetveldeki devre numaralarını benzersiz yapın'),
  noCircuitNo: t('Pano cetvelinde her devreye panoda tekil bir numara verin'),
  driverConflict: t('Farklı devrelerin güzergâhlarını ayırın ya da sembol özniteliklerini düzeltin'),
  panelShort: t('İki pano barasını birleştiren güzergâhı ayırın'),
  panelMismatch: t('Güzergâhın başladığı pano ile devrenin panosunu eşleştirin'),
  untaggedRoute: t('Güzergâha PANO/DEVRE etiketi yazın ya da öznitelikli sembole bağlayın'),
  floatingRoute: t('Bağlantısız güzergâh parçalarını silin ya da bir devreye bağlayın'),
  orphan: t('Sembollere PANO ve DEVRE özniteliklerini yazın (DEVREATA)'),
  noCircuit: t('Sembollere DEVRE özniteliğini yazın (DEVREATA)'),
  inferred: t('Sembollere PANO / DEVRE özniteliklerini açıkça yazın'),
  missingPanel: t('Projeye panoyu ekleyin ya da sembollerin PANO özniteliğini düzeltin'),
  orphanRoute: t('Devreyi cetvele ekleyin ya da güzergâhı silin'),
  unknownPanelSymbol: t('Pano sembolünün PANO özniteliğini projedeki bir pano adıyla eşleştirin'),
  notInPanel: t('Devreyi pano cetveline ekleyin (AUTODEVRE ya da pano düzenleyicisi)'),
  panelOnly: t('Çizime yük sembolü ekleyin ya da cetvel satırını doğrulayın'),
  powerMismatch: t('Cetveldeki P ile sembollerin GUC değerlerini eşitleyin (PANO: "Çizimden güncelle" ya da sembollerde GUC)'),
  emptyCircuit: t('Devreyi silin ya da yük ekleyin'),
  unsupplied: t('Yükleri bir devreye bağlayın; panoların kaynağa bağlı olduğunu doğrulayın'),
};
const MAX_ENTS = 5000;

/** Tek grafik bulgusu → ham bulgu */
export function netIssueToFinding(G, i) {
  const ents = [...(i.refs || [])];
  const uids = new Set(), puids = new Set();
  const pk = new Set(), ck = new Set();
  let panel = null, circuit = null;
  for (const k of i.keys || []) {
    const n = G.nodes.get(k);
    if (n?.uid) (n.kind === 'panel' ? puids : uids).add(n.uid); // panonun iç kimliği bulguyu değiştirmez (src/rules.js puids)
    if (n?.refs && ents.length < MAX_ENTS) ents.push(...n.refs);
    if (k.startsWith('P:')) pk.add(k.slice(2));
    else if (k.startsWith('C:')) ck.add(k.slice(2));
  }
  if (ck.size === 1) { const sp = splitCircuitKey([...ck][0], G.topo?.names); if (sp) { panel = sp.pano; circuit = sp.devre; } }
  else if (pk.size === 1) panel = [...pk][0];
  for (const r of ents) if (r?.uid) uids.add(r.uid);
  return {
    code: `NET.${String(i.kind).toUpperCase()}`, severity: i.severity, message: i.text, fix: FIX[i.kind] || null,
    refs: { uids: [...uids], ...(puids.size ? { puids: [...puids] } : {}), panel, circuit, ents: ents.slice(0, MAX_ENTS) }, key: (i.keys || []).join(','), data: { kind: i.kind },
  };
}

export default {
  id: 'net', name: t('Bağlantı grafiği'), version: '1', source: 'net',
  desc: t('NETDENETIM bulguları: besleme döngüsü, enerjisiz yük, devre çakışması, sahipsiz sembol, eksik pano/devre'),
  rules: [{
    code: 'NET', scope: 'project', severity: 'warning', clause: '',
    title: t('Bağlantı grafiği bulguları (devre / bağlantı denetimi)'),
    codes: Object.keys(FIX).map((k) => `NET.${k.toUpperCase()}`),
    check: (t, ctx) => {
      const G = ctx.net();
      if (!G) return ctx.netError ? { code: 'NET.BUILD', severity: 'error', message: i18n.t('Bağlantı grafiği kurulamadı: {message}', { message: ctx.netError.message }) } : null;
      return G.issues.map((i) => netIssueToFinding(G, i));
    },
  }, {
    code: 'NET.LABEL', scope: 'project', severity: 'warning', title: labelTitle(), fix: labelFix(),
    check: (_, ctx) => (ctx.doc?.order ? labelDrift(ctx.doc, ctx.list()).map((d) => {
      const e = d.id == null ? null : ctx.doc.items.get(d.id)?.e;
      return { message: labelText(d), key: `${d.key}|${d.block ?? ''}`, refs: { uids: e?.uid ? [e.uid] : [], panel: d.pano, circuit: d.no, ents: e ? [{ sheet: 'Model', id: d.id, uid: e.uid ?? null }] : [] } };
    }) : null),
  }],
};
