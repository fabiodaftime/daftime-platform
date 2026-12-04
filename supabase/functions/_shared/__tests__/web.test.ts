import { describe, expect, it } from "vitest";
import { htmlToText, isPublicHttpUrl, normalizeUrl, pickLinks } from "../web";
import { divergenceHints } from "../docKinds";

describe("lecture du site du client", () => {
  it("normalise l'adresse et refuse ce qui n'est pas un site public", () => {
    expect(normalizeUrl("lecolvert.hk")).toBe("https://lecolvert.hk/");
    expect(normalizeUrl(" https://lecolvert.hk/menu ")).toBe("https://lecolvert.hk/menu");
    expect(isPublicHttpUrl("https://lecolvert.hk")).toBe(true);
    for (const bad of ["http://localhost:3000", "http://127.0.0.1", "http://10.0.0.5/x", "http://192.168.1.1", "ftp://x.com", "file:///etc/passwd", "http://169.254.169.254/latest"])
      expect(isPublicHttpUrl(bad), bad).toBe(false);
  });
  const html = `<html><head><title>Le Colvert — Bistrot français</title><meta name="description" content="Bistrot de 60 places à Central.">
    <style>.x{color:red}</style><script>var secret = 1;</script></head>
    <body><nav><a href="/menu">La carte</a><a href="/about">À propos</a><a href="https://instagram.com/lecolvert">Instagram</a>
    <a href="/contact">Contact</a><a href="/menu">La carte</a><a href="mailto:hello@lecolvert.hk">Écrire</a><a href="/legal/privacy">Confidentialité</a></nav>
    <h1>Bienvenue</h1><p>Ouvert du mardi au dimanche,&nbsp;12h&ndash;23h.</p></body></html>`;
  it("garde le texte utile, sans scripts ni styles", () => {
    const t = htmlToText(html, 2000);
    expect(t).toContain("Le Colvert — Bistrot français");
    expect(t).toContain("Bistrot de 60 places à Central.");
    expect(t).toContain("Ouvert du mardi au dimanche");
    expect(t).not.toContain("secret");
    expect(t).not.toContain("color:red");
    expect(htmlToText(html, 40).length).toBeLessThanOrEqual(40);
  });
  it("choisit les pages utiles du même site, sans doublon", () => {
    const links = pickLinks(html, "https://lecolvert.hk/");
    expect(links).toEqual(expect.arrayContaining(["https://lecolvert.hk/menu", "https://lecolvert.hk/about", "https://lecolvert.hk/contact"]));
    expect(links.filter((l) => l.endsWith("/menu"))).toHaveLength(1);
    expect(links.some((l) => /instagram|mailto|privacy/.test(l))).toBe(false);
    expect(links.length).toBeLessThanOrEqual(4);
  });
});

describe("comment trancher un écart (Audit)", () => {
  it("banque contre document du mois : décaissements contre charges", () => {
    const h = divergenceHints("payroll", ["payroll", "bank"], "restaurant").join(" ");
    expect(h).toMatch(/banque|relevé/i);
  });
  it("achats contre inventaire : achats ≠ consommations", () => {
    const h = divergenceHints("food_cost", ["inventory", "purchases"], "restaurant").join(" ");
    expect(h).toMatch(/inventaire/i);
    expect(h).toMatch(/achats/i);
  });
  it("donne toujours au moins une piste", () => {
    expect(divergenceHints("ca", ["pos", "pos"], "restaurant").length).toBeGreaterThan(0);
    expect(divergenceHints("energy", ["other", "other"], "restaurant").length).toBeGreaterThan(0);
  });
});
