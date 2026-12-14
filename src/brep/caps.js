// OCCT WASM yetenek denetimi: derleme WASM SIMD (-msimd128), kuyruk çağrısı (tail-call) ve WASM istisnaları ister
// (occt-wasm README "Browser targets"). Saf; WebAssembly.validate ile küçük deneme modülleri doğrulanır, hiçbir şey çalıştırılmaz.
// Belge: docs/features/brep-runtime.md

// Deneme modülleri (wasm-feature-detect ile aynı en küçük örnekler, Apache-2.0 kaynaktan bağımsız yeniden yazıldı)
// SIMD: (func (result v128) i32.const 0 i8x16.splat i8x16.popcnt)
const SIMD = [0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11];
// Kuyruk çağrısı: (func return_call 0)
const TAIL_CALL = [0, 97, 115, 109, 1, 0, 0, 0, 1, 4, 1, 96, 0, 0, 3, 2, 1, 0, 10, 6, 1, 4, 0, 18, 0, 11];
// İstisnalar (eski önerme, Emscripten -fwasm-exceptions): (func try delegate 0)
const EH_LEGACY = [0, 97, 115, 109, 1, 0, 0, 0, 1, 4, 1, 96, 0, 0, 3, 2, 1, 0, 10, 8, 1, 6, 0, 6, 64, 25, 11, 11];
// İstisnalar (exnref, yeni önerme): (func try_table end)
const EH_EXNREF = [0, 97, 115, 109, 1, 0, 0, 0, 1, 4, 1, 96, 0, 0, 3, 2, 1, 0, 10, 8, 1, 6, 0, 31, 64, 0, 11, 11];

export const FEATURE_PROBES = Object.freeze({ simd: SIMD, tailCall: TAIL_CALL, ehLegacy: EH_LEGACY, ehExnref: EH_EXNREF });

function ok(WA, bytes) {
  try { return !!WA.validate(new Uint8Array(bytes)); } catch { return false; }
}

/**
 * @param {typeof WebAssembly} [WA]
 * @returns {{ok: boolean, wasm: boolean, simd: boolean, tailCall: boolean, exceptions: boolean, missing: string[]}}
 *   missing: 'webassembly' | 'simd' | 'tail-call' | 'exceptions'
 */
export function detectWasmFeatures(WA = globalThis.WebAssembly) {
  if (!WA || typeof WA.validate !== 'function') {
    return { ok: false, wasm: false, simd: false, tailCall: false, exceptions: false, missing: ['webassembly'] };
  }
  const simd = ok(WA, SIMD);
  const tailCall = ok(WA, TAIL_CALL);
  const exceptions = ok(WA, EH_LEGACY) || ok(WA, EH_EXNREF);
  const missing = [];
  if (!simd) missing.push('simd');
  if (!tailCall) missing.push('tail-call');
  if (!exceptions) missing.push('exceptions');
  return { ok: missing.length === 0, wasm: true, simd, tailCall, exceptions, missing };
}

/** İkilinin bu motorda derlenebilirliği (indirme/önbellekten sonra, örnekleme yapmadan kesin denetim) */
export function validateBinary(bytes, WA = globalThis.WebAssembly) {
  if (!WA || typeof WA.validate !== 'function') return false;
  try { return !!WA.validate(bytes); } catch { return false; }
}
