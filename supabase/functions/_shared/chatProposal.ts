// ASSISTANT DE STANDARDISATION : L'IA PROPOSE, LE CONSEILLER CONFIRME (audit de production C19) — module PUR.
// Le conseiller écrit en langage naturel (« le CA d'août = 334 526 », « Klarna 3,29 % + 0,35 € », « PayPal = pub Meta ») ;
// l'IA en tire des modifications structurées. Avant, elles étaient enregistrées tout de suite, comme « correction du
// conseiller ». Désormais :
//  1. chaque chiffre proposé doit se retrouver tel quel dans le message du conseiller (ou ses messages précédents) ou
//     dans une pièce jointe lisible ; sinon la proposition est refusée, avec la raison ;
//  2. le conseiller voit chaque proposition, avec sa valeur, et confirme celles qu'il garde ;
//  3. la proposition est signée par le serveur : seul ce qui a été contrôlé peut être appliqué.

export type ProposalKind = "override" | "anchor" | "psp_rate" | "ads_spend" | "bank_rule";
export interface ProposalItem {
  key: string;
  kind: ProposalKind;
  /** Ce qui sera appliqué, en clair (tutoiement, sans jargon). */
  label: string;
  /** D'où vient le chiffre : « ton message » ou le nom de la pièce. Absent pour une règle sans chiffre. */
  found?: string;
  /** Raison du refus : la proposition est montrée mais ne peut pas être appliquée. */
  refused?: string;
  /** Données appliquées telles quelles si le conseiller confirme. */
  data: Record<string, unknown>;
}

const SEP = /[\s  ']/g;
/** Valeurs possibles d'un nombre écrit à la française ou à l'anglaise (« 12 400 », « 12,400.50 », « 3,29 », « 44k »). */
export function numbersIn(text: string): number[] {
  const out: number[] = [];
  // Une virgule ou un point suivi d'un espace termine un nombre (« Meta 44 019, TikTok 27 146 », fin de phrase).
  const clean = String(text ?? "").replace(/[,.;](?=[\s  ])/g, " | ");
  const re = /(\d[\d\s  '.,]*\d|\d)(\s?(?:k|m|millions?|milliers?)(?![a-zà-ÿ]))?/gi;
  for (const m of clean.matchAll(re)) {
    // Deux nombres séparés d'un espace (« 26 7 h ») : chaque morceau compte aussi, seul.
    if (/[\s  ]/.test(m[1])) for (const part of m[1].split(/[\s  ]+/)) if (part !== m[1]) out.push(...numbersIn(part));
    const raw = m[1].replace(SEP, "");
    const unit = (m[2] ?? "").trim().toLowerCase();
    const mult = unit === "k" || unit.startsWith("millier") ? 1e3 : unit ? 1e6 : 1;
    const reads: number[] = [];
    // Une virgule peut aussi séparer deux champs (ligne d'un CSV : « 2026-08,139675.20 ») : chaque champ compte, seul.
    if (raw.includes(",")) for (const part of raw.split(",")) if (part) out.push(...numbersIn(part).map((x) => x * mult));
    const lastDot = raw.lastIndexOf("."), lastComma = raw.lastIndexOf(",");
    if (lastDot >= 0 && lastComma >= 0) {
      const dec = lastDot > lastComma ? "." : ",";
      const th = dec === "." ? "," : ".";
      const int = raw.slice(0, raw.lastIndexOf(dec));
      if (new RegExp(`^\\d{1,3}(\\${th}\\d{3})+$`).test(int)) reads.push(Number(raw.split(th).join("").replace(dec, ".")));
    } else if (lastComma >= 0 || lastDot >= 0) {
      const s = lastComma >= 0 ? "," : ".";
      if (new RegExp(`^\\d{1,3}(\\${s}\\d{3})+$`).test(raw)) reads.push(Number(raw.split(s).join("")));
      if (raw.split(s).length === 2) reads.push(Number(raw.replace(s, ".")));
    } else reads.push(Number(raw));
    for (const r of reads) if (isFinite(r)) { out.push(r * mult); if (mult !== 1) out.push(r); }
  }
  return out;
}

/** Le chiffre `v` se retrouve-t-il parmi `nums` (au centime ; à l'unité si le texte donne un entier) ? */
export function hasNumber(nums: number[], v: number): boolean {
  const a = Math.abs(v);
  return nums.some((n) => { const b = Math.abs(n); return Math.abs(a - b) <= 0.005 || (Number.isInteger(b) && Math.abs(a - b) < 0.5); });
}

export interface GroundSource { name: string; text: string | null }
/** Où se retrouve le chiffre : « ton message », le nom d'une pièce, ou null. */
export function groundOf(v: number, message: string, docs: GroundSource[]): string | null {
  if (hasNumber(numbersIn(message), v)) return "ton message";
  for (const d of docs) if (d.text && hasNumber(numbersIn(d.text), v)) return d.name;
  return null;
}

export const CATEGORY_FR: Record<string, string> = {
  ads: "publicité", stock: "achats de marchandises", internal: "mouvement interne", loan: "remboursement d'emprunt", payroll: "personnel",
  tools: "logiciels", logistics: "logistique", tax: "impôts", vat: "TVA", bankfees: "frais bancaires", other: "autre charge", ignore: "à exclure",
};

export interface ChatPatch {
  bank_rules?: { match: string; category: string; label?: string }[];
  bank_anchors?: { account: string; date: string; balance: number }[];
  psp_rates?: { psp: string; pct: number; fixed?: number }[];
  ads_spend?: { period: string; platform: string; amount: number; source?: string; attributed_revenue?: number }[];
  overrides?: { id: string; value: number; source: string; period: string }[];
}

const fmt = (n: number) => n.toLocaleString("fr-FR", { maximumFractionDigits: 2 });
const monthFr = (p: string) => new Date(`${p.slice(0, 7)}-01T00:00:00Z`).toLocaleDateString("fr-FR", { month: "long", year: "numeric", timeZone: "UTC" });
/** « d'octobre 2026 », « d'août 2026 », « de mars 2026 ». */
const ofMonth = (p: string) => { const m = monthFr(p); return /^[aeiouyàâéèêîôû]/i.test(m) ? `d'${m}` : `de ${m}`; };

/**
 * Propositions à montrer au conseiller, chiffre par chiffre contrôlé. `message` = ce que le conseiller a écrit (message
 * courant et précédents) ; `docs` = pièces jointes à l'appel (texte lisible, ou null pour un PDF / une image).
 */
export function buildProposal(patch: ChatPatch, message: string, docs: GroundSource[], labelOf: (id: string) => string): ProposalItem[] {
  const items: ProposalItem[] = [];
  const unreadable = docs.filter((d) => !d.text).map((d) => d.name);
  const check = (nums: number[]): { found?: string; refused?: string } => {
    let found: string | undefined;
    for (const n of nums) {
      const g = groundOf(n, message, docs);
      if (!g) return { refused: `chiffre ${fmt(n)} introuvable dans ton message${docs.length ? " et dans les pièces jointes" : ""}${unreadable.length ? ` (${unreadable.join(", ")} : pièce en PDF ou image, chiffre non vérifiable)` : ""} : écris-le dans ton message pour l'appliquer` };
      found ??= g;
    }
    return found ? { found } : {};
  };
  for (const [i, r] of (patch.bank_rules ?? []).entries())
    items.push({ key: `rule:${i}`, kind: "bank_rule", label: `Contrepartie « ${r.match} » rangée en ${CATEGORY_FR[r.category] ?? r.category}${r.label ? ` (${r.label})` : ""}, pour tous les mois`, data: r });
  for (const [i, a] of (patch.bank_anchors ?? []).entries())
    items.push({ key: `anchor:${i}`, kind: "anchor", label: `Solde du compte ${a.account} au ${a.date} : ${fmt(a.balance)}`, ...check([a.balance]), data: a });
  for (const [i, r] of (patch.psp_rates ?? []).entries())
    items.push({ key: `psp:${i}`, kind: "psp_rate", label: `Tarif ${r.psp} : ${fmt(r.pct)} %${r.fixed != null ? ` + ${fmt(r.fixed)} par transaction` : ""}, pour tous les mois`,
      ...check([r.pct, ...(r.fixed != null && r.fixed !== 0 ? [r.fixed] : [])]), data: r });
  for (const [i, a] of (patch.ads_spend ?? []).entries())
    items.push({ key: `ads:${i}`, kind: "ads_spend", label: `Dépense pub ${a.platform} ${ofMonth(a.period)} : ${fmt(a.amount)}${a.attributed_revenue != null ? ` (valeur attribuée ${fmt(a.attributed_revenue)})` : ""}`,
      ...check([a.amount, ...(a.attributed_revenue != null ? [a.attributed_revenue] : [])]), data: a });
  for (const [i, o] of (patch.overrides ?? []).entries())
    items.push({ key: `value:${i}`, kind: "override", label: `${labelOf(o.id)} ${ofMonth(o.period)} : ${fmt(o.value)}${o.source ? ` (${o.source})` : ""}`, ...check([o.value]), data: o });
  return items;
}

/** Texte signé d'une proposition (même ordre de clés à la signature et à la vérification). */
export const proposalText = (client_id: string, period: string, items: ProposalItem[]) =>
  JSON.stringify({ client_id, period, items: items.map((x) => ({ key: x.key, kind: x.kind, refused: x.refused ?? null, data: x.data })) });

/** Signature HMAC-SHA-256 (hexadécimal). */
export async function sign(text: string, secret: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(text));
  return [...new Uint8Array(mac)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
