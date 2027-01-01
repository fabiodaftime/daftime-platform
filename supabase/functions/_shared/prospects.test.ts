import { describe, expect, it } from "vitest";
import type { ProspectHypotheses } from "./prospectAnalysis.ts";
import {
  analysisOf,
  analysisUrl,
  cleanAdjusted,
  effectiveHypotheses,
  emailDraft,
  formalNote,
  isExpired,
  LINK_DAYS,
  money,
  PROSPECT_STATUSES,
  PROSPECT_TOKEN_RE,
  prospectStats,
  prospectStep,
  prospectView,
  toPublic,
  type ProspectRow,
} from "./prospects.ts";

/** Le Comptoir, exemple fictif du brouillon de campagne : 87 couverts par jour, fourchette 75 à 100. */
const comptoir: ProspectHypotheses = {
  currency: "EUR",
  ticket: 32,
  openDays: 26,
  foodCostPct: 30,
  staff: 34000,
  rent: 8000,
  otherFixed: 8700,
};

const TOKEN = "Zk3v9QpLx7Rt2WmYb8NcHd4JfGs6TuAe";

/** Une fiche complète, telle qu'elle sort de la table `prospects`. */
function prospect(over: Partial<ProspectRow> = {}): ProspectRow {
  return {
    id: "6d0f4a2e-0000-4000-8000-000000000001",
    created_at: "2027-01-02T08:00:00Z",
    updated_at: "2027-01-02T08:00:00Z",
    token: TOKEN,
    batch: "pilote-lisbonne",
    market: "pt",
    city: "Lisbonne",
    language: "fr",
    restaurant: "Le Comptoir",
    owner_name: "Marc Durand",
    owner_first_name: "Marc",
    email: "marc@lecomptoir.example",
    email_kind: "patron",
    phone: "+351 912 345 678",
    website: "https://lecomptoir.example",
    address: "12 rua das Flores",
    district: "Chiado",
    facts: [{ label: "Ouverture", value: "6 jours sur 7", source: "fiche Google" }],
    hypotheses: comptoir,
    sources: {
      ticket: { kind: "vu", note: "ta carte" },
      openDays: { kind: "vu", note: "tes horaires" },
      foodCostPct: { kind: "repere" },
      staff: { kind: "suppose" },
      rent: { kind: "suppose" },
      otherFixed: { kind: "suppose" },
    },
    email_subject: null,
    email_body: null,
    status: "a_valider",
    validated_at: null,
    validated_by: null,
    sent_at: null,
    followup_count: 0,
    last_email_at: null,
    expires_at: null,
    paper_given_at: null,
    opened_at: null,
    adjusted: null,
    adjusted_at: null,
    booking_clicked_at: null,
    callback_requested_at: null,
    callback_phone: null,
    deposit_at: null,
    pdf_requested_at: null,
    pdf_email: null,
    replied_at: null,
    unsubscribed_at: null,
    handled_at: null,
    handled_by: null,
    lead_id: null,
    notes: "Note interne : patron rencontré au salon.",
    ...over,
  };
}

const T = "2027-01-05T10:00:00Z";

describe("cleanAdjusted", () => {
  it("lit les décimales à virgule et les espaces de milliers", () => {
    expect(cleanAdjusted({ covers: "95", ticket: "34,5", rent: "9 250,50", staff: 31000 })).toEqual({
      ok: true,
      value: { covers: 95, ticket: 34.5, rent: 9250.5, staff: 31000 },
    });
  });

  it("ignore les champs vides et les clés qui ne sont pas des chiffres du patron", () => {
    expect(cleanAdjusted({ covers: "", ticket: null, rent: undefined, staff: "30000", action: "adjust", token: TOKEN })).toEqual({
      ok: true,
      value: { staff: 30000 },
    });
  });

  it("arrondit les couverts à l'unité et les montants au centime", () => {
    expect(cleanAdjusted({ covers: 94.6, ticket: 34.567 })).toEqual({ ok: true, value: { covers: 95, ticket: 34.57 } });
  });

  it("refuse l'ensemble quand un chiffre est hors bornes, en nommant le champ", () => {
    expect(cleanAdjusted({ covers: 0, ticket: 30 })).toEqual({ ok: false, error: "Chiffre à revoir : couverts par jour." });
    expect(cleanAdjusted({ covers: 3001 })).toEqual({ ok: false, error: "Chiffre à revoir : couverts par jour." });
    expect(cleanAdjusted({ ticket: "abc" })).toEqual({ ok: false, error: "Chiffre à revoir : ticket moyen." });
    expect(cleanAdjusted({ rent: -1 })).toEqual({ ok: false, error: "Chiffre à revoir : loyer." });
    expect(cleanAdjusted({ covers: 90, staff: 100000001 })).toEqual({ ok: false, error: "Chiffre à revoir : salaires." });
  });

  it("accepte un loyer ou des salaires à zéro (bornes incluses)", () => {
    expect(cleanAdjusted({ rent: 0, staff: "0" })).toEqual({ ok: true, value: { rent: 0, staff: 0 } });
  });

  it("lit les trois chiffres de « Plus de précision » : places, autres charges, rémunération", () => {
    expect(cleanAdjusted({ seats: "41,6", otherFixed: "6 500", ownerPay: "3000" })).toEqual({
      ok: true,
      value: { seats: 42, otherFixed: 6500, ownerPay: 3000 },
    });
    // Zéro est une réponse pour les autres charges et la rémunération, pas pour les places.
    expect(cleanAdjusted({ otherFixed: 0, ownerPay: 0 })).toEqual({ ok: true, value: { otherFixed: 0, ownerPay: 0 } });
    expect(cleanAdjusted({ seats: 0 })).toEqual({ ok: false, error: "Chiffre à revoir : places assises." });
    expect(cleanAdjusted({ ownerPay: -5 })).toEqual({ ok: false, error: "Chiffre à revoir : votre rémunération." });
  });

  it("refuse quand aucun chiffre n'est donné", () => {
    const none = { ok: false, error: "Aucun chiffre reçu." };
    expect(cleanAdjusted({})).toEqual(none);
    expect(cleanAdjusted({ covers: "", ticket: null })).toEqual(none);
    expect(cleanAdjusted({ autre: 12 })).toEqual(none);
    expect(cleanAdjusted(null)).toEqual(none);
    expect(cleanAdjusted("95")).toEqual(none);
  });
});

describe("effectiveHypotheses et analysisOf", () => {
  it("sans chiffre du patron : hypotheses de départ, fourchette ouverte", () => {
    const e = effectiveHypotheses(prospect());
    expect(e.hypotheses).toEqual({ ...comptoir, covers: null });
    expect(e.calc).toEqual({ staff: "suppose", rent: "suppose" });
    const a = analysisOf(prospect());
    if (!a.ok) throw new Error(a.reason);
    expect(a.range).toEqual({ low: 75, high: 100, exact: false });
    expect(a.coversDeclared).toBe(false);
  });

  it("le loyer et les salaires du patron referment la fourchette", () => {
    const p = prospect({ adjusted: { rent: 9000, staff: 30000 } });
    const e = effectiveHypotheses(p);
    expect(e.hypotheses.rent).toBe(9000);
    expect(e.hypotheses.staff).toBe(30000);
    expect(e.hypotheses.ticket).toBe(32);
    expect(e.sources.rent).toEqual({ kind: "declare" });
    expect(e.sources.staff).toEqual({ kind: "declare" });
    expect(e.sources.ticket).toEqual({ kind: "vu", note: "ta carte" });
    expect(e.calc).toEqual({ staff: "declare", rent: "declare" });
    const a = analysisOf(p);
    if (!a.ok) throw new Error(a.reason);
    // (30 000 + 9 000 + 8 700) ÷ (22,4 × 26) = 81,9 couverts par jour.
    expect(a.fixedCosts).toBe(47700);
    expect(a.range).toEqual({ low: 82, high: 82, exact: true });
  });

  it("un seul des deux saisi : la fourchette reste ouverte", () => {
    const a = analysisOf(prospect({ adjusted: { rent: 9000 } }));
    if (!a.ok) throw new Error(a.reason);
    expect(a.range.exact).toBe(false);
    expect(effectiveHypotheses(prospect({ adjusted: { rent: 9000 } })).calc).toEqual({ staff: "suppose", rent: "declare" });
  });

  it("le ticket et les couverts du patron passent dans le calcul", () => {
    const p = prospect({ adjusted: { ticket: 36, covers: 110 } });
    const e = effectiveHypotheses(p);
    expect(e.hypotheses.ticket).toBe(36);
    expect(e.hypotheses.covers).toBe(110);
    expect(e.sources.ticket).toEqual({ kind: "declare" });
    const a = analysisOf(p);
    if (!a.ok) throw new Error(a.reason);
    expect(a.coversDeclared).toBe(true);
    expect(a.referenceCovers).toBe(110);
    expect(a.safetyMargin).not.toBeNull();
  });

  it("une saisie en cours (override) l'emporte sur les chiffres enregistrés, sans les effacer", () => {
    const p = prospect({ adjusted: { rent: 9000, covers: 90 } });
    const e = effectiveHypotheses(p, { rent: 9500, staff: 30000 });
    expect(e.hypotheses.rent).toBe(9500);
    expect(e.hypotheses.staff).toBe(30000);
    expect(e.hypotheses.covers).toBe(90);
    const a = analysisOf(p, { rent: 9500, staff: 30000 });
    if (!a.ok) throw new Error(a.reason);
    expect(a.range.exact).toBe(true);
  });

  it("ne modifie ni les hypothèses ni les sources de la fiche", () => {
    const p = prospect({ adjusted: { rent: 9000, staff: 30000, ticket: 36 } });
    effectiveHypotheses(p);
    expect(p.hypotheses).toEqual(comptoir);
    expect(p.sources.rent).toEqual({ kind: "suppose" });
    expect(p.sources.ticket).toEqual({ kind: "vu", note: "ta carte" });
  });
});

describe("toPublic", () => {
  it("rend la fiche publique, et rien d'autre", () => {
    const pub = toPublic(prospect({ adjusted: { covers: 95 }, expires_at: "2027-02-04T10:00:00Z" }));
    expect(Object.keys(pub).sort()).toEqual([
      "adjusted", "callbackRequested", "city", "deposited", "expiresAt", "facts", "firstName", "hypotheses",
      "language", "market", "pdfRequested", "reachable", "restaurant", "sources",
    ]);
    expect(pub.reachable).toBe(true);
    expect(toPublic(prospect({ email: null })).reachable).toBe(false);
    expect(pub.restaurant).toBe("Le Comptoir");
    expect(pub.firstName).toBe("Marc");
    expect(pub.adjusted).toEqual({ covers: 95 });
    expect(pub.expiresAt).toBe("2027-02-04T10:00:00Z");
    expect(pub.callbackRequested).toBe(false);
    expect(pub.deposited).toBe(false);
  });

  it("ne laisse fuir ni e-mail, ni téléphone, ni note interne, ni jeton", () => {
    const pub = toPublic(prospect({ callback_requested_at: T, callback_phone: "+351 999 888 777", deposit_at: T, lead_id: "lead-1" }));
    for (const key of ["email", "email_kind", "phone", "callback_phone", "notes", "token", "owner_name", "lead_id", "id", "email_body"]) {
      expect(pub).not.toHaveProperty(key);
    }
    const text = JSON.stringify(pub);
    for (const secret of ["marc@lecomptoir.example", "912 345 678", "999 888 777", "Note interne", TOKEN, "Durand", "lead-1"]) {
      expect(text).not.toContain(secret);
    }
    // Les demandes sont rendues en oui / non, sans leur date ni leur numéro.
    expect(pub.callbackRequested).toBe(true);
    expect(pub.deposited).toBe(true);
  });

  it("rend des listes vides plutôt que null quand la fiche n'a ni faits ni sources", () => {
    const pub = toPublic(prospect({ facts: null as unknown as ProspectRow["facts"], sources: null as unknown as ProspectRow["sources"] }));
    expect(pub.facts).toEqual([]);
    expect(pub.sources).toEqual({});
  });
});

describe("jeton et validité du lien", () => {
  it("n'accepte que des jetons de 32 à 64 caractères base64url", () => {
    expect(PROSPECT_TOKEN_RE.test(TOKEN)).toBe(true);
    expect(PROSPECT_TOKEN_RE.test("a".repeat(64))).toBe(true);
    expect(PROSPECT_TOKEN_RE.test("a".repeat(31))).toBe(false);
    expect(PROSPECT_TOKEN_RE.test("a".repeat(65))).toBe(false);
    expect(PROSPECT_TOKEN_RE.test(`${"a".repeat(31)}/`)).toBe(false);
    expect(PROSPECT_TOKEN_RE.test(`${"a".repeat(32)}\n`)).toBe(false);
  });

  it("un lien sans date de fin n'expire pas ; il expire une fois la date passée", () => {
    const now = new Date(T);
    expect(isExpired({ expires_at: null }, now)).toBe(false);
    expect(isExpired({ expires_at: "2027-01-05T09:59:59Z" }, now)).toBe(true);
    expect(isExpired({ expires_at: "2027-01-05T10:00:01Z" }, now)).toBe(false);
    const sent = new Date("2027-01-01T10:00:00Z");
    const end = new Date(sent.getTime() + LINK_DAYS * 86_400_000).toISOString();
    expect(isExpired({ expires_at: end }, new Date("2027-01-30T10:00:00Z"))).toBe(false);
    expect(isExpired({ expires_at: end }, new Date("2027-02-01T10:00:00Z"))).toBe(true);
  });

  it("construit l'adresse publique de l'analyse", () => {
    expect(analysisUrl("https://www.daftime-advisory-platform.com/", TOKEN)).toBe(`https://www.daftime-advisory-platform.com/analyse/${TOKEN}`);
    expect(analysisUrl("https://exemple.test", TOKEN)).toBe(`https://exemple.test/analyse/${TOKEN}`);
  });
});

describe("prospectView", () => {
  it("range chaque statut dans sa vue", () => {
    expect(prospectView(prospect({ status: "a_valider" }))).toBe("a_valider");
    expect(prospectView(prospect({ status: "valide" }))).toBe("en_cours");
    expect(prospectView(prospect({ status: "envoye", sent_at: T }))).toBe("en_cours");
    expect(prospectView(prospect({ status: "archive", sent_at: T }))).toBe("clos");
    expect(prospectView(prospect({ status: "ecarte" }))).toBe("clos");
    expect(prospectView(prospect({ status: "stop", sent_at: T }))).toBe("clos");
  });

  it("une demande de rappel ou un dépôt non traité passe en « à traiter », jusqu'à ce que l'équipe l'ait traité", () => {
    expect(prospectView(prospect({ status: "envoye", sent_at: T, callback_requested_at: T }))).toBe("a_traiter");
    expect(prospectView(prospect({ status: "envoye", sent_at: T, deposit_at: T }))).toBe("a_traiter");
    expect(prospectView(prospect({ status: "archive", sent_at: T, deposit_at: T }))).toBe("a_traiter");
    expect(prospectView(prospect({ status: "envoye", sent_at: T, callback_requested_at: T, handled_at: T }))).toBe("en_cours");
    expect(prospectView(prospect({ status: "archive", sent_at: T, deposit_at: T, handled_at: T }))).toBe("clos");
  });

  it("une fiche écartée ou en stop reste close, même avec une demande en attente", () => {
    expect(prospectView(prospect({ status: "stop", sent_at: T, callback_requested_at: T }))).toBe("clos");
    expect(prospectView(prospect({ status: "ecarte", deposit_at: T }))).toBe("clos");
  });

  it("couvre tous les statuts", () => {
    for (const status of PROSPECT_STATUSES) {
      expect(["a_valider", "en_cours", "a_traiter", "clos"]).toContain(prospectView(prospect({ status })));
    }
  });
});

describe("prospectStep", () => {
  it("donne l'étape la plus avancée", () => {
    expect(prospectStep(prospect())).toBe("a_valider");
    expect(prospectStep(prospect({ status: "valide" }))).toBe("pret");
    expect(prospectStep(prospect({ status: "envoye", sent_at: T }))).toBe("envoye");
    expect(prospectStep(prospect({ status: "valide", paper_given_at: T }))).toBe("envoye");
    expect(prospectStep(prospect({ status: "envoye", sent_at: T, opened_at: T }))).toBe("ouvert");
    expect(prospectStep(prospect({ status: "envoye", sent_at: T, opened_at: T, adjusted_at: T }))).toBe("ajuste");
    expect(prospectStep(prospect({ status: "envoye", sent_at: T, opened_at: T, adjusted_at: T, booking_clicked_at: T }))).toBe("rdv");
    // Le PDF téléchargé passe devant l'ajustement, derrière le clic sur le rendez-vous.
    expect(prospectStep(prospect({ status: "envoye", sent_at: T, adjusted_at: T, pdf_requested_at: T }))).toBe("pdf");
    expect(prospectStep(prospect({ status: "envoye", sent_at: T, pdf_requested_at: T, booking_clicked_at: T }))).toBe("rdv");
    expect(prospectStep(prospect({ status: "envoye", sent_at: T, booking_clicked_at: T, callback_requested_at: T }))).toBe("rappel");
    expect(prospectStep(prospect({ status: "envoye", sent_at: T, callback_requested_at: T, deposit_at: T }))).toBe("depot");
  });

  it("une fiche écartée, archivée ou en stop est close, quoi qu'elle ait fait avant", () => {
    expect(prospectStep(prospect({ status: "ecarte" }))).toBe("clos");
    expect(prospectStep(prospect({ status: "archive", sent_at: T, opened_at: T }))).toBe("clos");
    expect(prospectStep(prospect({ status: "stop", sent_at: T, deposit_at: T }))).toBe("clos");
  });
});

describe("prospectStats", () => {
  it("compte par lot, lots triés par nom", () => {
    const rows = [
      prospect({ batch: "pilote-lisbonne" }),
      prospect({ batch: "pilote-lisbonne", status: "envoye", sent_at: T }),
      prospect({ batch: "pilote-lisbonne", status: "envoye", sent_at: T, opened_at: T, pdf_requested_at: T, pdf_email: "patron@exemple.test" }),
      // A ajusté sans que l'ouverture ait été notée : compté ouvert quand même.
      prospect({ batch: "pilote-lisbonne", status: "envoye", sent_at: T, adjusted_at: T, booking_clicked_at: T }),
      prospect({ batch: "pilote-lisbonne", status: "envoye", sent_at: T, opened_at: T, callback_requested_at: T, deposit_at: T }),
      prospect({ batch: "pilote-lisbonne", status: "stop", sent_at: T, opened_at: T }),
      prospect({ batch: "pilote-dubai", market: "ae", status: "valide", paper_given_at: T }),
      prospect({ batch: "pilote-dubai", market: "ae", status: "ecarte" }),
    ];
    expect(prospectStats(rows)).toEqual([
      { batch: "pilote-dubai", total: 2, aValider: 0, envoyes: 1, ouverts: 0, ajustes: 0, pdfs: 0, rdv: 0, rappels: 0, depots: 0, stops: 0 },
      { batch: "pilote-lisbonne", total: 6, aValider: 1, envoyes: 5, ouverts: 4, ajustes: 1, pdfs: 1, rdv: 1, rappels: 1, depots: 1, stops: 1 },
    ]);
  });

  it("ne rend rien sans fiche", () => {
    expect(prospectStats([])).toEqual([]);
  });
});

describe("formalNote", () => {
  it("passe au « vous » les notes de source saisies au tutoiement", () => {
    expect(formalNote("ta carte sans boissons")).toBe("votre carte sans boissons");
    expect(formalNote("tes horaires")).toBe("vos horaires");
    expect(formalNote("ton site et tes avis clients")).toBe("votre site et vos avis clients");
    expect(formalNote("Ta carte (presse)")).toBe("Votre carte (presse)");
  });

  it("laisse intact ce qui n'est pas un tutoiement", () => {
    expect(formalNote("votre carte")).toBe("votre carte");
    expect(formalNote("carte en livraison")).toBe("carte en livraison");
    expect(formalNote("estimation du quartier")).toBe("estimation du quartier");
    expect(formalNote("photos du comptoir")).toBe("photos du comptoir");
    expect(formalNote(null)).toBe("");
  });
});

describe("emailDraft", () => {
  const url = analysisUrl("https://www.daftime-advisory-platform.com", TOKEN);

  it("prépare l'e-mail du Comptoir : fourchette en objet, lien, mot pour ne plus rien recevoir", () => {
    const draft = emailDraft(prospect(), url);
    if (!draft) throw new Error("e-mail attendu");
    expect(draft.subject).toBe("Le Comptoir : 75 à 100 couverts par jour ?");
    expect(draft.body).toContain(url);
    expect(draft.body).not.toContain("stop");
    expect(draft.body.startsWith("Bonjour Marc,\n")).toBe(true);
    expect(draft.body).toContain("entre 75 et 100 couverts par jour");
    expect(draft.body).toContain("Vous ouvrez 6 jours sur 7");
    expect(draft.body).toMatch(/ticket moyen autour de 32\s€/);
  });

  it("vouvoie le patron : premier contact à froid, aucun tutoiement dans le texte", () => {
    const draft = emailDraft(prospect(), url);
    if (!draft) throw new Error("e-mail attendu");
    expect(draft.body).toContain("Je me suis permis de préparer une analyse chiffrée de Le Comptoir. La voici : ");
    expect(draft.body).not.toContain("demander votre avis");
    expect(draft.body.endsWith("\n\nBien cordialement,")).toBe(true);
    expect(draft.body).not.toMatch(/(^|[^\p{L}])(tu|te|toi|ton|ta|tes)(?=[^\p{L}]|$)/iu);
    expect(draft.body).not.toMatch(/(^|[^\p{L}])t['’]/iu);
  });

  it("se termine sur « Bien cordialement, » sans nom ni titre : la signature est celle de Gmail", () => {
    const draft = emailDraft(prospect(), url);
    if (!draft) throw new Error("e-mail attendu");
    expect(draft.body.split("\n").at(-1)).toBe("Bien cordialement,");
    expect(draft.body).not.toContain("Fabio Vieira");
    expect(draft.body).not.toContain("Daftime Advisory");
    expect(draft.body.toLowerCase()).not.toContain("cofondateur");
    expect(draft.body.toLowerCase()).not.toContain("directeur financier");
  });

  it("n'emploie aucun tiret cadratin, ni en objet ni dans le texte", () => {
    const draft = emailDraft(prospect(), url);
    if (!draft) throw new Error("e-mail attendu");
    expect(draft.subject).not.toContain("—");
    expect(draft.body).not.toContain("—");
  });

  it("n'annonce aucun chiffre d'affaires et ne montre ni e-mail ni téléphone de la fiche", () => {
    const draft = emailDraft(prospect(), url);
    if (!draft) throw new Error("e-mail attendu");
    expect(draft.body.toLowerCase()).not.toContain("chiffre d'affaires");
    expect(draft.body).not.toContain("marc@lecomptoir.example");
    expect(draft.body).not.toContain("912 345 678");
  });

  it("salue sans prénom quand il n'est pas connu", () => {
    const draft = emailDraft(prospect({ owner_first_name: null }), url);
    expect(draft?.body.startsWith("Bonjour,\n")).toBe(true);
    expect(emailDraft(prospect({ owner_first_name: "  " }), url)?.body.startsWith("Bonjour,\n")).toBe(true);
  });

  it("part toujours des hypothèses de départ, pas des chiffres déjà saisis par le patron", () => {
    const draft = emailDraft(prospect({ adjusted: { rent: 9000, staff: 30000, covers: 120 } }), url);
    expect(draft?.subject).toBe("Le Comptoir : 75 à 100 couverts par jour ?");
  });

  it("ne prépare rien quand le point mort ne peut pas être calculé", () => {
    expect(emailDraft(prospect({ hypotheses: { ...comptoir, ticket: 0 } }), url)).toBeNull();
  });
});

describe("money", () => {
  it("arrondit à l'unité, sépare les milliers et écrit € pour l'euro", () => {
    expect(money(32, "EUR")).toMatch(/^32\s€$/);
    expect(money(50700.4, "EUR")).toMatch(/^50\s700\s€$/);
    expect(money(1234567, "AED")).toMatch(/^1\s234\s567\sAED$/);
    expect(money(-9932, "HKD")).toMatch(/^-9\s932\sHKD$/);
  });
});

describe("chiffres du patron sur un point mort détaillé", () => {
  const detailed = {
    hypotheses: {
      currency: "EUR", ticket: 32, openDays: 26, foodCostPct: 30, staff: 34000, rent: 8000, otherFixed: 7700,
      energy: 3000, admin: 2000, upkeep: 1500, marketing: 1200, paymentPct: 1.5, seats: 60, ownerPay: 4000,
    },
    sources: {
      otherFixed: { kind: "repere" as const, note: "détail en page 2" }, energy: { kind: "repere" as const, note: "4 % des ventes" },
      seats: { kind: "vu" as const, note: "ton site" }, ownerPay: { kind: "repere" as const },
    },
    adjusted: null,
  };

  it("garde le détail tant que le patron n'a pas donné son total", () => {
    const e = effectiveHypotheses(detailed);
    expect(e.hypotheses.energy).toBe(3000);
    expect(e.hypotheses.otherFixed).toBe(7700);
    expect(e.hypotheses.seats).toBe(60);
    expect(e.hypotheses.ownerPay).toBe(4000);
  });

  it("recale le total sur le détail quand les deux ne disent plus la même chose", () => {
    const e = effectiveHypotheses({ ...detailed, hypotheses: { ...detailed.hypotheses, otherFixed: 12345 } });
    expect(e.hypotheses.otherFixed).toBe(7700);
  });

  it("remplace le détail par le total du patron, sans laisser de ligne comptée deux fois", () => {
    const e = effectiveHypotheses(detailed, { otherFixed: 5200 });
    expect(e.hypotheses.otherFixed).toBe(5200);
    expect(e.hypotheses.energy).toBeUndefined();
    expect(e.hypotheses.marketing).toBeUndefined();
    expect(e.sources.otherFixed).toEqual({ kind: "declare" });
    expect(e.sources.energy).toBeUndefined();
    const a = analysisOf(detailed, { otherFixed: 5200 });
    if (!a.ok) throw new Error(a.reason);
    expect(a.otherDetail).toBeNull();
    expect(a.fixedCosts).toBe(34000 + 8000 + 5200);
    // La fiche elle-même n'est pas touchée.
    expect(detailed.hypotheses.energy).toBe(3000);
  });

  it("prend les places et la rémunération du patron ; zéro retire le second seuil", () => {
    const e = effectiveHypotheses(detailed, { seats: 48, ownerPay: 2500 });
    expect(e.hypotheses.seats).toBe(48);
    expect(e.sources.seats).toEqual({ kind: "declare" });
    expect(e.hypotheses.ownerPay).toBe(2500);
    const none = analysisOf(detailed, { ownerPay: 0 });
    if (!none.ok) throw new Error(none.reason);
    expect(none.ownerPay).toBeNull();
  });

  it("laisse une fiche sans détail exactement comme avant", () => {
    const old = { hypotheses: { currency: "EUR", ticket: 32, openDays: 26, foodCostPct: 30, staff: 34000, rent: 8000, otherFixed: 8700 }, sources: {}, adjusted: null };
    expect(effectiveHypotheses(old).hypotheses).toEqual({ ...old.hypotheses, covers: null });
  });
});
