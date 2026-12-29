// Point pubs du samedi matin (demande de Fabio, 30 déc. 2026) : ce que les publicités ont coûté et rapporté sur les 7
// derniers jours complets, comparé aux 7 jours d'avant et aux 30 derniers jours.
//
// Pur TypeScript (ni Deno ni navigateur) : utilisé par l'edge function ads-weekly-report, testé par vitest.
// Mêmes calculs que l'écran Publicités (metaAds.ts) et mêmes retards que le suivi des leads (leadFollowUp.ts).
//
//   - Lead : une personne (une fiche), arrivée d'une landing e-book ou du lien d'une campagne suivie. Ce n'est pas le
//     « prospect » de Meta, qui en oublie.
//   - Rendez-vous : le premier de chaque lead, compté la semaine où il a été obtenu, même si le lead est plus ancien.
//   - Répétition : lue telle que Meta la donne pour la période (ad_reach_snapshot), jamais additionnée.

import { MAIL, MAIL_LABEL, MAIL_SOFT, mailButton, mailShell } from "./emailBrand.ts";
import { addDays, dubaiDay } from "./leadFollowUp.ts";
import { groupBy, periodRange, rates, sumRows, type InsightRow } from "./metaAds.ts";

export const ADS_URL = "https://www.daftime-advisory-platform.com/?view=publicites";

// Repères des remarques : choix de Claude, à ajuster si le mail signale trop ou pas assez.
/** Répétition sur 7 jours à partir de laquelle une audience se fatigue. */
export const TIRED = 3.5;
/** Une pub sans aucun lead est signalée quand elle a dépensé au moins ceci en 30 jours, et deux fois le coût moyen d'un lead. */
export const DRY_SPEND = 100;
/** Hausse ou baisse du coût par clic signalée, et nombre de clics en dessous duquel elle ne veut rien dire. */
export const CPC_MOVE = 0.3;
export const CPC_MIN_CLICKS = 20;

export type Range = { since: string; until: string };
export type ReportReach = { level: string; entity_id: string; window_days: number; until: string; frequency: number | null };
export type ReportLead = {
  id: string; name: string | null; company: string | null; city: string | null; created_at: string; origin: string | null; stage_label: string;
  utm: Record<string, string> | null; grade: string | null;
  /** Premier rendez-vous obtenu (horodatage), ou null. */
  booked_at: string | null;
};
export type Metrics = {
  spend: number; impressions: number; clicks: number; visits: number; leads: number; booked: number;
  cpm: number | null; cpc: number | null; ctr: number | null; perLead: number | null; perBooked: number | null; frequency: number | null;
};
export type ReportLine = { id: string; name: string; parent: string | null; week: Metrics; month: Metrics };
export type AdsReport = {
  week: Range; before: Range; month: Range; currency: string;
  total: { week: Metrics; before: Metrics; month: Metrics };
  sets: ReportLine[]; ads: ReportLine[]; leads: { who: string; detail: string }[];
  /** Leads de la semaine dont le lien ne dit pas la publicité. */
  unplaced: number; late: number; remarks: string[]; stale: string | null;
};

export const reportRanges = (today: string): { week: Range; before: Range; month: Range } => {
  const week = periodRange("7d", today);
  return { week, before: { since: addDays(week.since, -7), until: addDays(week.since, -1) }, month: periodRange("30d", today) };
};

const inside = (day: string, r: Range) => day >= r.since && day <= r.until;
const per = (spend: number, n: number) => (spend > 0 && n > 0 ? spend / n : null);
/** « Testing 7.3.3 Restauration Ebook PT » → « Restauration Ebook PT ». */
export const shortName = (name: string) => name.replace(/^Testing\s+[\d.]+\s+/i, "");

export function buildAdsReport(input: { today: string; currency: string; rows: InsightRow[]; reach: ReportReach[]; leads: ReportLead[]; late: number; stale?: string | null }): AdsReport {
  const { week, before, month } = reportRanges(input.today);
  const campaigns = new Set(input.rows.map((r) => r.campaign_id));
  const adset = new Map(input.rows.map((r) => [r.ad_id, r.adset_id]));
  const adIds = new Set(adset.keys()), setIds = new Set(adset.values());
  const leads = input.leads.filter((l) => l.origin?.startsWith("ebook-") || campaigns.has(l.utm?.utm_campaign ?? "")).map((l) => {
    const ad = adIds.has(l.utm?.utm_content ?? "") ? l.utm!.utm_content : null;
    const set = ad ? adset.get(ad)! : setIds.has(l.utm?.utm_term ?? "") ? l.utm!.utm_term : null;
    return { ...l, ad, set, day: dubaiDay(l.created_at), bookedDay: l.booked_at ? dubaiDay(l.booked_at) : null };
  });
  const freq = (level: string, id: string | null, days: number, until: string) =>
    (id && input.reach.find((r) => r.level === level && r.entity_id === id && Number(r.window_days) === days && r.until === until)?.frequency) || null;
  const measure = (rows: InsightRow[], who: typeof leads, r: Range, frequency: number | null): Metrics => {
    const t = sumRows(rows.filter((x) => inside(x.day, r))), x = rates(t);
    const n = who.filter((l) => inside(l.day, r)).length, b = who.filter((l) => l.bookedDay && inside(l.bookedDay, r)).length;
    return { spend: t.spend, impressions: t.impressions, clicks: t.link_clicks, visits: t.actions.landing_page_view ?? 0, leads: n, booked: b, cpm: x.cpm, cpc: x.cpc, ctr: x.ctr, perLead: per(t.spend, n), perBooked: per(t.spend, b), frequency };
  };

  // Comme l'écran : la répétition d'ensemble n'a de sens que si une seule campagne a tourné.
  const one = (r: Range) => { const ids = new Set(input.rows.filter((x) => inside(x.day, r)).map((x) => x.campaign_id)); return ids.size === 1 ? [...ids][0] : null; };
  const total = {
    week: measure(input.rows, leads, week, freq("campaign", one(week), 7, week.until)),
    before: measure(input.rows, leads, before, freq("campaign", one(before), 7, before.until)),
    month: measure(input.rows, leads, month, freq("campaign", one(month), 30, month.until)),
  };
  const weekRows = input.rows.filter((r) => inside(r.day, week));
  const lines = (level: "adset" | "ad"): ReportLine[] => groupBy(weekRows, level).filter((g) => g.totals.spend > 0).map((g) => {
    const rows = input.rows.filter((r) => (level === "ad" ? r.ad_id : r.adset_id) === g.id);
    const who = leads.filter((l) => (level === "ad" ? l.ad : l.set) === g.id);
    return { id: g.id, name: shortName(g.name), parent: g.parent ? shortName(g.parent) : null, week: measure(rows, who, week, freq(level, g.id, 7, week.until)), month: measure(rows, who, month, freq(level, g.id, 30, month.until)) };
  });
  const sets = lines("adset"), ads = lines("ad");
  const fresh = leads.filter((l) => inside(l.day, week)).sort((a, b) => a.created_at.localeCompare(b.created_at));

  const f = format(input.currency), remarks: string[] = [];
  for (const s of sets) if ((s.week.frequency ?? 0) >= TIRED) remarks.push(`${s.name} : répétition ${f.dec(s.week.frequency)} sur 7 jours, l'audience voit trop souvent les mêmes pubs. Élargis le ciblage ou baisse le budget.`);
  const floor = Math.max(DRY_SPEND, 2 * (total.month.perLead ?? 0));
  for (const a of ads) if (!a.month.leads && !a.month.booked && a.month.spend >= floor) remarks.push(`${a.name} : ${f.money(a.month.spend)} en 30 jours, aucun lead.`);
  const c1 = total.week.cpc, c0 = total.before.cpc;
  if (c1 && c0 && total.week.clicks >= CPC_MIN_CLICKS && total.before.clicks >= CPC_MIN_CLICKS && Math.abs(c1 / c0 - 1) >= CPC_MOVE) {
    remarks.push(`Coût par clic en ${c1 > c0 ? "hausse" : "baisse"} de ${Math.round(Math.abs(c1 / c0 - 1) * 100)} % : ${f.money(c0, 2)} la semaine d'avant, ${f.money(c1, 2)} cette semaine.`);
  }
  if (input.late) remarks.push(`Relances : ${input.late} lead${input.late > 1 ? "s" : ""} en retard ce matin, toutes provenances confondues.`);
  return {
    week, before, month, currency: input.currency, total, sets, ads, remarks, late: input.late, stale: input.stale ?? null,
    unplaced: fresh.filter((l) => !l.ad).length,
    leads: fresh.map((l) => ({
      who: [l.name?.trim() || "Sans nom", l.company, l.city].filter(Boolean).join(" · "),
      detail: [l.grade ? `note ${l.grade}` : null, l.stage_label, l.ad ? shortName(input.rows.find((r) => r.ad_id === l.ad)?.ad_name ?? "") : "pub non identifiée"].filter(Boolean).join(" · "),
    })),
  };
}

function format(currency: string) {
  const n = (v: number | null, d: number) => (v == null ? "–" : v.toLocaleString("fr-FR", { minimumFractionDigits: d, maximumFractionDigits: d }).replace(/\u202f/g, "\u00a0"));
  return { int: (v: number) => n(v, 0), dec: (v: number | null) => n(v, 2), money: (v: number | null, d = 0) => (v == null ? "–" : `${n(v, d)}\u00a0${currency}`), pct: (v: number | null) => (v == null ? "–" : `${n(v * 100, 2)}\u00a0%`) };
}
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const dayNumber = (day: string) => (day.endsWith("-01") ? "1er" : String(Number(day.slice(8))));
const dayFr = (day: string) => `${dayNumber(day)} ${new Intl.DateTimeFormat("fr-FR", { timeZone: "UTC", month: "long" }).format(new Date(`${day}T00:00:00Z`))}`;
const plural = (n: number, word: string) => `${n}\u00a0${word}${n > 1 ? "s" : ""}`;

export function renderAdsReport(r: AdsReport, firstName: string): { subject: string; html: string; text: string } {
  const f = format(r.currency), t = r.total;
  const sameMonth = r.week.since.slice(0, 7) === r.week.until.slice(0, 7);
  const period = `du ${sameMonth ? dayNumber(r.week.since) : dayFr(r.week.since)} au ${dayFr(r.week.until)}`;
  const subject = `Tes pubs ${period} : ${f.money(t.week.spend)}, ${plural(t.week.leads, "lead")}, ${t.week.booked} rendez-vous`.replace(/\u00a0/g, " ");
  const intro = t.week.spend
    ? `Sur 7 jours, ${period}, tu as dépensé ${f.money(t.week.spend)} pour ${plural(t.week.leads, "lead")} et ${t.week.booked} rendez-vous.`
    : `Aucune dépense sur 7 jours, ${period}.`;
  const rows: [string, (m: Metrics) => string][] = [
    ["Dépensé", (m) => f.money(m.spend)], ["Impressions", (m) => f.int(m.impressions)], ["CPM", (m) => f.money(m.cpm)], ["Répétition", (m) => f.dec(m.frequency)],
    ["Clics", (m) => f.int(m.clicks)], ["CTR", (m) => f.pct(m.ctr)], ["CPC", (m) => f.money(m.cpc, 2)], ["Visites", (m) => f.int(m.visits)],
    ["Leads", (m) => f.int(m.leads)], ["Coût par lead", (m) => f.money(m.perLead)], ["Rendez-vous", (m) => f.int(m.booked)], ["Coût par RDV", (m) => f.money(m.perBooked)],
  ];
  const cols: [string, Metrics][] = [["7 jours", t.week], ["7 d'avant", t.before], ["30 jours", t.month]];
  const stats = (m: Metrics) => [`CPM ${f.money(m.cpm)}`, `CPC ${f.money(m.cpc, 2)}`, `CTR ${f.pct(m.ctr)}`, m.frequency == null ? null : `répétition\u00a0${f.dec(m.frequency)}`].filter(Boolean).join(" · ");
  const gains = (l: ReportLine) => {
    const say = (m: Metrics) => `${plural(m.leads, "lead")}${m.perLead == null ? "" : ` à ${f.money(m.perLead)}`}, ${m.booked}\u00a0RDV`;
    return [say(l.week), `sur 30 jours : ${say(l.month)}`];
  };
  const MAX = 8, shown = r.ads.slice(0, MAX), rest = r.ads.slice(MAX);
  const restLine = rest.length ? `${plural(rest.length, "autre")} pub${rest.length > 1 ? "s" : ""} : ${f.money(rest.reduce((s, a) => s + a.week.spend, 0))} au total, ${plural(rest.reduce((s, a) => s + a.week.leads, 0), "lead")}.` : "";
  const notes = [
    "Semaine = 7 jours complets, comme dans Meta. Un lead est une personne ; un rendez-vous compte la semaine où il a été obtenu.",
    t.week.leads < 10 ? "Moins de 10 leads sur la semaine : pour juger une pub, fie-toi plutôt aux 30 jours." : "",
    r.unplaced ? `${plural(r.unplaced, "lead")} sans pub identifiée, compté${r.unplaced > 1 ? "s" : ""} dans le total seulement.` : "",
    "La campagne Hong Kong (structures) n'est pas dans ce point.",
  ].filter(Boolean);

  const label = (s: string) => `<div style="${MAIL_LABEL};margin:0 0 8px">${esc(s)}</div>`;
  const line = `border-top:1px solid ${MAIL.creme}`;
  const table = `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin:0 0 26px;font-size:14px;line-height:1.4"><tr><td></td>${cols.map(([h], i) => `<td align="right" style="padding:0 0 8px 6px;${MAIL_SOFT};font-size:12px${i ? "" : ";font-weight:bold"}">${esc(h)}</td>`).join("")}</tr>` +
    rows.map(([n, get]) => `<tr><td style="padding:7px 0;${line}">${esc(n)}</td>${cols.map(([, m], i) => `<td align="right" style="padding:7px 0 7px 6px;${line};white-space:nowrap${i ? `;${MAIL_SOFT}` : ";font-weight:bold"}">${esc(get(m))}</td>`).join("")}</tr>`).join("") + `</table>`;
  const block = (l: ReportLine) => `<tr><td style="padding:11px 0;${line}"><strong>${esc(l.name)}</strong> <span style="white-space:nowrap">${esc(f.money(l.week.spend))}</span><br><span style="${MAIL_SOFT};font-size:13px">${esc(stats(l.week))}</span><br>${gains(l).map(esc).join(`<br><span style="${MAIL_SOFT};font-size:13px">`)}</span></td></tr>`;
  const list = (items: string[]) => `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin:0 0 26px;font-size:15px;line-height:1.5">${items.join("")}</table>`;
  const html = mailShell(
    `<p style="margin:0 0 14px">Bonjour ${esc(firstName)},</p><p style="margin:0 0 22px">${esc(intro)}</p>` +
    (r.stale ? `<p style="margin:0 0 22px"><strong>Attention :</strong> ${esc(r.stale)}</p>` : "") +
    (r.remarks.length ? label("À regarder") + list(r.remarks.map((x) => `<tr><td style="padding:9px 0;${line}">${esc(x)}</td></tr>`)) : "") +
    label("La semaine en chiffres") + table +
    (r.sets.length ? label("Par ensemble") + list(r.sets.map(block)) : "") +
    (shown.length ? label("Par pub, la plus dépensière en premier") + list([...shown.map(block), ...(restLine ? [`<tr><td style="padding:11px 0;${line};${MAIL_SOFT};font-size:13px">${esc(restLine)}</td></tr>`] : [])]) : "") +
    (r.leads.length ? label(`Leads de la semaine (${r.leads.length})`) + list(r.leads.map((l) => `<tr><td style="padding:9px 0;${line}">${esc(l.who)}<br><span style="${MAIL_SOFT};font-size:13px">${esc(l.detail)}</span></td></tr>`)) : "") +
    mailButton(ADS_URL, "Ouvrir les publicités") + `<p style="margin:0;${MAIL_SOFT};font-size:13px">${notes.map(esc).join(" ")}</p>`,
  );
  const lineText = (l: ReportLine) => `- ${l.name} : ${f.money(l.week.spend)}\n  ${stats(l.week)}\n  ${gains(l).join(" ; ")}`;
  const text = [
    `Bonjour ${firstName},`, intro, ...(r.stale ? [`Attention : ${r.stale}`] : []),
    ...(r.remarks.length ? [`À REGARDER\n${r.remarks.map((x) => `- ${x}`).join("\n")}`] : []),
    `LA SEMAINE EN CHIFFRES (7 jours | 7 jours d'avant | 30 jours)\n${rows.map(([n, get]) => `${n} : ${cols.map(([, m]) => get(m)).join(" | ")}`).join("\n")}`,
    ...(r.sets.length ? [`PAR ENSEMBLE\n${r.sets.map(lineText).join("\n")}`] : []),
    ...(shown.length ? [`PAR PUB\n${shown.map(lineText).join("\n")}${restLine ? `\n${restLine}` : ""}`] : []),
    ...(r.leads.length ? [`LEADS DE LA SEMAINE (${r.leads.length})\n${r.leads.map((l) => `- ${l.who} (${l.detail})`).join("\n")}`] : []),
    `Publicités : ${ADS_URL}`, notes.join(" "),
  ].join("\n\n").replace(/\u00a0/g, " ");
  return { subject, html, text };
}
