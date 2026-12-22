// Paramètres par pays du moteur — module PUR + chargeur (audit de production du 7 déc. 2026, chantier P7, lot 4).
//
// Ce qui change d'un pays à l'autre vit dans la table country_params (une ligne par pays et par paramètre) :
//   - card_acquirers  : libellés des règlements de cartes sur le relevé (acquéreurs, portefeuilles) — cycles ventes
//                       et trésorerie ;
//   - social_bodies   : organismes sociaux (cotisations) — cycle personnel ;
//   - tax_authorities : administrations fiscales (impôts et taxes) — cycle trésorerie ;
//   - report_fx_pair  : les deux devises de la bascule du rapport (l'une est l'euro, cours BCE), ou null.
// Les listes de la table complètent un SOCLE COMMUN gardé ici (termes internationaux : merchant, settlement, pension,
// tax, vat…). Une ligne absente ou illisible retombe sur la liste du code pour ce pays ; un pays inconnu (dossier sans
// implantation, ou pays que ni la table ni le code ne connaissent) reçoit les termes de TOUS les pays, comme avant le
// lot 4 : rien ne bloque et rien ne se perd faute de paramètre (règle « jamais bloquant »).
// Libellés comparés en minuscules et sans accents : les fragments s'écrivent de même (ex. "\\bmpf\\b", "seguranca social").

export type ParamKey = "card_acquirers" | "social_bodies" | "tax_authorities" | "report_fx_pair";
type ListKey = Exclude<ParamKey, "report_fx_pair">;
export type FxPair = [string, string];
type CountryCode = { card_acquirers: string[]; social_bodies: string[]; tax_authorities: string[]; report_fx_pair: FxPair | null };

/** Socle commun à tous les pays (jamais remplacé par la table). */
export const COMMON: Record<ListKey, string[]> = {
  card_acquirers: ["merchant", "settlement", "acquir", "\\bcards?\\b", "\\bcartes?\\b", "stripe", "adyen", "worldline", "sum ?up", "zettle", "square", "global payments", "e-?wallet", "checkout", "\\bviva(?: ?\\. ?com|[ .]*(?:wallet|payments?|bank))\\b", "\\bmy ?pos\\b"],
  social_bodies: ["pension", "social security"],
  tax_authorities: ["\\btax\\b", "\\btaxes\\b", "\\bvat\\b", "customs"],
};

/** Repli du code, pays par pays : mêmes valeurs que les graines de la migration country_params. */
export const CODE_PARAMS: Record<string, CountryCode> = {
  hong_kong: {
    card_acquirers: ["\\bpayme\\b", "octopus", "alipay", "wechat"],
    social_bodies: ["\\bmpf\\b", "trustee"],
    tax_authorities: ["inland revenue", "\\bird\\b"],
    report_fx_pair: ["HKD", "EUR"],
  },
  dubai: {
    card_acquirers: ["network international", "telr", "payfort", "mamo", "magnati"],
    social_bodies: ["gpssa", "gosi"],
    tax_authorities: ["\\bfta\\b", "federal tax", "zakat"],
    report_fx_pair: ["AED", "EUR"],
  },
  portugal: {
    card_acquirers: ["sibs", "multibanco", "mb way", "unicre", "reduniq", "ifthenpay", "eupago", "easypay"],
    social_bodies: ["seguranca social", "\\bfct\\b", "\\bfgct\\b", "caixa geral de aposentacoes"],
    tax_authorities: ["autoridade tributaria", "financas", "\\biva\\b", "\\birc\\b", "\\birs\\b", "pagamento ao estado"],
    report_fx_pair: null,
  },
  france: {
    card_acquirers: ["\\bcb\\b", "telecollecte", "edenred", "swile"],
    social_bodies: ["urssaf", "cotis", "securite sociale", "retraite", "prevoyance", "charges sociales"],
    tax_authorities: ["impot", "\\btva\\b", "dgfip", "douane", "tresor public"],
    report_fx_pair: null,
  },
};

/** Termes d'autres pays, gardés seulement pour un dossier dont le pays n'est pas connu (comme avant le lot 4). */
const ELSEWHERE: Record<ListKey, string[]> = { card_acquirers: [], social_bodies: ["cnss", "\\bcpf\\b"], tax_authorities: [] };

/** Ce que les cycles d'audit et le rapport lisent pour le pays du dossier. */
export type CountryLex = {
  country: string | null;
  cards: RegExp; social: RegExp; tax: RegExp;
  /** Paire de la bascule du rapport ; null = pas de bascule ; undefined = pays inconnu (le rapport décide par la devise). */
  fxPair: FxPair | null | undefined;
  /** D'où vient chaque paramètre : la table, le code, ou tous les pays (pays inconnu). */
  from: Record<ParamKey, "table" | "code" | "tous pays">;
};

/** Clé d'implantation normalisée (clients.location), ou null. */
export function countryKey(location: string | null | undefined): string | null {
  const k = String(location ?? "").trim().toLowerCase().replace(/[\s-]+/g, "_");
  return k || null;
}

const okFragment = (s: unknown): s is string => {
  if (typeof s !== "string" || !s.trim()) return false;
  try { new RegExp(s); return true; } catch { return false; }
};
const compile = (fragments: string[]) => new RegExp(fragments.filter(okFragment).map((s) => `(?:${s})`).join("|"));
const isoPair = (v: unknown): FxPair | null => {
  if (!Array.isArray(v) || v.length !== 2) return null;
  const [a, b] = v.map((x) => String(x ?? "").trim().toUpperCase());
  // La bascule se calcule au cours BCE : l'une des deux devises est l'euro.
  return /^[A-Z]{3}$/.test(a) && /^[A-Z]{3}$/.test(b) && a !== b && (a === "EUR" || b === "EUR") ? [a, b] : null;
};

/** Paramètres du pays : lignes de la table (déjà filtrées sur le pays) d'abord, puis le code, puis tous les pays. */
export function countryLex(location: string | null | undefined, rows: { key: string; value: unknown }[] = []): CountryLex {
  const country = countryKey(location);
  const code = country ? CODE_PARAMS[country] : undefined;
  const byKey = new Map(rows.map((r) => [r.key, r.value]));
  const from = {} as CountryLex["from"];
  const list = (k: ListKey): string[] => {
    const v = byKey.get(k);
    if (Array.isArray(v) && v.some(okFragment)) { from[k] = "table"; return v.filter(okFragment); }
    if (code) { from[k] = "code"; return code[k]; }
    from[k] = "tous pays";
    return [...Object.values(CODE_PARAMS).flatMap((c) => c[k]), ...ELSEWHERE[k]];
  };
  let fxPair: FxPair | null | undefined;
  if (byKey.has("report_fx_pair") && (byKey.get("report_fx_pair") === null || isoPair(byKey.get("report_fx_pair")))) {
    fxPair = isoPair(byKey.get("report_fx_pair")); from.report_fx_pair = "table";
  } else if (code) { fxPair = code.report_fx_pair; from.report_fx_pair = "code"; }
  else { fxPair = undefined; from.report_fx_pair = "tous pays"; }
  return {
    country,
    cards: compile([...COMMON.card_acquirers, ...list("card_acquirers")]),
    social: compile([...COMMON.social_bodies, ...list("social_bodies")]),
    tax: compile([...COMMON.tax_authorities, ...list("tax_authorities")]),
    fxPair, from,
  };
}

/** Pays inconnu : termes de tous les pays (comportement d'avant le lot 4) — repli des cycles appelés sans pays. */
export const ANY_COUNTRY: CountryLex = countryLex(null);

/** Lit la table pour le pays du dossier ; une erreur de lecture retombe sur le code (jamais bloquant). */
export async function loadCountryLex(admin: { from: (t: string) => any }, location: string | null | undefined): Promise<CountryLex> {
  const country = countryKey(location);
  if (!country) return ANY_COUNTRY;
  try {
    const { data, error } = await admin.from("country_params").select("key, value").eq("country", country);
    if (error) { console.warn("paramètres par pays non lus, repli sur le code :", error.message); return countryLex(country); }
    return countryLex(country, (data ?? []) as { key: string; value: unknown }[]);
  } catch (e) {
    console.warn("paramètres par pays non lus, repli sur le code :", e instanceof Error ? e.message : String(e));
    return countryLex(country);
  }
}
