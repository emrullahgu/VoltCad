// OAuth 2.1 + PKCE istemci yardımcıları — saf mantık (WebCrypto; DOM ve ağ yok). Sunucu: server/src/oauth.js
// Masaüstü RFC 8252 loopback yönlendirme (electron/ipc/license.cjs), web tam eşleşen yönlendirme (/auth/callback).
import { bytesToB64u } from './token.js';

export const SCOPE = 'openid email profile offline_access entitlements';
export const CLIENTS = Object.freeze({ desktop: 'voltcad-desktop', web: 'voltcad-web' });

const rnd = (n) => { const b = new Uint8Array(n); globalThis.crypto.getRandomValues(b); return b; };

/** RFC 7636: code_verifier (43 karakter, 256 bit) ve S256 code_challenge; state ve nonce (128 bit) */
export async function createPkce() {
  const verifier = bytesToB64u(rnd(32));
  const digest = new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
  return { verifier, challenge: bytesToB64u(digest), state: bytesToB64u(rnd(16)), nonce: bytesToB64u(rnd(16)) };
}

/** Yetkilendirme adresi */
export function authorizeUrl({ issuer, clientId, redirectUri, pkce, scope = SCOPE, prompt = null }) {
  const u = new URL('/oauth/authorize', issuer);
  const q = { response_type: 'code', client_id: clientId, redirect_uri: redirectUri, scope, state: pkce.state, nonce: pkce.nonce, code_challenge: pkce.challenge, code_challenge_method: 'S256' };
  if (prompt) q.prompt = prompt;
  for (const [k, v] of Object.entries(q)) u.searchParams.set(k, v);
  return u.toString();
}

/**
 * Geri dönüş denetimi: state eşleşmeli (CSRF), iss varsa beklenen sunucu olmalı (RFC 9207 karışıklık saldırısı).
 * Dönüş: {ok, code, error}
 */
export function checkCallback(result, { state, issuer }) {
  if (!result || typeof result !== 'object') return { ok: false, error: 'no_result' };
  if (result.error) return { ok: false, error: String(result.error), description: String(result.error_description || '') };
  if (!result.state || result.state !== state) return { ok: false, error: 'state_mismatch' };
  if (result.iss && result.iss !== issuer) return { ok: false, error: 'issuer_mismatch' };
  if (!result.code) return { ok: false, error: 'no_code' };
  return { ok: true, code: String(result.code) };
}

/** Belirteç uç noktası gövdesi (application/x-www-form-urlencoded) */
export function tokenRequestBody(params) { return new URLSearchParams(params).toString(); }
