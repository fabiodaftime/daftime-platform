// PARAMÈTRES DE L'ÉTABLISSEMENT (restauration) : ce que le dossier sait déjà, proposé au conseiller pour
// qu'il n'ait rien à retaper. Sources, par ordre de confiance pour une information STABLE :
//   1. ce que le client a dit (contexte : call, notes)   2. son site   3. les documents du mois   4. la carte des flux.
// Rien n'est écrit tout seul : ce sont des propositions, que le conseiller reprend ou ignore.

export interface CustomField { label: string; value: string; unit?: string }
export type StandardKey = "seats" | "open_days_per_week" | "service_hours_per_day" | "services" | "concept" | "rent" | "headcount" | "service_charge_pct";
export const STANDARD_FIELDS: { key: StandardKey; label: string; numeric: boolean }[] = [
  { key: "seats", label: "Places assises", numeric: true },
  { key: "open_days_per_week", label: "Jours d'ouverture par semaine", numeric: true },
  { key: "service_hours_per_day", label: "Heures de service par jour", numeric: true },
  { key: "services", label: "Services", numeric: false },
  { key: "concept", label: "Concept", numeric: false },
  { key: "rent", label: "Loyer et charges locatives par mois", numeric: true },
  { key: "headcount", label: "Effectif habituel", numeric: true },
  { key: "service_charge_pct", label: "Service charge facturé (%)", numeric: true },
];
// Informations d'établissement sans case dédiée : proposées comme champs libres.
const EXTRA_LABELS: Record<string, string> = {
  cuisine: "Cuisine", address: "Adresse", opening_hours: "Horaires", average_ticket: "Ticket moyen annoncé",
  delivery_platforms: "Plateformes de livraison",
};

export interface FieldSuggestion { key: StandardKey; label: string; value: number | string; source: string; current?: number | string }
export interface CustomSuggestion { label: string; value: string; unit?: string; source: string }
export interface Suggestions { fields: FieldSuggestion[]; custom: CustomSuggestion[]; accounts: string[] }

type Dict = Record<string, unknown>;
const isObj = (v: unknown): v is Dict => !!v && typeof v === "object" && !Array.isArray(v);
const norm = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** Lit un nombre dans « 60 places », « 85 000 HKD », « 10 % », « 1,5 », « 85,000.50 ». */
export function toNumber(v: unknown): number | undefined {
  if (typeof v === "number") return isFinite(v) ? v : undefined;
  if (typeof v !== "string") return undefined;
  const m = v.replace(/[  ]/g, " ").match(/-?\d[\d .,']*/);
  if (!m) return undefined;
  let s = m[0].replace(/[ ']/g, "").replace(/[.,]+$/, "");
  const dot = s.lastIndexOf("."), comma = s.lastIndexOf(",");
  if (dot >= 0 && comma >= 0) s = dot > comma ? s.replace(/,/g, "") : s.replace(/\./g, "").replace(",", ".");
  else if (comma >= 0) s = /^-?\d{1,3}(,\d{3})+$/.test(s) ? s.replace(/,/g, "") : s.replace(",", ".");
  else if (/^-?\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, "");
  const n = parseFloat(s);
  return isFinite(n) ? n : undefined;
}
const toText = (v: unknown): string | undefined => {
  if (v == null) return undefined;
  if (Array.isArray(v)) { const t = v.map((x) => (isObj(x) ? String(x.name ?? x.label ?? "") : String(x))).filter(Boolean).join(", "); return t || undefined; }
  if (isObj(v)) return undefined;
  const t = String(v).trim();
  return t || undefined;
};
const same = (a: unknown, b: unknown) => (typeof a === "number" && typeof b === "number" ? Math.abs(a - b) < 0.005 : norm(String(a ?? "")) === norm(String(b ?? "")));

export interface SuggestInput {
  current?: (Partial<Record<StandardKey, number | string>> & { custom?: CustomField[] }) | null;
  context?: Dict | null;                                   // contexts.data
  rows?: { id?: string; value?: unknown; source?: string }[]; // lignes standardisées du mois affiché
  period?: string;
  flowMap?: Dict | null;                                   // client_flow_maps.data (publiée de préférence)
  anchors?: string[];                                      // comptes ayant déjà un solde de référence
  establishmentSource?: string;                            // libellé des valeurs qui viennent déjà de ces paramètres
}

export function establishmentSuggestions(inp: SuggestInput): Suggestions {
  const cur = inp.current ?? {};
  const ctx = inp.context ?? {};
  const fromCall = isObj(ctx.fields) && isObj(ctx.fields.establishment) ? ctx.fields.establishment : {};
  const fromSite = isObj(ctx.site) && isObj(ctx.site.establishment) ? ctx.site.establishment : {};
  const flow = inp.flowMap ?? {};
  const outflows = Array.isArray(flow.outflows) ? (flow.outflows as Dict[]) : [];
  const inflows = Array.isArray(flow.inflows) ? (flow.inflows as Dict[]) : [];
  const accounts = Array.isArray(flow.accounts) ? (flow.accounts as Dict[]) : [];

  // Valeurs lues dans les documents du mois (jamais celles qui viennent déjà des paramètres : ce serait tourner en rond).
  const fromDocs: Dict = {};
  for (const r of inp.rows ?? []) {
    if (!r?.id || typeof r.value !== "number" || !["seats", "headcount", "rent"].includes(r.id)) continue;
    if (inp.establishmentSource && r.source === inp.establishmentSource) continue;
    fromDocs[r.id] = r.value;
  }
  // Loyer dans la carte des flux : une sortie mensuelle vers le bailleur.
  const rentFlow = outflows.find((o) => /\b(loyer|bail|bailleur|rent|landlord|lease)\b/.test(norm(`${o.payee ?? ""} ${o.note ?? ""} ${o.terms ?? ""}`)) && typeof o.amount_month === "number" && (o.amount_month as number) > 0);
  const fromFlow: Dict = rentFlow ? { rent: rentFlow.amount_month } : {};

  const layers: { data: Dict; source: string }[] = [
    { data: fromCall, source: "contexte du client (call, notes)" },
    { data: fromSite, source: "site du client" },
    { data: fromDocs, source: inp.period ? `documents de ${inp.period}` : "documents du mois" },
    { data: fromFlow, source: "carte des flux" },
  ];

  const fields: FieldSuggestion[] = [];
  for (const f of STANDARD_FIELDS) {
    for (const l of layers) {
      const raw = l.data[f.key];
      const value = f.numeric ? toNumber(raw) : toText(raw);
      if (value == null || (typeof value === "number" && value <= 0)) continue;
      const now = cur[f.key];
      const filled = now != null && now !== "";
      if (filled && same(now, value)) break;            // déjà repris : la source la plus fiable est d'accord
      fields.push({ key: f.key, label: f.label, value, source: l.source, ...(filled ? { current: now } : {}) });
      break;                                            // une seule proposition par champ : la source la plus fiable
    }
  }

  const have = new Set((cur.custom ?? []).map((c) => norm(c.label)));
  const custom: CustomSuggestion[] = [];
  const pushCustom = (label: string, value: string | undefined, source: string, unit?: string) => {
    if (!value || have.has(norm(label)) || custom.some((c) => norm(c.label) === norm(label))) return;
    custom.push({ label, value, source, ...(unit ? { unit } : {}) });
  };
  for (const l of layers.slice(0, 2)) for (const [k, label] of Object.entries(EXTRA_LABELS)) pushCustom(label, toText(l.data[k]), l.source);
  // Carte des flux : plateformes de livraison et terminaux de paiement réellement vus dans les encaissements.
  const DELIVERY = /\b(deliveroo|foodpanda|keeta|uber ?eats|just ?eat|glovo|openrice|grab ?food|talabat|doordash)\b/;
  const platforms = [...new Set(inflows.map((i) => norm(`${i.source ?? ""} ${i.channel ?? ""}`).match(DELIVERY)?.[0]).filter(Boolean) as string[])];
  pushCustom("Plateformes de livraison", platforms.map((p) => p.replace(/^./, (c) => c.toUpperCase())).join(", ") || undefined, "carte des flux");
  const psp = accounts.filter((a) => a.kind === "prestataire de paiement").map((a) => String(a.name ?? "")).filter(Boolean);
  pushCustom("Terminal et prestataire de paiement", psp.join(", ") || undefined, "carte des flux");

  // Comptes bancaires de la carte des flux qui comptent dans la trésorerie et n'ont pas encore de solde de référence.
  const anchored = new Set((inp.anchors ?? []).map(norm));
  const accs = accounts.filter((a) => a.kind === "banque" && a.in_treasury !== false).map((a) => String(a.name ?? "").trim()).filter((n) => n && !anchored.has(norm(n)));

  return { fields, custom, accounts: [...new Set(accs)] };
}

/** Champs libres propres : libellé obligatoire, valeur obligatoire, doublons de libellé retirés (le dernier gagne). */
export function cleanCustom(list: CustomField[] | undefined | null): CustomField[] {
  const out = new Map<string, CustomField>();
  for (const c of list ?? []) {
    const label = String(c?.label ?? "").trim(), value = String(c?.value ?? "").trim(), unit = String(c?.unit ?? "").trim();
    if (!label || !value) continue;
    out.set(norm(label), { label, value, ...(unit ? { unit } : {}) });
  }
  return [...out.values()];
}
