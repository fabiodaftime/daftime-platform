// Connecteur VENDUS (« Vendus by Shine », caisse et facturation certifiées au Portugal, avec un mode restaurant) — module PUR.
// Le restaurant copie sa clé API (menu Apps → API de son back-office) et la colle dans la plateforme ; elle est rangée
// dans Supabase Vault. L'API (v1.1, doc lue le 22 déc. 2026) rend le SAF-T de chaque mois, encodé en base64
// (GET /taxauthority/saft/?year&month) : c'est le fichier déclaré aux impôts, lu par _shared/saftPt.ts.
// Le SAF-T couvre toute la société : tous ses magasins y sont additionnés.

export const VENDUS_SOURCE = "vendus_api";
export const VENDUS_API = "https://www.vendus.pt/ws/v1.1";

/** Clé collée : espaces, guillemets et « Bearer » retirés ; null si ce n'en est pas une. */
export function cleanApiKey(raw: unknown): string | null {
  const t = String(raw ?? "").trim().replace(/^["'«\s]+|["'»\s]+$/g, "").replace(/^bearer\s+/i, "").trim();
  return /^[A-Za-z0-9_-]{16,200}$/.test(t) ? t : null;
}

const str = (v: unknown) => (typeof v === "string" || typeof v === "number" ? String(v).trim() : "");
export type VendusAccount = { id: string; name: string; nif: string; country: string };
export function vendusAccount(o: Record<string, unknown>): VendusAccount {
  return { id: str(o.id), name: str(o.company) || "Vendus", nif: str(o.fiscal_id).replace(/\D/g, ""), country: str(o.country).toUpperCase() };
}
/** Vendus sert aussi l'Angola, le Cap-Vert et le Mozambique, dont le fichier fiscal n'est pas le SAF-T portugais. */
export const isPortugal = (country: string) => !country || country.startsWith("PT");

/** Base64 → octets, sans passer par un tableau intermédiaire (un mois peut peser 20 Mo). */
export function base64Bytes(b64: string): Uint8Array {
  const bin = atob(b64.replace(/\s+/g, "")), out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
