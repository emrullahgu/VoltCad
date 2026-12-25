// Visual LISP eklentisi: vlax-curve-*, VLA nesne özellikleri (vla-get-X / vla-put-X, vlax-get-property …),
// VARIANT / SAFEARRAY sarmalayıcıları. Mantık src/vlisp.js içindedir; burada yalnız LISP yorumlayıcısına kayıt yapılır.
import { registerLispInstaller, registerNativeHook, registerDxfFinalizer, registerLoadHook } from '../ext-api.js';
import { installVlisp } from '../vlisp.js';
import { installReactors } from '../lispreact.js';
import { installLispDict } from '../lispdict.js';
import { installLispMore } from '../lispmore.js';
import { writeLispDict, normalizeDict, pruneDict } from '../lispdictdxf.js';

registerLispInstaller((lisp, host) => { installVlisp(lisp, host); installReactors(lisp, host); installLispDict(lisp, host); installLispMore(lisp, host); });

// LISP sözlükleri / ldata: .vcad ve DXF ile saklanır; yeni ya da başka çizimde önceki belgenin verisi kalmaz
const put = (doc, data) => { const v = normalizeDict(data); if (v) doc.vcLispDict = v; else delete doc.vcLispDict; };
registerNativeHook({ key: 'lispdict', save: (doc) => pruneDict(doc.vcLispDict) || undefined, load: put });
registerDxfFinalizer(writeLispDict);
registerLoadHook((db, doc) => put(doc, db?.lispDict));
