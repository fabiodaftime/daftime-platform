// OUTILS DU RENDU DU RAPPORT — purs, sans état : échappement, couleurs et polices sûres, montants (jetons de la
// bascule devise), variations, parts d'un tout, échéances à venir. Code déplacé tel quel depuis dashboardRender.ts.

export const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
export const periodLabel = (p: string) => { try { return new Date(p).toLocaleDateString("fr-FR", { month: "long", year: "numeric" }); } catch { return p; } };
// Anti-injection CSS : les couleurs/police viennent de la marque (client) → on n'accepte que des valeurs sûres.
export const FALLBACK_PAL = ["#4f46e5", "#ec4899", "#f59e0b", "#10b981", "#0ea5e9", "#a855f7"];
export const safeColor = (c: unknown, fallback: string): string => {
  const s = String(c ?? "").trim();
  if (/^#[0-9a-fA-F]{3,8}$/.test(s)) return s;
  if (/^(rgb|hsl)a?\([0-9.,%\s/]+\)$/i.test(s)) return s;
  if (/^[a-zA-Z]{1,20}$/.test(s)) return s;
  return fallback;
};
export const safeFontFamily = (f: unknown): string => (String(f ?? "").replace(/[^a-zA-Z0-9 ,"'\-]/g, "").trim().slice(0, 80)) || "Inter, system-ui, sans-serif";

// Bascule devise : fmt() encapsule chaque MONTANT dans un jeton ASCII [[CV:CODE:VALEUR:TEXTE]].
// ASCII pur : traverse JSON.stringify() ET esc() sans alteration, et ne peut pas collisionner avec les donnees.
// -> spanifyMoney : corps HTML (spans .cv togglables) ; detokMoney : libelles de graphes / attributs (texte brut).
const CUR_TOK = /\[\[CV:([A-Z]{3}):(-?[\d.]+):([^\]]*)\]\]/g;
export const spanifyMoney = (s: string) => s.replace(CUR_TOK, (_m, cur, val, out) => `<span class=\"cv\" data-c=\"${cur}\" data-v=\"${val}\">${out}</span>`);
export const detokMoney = (s: string) => s.replace(CUR_TOK, (_m, _c, _v, out) => out);

export function fmt(value: number | null | undefined, unit = "", currency = "EUR"): string {
  if (value == null || !isFinite(value)) return "n/d";
  if (unit === "%") return `${value.toLocaleString("fr-FR", { maximumFractionDigits: 1 })} %`;
  if (unit === "x") return `${value.toLocaleString("fr-FR", { maximumFractionDigits: 2 })}×`;
  if (unit === "j") return `${value.toLocaleString("fr-FR", { maximumFractionDigits: 0 })} j`;
  if (unit === "" || unit == null) return value.toLocaleString("fr-FR", { maximumFractionDigits: 0 });
  // « CUR » = devise du client (unité des catalogues), pas un code devise : sinon les montants sortent en « 401 CUR ».
  const cur = unit && unit.length === 3 && unit !== "CUR" ? unit : currency;
  try { const out = new Intl.NumberFormat("fr-FR", { style: "currency", currency: cur, maximumFractionDigits: 0 }).format(value); return `[[CV:${cur}:${value}:${out}]]`; }
  catch { return `${value.toLocaleString("fr-FR", { maximumFractionDigits: 0 })} ${unit}`; }
}
// Montant en texte BRUT (jeton retiré) — pour les attributs HTML et libellés où on ne peut pas injecter de <span>.
export const fmtPlain = (value: number | null | undefined, unit = "", currency = "EUR"): string => detokMoney(fmt(value, unit, currency));

/** Échéances à venir : une échéance notée au dossier qui revient (tous les mois, tous les trimestres…) ne s'affiche
 *  qu'à sa PROCHAINE date, pas une ligne par occurrence ; celles qui reviennent chaque mois rejoignent aussi le total
 *  « Chaque mois ». Les ponctuelles restent toutes listées. */
export function upcomingNoted<T extends { label: string; amount: number; date: string; every_months: number }>(noted: T[], later: T[]): { near: T[]; far: T[]; monthly: T[] } {
  const seen = new Set<string>();
  const first = (o: T) => {
    if (o.every_months <= 0) return true;
    const k = `${o.label}|${o.every_months}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  };
  const byDate = (a: T, b: T) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0);
  const near = [...noted].sort(byDate).filter(first), far = [...later].sort(byDate).filter(first);
  return { near, far, monthly: [...near, ...far].filter((o) => o.every_months === 1 && o.amount < 0) };
}

/** Parts d'un tout : au plus `max` segments. Au-delà, les plus petits sont regroupés en un seul, pour que les
 *  pourcentages restent calculés sur le TOUT (couper la liste changeait la base : « chaque 100 de CA » devenait
 *  « chaque 100 de charges » dès que le résultat tombait au-delà du 8e segment). */
export function shareRows<T extends { label: string; value: number; unit?: string }>(rows: T[], max = 8): { label: string; value: number; unit?: string }[] {
  if (rows.length <= max) return rows;
  const keep = new Set(rows.map((r, i) => ({ v: r.value, i })).sort((a, b) => b.v - a.v).slice(0, max - 1).map((x) => x.i));
  const rest = rows.filter((_, i) => !keep.has(i));
  return [...rows.filter((_, i) => keep.has(i)), { label: `Autres petits postes (${rest.map((r) => r.label.toLowerCase()).join(", ")})`, value: rest.reduce((s, r) => s + r.value, 0), unit: rest[0]?.unit }];
}
// Tuile de chiffre-clé : un grand montant dans une devise à code (« 1 460 000 HKD ») ne tient pas à la taille
// nominale et serait tronqué — on réduit le corps plutôt que de couper le chiffre.
export const vSize = (text: string): string => (text.length > 12 ? " xl" : text.length > 9 ? " l" : "");
// Indicateurs où MOINS = MIEUX (coûts, retours, point mort…) : une hausse s'affiche en rouge.
export const LOWER_IS_BETTER = /^(refunds|discounts|logistics_per_order|variable_costs|fixed_costs|refund_rate|ads_total|ads_meta|ads_google|cogs|shipping_cost|payment_fees|platform_fees|marketplace_fees|payroll|other_opex|total_opex|cac|cpa_order|cpc|cpm|breakeven_roas|stock_days|bfr|bfr_days|payback_cac|commission_rate_global|marketplace_fee_rate|psp_fee_rate|food_cost|beverage_cost|prime_cost|rent|energy|marketing|delivery_fees|comps|food_cost_rate|kitchen_cost_rate|beverage_cost_rate|payroll_rate|prime_cost_rate|rent_rate|delivery_fee_rate|discount_rate|food_cost_per_cover|payroll_per_cover|breakeven_ca|breakeven_covers_day)$/;
export const changeHtml = (pct?: number | null, id?: string) => {
  if (pct == null) return "";
  const good = id && LOWER_IS_BETTER.test(id) ? pct <= 0 : pct >= 0;
  return `<span class="chg ${good ? "up" : "down"}">${pct >= 0 ? "▲" : "▼"} ${Math.abs(pct).toLocaleString("fr-FR", { maximumFractionDigits: 1 })}%</span>`;
};
