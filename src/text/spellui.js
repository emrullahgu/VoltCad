// SPDX-License-Identifier: GPL-3.0-or-later
import { t } from '../i18n.js';
import { spellIssues, spellSkipped, applySpelling } from './spell.js';

/** SPELL: önerileri tek tek incele. İptal, henüz onaylanmamış değişikliklerin tümünü bırakır. */
export async function spellDialog(H, ed) {
  const { doc } = ed, { h } = H;
  const ids = ed.sel.size ? [...ed.sel] : null;
  const issues = spellIssues(doc, ids);
  const skip = spellSkipped(doc, ids), note = skip ? ' ' + t('{n} yazı denetlenmedi (kilitli katman ya da alan).', { n: skip }) : '';
  if (!issues.length) {
    ed.app.message(t('Bilinen yazım hatası bulunamadı.') + note);
    return;
  }
  const changes = await H.openDlg((f, resolve, close) => {
    const accepted = [], ignored = new Set();
    let index = 0;
    const finish = (result) => { resolve(result); close(); };
    const button = (label, onclick, primary = false) => h('button', { type: 'button', class: primary ? 'btn primary' : 'btn', onclick }, label);
    const info = h('p', { class: 'muted' });
    const context = h('p', { style: 'overflow-wrap:anywhere' });
    const input = h('input', { 'aria-label': t('Öneri') });
    const next = () => {
      while (index < issues.length && ignored.has(issues[index].text)) index++;
      const issue = issues[index];
      if (!issue) { finish(accepted); return; }
      info.textContent = t('{i} / {n} · {word}', { i: index + 1, n: issues.length, word: issue.text });
      context.textContent = issue.context;
      input.value = issue.suggestion;
      input.focus(); input.select();
    };
    const step = (replace, all) => {
      const current = issues[index++];
      const replacement = input.value.trim();
      if (replace && replacement && replacement !== current.text) {
        accepted.push({ ...current, replacement });
        if (all) for (const issue of issues.slice(index)) if (issue.text === current.text) accepted.push({ ...issue, replacement });
      }
      if (all) ignored.add(current.text);
      next();
    };
    f.append(h('h2', {}, t('Yazım denetimi')), info, context, h('label', {}, t('Öneri'), input),
      h('div', { class: 'actions', style: 'flex-wrap:wrap' },
        button(t('İptal'), () => finish(null)), button(t('Yok say'), () => step(false, false)),
        button(t('Tümünü yok say'), () => step(false, true)), button(t('Tümünü değiştir'), () => step(true, true)),
        button(t('Değiştir'), () => step(true, false), true)));
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') { event.preventDefault(); event.stopPropagation(); step(true, false); }
    });
    next();
  });
  if (!changes || ed.doc !== doc) return;
  const n = applySpelling(doc, changes, t('Yazım denetimi'));
  ed.app.message(t('{n} sözcük düzeltildi', { n }) + (note && '.' + note));
}
