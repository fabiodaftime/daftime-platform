import { describe, expect, it } from "vitest";
import { formatAmount, offerSummary, parseSignatureHeader, paymentFromSession, paymentLinkUrl, paymentMessage, signPayload, verifySignature, welcomeEmail } from "../payments";

const CLIENT = "12c6ef72-8449-421c-846c-7415ae3288f3";

describe("paiement Stripe d'un dossier essai", () => {
  it("lien de paiement marqué du dossier, e-mail prérempli", () => {
    expect(paymentLinkUrl("https://buy.stripe.com/abc", CLIENT, " Guillaume@x.hk ")).toBe(
      `https://buy.stripe.com/abc?client_reference_id=${CLIENT}&prefilled_email=Guillaume%40x.hk`);
    expect(paymentLinkUrl("https://buy.stripe.com/abc?locale=fr", CLIENT)).toBe(`https://buy.stripe.com/abc?locale=fr&client_reference_id=${CLIENT}`);
  });

  it("montants et résumé d'offre", () => {
    expect(formatAmount(150000, "usd")).toBe("1 500 USD");
    expect(formatAmount(29950, "hkd")).toBe("299,50 HKD");
    expect(offerSummary({ currency: "usd", setup_amount: 150000, monthly_amount: 30000 })).toBe("1 500 USD HT de mise en place, puis 300 USD HT par mois");
    expect(offerSummary({ currency: "aed", setup_amount: null, monthly_amount: 110000 })).toBe("1 100 AED HT par mois");
  });

  it("signature des webhooks", async () => {
    const raw = '{"id":"evt_1"}';
    const sig = await signPayload("whsec_test", 1000, raw);
    expect(parseSignatureHeader(`t=1000,v1=${sig},v0=x`)).toEqual({ t: 1000, v1: [sig] });
    expect(await verifySignature(raw, `t=1000,v1=${sig}`, "whsec_test", 1100)).toBe(true);
    expect(await verifySignature(raw, `t=1000,v1=${sig}`, "whsec_test", 1400)).toBe(false); // trop vieux
    expect(await verifySignature(raw + " ", `t=1000,v1=${sig}`, "whsec_test", 1100)).toBe(false); // corps modifié
    expect(await verifySignature(raw, `t=1000,v1=${sig}`, "", 1100)).toBe(false);
    expect(await verifySignature(raw, null, "whsec_test", 1100)).toBe(false);
  });

  it("session Stripe → paiement", () => {
    const s = { id: "cs_1", payment_status: "paid", client_reference_id: CLIENT.toUpperCase(), payment_link: "plink_1", customer: "cus_1",
      subscription: { id: "sub_1" }, customer_details: { email: "Guillaume@X.hk", name: "Guillaume Sejourne" }, amount_total: 180000, currency: "USD", livemode: true };
    expect(paymentFromSession(s, 1764950400)).toEqual({
      checkout_session_id: "cs_1", client_id: CLIENT, payment_link_id: "plink_1", customer_id: "cus_1", subscription_id: "sub_1",
      email: "guillaume@x.hk", name: "Guillaume Sejourne", amount_total: 180000, currency: "usd", livemode: true, paid_at: "2025-12-05T16:00:00.000Z",
    });
    expect(paymentFromSession({ ...s, payment_status: "unpaid" })).toBeNull();
    expect(paymentFromSession({ ...s, client_reference_id: "pas-un-dossier" })?.client_id).toBeNull();
  });

  it("messages sans tiret long", () => {
    const m = paymentMessage({ firstName: "Guillaume Sejourne", establishment: "Le Colvert", offer: { currency: "usd", setup_amount: 150000, monthly_amount: 30000 }, link: "https://buy.stripe.com/abc" });
    expect(m).toContain("Bonjour Guillaume,");
    expect(m).toContain("1 500 USD HT de mise en place, puis 300 USD HT par mois");
    const w = welcomeEmail({ firstName: "Guillaume", establishment: "Le <Colvert>", link: "https://x.test/bienvenue?invite=a&b" });
    expect(w.subject).toBe("Bienvenue chez Daftime : votre accès au tableau de bord de Le <Colvert>");
    expect(w.html).toContain("Le &lt;Colvert&gt;");
    expect(w.html).toContain("invite=a&amp;b");
    expect(w.text).toContain("valable 7 jours");
    for (const s of [m, w.html, w.text, w.subject]) expect(s).not.toContain("—");
  });
});
