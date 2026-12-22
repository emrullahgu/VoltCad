// Yasal metinler için küçük, güvenli Markdown → HTML dönüştürücü (saf, DOM yok; node --test ile sınanır).
// Ayrıntı: docs/features/legal.md · Kaynak metinler: docs/legal/<dil>/*.md · Üretici: tools/build-legal.mjs
//
// Desteklenen sözdizimi (yalnız yasal metinlerin ihtiyacı kadar):
//   # / ## / ### başlık (sonunda isteğe bağlı {#kimlik}), paragraf, - / * madde, 1. sıralı madde, > alıntı,
//   | tablo | (ikinci satır ayraç), --- yatay çizgi, **kalın**, *eğik*, `kod`, [metin](adres), \* gibi kaçışlar.
// Güvenlik: bütün metin HTML'e kaçışlanır; ham HTML geçmez. Bağlantı yalnız https:, mailto: ve legal:<kimlik> olabilir;
// başka şema düz metin kalır. Uygulama içi kipte (linkMode 'app') dış bağlantı GEZİNMEZ: metin + adres olarak gösterilir
// (Electron pencere kilidi, plan §6 Y-1). Statik kipte (web görüntüleyici sayfaları) legal:<kimlik> → <kimlik>.html.

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export function escapeHtml(s) { return String(s ?? '').replace(/[&<>"']/g, (c) => ESC[c]); }

/** Kaçışlanabilir Markdown karakterleri (sipariş değerleri gibi dış girdiyi metne gömmeden önce kullanılır) */
const MD_SPECIAL = /[\\*_`[\]|#>{}]/g;
export function escapeMd(s) { return String(s ?? '').replace(/\r?\n/g, ' ').replace(MD_SPECIAL, (c) => '\\' + c); }

const ID_RE = /\s*\{#([a-z0-9][a-z0-9-]*)\}\s*$/;
/** Başlık metninden {#kimlik} ekini ayırır */
export function splitHeadingId(text) {
  const m = ID_RE.exec(text);
  return m ? { text: text.slice(0, m.index), id: m[1] } : { text, id: null };
}

const SAFE_ID = /^[a-z0-9][a-z0-9-]*$/;
function linkHtml(label, href, mode) {
  const h = String(href || '').trim();
  if (/^legal:/.test(h)) {
    const id = h.slice(6).split('#')[0];
    if (!SAFE_ID.test(id)) return label;
    return mode === 'static' ? `<a href="${escapeHtml(id)}.html">${label}</a>` : `<a href="#" data-legal="${escapeHtml(id)}">${label}</a>`;
  }
  if (/^(https:\/\/|mailto:)/i.test(h) && !/[\s"<>]/.test(h)) {
    if (mode === 'static') return `<a href="${escapeHtml(h)}" rel="noopener noreferrer">${label}</a>`;
    const shown = h.replace(/^mailto:/i, '');
    return label === escapeHtml(shown) ? `<span class="legal-ext">${label}</span>` : `${label} <span class="legal-ext">(${escapeHtml(shown)})</span>`;
  }
  return label;
}

/** Satır içi biçim: kaçışlar, kod, bağlantı, kalın, eğik. Çıktı kaçışlanmış HTML'dir. */
export function inline(src, { linkMode = 'app' } = {}) {
  const s = String(src ?? '');
  let out = '';
  let i = 0;
  const stack = []; // açık '**' / '*'
  while (i < s.length) {
    const c = s[i];
    if (c === '\\' && i + 1 < s.length && /[\\*_`[\]|#>{}]/.test(s[i + 1])) { out += escapeHtml(s[i + 1]); i += 2; continue; }
    if (c === '`') {
      const j = s.indexOf('`', i + 1);
      if (j > i) { out += `<code>${escapeHtml(s.slice(i + 1, j))}</code>`; i = j + 1; continue; }
    }
    if (c === '[') {
      const m = /^\[([^\]]*)\]\(([^)\s]*)\)/.exec(s.slice(i));
      if (m) { out += linkHtml(inline(m[1], { linkMode }), m[2], linkMode); i += m[0].length; continue; }
    }
    if (c === '*') {
      const tok = s[i + 1] === '*' ? '**' : '*';
      const tag = tok === '**' ? 'strong' : 'em';
      if (stack[stack.length - 1] === tok) { stack.pop(); out += `</${tag}>`; i += tok.length; continue; }
      // yalnız kapanışı olan işaret açılır (tek başına yıldız düz metindir)
      if (s.indexOf(tok, i + tok.length) > i + tok.length) { stack.push(tok); out += `<${tag}>`; i += tok.length; continue; }
    }
    out += escapeHtml(c);
    i++;
  }
  while (stack.length) out += `</${stack.pop() === '**' ? 'strong' : 'em'}>`;
  return out;
}

const cells = (line) => {
  const t = line.trim().replace(/^\|/, '').replace(/(?<!\\)\|$/, '');
  const out = [];
  let cur = '';
  for (let i = 0; i < t.length; i++) {
    if (t[i] === '\\' && t[i + 1] === '|') { cur += '\\|'; i++; continue; }
    if (t[i] === '|') { out.push(cur.trim()); cur = ''; continue; }
    cur += t[i];
  }
  out.push(cur.trim());
  return out;
};

/**
 * Markdown → HTML dizgisi. opts.linkMode: 'app' (uygulama içi, varsayılan) | 'static' (web görüntüleyici sayfası).
 * opts.headingOffset: başlık düzeyine eklenen sayı (diyalog içinde h1 yerine h3 için 2).
 * Dönüş: kaçışlanmış, güvenli HTML.
 */
export function renderMarkdown(md, { linkMode = 'app', headingOffset = 0 } = {}) {
  const lines = String(md ?? '').replace(/\r\n?/g, '\n').split('\n');
  const html = [];
  const il = (x) => inline(x, { linkMode });
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) { i++; continue; }
    let m;
    if ((m = /^(#{1,6})\s+(.*)$/.exec(line))) {
      const lvl = Math.min(6, m[1].length + headingOffset);
      const { text, id } = splitHeadingId(m[2]);
      html.push(`<h${lvl}${id ? ` id="${escapeHtml(id)}"` : ''}>${il(text)}</h${lvl}>`);
      i++; continue;
    }
    if (/^-{3,}\s*$/.test(line)) { html.push('<hr>'); i++; continue; }
    if (/^>\s?/.test(line)) {
      const buf = [];
      while (i < lines.length && /^>\s?/.test(lines[i])) { buf.push(lines[i].replace(/^>\s?/, '')); i++; }
      html.push(`<blockquote>${renderMarkdown(buf.join('\n'), { linkMode, headingOffset })}</blockquote>`);
      continue;
    }
    if (/^\s*\|/.test(line) && i + 1 < lines.length && /^\s*\|?\s*:?-{3,}/.test(lines[i + 1])) {
      const head = cells(line);
      i += 2;
      const rows = [];
      while (i < lines.length && /^\s*\|/.test(lines[i])) { rows.push(cells(lines[i])); i++; }
      html.push('<table><thead><tr>' + head.map((c) => `<th>${il(c)}</th>`).join('') + '</tr></thead><tbody>'
        + rows.map((r) => '<tr>' + head.map((_, k) => `<td>${il(r[k] ?? '')}</td>`).join('') + '</tr>').join('') + '</tbody></table>');
      continue;
    }
    if (/^\s*([-*]|\d+\.)\s+/.test(line)) {
      const ordered = /^\s*\d+\./.test(line);
      const items = [];
      while (i < lines.length && /^\s*([-*]|\d+\.)\s+/.test(lines[i])) {
        let item = lines[i].replace(/^\s*([-*]|\d+\.)\s+/, '');
        i++;
        while (i < lines.length && /^\s{2,}\S/.test(lines[i]) && !/^\s*([-*]|\d+\.)\s+/.test(lines[i])) { item += ' ' + lines[i].trim(); i++; }
        items.push(`<li>${il(item)}</li>`);
      }
      html.push(`<${ordered ? 'ol' : 'ul'}>${items.join('')}</${ordered ? 'ol' : 'ul'}>`);
      continue;
    }
    const buf = [];
    while (i < lines.length && lines[i].trim() && !/^(#{1,6}\s|>|-{3,}\s*$|\s*([-*]|\d+\.)\s+)/.test(lines[i])
      && !(/^\s*\|/.test(lines[i]) && /^\s*\|?\s*:?-{3,}/.test(lines[i + 1] || ''))) { buf.push(lines[i].trim()); i++; }
    if (!buf.length) { buf.push(line.trim()); i++; }
    html.push(`<p>${il(buf.join(' '))}</p>`);
  }
  return html.join('\n');
}

/** Markdown'dan düz metin (arama, özet, PDF/e-posta dışı kopya için); biçim işaretleri atılır */
export function plainText(md) {
  return String(md ?? '').replace(/\r\n?/g, '\n').split('\n').map((l) => l
    .replace(/^#{1,6}\s+/, '').replace(ID_RE, '').replace(/^>\s?/, '').replace(/^\s*[-*]\s+/, '• ')
    .replace(/\[([^\]]*)\]\(([^)]*)\)/g, (_, a, b) => (/^legal:/.test(b) ? a : `${a} (${b.replace(/^mailto:/, '')})`))
    .replace(/\*\*|`/g, '').replace(/(?<!\\)\*/g, '').replace(/\\([\\*_`[\]|#>{}])/g, '$1')).join('\n');
}
