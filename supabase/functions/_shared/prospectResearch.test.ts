import { describe, expect, it } from "vitest";
import { analyseProspect } from "./prospectAnalysis";
import {
  buildFiche, candidatesPrompt, cleanCandidates, cleanNames, cleanResearch, clip, findDuplicate, isWholeCountry, researchPrompt, restaurantKey, safePublicUrl, zoneOf,
  type BuildContext, type ExistingFiche,
} from "./prospectResearch";

// Relevé FICTIF : restaurant, patron, adresses et prix inventés (domaine réservé example.com).
const raw = () => ({
  found: true, closed: false, independent: true,
  restaurant: "Le Comptoir des Amis", type: "bistrot", city: "Lisboa", district: "Campo de Ourique", address: "12 Rua do Exemplo, 1350-000 Lisboa",
  website: "https://www.comptoirdesamis.example.com/", phone: "(+351) 210 000 000 / 910 000 000",
  owner_name: "Claire Martin", owner_first_name: "Claire", owner_role: "propriétaire",
  owner_evidence: { quote: "Claire Martin a ouvert son bistrot en 2021", url: "https://journal.example.com/claire-martin" },
  email: "Claire@ComptoirDesAmis.example.com", email_kind: "patron", email_url: "https://www.comptoirdesamis.example.com/contact",
  menu: {
    url: "https://www.comptoirdesamis.example.com/carte", service_pct: null,
    items: [
      { name: "Œuf mayonnaise", course: "entree", price: 6 }, { name: "Terrine maison", course: "entrée", price: 8 },
      { name: "Blanquette de veau", course: "plat", price: 18 }, { name: "Bavette à l'échalote", course: "plat", price: 20 }, { name: "Poisson du jour", course: "plat", price: 22 },
      { name: "Frites maison", course: "plat", price: 4 },
      { name: "Mousse au chocolat", course: "dessert", price: 7 }, { name: "Verre de vin", course: "boisson", price: 5 },
      { name: "Bouteille de vin", course: "boisson", price: 28 }, { name: "Ligne sans prix", course: "plat", price: "sur demande" },
    ],
  },
  hours: { url: "https://www.comptoirdesamis.example.com/", text: "Du mardi au samedi, midi et soir", days_per_week: 5, services: "midi et soir" },
  reviews: { rating: 4.6, count: 412, url: "https://www.google.com/maps/place/x" },
  seats: { value: null, url: null },
  size_hint: "petite salle et terrasse",
  open_evidence: { note: "publication du 20 décembre 2026", url: "https://www.instagram.com/comptoirdesamis" },
  doubts: null,
});
const ctx = (o: Partial<BuildContext> = {}): BuildContext => ({ market: "pt", mode: "noms", zone: "Lisbonne", asked: "Comptoir des Amis", today: new Date("2027-01-02T10:00:00Z"), emailCheck: "lu", ...o });
const build = (patch: Record<string, unknown> = {}, c: Partial<BuildContext> = {}) => buildFiche(cleanResearch({ ...raw(), ...patch }), ctx(c));

describe("le relevé nettoyé", () => {
  it("ne garde que les lignes de carte chiffrées et ramène l'e-mail en minuscules", () => {
    const r = cleanResearch(raw());
    expect(r.menu.items).toHaveLength(9);
    expect(r.email).toBe("claire@comptoirdesamis.example.com");
    expect(r.seats).toBeNull();
  });
  it("écarte une adresse de page qui n'est pas publique", () => {
    expect(safePublicUrl("https://restaurant.pt/contact")?.hostname).toBe("restaurant.pt");
    for (const bad of ["javascript:alert(1)", "http://127.0.0.1/", "http://localhost/x", "https://user:pass@site.pt/", "https://site.pt:8443/", "ftp://site.pt/", "https://intranet.local/"])
      expect(safePublicUrl(bad)).toBeNull();
    expect(cleanResearch({ ...raw(), email_url: "http://10.0.0.1/contact" }).email_url).toBeNull();
  });
  it("coupe un texte trop long entre deux mots, avec des points de suspension", () => {
    expect(clip("court", 20)).toBe("court");
    expect(clip("La carte du soir ne compte que trois plats (https://exemple.test/carte)", 50)).toBe("La carte du soir ne compte que trois plats…");
    expect(clip("x".repeat(100), 30)).toBe(`${"x".repeat(29)}…`);
    const r = cleanResearch({ ...raw(), doubts: "Les horaires se contredisent selon les pages. ".repeat(30) });
    expect(r.doubts!.length).toBeLessThanOrEqual(800);
    expect(r.doubts!.endsWith("…")).toBe(true);
    expect(r.doubts).not.toMatch(/\s…$/);
  });
  it("tient un relevé vide ou mal formé pour rien de lu", () => {
    const r = cleanResearch("n'importe quoi");
    expect(r.menu.items).toEqual([]);
    expect(r.email).toBeNull();
    expect(buildFiche(r, ctx()).ok).toBe(false);
  });
});

describe("la fiche construite", () => {
  it("calcule le ticket sur ce qui a été lu, hors taxes, sans les lignes qui ne sont pas une consommation", () => {
    const b = build();
    if (!b.ok) throw new Error(b.reason);
    // plat moyen 20 + ½ entrée 7 + ½ dessert 7 + boisson 5 = 32 ; ÷ 1,15 = 27,8 → 28 (frites et bouteille écartées)
    expect(b.row.hypotheses.ticket).toBe(28);
    expect(b.row.hypotheses.openDays).toBe(22);
    expect(b.row.sources.ticket).toEqual({ kind: "vu", note: "ta carte" });
    expect(b.row.sources.staff?.kind).toBe("suppose");
    expect(b.row.sources.otherFixed?.kind).toBe("repere");
    expect(analyseProspect(b.row.hypotheses).ok).toBe(true);
    expect(b.row.status).toBe("a_valider");
  });
  it("reprend le patron et son adresse avec leur page de preuve", () => {
    const b = build();
    if (!b.ok) throw new Error(b.reason);
    expect(b.row).toMatchObject({ restaurant: "Le Comptoir des Amis", owner_name: "Claire Martin", owner_first_name: "Claire", email: "claire@comptoirdesamis.example.com", email_kind: "patron", city: "Lisboa", phone: "+351 210 000 000" });
    expect(b.row.notes).toContain("Preuve : https://journal.example.com/claire-martin");
    expect(b.row.notes).toContain("Page relue le 2 janv. 2027 : l'adresse y est écrite.");
    expect(b.row.facts.map((f) => f.label)).toEqual(["Carte en ligne", "Horaires", "Avis Google"]);
    expect(b.row.facts[0]).toEqual({ label: "Carte en ligne", value: "Plats de 18 à 22 €", source: "comptoirdesamis.example.com" });
    expect(b.controls).toEqual([]);
  });
  it("ne reprend ni un e-mail ni un patron sans page de preuve, et le dit", () => {
    const b = build({ email_url: null, owner_evidence: null });
    if (!b.ok) throw new Error(b.reason);
    expect(b.row.email).toBeNull();
    expect(b.row.email_kind).toBeNull();
    expect(b.row.owner_name).toBeNull();
    expect(b.row.owner_first_name).toBeNull();
    expect(b.row.notes).toContain("Contrôle : une adresse e-mail a été proposée sans page de preuve : elle n'a pas été reprise.");
    expect(b.row.notes).toContain("Contrôle : un nom de patron a été proposé sans page de preuve : il n'a pas été repris.");
  });
  it("garde un patron connu par son seul prénom quand une page le montre, et le dit", () => {
    const b = build({ owner_name: null, owner_first_name: "Stan", owner_role: "fondateur et propriétaire.", owner_evidence: { quote: "we = Stan and Clémence", url: "https://www.comptoirdesamis.example.com/" } });
    if (!b.ok) throw new Error(b.reason);
    expect(b.row).toMatchObject({ owner_name: "Stan", owner_first_name: "Stan", email_kind: "patron" });
    expect(b.controls).toEqual(["seul le prénom du patron est lu (Stan), pas son nom de famille."]);
    expect(b.row.notes).toContain("Patron : Stan, fondateur et propriétaire. Preuve : https://www.comptoirdesamis.example.com/");
    // Sans page de preuve, le prénom seul tombe aussi.
    const none = build({ owner_name: null, owner_first_name: "Stan", owner_evidence: null });
    if (!none.ok) throw new Error(none.reason);
    expect(none.row.owner_name).toBeNull();
    expect(none.row.owner_first_name).toBeNull();
    expect(none.row.email_kind).toBe("general");
    expect(none.row.notes).toContain("Patron : non nommé, aucune page lue ne donne son nom.");
  });
  it("signale une adresse que la page citée ne montre pas", () => {
    const b = build({}, { emailCheck: "absent" });
    if (!b.ok) throw new Error(b.reason);
    expect(b.row.email).toBe("claire@comptoirdesamis.example.com");
    expect(b.controls.some((c) => c.includes("n'apparaît pas telle quelle sur la page citée"))).toBe(true);
  });
  it("ne reprend pas une adresse publiée dont le domaine ne reçoit plus de courrier", () => {
    const b = build({}, { emailDomainOk: false });
    if (!b.ok) throw new Error(b.reason);
    expect(b.row.email).toBeNull();
    expect(b.row.email_kind).toBeNull();
    expect(b.controls.some((c) => c.includes("son domaine ne reçoit plus de courrier"))).toBe(true);
    expect(b.row.notes).toContain("Adresse publiée non reprise : claire@comptoirdesamis.example.com");
    expect(build({}, { emailDomainOk: true }).ok && build({}, { emailDomainOk: null }).ok).toBe(true);
  });
  it("refuse une fiche sans prix lu, fermée ou introuvable", () => {
    expect(build({ menu: { url: null, items: [] } })).toMatchObject({ ok: false, reason: expect.stringContaining("Aucun prix lu") });
    expect(build({ closed: true })).toMatchObject({ ok: false, reason: expect.stringContaining("fermé définitivement") });
    expect(build({ found: false })).toMatchObject({ ok: false, reason: expect.stringContaining("Introuvable") });
  });
  it("écarte une chaîne quand c'est la recherche qui l'a proposée, la signale quand l'équipe l'a nommée", () => {
    expect(build({ independent: false }, { mode: "ville" }).ok).toBe(false);
    const named = build({ independent: false }, { mode: "noms" });
    expect(named.ok && named.controls.some((c) => c.includes("chaîne"))).toBe(true);
  });
  it("dit quand les jours, les boissons ou les places ne sont pas lus", () => {
    const b = build({ hours: { url: null, text: null, days_per_week: null, services: null }, menu: { ...raw().menu, items: raw().menu.items.filter((i) => i.course !== "boisson") } });
    if (!b.ok) throw new Error(b.reason);
    expect(b.row.hypotheses.openDays).toBe(26);
    expect(b.row.sources.openDays).toEqual({ kind: "suppose" });
    expect(b.row.sources.ticket).toEqual({ kind: "vu", note: "ta carte, hors boissons" });
    expect(b.row.hypotheses.seats).toBeUndefined();
    expect(b.row.notes).toContain("Places : 40 supposées d'après le type de lieu (indice : petite salle et terrasse).");
  });
  it("garde les places lues et leur source", () => {
    const b = build({ seats: { value: 48, url: "https://journal.example.com/claire-martin" } });
    if (!b.ok) throw new Error(b.reason);
    expect(b.row.hypotheses.seats).toBe(48);
    expect(b.row.sources.seats).toEqual({ kind: "vu", note: "journal.example.com" });
    expect(b.row.facts.at(-1)).toEqual({ label: "Salle", value: "48 places", source: "journal.example.com" });
  });
  it("ajoute à Hong Kong le service annoncé sur la carte, et pas ailleurs", () => {
    const menu = { ...raw().menu, service_pct: 10 };
    const hk = build({ menu, city: null }, { market: "hk", zone: "Hong Kong" });
    const pt = build({ menu });
    if (!hk.ok || !pt.ok) throw new Error("calcul impossible");
    expect(hk.row.hypotheses.ticket).toBe(40);   // 32 × 1,10 = 35,2 → arrondi à 10
    expect(hk.row.city).toBe("Hong Kong");
    expect(hk.row.notes).toContain("plus 10 % de service annoncé sur la carte");
    expect(pt.row.hypotheses.ticket).toBe(28);
  });
});

describe("le pays entier", () => {
  it("cherche dans la ville donnée, sinon dans tout le pays ; Hong Kong reste une ville", () => {
    expect(zoneOf("pt", " Porto ")).toBe("Porto");
    expect(zoneOf("pt", "")).toBe("Portugal");
    expect(zoneOf("ae", null)).toBe("Émirats arabes unis");
    expect(zoneOf("hk", "Macao")).toBe("Hong Kong");
    expect(isWholeCountry("pt", "Portugal")).toBe(true);
    expect(isWholeCountry("pt", "Porto")).toBe(false);
    expect(isWholeCountry("hk", "Hong Kong")).toBe(false);
    expect(zoneOf("pt", "Porto<script>1")).toBe("Porto script");
  });
  it("écrit la ville lue sur la fiche et prévient quand les repères viennent d'une autre ville", () => {
    const porto = build({ city: "Porto", district: "Baixa" }, { zone: "Portugal" });
    if (!porto.ok) throw new Error(porto.reason);
    expect(porto.row.city).toBe("Porto");
    expect(porto.row.batch).toBe("recherche-porto");
    expect(porto.controls[0]).toContain("les repères de salaires et de loyers viennent de Lisbonne : à Porto");
    // « Baixa » est un quartier de premier rang à Lisbonne seulement : à Porto, loyer au tarif courant.
    const lisbonne = build({ district: "Baixa" });
    if (!lisbonne.ok) throw new Error(lisbonne.reason);
    expect(porto.row.hypotheses.rent).toBeLessThan(lisbonne.row.hypotheses.rent);
    expect(lisbonne.controls).toEqual([]);
  });
  it("prend la ville de la demande quand le relevé ne la donne pas", () => {
    const b = build({ city: null }, { market: "ae", zone: "Abu Dhabi" });
    if (!b.ok) throw new Error(b.reason);
    expect(b.row.city).toBe("Abu Dhabi");
    expect(b.row.hypotheses.currency).toBe("AED");
  });
  it("adresse la recherche à la ville ou au pays", () => {
    expect(researchPrompt("Chez Test", "pt", "Porto").user).toContain("Ville : Porto (Portugal)");
    expect(researchPrompt("Chez Test", "pt", "Portugal").user).toContain("Pays : Portugal");
    expect(candidatesPrompt("ae", "Émirats arabes unis", 4, ["Déjà Vu"], "bord de mer").system).toContain("dans tout le pays (Émirats arabes unis)");
    expect(candidatesPrompt("ae", "Abu Dhabi", 4, ["Déjà Vu"], "bord de mer").user).toContain("Déjà connus, à ne pas proposer : Déjà Vu");
  });
});

describe("déjà une fiche ?", () => {
  const existing: ExistingFiche[] = [
    { id: "1", restaurant: "Le Comptoir des Amis", city: "Lisbonne", website: "https://www.comptoirdesamis.example.com", email: "contact@comptoirdesamis.example.com", market: "pt", status: "envoye" },
    { id: "2", restaurant: "Casa Azul", city: "Porto", website: "https://www.instagram.com/casaazul", email: null, market: "pt", status: "a_valider" },
  ];
  it("reconnaît un nom malgré les accents, l'article et « restaurant »", () => {
    expect(restaurantKey("Restaurant Le Comptoir des Amis (Campo de Ourique)")).toBe(restaurantKey("comptoir des amis"));
    expect(findDuplicate({ restaurant: "Comptoir des Amis" }, "pt", existing)?.on).toBe("nom");
    expect(findDuplicate({ restaurant: "Comptoir des Amis", city: "Lisboa" }, "pt", existing)?.fiche.id).toBe("1");
  });
  it("ne confond pas deux restaurants du même nom dans deux villes ou deux pays", () => {
    expect(findDuplicate({ restaurant: "Comptoir des Amis", city: "Porto" }, "pt", existing)).toBeNull();
    expect(findDuplicate({ restaurant: "Comptoir des Amis" }, "ae", existing)).toBeNull();
  });
  it("reconnaît le même site ou le même e-mail, sauf sur un hébergeur partagé", () => {
    expect(findDuplicate({ restaurant: "Autre Nom", website: "http://comptoirdesamis.example.com/carte" }, "pt", existing)?.on).toBe("site");
    expect(findDuplicate({ restaurant: "Autre Nom", email: "CONTACT@comptoirdesamis.example.com" }, "ae", existing)?.on).toBe("e-mail");
    expect(findDuplicate({ restaurant: "Autre Nom", website: "https://www.instagram.com/autrenom" }, "pt", existing)).toBeNull();
  });
});

describe("la demande", () => {
  it("nettoie les noms saisis : un par ligne, sans doublon", () => {
    expect(cleanNames("Chez Test\n\n  chez test \nLe Zinc\nX")).toEqual(["Chez Test", "Le Zinc"]);
  });
  it("ne garde que les candidats qui portent une page de preuve", () => {
    const list = cleanCandidates({ candidates: [
      { restaurant: "Chez Test", city: "Porto", evidence: { quote: "tenu par un Français", url: "https://journal.example.com/a" } },
      { restaurant: "Sans Preuve", evidence: { quote: "on dit que", url: null } },
      { restaurant: "chez test", evidence: { quote: "doublon", url: "https://journal.example.com/b" } },
    ] });
    expect(list.map((c) => c.restaurant)).toEqual(["Chez Test"]);
    expect(list[0].city).toBe("Porto");
  });
});
