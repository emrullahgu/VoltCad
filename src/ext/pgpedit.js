// Ü1.3 — ALIASEDIT (PGP): acad.pgp takma ad düzenleyicisi. Saf mantık src/cmdline/pgp.js; ayrıntı docs/features/pgp.md
//   Tablo: takma ad, komut, kaynak (varsayılan / kullanıcı), VoltCAD'de karşılığı var mı. Süzgeç, ekle, düzenle, sil.
//   İçe aktar: gerçek acad.pgp metni (dış komut satırları yok sayılır). Dışa aktar: acad.pgp. Varsayılana dön.
//   Kayıt localStorage'da (voltcad.aliases, voltcad.pgp.off); REINIT kayıttan yeniden yükler.
import { registerInit } from '../ext-api.js';
import { t, tn } from '../i18n.js';
import { pgpState, effectiveAliases, applyTable, savePgp, parsePgp, formatPgp, isDefaultAlias, defaultTarget, upName } from '../cmdline/pgp.js';
import { resolveCommand, isKnownCommand } from '../editor.js';
import { SYSVARS } from '../sysvars.js';
import { enterRuns } from '../ui/dialogs.js';

/** Hedef komut VoltCAD'de çalışır mı (komut, LISP/betik komutu ya da sistem değişkeni) */
export function targetStatus(cmd) {
  const c = upName(cmd);
  const name = resolveCommand(c);
  if (isKnownCommand(name)) return 'ok';
  if (SYSVARS.has(c)) return 'sysvar';
  if (['APPLOAD', 'SCRIPT', 'SCR', 'RSCRIPT', 'RESUME', 'VLIDE', 'LISP', 'PUBLISH', 'PDFIMPORT'].includes(c)) return 'ok';
  return 'missing';
}

function aliasDialog(H) {
  const { h, openDlg, toast } = H;
  const dlg = H.$?.('#dlg');
  const prevW = dlg?.style?.width;
  if (dlg?.style) dlg.style.width = 'min(760px, 96vw)';
  return openDlg((f, resolve, close) => {
    let table = effectiveAliases();
    let filter = '';
    const q = h('input', { type: 'search', placeholder: t('Süz (takma ad ya da komut)'), oninput: (e) => { filter = e.target.value.trim().toUpperCase(); render(); } });
    const na = h('input', { placeholder: t('Takma ad'), size: 8, spellcheck: false });
    const nc = h('input', { placeholder: t('Komut'), size: 14, spellcheck: false });
    const body = h('tbody');
    const count = h('span', { class: 'muted' });
    const status = { ok: '', sysvar: t('değişken'), missing: t('VoltCAD’de yok') };
    function render() {
      const rows = Object.entries(table).filter(([a, c]) => !filter || a.includes(filter) || c.includes(filter));
      body.replaceChildren(...rows.slice(0, 400).map(([a, c]) => {
        const user = !isDefaultAlias(a) || defaultTarget(a) !== c;
        const st = targetStatus(c);
        return h('tr', {},
          h('td', { class: 'mono' }, a),
          h('td', { class: 'mono' }, '*' + c),
          h('td', { class: 'muted' }, user ? t('kullanıcı') : t('varsayılan')),
          h('td', { class: st === 'missing' ? 'muted' : '', style: 'white-space:nowrap' }, status[st]),
          h('td', { style: 'white-space:nowrap' },
            h('button', { class: 'btn small', type: 'button', title: t('Düzenle'), onclick: () => { na.value = a; nc.value = c; nc.focus(); } }, '✎'),
            h('button', { class: 'btn small danger', type: 'button', title: t('Sil'), onclick: () => { delete table[a]; render(); } }, '×')));
      }));
      count.textContent = tn('{n} takma ad', Object.keys(table).length, { n: Object.keys(table).length }) + (rows.length > 400 ? ' · ' + t('ilk 400 gösteriliyor') : '');
    }
    const add = () => {
      const a = upName(na.value), c = upName(nc.value).replace(/^\*/, '');
      if (!a || !c) { toast?.(t('Takma ad ve komut gerekli'), true); return; }
      if (!/^-?[0-9A-Z_$ÇĞİÖŞÜ][0-9A-Z_$\-ÇĞİÖŞÜ]*$/.test(a)) { toast?.(t('Geçersiz takma ad: {a}', { a }), true); return; }
      table[a] = c;
      table = Object.fromEntries(Object.entries(table).sort(([x], [y]) => x.localeCompare(y, 'en')));
      na.value = ''; nc.value = ''; render();
    };
    enterRuns(add, na, nc);
    const importPgp = () => {
      const inp = h('input', { type: 'file', accept: '.pgp,.txt' });
      inp.onchange = async () => {
        const file = inp.files?.[0]; if (!file) return;
        const r = parsePgp(await file.text());
        const n = Object.keys(r.aliases).length;
        if (!n) { toast?.(t('Dosyada takma ad bulunamadı'), true); return; }
        table = Object.fromEntries(Object.entries({ ...table, ...r.aliases }).sort(([x], [y]) => x.localeCompare(y, 'en')));
        render();
        toast?.(tn('{n} takma ad içe aktarıldı', n, { n }) + (r.errors.length ? ' · ' + tn('{e} satır okunamadı', r.errors.length, { e: r.errors.length }) : ''));
      };
      inp.click();
    };
    const exportPgp = () => {
      const text = formatPgp(table, { header: [t('VoltCAD komut takma adları (acad.pgp biçimi)'), t('Biçim: TAKMAAD,*KOMUT')] });
      if (H.saveBlob) H.saveBlob('acad.pgp', text, 'text/plain', [{ name: 'acad.pgp', extensions: ['pgp'] }]);
    };
    const save = () => {
      const { user, off } = applyTable(table);
      savePgp();
      if (H.app) H.app.aliases = pgpState.user;
      toast?.(t('Takma adlar kaydedildi ({u} kullanıcı, {o} silinen varsayılan)', { u: Object.keys(user).length, o: off.length }));
      resolve(true); close();
    };
    const reset = async () => {
      const ok = await (H.confirm?.(t('Varsayılana dön'), t('Kullanıcı takma adları silinecek, AutoCAD varsayılan tablosu geri gelecek.'), t('Varsayılana dön')) ?? true);
      if (!ok) return;
      // yalnız diyalogdaki tablo: canlı takma adlar Kaydet'e kadar değişmez (İptal geri alır)
      table = effectiveAliases({ user: {}, off: new Set() }); render();
    };
    f.append(
      h('h2', {}, t('Komut takma adları (acad.pgp)')),
      h('p', { class: 'muted' }, t('AutoCAD varsayılan takma adları yüklüdür. Kullanıcı takma adı aynı adlı varsayılanı ve VoltCAD kısaltmasını örter. ".KOMUT" her zaman yerleşik komutu çalıştırır.')),
      h('div', { class: 'row' }, q, count),
      h('div', { style: 'max-height:50vh;overflow:auto' }, h('table', { class: 'grid' }, h('thead', {}, h('tr', {}, h('th', {}, t('Takma ad')), h('th', {}, t('Komut')), h('th', {}, t('Kaynak')), h('th', {}, t('Durum')), h('th', {}))), body)),
      h('div', { class: 'row' }, na, nc, h('button', { class: 'btn small', type: 'button', onclick: add }, t('Ekle / güncelle'))),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: importPgp }, t('İçe aktar…')),
        h('button', { class: 'btn', type: 'button', onclick: exportPgp }, t('Dışa aktar…')),
        h('button', { class: 'btn', type: 'button', onclick: reset }, t('Varsayılana dön')),
        h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('İptal')),
        h('button', { class: 'btn primary', type: 'button', onclick: save }, t('Kaydet'))));
    render();
  }).finally(() => { if (dlg?.style) dlg.style.width = prevW; });
}

// main.js gövdesinden sonra (setHost) bağlanır: ALIASEDIT / PGP → app.aliasDialog
registerInit((H) => { if (H?.app && H.openDlg && H.h) H.app.aliasDialog = () => aliasDialog(H); });
