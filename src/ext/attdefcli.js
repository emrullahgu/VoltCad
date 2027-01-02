// -ATTDEF: öznitelik tanımının komut satırı sürümü (kutu yok; betikte de kullanılır). AutoCAD sırası: kipler → etiket →
// istem → varsayılan değer → [Yasla/Stil] başlangıç noktası → yükseklik → açı. Tanımın kendisi src/block/core.js makeAttdef.
import { registerCommand, registerTool } from '../ext-api.js';
import { prompt, promptTool, fmtNum } from '../prompt.js';
import { makeAttdef, tagError, belowPoint } from '../block/core.js';
import { parseJustify, justifyCodes, needsTwoPoints } from '../text/dtext.js';
import { t } from '../i18n.js';

const MODES = [
  { key: 'Invisible', tr: 'Görünmez', id: 'invisible' },
  { key: 'Constant', tr: 'Sabit', id: 'constant' },
  { key: 'Verify', tr: 'Doğrula', id: 'verify' },
  { key: 'Preset', tr: 'Ön ayarlı', id: 'preset' },
  { key: 'Lock position', tr: 'Konumu kilitle', id: 'lockPosition' },
];
const START_KW = [{ key: 'Justify', tr: 'Yasla', id: 'justify' }, { key: 'Style', tr: 'sTil', id: 'style' }];
// AFLAGS gibi: kipler oturum boyunca sonraki tanıma geçer; Enter ile altına hizalamak için son tanım (belge başına)
const modes = { invisible: false, constant: false, verify: false, preset: false, lockPosition: true };
const lastOf = new WeakMap();

registerCommand(['-ATTDEF', '-ATT', '-OZNTANIM', '-ÖZNTANIM'], 'attdefcl');
registerTool('attdefcl', (ed) => {
  const title = t('ÖZNİTELİK TANIMI'), doc = ed.doc, last = lastOf.get(doc.undoStack || doc);
  const s = { tag: '', prompt: '', value: '', just: 'L', style: last?.styleName || '', p: null, p2: null, height: last?.textHeight || ed.defaultTextHeight(), deg: 0 };
  let tl;
  const ask = (text, opts) => prompt(ed, tl, text, { title, ...opts });
  const text = (label, next, opts = {}) => ask(label, { inputKind: 'string', spaces: true, onValue: (v) => { next(v); return true; }, onEnter: () => { next(''); return true; }, ...opts });

  function askModes() {
    const state = MODES.map((m) => `${t(m.tr)}=${modes[m.id] ? t('Evet') : t('Hayır')}`).join('  ');
    ask(t('Modlar: {state} — değiştirilecek seçeneği girin', { state }), {
      inputKind: 'keyword', keywords: MODES, defaultText: t('bitti'),
      onKeyword: (id) => { modes[id] = !modes[id]; askModes(); }, onEnter: () => { askTag(); return true; },
    });
  }
  function askTag() {
    text(t('Öznitelik etiketini girin'), (v) => {
      const err = tagError(v);
      if (err) { ed.app.message(err, true); return askTag(); }
      s.tag = v;
      // sabit özniteliğin istemi yoktur (AutoCAD)
      return modes.constant ? askValue() : text(t('Öznitelik istemini girin'), (q) => { s.prompt = q; askValue(); });
    }, { spaces: false });
  }
  function askValue() { text(modes.constant ? t('Sabit öznitelik değerini girin') : t('Varsayılan öznitelik değerini girin'), (v) => { s.value = v; askStart(); }); }
  function askStart() {
    ask(needsTwoPoints(s.just) ? t('Yazı taban çizgisinin ilk ucunu belirtin') : t('Yazının başlangıç noktasını belirtin'), {
      keywords: START_KW,
      onPoint: (p) => { s.p = p; if (needsTwoPoints(s.just)) askSecond(); else askHeight(); },
      onEnter: () => { // AutoCAD: önceki tanımın altına, aynı yükseklik ve açıyla
        if (!last) return false;
        s.p = belowPoint(last); s.deg = (last.rotation * 180) / Math.PI; s.halign = [last.halign, last.valign];
        if (needsTwoPoints(['L', 'C', 'R', 'A', 'M', 'F'][last.halign])) s.p2 = [last.endPoint.x + s.p[0] - last.startPoint.x, last.endPoint.y + s.p[1] - last.startPoint.y];
        done(); return true;
      },
      onKeyword: (id) => (id === 'justify' ? askJustify() : askStyle()),
      onText: (v) => { const j = /^[a-zçğıöşü]/i.test(v) && parseJustify(v); if (!j) return false; s.just = j; askStart(); return true; },
    });
  }
  function askJustify() {
    text(t('Yaslama [L / C / R / A (hizalı) / M / F (sığdır) / TL / TC / TR / ML / MC / MR / BL / BC / BR] <{j}>:', { j: s.just }).replace(/:$/, ''), (v) => {
      const j = v ? parseJustify(v) : s.just;
      if (!j) { ed.app.message(t('Geçersiz yaslama: {v}', { v }), true); return askJustify(); }
      s.just = j; return askStart();
    });
  }
  function askStyle() {
    text(t('Yazı stili adı <{s}>:', { s: s.style || 'Standard' }).replace(/:$/, ''), (v) => {
      const st = v && [...(doc.textStyles?.values?.() || [])].find((x) => String(x?.name).toUpperCase() === v.toUpperCase());
      if (v && !st) ed.app.message(t('Yazı stili yok: {v}', { v }), true);
      else if (st) s.style = st.name;
      askStart();
    });
  }
  const askSecond = () => ask(t('Yazı taban çizgisinin ikinci ucunu belirtin'), { onPoint: (q) => {
    if (Math.hypot(q[0] - s.p[0], q[1] - s.p[1]) < 1e-9) { ed.app.message(t('Noktalar çakışık'), true); return; }
    s.p2 = q; s.deg = (Math.atan2(q[1] - s.p[1], q[0] - s.p[0]) * 180) / Math.PI;
    if (s.just === 'A') done(); else askHeight();
  } });
  const fixed = () => { const f = doc.textStyles?.get?.(String(s.style || 'Standard').toUpperCase())?.fixedHeight; return f > 0 ? f : 0; };
  function askHeight() {
    if (fixed()) { s.height = fixed(); askRot(); return; }
    ask(t('Yüksekliği belirtin'), { inputKind: 'distance', points: true, positive: true, default: s.height,
      onValue: (h) => { s.height = h; askRot(); }, onPoint: (q) => { const h = Math.hypot(q[0] - s.p[0], q[1] - s.p[1]); if (h > 0) { s.height = h; askRot(); } } });
  }
  function askRot() {
    if (s.p2) { done(); return; }
    ask(t('Yazının dönme açısını belirtin'), { inputKind: 'angle', points: true, default: 0,
      onValue: (a) => { s.deg = a + ((ed.ucs?.a || 0) * 180) / Math.PI; done(); },
      onPoint: (q) => { s.deg = (Math.atan2(q[1] - s.p[1], q[0] - s.p[0]) * 180) / Math.PI; done(); } });
  }
  function done() {
    const props = ed.newEntityProps(), [halign, valign] = s.halign || justifyCodes(s.just);
    const a = { ...props, ...makeAttdef({ tag: s.tag, prompt: s.prompt, value: s.value, modes, lockPosition: modes.lockPosition, pt: s.p,
      height: s.height, rotation: (s.deg * Math.PI) / 180, halign, valign, styleName: s.style || undefined, layer: props.layer, colorIndex: props.colorIndex }) };
    if (s.p2) a.endPoint = { x: s.p2[0] || s.p2[1] ? s.p2[0] : 1e-9, y: s.p2[1], z: 0 }; // tam (0,0) 'nokta yok' demektir
    doc.addEntities(t('Öznitelik tanımı: {tag}', { tag: a.tag }), [a]);
    lastOf.set(doc.undoStack || doc, a);
    ed.finishTool(t('"{tag}" öznitelik tanımı eklendi (yükseklik {h})', { tag: a.tag, h: fmtNum(s.height) }));
  }
  return promptTool(ed, { base: () => s.p, start(tt) { tl = tt; askModes(); } });
});
