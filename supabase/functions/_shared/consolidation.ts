// CONSOLIDATION D'UN GROUPE DE DOSSIERS — module PUR (aucun accès base).
//
// Un groupe est un dossier qui n'a pas de pièces à lui : son mois est la somme des mois de ses dossiers membres (un par
// shop, par établissement, par société), convertis dans la devise du groupe au cours du mois. Chaque membre garde sa
// propre lecture, sa cascade et son point mort publicitaire (doctrine : le point mort se calcule par shop) ; le groupe
// montre le total et ce que chaque membre y apporte, parce qu'un total correct peut cacher un shop qui perd.
//
// Règles :
//  - seuls les postes LUS s'additionnent (montants et volumes) ; les marges, taux et ratios sont recalculés sur le
//    total par le catalogue du secteur, jamais moyennés ;
//  - un poste lu qui n'est ni un montant ni un volume (durée, taux saisi) n'est pas repris ;
//  - le total hérite de la preuve la plus faible parmi ses membres (un coût estimé dans un shop reste dit « estimé ») ;
//  - un membre sans mois lu bloque la validation du mois du groupe (le total serait faux), un membre lu mais pas
//    validé donne un contrôle en écart. La lecture du groupe, elle, n'est jamais bloquée ;
//  - rien n'est éliminé : des ventes d'un dossier du groupe à un autre resteraient comptées deux fois. Le contrôle
//    « postes » signale aussi un poste de coût présent dans un dossier et absent d'un autre (charges communes logées
//    dans un seul dossier, ou coût oublié).

import { buildStandardized, type Catalog } from "./templates.ts";
import { isWeakProof, proofOf, type Proof, type Row } from "./proof.ts";
import type { Breakdown, BreakdownColumn } from "./renderTypes.ts";

export const CONSOLIDATION_ENGINE = "consolidation-1";

export interface MemberMonth {
  client_id: string; name: string; currency: string;
  /** Données standardisées courantes du mois (null : mois jamais lu dans ce dossier). */
  data: { sections?: { rows?: Row[] }[]; meta?: { validated?: boolean } } | null;
  version?: number | null;
  /** Unités de la devise du groupe pour 1 unité de la devise du membre ; null si aucun taux. */
  rate: number | null;
}
export interface MemberSummary {
  client_id: string; name: string; currency: string; rate: number | null; version: number | null;
  state: "absent" | "sans_taux" | "lu" | "valide";
  /** Chiffres clés du membre, convertis dans la devise du groupe (ratios : ceux du membre). */
  figures: Record<string, number>;
}
/** Cours utilisés pour la conversion du mois : source (« BCE », « repli »…) et jour du cours BCE. */
export interface ConsoFx { source: string; day?: string }
export interface Consolidated {
  data: Record<string, unknown>;
  missing: string[];
  members: MemberSummary[];
}

// Postes lus qui ne s'additionnent pas d'un dossier à l'autre (durée moyenne, taux saisi).
const NOT_ADDITIVE_IDS = new Set(["avg_lifespan_months", "repeat_60d"]);
// Du plus fragile au plus solide : le total prend la preuve la plus fragile de ses membres.
const PROOF_ORDER: Proof[] = ["sans_piece", "declare", "estime", "conflit", "lu_ia", "piece", "arbitre", "tranche", "recoupe"];
const weakest = (ps: Proof[]): Proof => PROOF_ORDER.find((p) => ps.includes(p)) ?? "piece";

const round2 = (n: number) => Math.round(n * 100) / 100;
const rowsOf = (d: MemberMonth["data"]): Row[] => (d?.sections ?? []).flatMap((s) => s.rows ?? []).filter((r) => r && r.id);
const numOf = (r: Row | undefined): number | null => (r && typeof r.value === "number" && isFinite(r.value) ? r.value : null);

/** Chiffres clés montrés par membre (tableau « chaque shop gagne-t-il de l'argent ? »). */
const MEMBER_AMOUNTS = ["ca", "cm1", "cm2", "cm3", "ads_total", "ebitda", "resultat_exploitation", "cash_end"];
const MEMBER_RATIOS = ["cm3_rate", "mer", "breakeven_roas", "marge_ebitda"];

export function consolidate(cat: Catalog, currency: string, period: string, group: string, members: MemberMonth[], fxInfo?: ConsoFx): Consolidated {
  const inputIds = new Set(cat.lines.filter((l) => !l.formula).map((l) => l.id));
  const unitOf = new Map(cat.lines.map((l) => [l.id, l.unit ?? ""]));
  const sums: Record<string, number> = {};
  const traces: Record<string, { src: string; value: number }[]> = {};
  const proofs: Record<string, Proof[]> = {};
  const notSummed = new Set<string>();
  const holders: Record<string, Set<string>> = {}; // poste → dossiers qui le portent
  const summaries: MemberSummary[] = [];

  for (const m of members) {
    const rows = rowsOf(m.data);
    const state: MemberSummary["state"] = !m.data || !rows.length ? "absent" : m.rate == null ? "sans_taux" : m.data.meta?.validated ? "valide" : "lu";
    const figures: Record<string, number> = {};
    if (state === "lu" || state === "valide") {
      const rate = m.rate as number;
      for (const r of rows) {
        const v = numOf(r);
        if (v == null) continue;
        const unit = unitOf.get(r.id);
        if (MEMBER_AMOUNTS.includes(r.id)) figures[r.id] = round2(v * rate);
        if (MEMBER_RATIOS.includes(r.id)) figures[r.id] = v;
        if (r.derived || !inputIds.has(r.id)) continue;
        // Montant (dans la devise du membre) ou volume : additionné. Tout le reste (%, x, jours, durées) : pas repris.
        const money = unit === "CUR";
        if (NOT_ADDITIVE_IDS.has(r.id) || (!money && unit !== "")) { notSummed.add(r.id); continue; }
        const conv = money ? v * rate : v;
        sums[r.id] = (sums[r.id] ?? 0) + conv;
        (traces[r.id] ??= []).push({ src: m.currency === currency || !money ? m.name : `${m.name} (${m.currency} → ${currency})`, value: round2(conv) });
        (proofs[r.id] ??= []).push(proofOf(r));
        (holders[r.id] ??= new Set()).add(m.client_id);
      }
    }
    summaries.push({ client_id: m.client_id, name: m.name, currency: m.currency, rate: m.rate, version: m.version ?? null, state, figures });
  }
  for (const k of Object.keys(sums)) sums[k] = round2(sums[k]);

  const included = summaries.filter((s) => s.state === "lu" || s.state === "valide");
  const sources = Object.fromEntries(Object.keys(sums).map((id) => [id, `Somme de ${traces[id].length} dossier${traces[id].length > 1 ? "s" : ""} du groupe`]));
  const built = buildStandardized(cat, sums, sources, currency, traces);
  const data = built.data as { sections: { rows: (Row & { type?: string })[] }[]; flags: { id: string; label: string; severity: string }[]; meta: Record<string, unknown> };

  // Preuve héritée : la plus fragile des membres qui portent le poste.
  for (const r of data.sections.flatMap((s) => s.rows)) {
    if (r.derived || !proofs[r.id]) continue;
    const p = weakest(proofs[r.id]);
    if (p === "estime") r.confidence = "estimated";
    else if (p === "declare" || p === "sans_piece") r.confidence = "manual";
    else if (p === "conflit") r.confidence = "conflict";
    else if (p === "recoupe") r.confidence = "corroborated";
    else { r.confidence = "consolidated"; if (p === "lu_ia") r.origin = "ia"; }
    if (isWeakProof(p)) {
      const who = members.filter((m) => rowsOf(m.data).some((x) => x.id === r.id && proofOf(x) === p)).map((m) => m.name);
      if (who.length) (r as Row & { note?: string }).note = `Preuve la plus faible du groupe : ${who.join(", ")}.`;
    }
  }

  // Ce que chaque membre apporte : montants dans la devise du groupe, ratios propres à chaque membre, total en dernier.
  const flat = Object.fromEntries(data.sections.flatMap((s) => s.rows).filter((r) => typeof r.value === "number").map((r) => [r.id, r.value as number]));
  const breakdowns: Record<string, Breakdown> = {};
  if (included.length) {
    const cols: BreakdownColumn[] = ([
      { key: "ca", label: "CA net", unit: "CUR", align: "right", sort: true },
      { key: "share", label: "Part du CA", unit: "%", align: "right" },
      { key: "cm3", label: "Marge après pub", unit: "CUR", align: "right", emphasis: true },
      { key: "cm3_rate", label: "Marge après pub (%)", unit: "%", align: "right" },
      { key: "mer", label: "MER", unit: "x", align: "right" },
      { key: "breakeven_roas", label: "Point mort pub", unit: "x", align: "right" },
      { key: "ebitda", label: "Après charges fixes", unit: "CUR", align: "right" },
    ] as BreakdownColumn[]).filter((c) => c.key === "share" ? flat.ca > 0 : included.some((s) => s.figures[c.key] != null));
    const line = (label: string, f: Record<string, number>, ca: number | undefined) => {
      // Tous les chiffres clés sont gardés, affichés ou non : la vue d'année les additionne par dossier (yearView.ts).
      const values: Record<string, number> = {};
      for (const k of [...MEMBER_AMOUNTS, ...MEMBER_RATIOS]) if (typeof f[k] === "number") values[k] = f[k];
      if (ca != null && flat.ca > 0 && cols.some((c) => c.key === "share")) values.share = round2((ca / flat.ca) * 100);
      return { label, value: f.ca ?? 0, values };
    };
    if (cols.length >= 2) breakdowns.by_entity = {
      label: "Ce que chaque dossier apporte au groupe",
      columns: cols,
      rows: [...included.map((s) => line(s.name, s.figures, s.figures.ca)), line("Total du groupe", flat, flat.ca)],
      total_row: true,
    };
  }

  // Contrôles de la consolidation : périmètre complet, taux connus, mois validés chez chaque membre.
  const absent = summaries.filter((s) => s.state === "absent"), noRate = summaries.filter((s) => s.state === "sans_taux");
  const notValidated = summaries.filter((s) => s.state === "lu");
  const names = (l: MemberSummary[]) => l.map((s) => s.name).join(", ");
  const controls: { id: string; label: string; status: "ok" | "ecart" | "non_controlable"; detail: string; action?: string; nature: "interne"; soft?: boolean }[] = [
    { id: "conso_perimetre", label: "Tous les dossiers du groupe sont dans le total",
      status: absent.length || noRate.length ? "ecart" : "ok",
      detail: absent.length || noRate.length
        ? [absent.length ? `Mois non lu : ${names(absent)}.` : "", noRate.length ? `Aucun taux de change vers ${currency} : ${names(noRate)}.` : ""].filter(Boolean).join(" ")
        : `${included.length} dossier${included.length > 1 ? "s" : ""} additionné${included.length > 1 ? "s" : ""}.`,
      action: absent.length ? "Lis le mois dans chaque dossier absent, puis relance la consolidation." : undefined, nature: "interne" },
    { id: "conso_valides", label: "Le mois est validé dans chaque dossier du groupe",
      status: !included.length ? "non_controlable" : notValidated.length ? "ecart" : "ok",
      detail: notValidated.length ? `Lu mais pas validé : ${names(notValidated)}.` : included.length ? "Tous les mois additionnés sont validés." : "Aucun dossier additionné.",
      action: notValidated.length ? "Valide le mois dans chaque dossier, puis relance la consolidation." : undefined, nature: "interne" },
  ];
  // Postes de coût portés par un dossier et absents d'un autre : à expliquer (charges communes dans un seul dossier)
  // ou à compléter. Jamais bloquant : les plus gros montants d'abord, six au plus.
  const labelOf = new Map(cat.lines.map((l) => [l.id, l.label]));
  const uneven = included.length < 2 ? [] : Object.keys(sums)
    .filter((id) => unitOf.get(id) === "CUR" && id !== "ca" && holders[id].size < included.length)
    .sort((a, b) => Math.abs(sums[b]) - Math.abs(sums[a])).slice(0, 6)
    .map((id) => `${labelOf.get(id) ?? id} : absent de ${names(included.filter((s) => !holders[id].has(s.client_id)))}`);
  const fallbackFx = !!fxInfo && /^repli/.test(fxInfo.source) && included.some((s) => s.currency !== currency);
  controls.push(
    { id: "conso_postes", label: "Chaque dossier porte les mêmes postes", status: !included.length ? "non_controlable" : uneven.length ? "ecart" : "ok",
      detail: uneven.length ? `${uneven.join(" · ")}.` : included.length > 1 ? "Les postes en montant sont présents dans chaque dossier additionné." : "Un seul dossier additionné.",
      action: uneven.length ? "Normal si la charge est logée dans un seul dossier (charges communes). Sinon, complète le dossier concerné puis relance la consolidation." : undefined,
      nature: "interne", soft: true },
    ...(included.some((s) => s.currency !== currency) ? [{ id: "conso_taux", label: "Conversion au cours du mois",
      status: fallbackFx ? "ecart" : "ok",
      detail: `${included.filter((s) => s.currency !== currency).map((s) => `1 ${s.currency} = ${Number((s.rate as number).toPrecision(5))} ${currency}`).filter((x, i, a) => a.indexOf(x) === i).join(", ")}${fxInfo?.day ? ` (cours BCE du ${fxInfo.day})` : fallbackFx ? " (taux de secours : la BCE n'a pas répondu)" : ""}.`,
      action: fallbackFx ? "Relance la consolidation plus tard pour prendre le cours du mois." : undefined, nature: "interne" }] : []),
  );
  const blocking = [
    ...(!included.length ? ["aucun dossier du groupe n'a ce mois de lu"] : []),
    ...absent.map((s) => `${s.name} : mois non lu`),
    ...noRate.map((s) => `${s.name} : aucun taux de change ${s.currency} → ${currency}`),
  ];
  const foreign = [...new Set(included.filter((s) => s.currency !== currency).map((s) => s.currency))];
  const factor = Object.fromEntries(foreign.map((c) => [c, included.find((s) => s.currency === c)!.rate as number]));

  data.meta = { ...data.meta, engine: CONSOLIDATION_ENGINE, entity: group, period,
    validation: { ok: blocking.length === 0, blocking },
    // Même forme que la conversion d'un mois lu (fx.ts) : le rapport dit un taux de secours comme une hypothèse.
    ...(foreign.length ? { fx: { reporting: currency, factor, source: fxInfo?.source ?? null, ...(fxInfo?.day ? { day: fxInfo.day } : {}), ...(fallbackFx ? { fallback: foreign } : {}) } } : {}),
    consolidation: { currency, members: summaries.map(({ figures: _f, ...s }) => s), not_summed: [...notSummed], eliminations: "aucune" } };
  const out = { ...data, breakdowns, controls } as Record<string, unknown>;
  return { data: out, missing: blocking, members: summaries };
}
