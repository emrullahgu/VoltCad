// Visual LISP eklentisi: vlax-curve-*, VLA nesne özellikleri (vla-get-X / vla-put-X, vlax-get-property …),
// VARIANT / SAFEARRAY sarmalayıcıları. Mantık src/vlisp.js içindedir; burada yalnız LISP yorumlayıcısına kayıt yapılır.
import { registerLispInstaller } from '../ext-api.js';
import { installVlisp } from '../vlisp.js';
import { installReactors } from '../lispreact.js';

registerLispInstaller((lisp, host) => { installVlisp(lisp, host); installReactors(lisp, host); });
