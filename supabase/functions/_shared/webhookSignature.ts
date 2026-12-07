// Signatures des webhooks reçus sur les adresses publiques (audit de production du 7 déc. 2026, C48).
// Module pur (crypto.subtle existe sous Deno comme sous Node) : testé sans Deno.
//
// Règle : la signature reçue est comparée EN ENTIER à celle attendue, et à temps constant. Plus de « se termine
// par » (qui acceptait n'importe quel préfixe), plus de mode qui désactive la vérification.

/** Égalité de deux chaînes sans s'arrêter au premier caractère différent (la durée ne dit pas où ça diffère). */
export function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

const toHex = (buf: ArrayBuffer) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");

export async function hmacSha256Hex(secret: string, raw: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return toHex(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(raw)));
}

/**
 * Webhook Nango : en-tête X-Nango-Hmac-Sha256 = HMAC-SHA256 hexadécimal du corps brut, avec la clé de signature.
 * Seule tolérance : un préfixe « sha256= » explicite et la casse de l'hexadécimal.
 */
export async function nangoSignatureValid(raw: string, header: string | null | undefined, secret: string): Promise<boolean> {
  if (!secret) return false;
  const given = String(header ?? "").trim().replace(/^sha256=/i, "").toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(given)) return false;
  return timingSafeEqual(given, await hmacSha256Hex(secret, raw));
}
