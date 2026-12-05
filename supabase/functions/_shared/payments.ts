// Paiement d'un dossier essai par lien Stripe du compte Daftime Advisory (phase 60) : logique pure, partagée par le
// cockpit (lien à envoyer), le webhook stripe-advisory-webhook et doc-reminders (e-mail de bienvenue).
// Testée dans __tests__/payments.test.ts. Rédaction pour le client : pas de tiret long.

// ───────────────────────────────────────────── signature des webhooks Stripe ──
// En-tête Stripe-Signature : t=<horodatage>,v1=<hmac>[,v1=…] ; HMAC-SHA256 de « t.corps » avec le secret du webhook.
export function parseSignatureHeader(header: string | null): { t: number; v1: string[] } | null {
  if (!header) return null;
  let t = 0; const v1: string[] = [];
  for (const part of header.split(",")) {
    const [k, v] = part.split("=", 2).map((x) => x.trim());
    if (k === "t") t = Number(v);
    else if (k === "v1" && v) v1.push(v);
  }
  return t && v1.length ? { t, v1 } : null;
}
const toHex = (buf: ArrayBuffer) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let r = 0; for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}
export async function signPayload(secret: string, ts: number, raw: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return toHex(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${ts}.${raw}`)));
}
export async function verifySignature(raw: string, header: string | null, secret: string, nowSec = Math.floor(Date.now() / 1000), toleranceSec = 300): Promise<boolean> {
  const p = parseSignatureHeader(header);
  if (!p || !secret) return false;
  if (Math.abs(nowSec - p.t) > toleranceSec) return false;
  const expected = await signPayload(secret, p.t, raw);
  return p.v1.some((v) => timingSafeEqual(v, expected));
}

// ─────────────────────────────────────────────────────────── lien de paiement ──
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (s: unknown): s is string => typeof s === "string" && UUID.test(s);

/** Lien Stripe du dossier : le numéro du dossier revient dans le webhook (client_reference_id), l'e-mail est prérempli. */
export function paymentLinkUrl(baseUrl: string, clientId: string, email?: string | null): string {
  const u = new URL(baseUrl);
  u.searchParams.set("client_reference_id", clientId);
  if (email) u.searchParams.set("prefilled_email", email.trim());
  return u.toString();
}

export type Offer = { id: string; label: string; currency: string; setup_amount: number | null; monthly_amount: number | null; url: string; active?: boolean };

/** Montant Stripe (plus petite unité) → « 1 500 USD ». */
export function formatAmount(cents: number | null | undefined, currency: string): string {
  if (cents == null) return "";
  const v = cents / 100;
  const n = new Intl.NumberFormat("fr-FR", { minimumFractionDigits: Number.isInteger(v) ? 0 : 2, maximumFractionDigits: 2 }).format(v).replace(/[\u202f\u00a0]/g, " ");
  return `${n} ${currency.toUpperCase()}`;
}

/** « 1 500 USD HT de mise en place, puis 300 USD HT par mois » (prix hors taxes : la TVA éventuelle est calculée par Stripe). */
export function offerSummary(o: Pick<Offer, "currency" | "setup_amount" | "monthly_amount">): string {
  const parts: string[] = [];
  if (o.setup_amount) parts.push(`${formatAmount(o.setup_amount, o.currency)} HT de mise en place`);
  if (o.monthly_amount) parts.push(`${parts.length ? "puis " : ""}${formatAmount(o.monthly_amount, o.currency)} HT par mois`);
  return parts.join(", ");
}

const firstNameOf = (name?: string | null) => (name ?? "").trim().split(/\s+/)[0] ?? "";

/** Message court à envoyer au prospect avec son lien (WhatsApp ou e-mail écrit par l'équipe). */
export function paymentMessage(i: { firstName?: string | null; establishment: string; offer: Pick<Offer, "currency" | "setup_amount" | "monthly_amount">; link: string }): string {
  const fn = firstNameOf(i.firstName);
  return [
    fn ? `Bonjour ${fn},` : "Bonjour,",
    "",
    `Comme convenu, voici le lien pour démarrer le suivi de ${i.establishment} avec Daftime : ${offerSummary(i.offer)}.`,
    "",
    i.link,
    "",
    "Le paiement se fait en ligne en quelques clics. Dès qu'il est validé, vous recevez par e-mail votre accès à votre tableau de bord.",
    "",
    "Merci pour votre confiance, et à très vite.",
    "L'équipe Daftime",
  ].join("\n");
}

// ─────────────────────────────────────────────── événement Stripe → paiement ──
type Obj = Record<string, unknown>;
const str = (v: unknown): string | null => (typeof v === "string" && v ? v : v && typeof v === "object" && typeof (v as Obj).id === "string" ? (v as Obj).id as string : null);
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

export type PaymentRow = {
  checkout_session_id: string; client_id: string | null; payment_link_id: string | null; customer_id: string | null;
  subscription_id: string | null; email: string | null; name: string | null; amount_total: number | null; currency: string | null;
  livemode: boolean; paid_at: string;
};

/** checkout.session.completed → ligne de paiement ; null si la session n'est pas (encore) payée. */
export function paymentFromSession(s: Obj, eventCreated?: number): PaymentRow | null {
  const status = s.payment_status;
  if (status !== "paid" && status !== "no_payment_required") return null;
  const id = str(s.id);
  if (!id) return null;
  const details = (s.customer_details as Obj | undefined) ?? {};
  const ref = s.client_reference_id;
  return {
    checkout_session_id: id,
    client_id: isUuid(ref) ? ref.toLowerCase() : null,
    payment_link_id: str(s.payment_link),
    customer_id: str(s.customer),
    subscription_id: str(s.subscription),
    email: (str(details.email) ?? str(s.customer_email))?.toLowerCase() ?? null,
    name: str(details.name),
    amount_total: num(s.amount_total),
    currency: str(s.currency)?.toLowerCase() ?? null,
    livemode: Boolean(s.livemode),
    paid_at: new Date(((num(eventCreated) ?? num(s.created)) ?? Date.now() / 1000) * 1000).toISOString(),
  };
}

// ──────────────────────────────────────────────────────── e-mail de bienvenue ──
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** E-mail de bienvenue après paiement, à la charte Daftime, avec le lien d'accès (valable 7 jours). */
export function welcomeEmail(i: { firstName?: string | null; establishment: string; link: string; days?: number }): { subject: string; html: string; text: string } {
  const fn = firstNameOf(i.firstName);
  const days = i.days ?? 7;
  const subject = `Bienvenue chez Daftime : votre accès au tableau de bord de ${i.establishment}`;
  const hello = fn ? `Bonjour ${fn},` : "Bonjour,";
  const text = [
    hello, "",
    `Merci, votre paiement est bien reçu : le suivi de ${i.establishment} démarre.`, "",
    "Voici votre accès personnel à votre tableau de bord. Vous y choisirez votre mot de passe à la première connexion :",
    i.link, "",
    `Ce lien est valable ${days} jours et ne sert qu'une fois. S'il a expiré, répondez simplement à cet e-mail et on vous en envoie un nouveau.`, "",
    "Votre conseiller Daftime revient vers vous très vite pour la suite.", "",
    "À très vite,", "L'équipe Daftime",
  ].join("\n");
  const html = `<!DOCTYPE html><html><body style="margin:0;background:#F4F5F9;font-family:Helvetica,Arial,sans-serif;color:#1A1D56">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#F4F5F9;padding:24px 0"><tr><td align="center">
<table role="presentation" width="560" cellspacing="0" cellpadding="0" style="max-width:560px;width:100%;background:#ffffff;border-radius:12px;overflow:hidden">
<tr><td style="background:#1A1D56;padding:22px 28px;color:#ffffff;font-size:20px;font-weight:bold;letter-spacing:0.5px">Daftime</td></tr>
<tr><td style="height:4px;background:#D8D403;line-height:4px;font-size:0">&nbsp;</td></tr>
<tr><td style="padding:28px;font-size:15px;line-height:1.55">
<p style="margin:0 0 14px">${esc(hello)}</p>
<p style="margin:0 0 14px">Merci, votre paiement est bien reçu : le suivi de <strong>${esc(i.establishment)}</strong> démarre.</p>
<p style="margin:0 0 22px">Voici votre accès personnel à votre tableau de bord. Vous y choisirez votre mot de passe à la première connexion.</p>
<p style="margin:0 0 22px"><a href="${esc(i.link)}" style="display:inline-block;background:#1A1D56;color:#ffffff;text-decoration:none;padding:12px 22px;border-radius:8px;font-weight:bold">Accéder à mon tableau de bord</a></p>
<p style="margin:0 0 14px;color:#5B5F86;font-size:13px">Ce lien est valable ${days} jours et ne sert qu'une fois. S'il a expiré, répondez simplement à cet e-mail et on vous en envoie un nouveau.</p>
<p style="margin:0">Votre conseiller Daftime revient vers vous très vite pour la suite.</p>
</td></tr>
<tr><td style="padding:16px 28px;border-top:1px solid #ECEDF3;color:#8A8DA8;font-size:12px">Daftime Advisory · Direction financière externalisée</td></tr>
</table></td></tr></table></body></html>`;
  return { subject, html, text };
}
