// ÖRNEK eklenti (kurgusal): nesneleri türe göre sayar. Korumalı Worker içinde çalışır; yalnız `voltcad` API'si kullanılabilir.
// Kurulum: bu klasörü zip'leyip (manifest.json + main.js) PLUGINLOAD ile seçin ya da masaüstünde userData/plugins altına kopyalayın.
async function say() {
  const list = await voltcad.query({ limit: 100000 });
  const n = new Map();
  for (const e of list) n.set(e.type, (n.get(e.type) || 0) + 1);
  const rows = [...n].sort((a, b) => b[1] - a[1]).map(([t, c]) => [t, String(c)]);
  await voltcad.ui.panel({
    id: 'sayac', title: 'Nesne sayacı',
    items: [
      { type: 'text', text: `Toplam ${list.length} nesne` },
      { type: 'table', columns: ['Tür', 'Adet'], rows },
      { type: 'button', id: 'yenile', label: 'Yenile' },
    ],
  }, (ev) => { if (ev.id === 'yenile') return say(); });
  return list.length;
}

await voltcad.registerCommand('ORNEKSAYAC', async () => { const t = await say(); await voltcad.ui.toast(`${t} nesne sayıldı`); });
voltcad.onChange(() => { say().catch(() => {}); });
await say();
