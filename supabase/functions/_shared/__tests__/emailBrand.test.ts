// @vitest-environment node
// Gabarit commun des e-mails : les trois e-mails de la plateforme portent le même habillage, à la charte Daftime.
import { describe, expect, it } from "vitest";
import { MAIL, MAIL_LOGO, mailButton, mailShell } from "../emailBrand.ts";
import { reportReadyEmail } from "../reportNotice.ts";
import { reminderEmail } from "../docRequests.ts";
import { welcomeEmail } from "../payments.ts";

const mails = {
  rapport: reportReadyEmail({ firstName: "Camille", establishment: "Le Pavillon", period: "2026-11-01", points: ["Un", "Deux", "Trois"], link: "https://x.test/espace" }).html,
  relance: reminderEmail({ firstName: "Camille", establishment: "Le Pavillon", link: "https://x.test/depot/t", missing: [{ label: "Relevé bancaire", required: true }, { label: "Inventaire", required: false }] }).html,
  bienvenue: welcomeEmail({ firstName: "Camille", establishment: "Le Pavillon", link: "https://x.test/bienvenue?invite=a" }).html,
};
/** Ce qui entoure le corps : tout jusqu'à la cellule du corps, puis le pied. */
const frame = (html: string) => [html.slice(0, html.indexOf("<p ")), html.slice(html.lastIndexOf("</td></tr>\n<tr><td"))];

describe("gabarit des e-mails", () => {
  it("même bandeau et même pied dans les trois e-mails", () => {
    const [a, b, c] = Object.values(mails).map(frame);
    expect(b).toEqual(a);
    expect(c).toEqual(a);
    expect(a[0]).toContain(`background:${MAIL.nuit}`);
    expect(a[0]).toContain(`src="${MAIL_LOGO}"`);
    expect(a[0]).toContain('alt="Daftime"');
    expect(a[1]).toContain("Daftime Advisory · Direction financière externalisée");
  });
  it("couleurs de la charte seulement : plus de bleu, de jaune ni de gris de l'ancienne identité", () => {
    const allowed = new Set(Object.values(MAIL).map((c) => c.toLowerCase()));
    for (const html of Object.values(mails)) {
      for (const c of html.match(/#[0-9a-fA-F]{6}\b/g) ?? []) expect(allowed.has(c.toLowerCase()), c).toBe(true);
      expect(html).not.toMatch(/box-shadow|border-radius:(?!4px)/);
    }
  });
  it("un seul bouton, bleu marine, vers le lien échappé", () => {
    for (const html of Object.values(mails)) expect(html.match(/<a /g)?.length).toBe(1);
    const b = mailButton("https://x.test/?a=1&b=2", "Ouvrir <ici>");
    expect(b).toContain('href="https://x.test/?a=1&amp;b=2"');
    expect(b).toContain("Ouvrir &lt;ici&gt;");
    expect(b).toContain(`background:${MAIL.marine}`);
    expect(mailShell("<p>corps</p>")).toContain("<p>corps</p>");
  });
});
