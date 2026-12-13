// Kural paketi "net": bağlantı grafiği (src/netgraph.js, NETDENETIM) bulgularını ortak bulgu şemasına taşır — saf mantık.
// Grafik bulgusu {kind, severity, text, keys, refs} → bulgu {code: 'NET.<KIND>', refs: {uids, panel, circuit, ents}}.
import { splitCircuitKey } from '../netgraph.js';

/** Bulgu türü → düzeltme önerisi */
const FIX = {
  missingParent: 'Pano düzenleyicisinde üst panoyu düzeltin ya da eksik panoyu ekleyin',
  loop: 'Besleme döngüsünü kırın (üst pano alanları)',
  duplicatePanel: 'Pano adlarını benzersiz yapın',
  duplicateCircuit: 'Cetveldeki devre numaralarını benzersiz yapın',
  driverConflict: 'Farklı devrelerin güzergâhlarını ayırın ya da sembol özniteliklerini düzeltin',
  panelShort: 'İki pano barasını birleştiren güzergâhı ayırın',
  panelMismatch: 'Güzergâhın başladığı pano ile devrenin panosunu eşleştirin',
  untaggedRoute: 'Güzergâha PANO/DEVRE etiketi yazın ya da öznitelikli sembole bağlayın',
  floatingRoute: 'Bağlantısız güzergâh parçalarını silin ya da bir devreye bağlayın',
  orphan: 'Sembollere PANO ve DEVRE özniteliklerini yazın (DEVREATA)',
  noCircuit: 'Sembollere DEVRE özniteliğini yazın (DEVREATA)',
  inferred: 'Sembollere PANO / DEVRE özniteliklerini açıkça yazın',
  missingPanel: 'Projeye panoyu ekleyin ya da sembollerin PANO özniteliğini düzeltin',
  orphanRoute: 'Devreyi cetvele ekleyin ya da güzergâhı silin',
  unknownPanelSymbol: 'Pano sembolünün PANO özniteliğini projedeki bir pano adıyla eşleştirin',
  notInPanel: 'Devreyi pano cetveline ekleyin (OTODEVRE ya da pano düzenleyicisi)',
  panelOnly: 'Çizime yük sembolü ekleyin ya da cetvel satırını doğrulayın',
  emptyCircuit: 'Devreyi silin ya da yük ekleyin',
  unsupplied: 'Yükleri bir devreye bağlayın; panoların kaynağa bağlı olduğunu doğrulayın',
};
const MAX_ENTS = 5000;

/** Tek grafik bulgusu → ham bulgu */
export function netIssueToFinding(G, i) {
  const ents = [...(i.refs || [])];
  const uids = new Set();
  const pk = new Set(), ck = new Set();
  let panel = null, circuit = null;
  for (const k of i.keys || []) {
    const n = G.nodes.get(k);
    if (n?.uid) uids.add(n.uid);
    if (n?.refs && ents.length < MAX_ENTS) ents.push(...n.refs);
    if (k.startsWith('P:')) pk.add(k.slice(2));
    else if (k.startsWith('C:')) ck.add(k.slice(2));
  }
  if (ck.size === 1) { const sp = splitCircuitKey([...ck][0], G.topo?.names); if (sp) { panel = sp.pano; circuit = sp.devre; } }
  else if (pk.size === 1) panel = [...pk][0];
  for (const r of ents) if (r?.uid) uids.add(r.uid);
  return {
    code: `NET.${String(i.kind).toUpperCase()}`, severity: i.severity, message: i.text, fix: FIX[i.kind] || null,
    refs: { uids: [...uids], panel, circuit, ents: ents.slice(0, MAX_ENTS) }, key: (i.keys || []).join(','), data: { kind: i.kind },
  };
}

export default {
  id: 'net', name: 'Bağlantı grafiği', version: '1', source: 'net',
  desc: 'NETDENETIM bulguları: besleme döngüsü, enerjisiz yük, sürücü çakışması, sahipsiz sembol, eksik pano/devre',
  rules: [{
    code: 'NET', scope: 'project', severity: 'warning', clause: '',
    title: 'Bağlantı grafiği bulguları (sürücü / bağlantı denetimi)',
    codes: Object.keys(FIX).map((k) => `NET.${k.toUpperCase()}`),
    check: (t, ctx) => {
      const G = ctx.net();
      if (!G) return ctx.netError ? { code: 'NET.BUILD', severity: 'error', message: `Bağlantı grafiği kurulamadı: ${ctx.netError.message}` } : null;
      return G.issues.map((i) => netIssueToFinding(G, i));
    },
  }],
};
