// Ü6.6 ücretsiz web görüntüleyici: WASM yapıştırıcılarındaki çalışma anı kod üretiminin (new Function) kaldırılması.
//
// Neden: işçiler (worker) CSP'yi sayfanın <meta> etiketinden değil KENDİ HTTP yanıt başlığından alır. Barındırma
// örneklerindeki başlık bütün dosyalara gider; 'unsafe-eval' olmadığı için libredwg'nin (emscripten embind) iki
// `new Function(...)` çağrısı işçide reddedilir ve HİÇBİR DWG / DXF açılmaz. 'unsafe-eval' eklemek CSP'yi zayıflatır;
// bunun yerine görüntüleyici derlemesi bu iki üreteci aynı davranışlı kapanışlarla (closure) değiştirir.
// Kütüphane dosyaları değişmez (dönüşüm derleme anındadır; vite.config.viewer.js). Kapsanan iki embind üreteci:
//   createJsInvoker(argTypes, isClassMethodFunc, returns, isAsync)  C++ işlevi / yöntemi çağıran sarmalayıcı
//   __emval_create_invoker                                          C++'tan JS işlevi / yöntemi / kurucu çağırma
// Derleme sonunda bütün çıktılar taranır (codegenViolations): kod üretimi kalmışsa derleme durur.

/** createJsInvoker yerine: üretilen işlev gövdesinin kapanış karşılığı (aynı sıra, aynı yok ediciler). */
export function jsInvokerFactory(argTypes, isMethod, returns) {
  const n = argTypes.length - 2;
  let stack = false;
  for (let i = 1; i < argTypes.length; ++i) if (argTypes[i] !== null && argTypes[i].destructorFunction === undefined) { stack = true; break; }
  const dtorIdx = [];
  if (!stack) for (let i = isMethod ? 1 : 2; i < argTypes.length; ++i) if (argTypes[i].destructorFunction !== null) dtorIdx.push(i);
  return function (humanName, throwBindingError, invoker, fn, runDestructors, fromRetWire, toClassParamWire, ...rest) {
    const f = function (...a) {
      const d = stack ? [] : null;
      const w = [fn];
      if (isMethod) w.push(toClassParamWire(d, this));
      const off = w.length;
      for (let i = 0; i < n; ++i) w.push(rest[i](d, a[i]));
      const rv = invoker(...w);
      if (stack) runDestructors(d);
      else for (let k = 0; k < dtorIdx.length; ++k) rest[n + k](dtorIdx[k] === 1 ? w[1] : w[off + dtorIdx[k] - 2]);
      if (returns) return fromRetWire(rv);
      return undefined;
    };
    Object.defineProperty(f, 'length', { value: n, configurable: true });
    return f;
  };
}

/** __emval_create_invoker yerine. c: yakalanan değerler (embind captures), body: üretilecek olan şablon gövde. */
export function emvalInvoker(c, body) {
  const read = [];
  while (c['argFromPtr' + read.length]) read.push(c['argFromPtr' + read.length]);
  const kind = c.getStringOrSymbol ? 'method' : body.includes('new (toValue(handle))') ? 'new' : body.includes('toValue(handle)') ? 'call' : 'cast';
  return function (handle, methodName, destructorsRef, args) {
    const target = kind === 'cast' ? null : c.toValue(handle);
    const fn = kind === 'method' ? target[c.getStringOrSymbol(methodName)] : target;
    const a = read.map((r, i) => r(args + i * 8));
    const v = kind === 'method' ? Reflect.apply(fn, target, a) : kind === 'new' ? new fn(...a) : kind === 'call' ? fn(...a) : a[a.length - 1];
    return c.toReturnWire ? c.emval_returnValue(c.toReturnWire, destructorsRef, v) : undefined;
  };
}

const JS_INVOKER_RE = /return\s+new Function\(\s*args1\s*,\s*invokerFnBody\s*\)/g;
const EMVAL_RE = /\(?new Function\(\s*Object\.keys\(([\w$]+)\)\s*,\s*([\w$]+)\s*\)\)?\(\s*\.\.\.Object\.values\(\1\)\s*\)/g;

/** Kaynakta embind kod üreteci varsa dönüştürür; yoksa null. */
export function removeEmbindCodegen(code) {
  const s = String(code ?? '');
  if (!s.includes('new Function(')) return null;
  let used = '';
  let out = s.replace(JS_INVOKER_RE, () => { used += `\n;${jsInvokerFactory}`; return 'return jsInvokerFactory(argTypes,isClassMethodFunc,returns)'; });
  let emval = false;
  out = out.replace(EMVAL_RE, (_m, caps, body) => { emval = true; return `emvalInvoker(${caps},${body})`; });
  if (emval) used += `\n;${emvalInvoker}`;
  return used ? out + used + '\n' : null;
}

const GLOBAL_FALLBACK_RE = /\|\|\s*Function\(\s*(["'])return this\1\s*\)\(\)/g;

/**
 * core-js'in (pdf.js'in eski tarayıcı derlemesi) genel nesne aramasındaki son seçenek: … || Function('return this')().
 * globalThis / self olan hiçbir tarayıcıda değerlendirilmez; kaldırılınca denetim katı kalır. Yoksa null.
 */
export function removeGlobalFallback(code) {
  const s = String(code ?? ''), out = s.replace(GLOBAL_FALLBACK_RE, '');
  return out === s ? null : out;
}

/** Derlenmiş koddaki çalışma anı kod üretimi (yöntem tanımı / özellik erişimi olan .eval( ve eval( sayılmaz). */
export function codegenViolations(code) {
  const out = [];
  for (const m of String(code ?? '').matchAll(/new\s+Function\s*\(|(?<![\w$.\s])\s*Function\s*\(\s*[\w$`'"]|\(0,\s*eval\)|(?<=[=;,(&|?:])eval\(/g)) out.push(m[0].trim() + ' @' + m.index);
  return out;
}
