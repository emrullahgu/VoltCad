// İngilizce arayüzde menülerde ve araç paletlerinde Türkçe kısaltmalı komut adı (3B, RAPOR…) kalmaz; ad aynı komutu çalıştırır.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const EXT_DIR = new URL('../src/ext/', import.meta.url);
for (const f of fs.readdirSync(EXT_DIR).filter((x) => x.endsWith('.js') && x !== '_ornek.js')) await import(new URL(f, EXT_DIR));
const { resolveCommand, isKnownCommand } = await import('../src/editor.js');
const { INTL_NAMES, shownCommand } = await import('../src/cmdnames.js');
const { menuModel, menuItemsOf, searchMenu } = await import('../src/ext/menus.js');
const { itemTitle } = await import('../src/ext/palettes.js');
const P = await import('../src/palettes.js');
const i18n = await import('../src/i18n.js');
const core = JSON.parse(fs.readFileSync(new URL('../src/locales/en/core.json', import.meta.url), 'utf8'));

const lang = (c) => i18n.setLang(c, { persist: false });
after(() => lang('tr'));
const flat = (items, out = []) => { for (const it of items) if (it.items) flat(it.items, out); else if (it !== '-') out.push(it); return out; };
const TR = /3B|2B|RAPOR/;

test('gösterilen İngilizce ad, Türkçe adla aynı komuttur', () => {
  for (const [tr, en] of Object.entries(INTL_NAMES)) { assert.ok(isKnownCommand(resolveCommand(en)), en); assert.equal(resolveCommand(en), resolveCommand(tr), `${tr} → ${en}`); }
});

test('İngilizce arayüz: menü, ipucu, arama ve palette Türkçe kısaltma yok; Türkçe arayüzde adlar aynen', () => {
  const all = () => menuModel().menus().flatMap((m) => flat(menuItemsOf(m.spec)));
  assert.ok(all().some((x) => /RAPOR/.test(x.kbd)) && shownCommand('RAPOR') === 'RAPOR');
  const pal = () => P.defaultPalettes().flatMap((p) => p.items).filter((i) => i.kind === 'macro');
  assert.match(itemTitle(pal().find((i) => i.id === 'd_rapor')), /\nRAPOR/);
  lang('en');
  assert.deepEqual(all().filter((x) => TR.test(x.kbd)).map((x) => x.kbd), []);
  const m = menuModel(); m.each((c) => assert.doesNotMatch(m.tip(c).cmd, TR));
  const it = pal().find((i) => i.id === 'd_rapor');
  assert.equal(it.macro, 'RAPOR', 'saklanan makro değişmez');
  for (const i of pal()) assert.doesNotMatch(itemTitle(i), TR, i.id);
  assert.doesNotMatch(searchMenu('RAPOR').map((x) => x.cmd).join(' '), /\bRAPOR\b/);
  assert.doesNotMatch(core['3B görünüm — döndür, hazır görünümler (3B)'], /3B/);
});
