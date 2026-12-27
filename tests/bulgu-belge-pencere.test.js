// F1 "Bu komutu yardımda ara" penceresi. Belge: docs/features/yardim.md
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { registerHooks } from 'node:module';
import { installDom, El } from './_minidom.js';

registerHooks({ load: (url, ctx, next) => (/help-index\.json$/.test(url) ? { format: 'module', shortCircuit: true, source: `export default ${fs.readFileSync(fileURLToPath(url), 'utf8')}` } : next(url, ctx)) }); // Vite JSON içe aktarması

test('F1 penceresi: menüdeki ad belgede yoksa komutun belgede geçen adı aranır', async () => {
  installDom();
  const { setHost } = await import('../src/ext-api.js');
  const { openHelpSearch } = await import('../src/ext/agent-help.js');
  const h = (tag, a = {}, ...kids) => { const e = new El(tag); for (const [k, v] of Object.entries(a || {})) if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else e.setAttribute(k, v); e.append(...kids.flat().filter((x) => x != null && x !== false)); return e; };
  let form;
  setHost({ h, app: {}, editor: {}, openDlg: (fn) => { form = new El('form'); fn(form, () => {}, () => {}); } });
  openHelpSearch(['OLMAYANAD', 'BOYUTLANDIR']);
  for (let i = 0; i < 300 && !/Boyutlandırma motoru/.test(form.textContent); i++) await new Promise((r) => setTimeout(r, 10));
  assert.equal(form.querySelector('input').value, 'BOYUTLANDIR');
  assert.match(form.textContent, /Boyutlandırma motoru/); // docs/features/dimension.md
  assert.doesNotMatch(form.textContent, /docs\/|\.md/); // dosya yolu kullanıcıya gösterilmez
});
