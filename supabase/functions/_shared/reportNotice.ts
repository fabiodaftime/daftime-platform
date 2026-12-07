// E-mail « Ton rapport de … est prêt » (phase 67) : envoyé par le scénario Make des relances (doc-reminders, kind
// « rapport ») à chaque compte client du dossier, à la première publication du mois. Tutoiement, comme l'espace client.
// Les 3 points sont ceux du rapport publié (data_json.points), relus au moment de l'envoi.

const MONTHS = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"];

/** « 2026-11-01 » → « novembre 2026 ». Une date illisible est rendue telle quelle. */
export function monthLabel(period: string): string {
  const m = /^(\d{4})-(\d{2})/.exec(period ?? "");
  const i = m ? Number(m[2]) - 1 : -1;
  return m && i >= 0 && i < 12 ? `${MONTHS[i]} ${m[1]}` : String(period ?? "");
}

/** Les 3 premiers points qui ont un texte, comme sur l'accueil de l'espace client. */
export function reportPoints(points: unknown): string[] {
  if (!Array.isArray(points)) return [];
  return points
    .map((p) => (p && typeof p === "object" && typeof (p as { text?: unknown }).text === "string" ? (p as { text: string }).text.trim() : ""))
    .filter(Boolean)
    .slice(0, 3);
}

const firstNameOf = (name?: string | null) => (name ?? "").trim().split(/\s+/)[0] ?? "";
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export type ReportNoticeInput = { firstName?: string | null; establishment: string; period: string; points: string[]; link: string };

export function reportReadyEmail(i: ReportNoticeInput): { subject: string; html: string; text: string } {
  const month = monthLabel(i.period);
  const fn = firstNameOf(i.firstName);
  const hello = fn ? `Bonjour ${fn},` : "Bonjour,";
  const subject = `Ton rapport de ${month} est prêt`;
  const intro = `Ton rapport de ${month} pour ${i.establishment} est prêt dans ton espace.`;
  const pts = i.points.slice(0, 3);
  const text = [
    hello, "",
    intro, "",
    ...(pts.length ? ["Les 3 points du mois :", ...pts.map((p, k) => `${k + 1}. ${p}`), ""] : []),
    "Le détail du mois est dans ton rapport :", i.link, "",
    "Une question sur un chiffre ? Réponds simplement à cet e-mail.", "",
    "À très vite,", "L'équipe Daftime",
  ].join("\n");
  const li = (p: string) => `<li style="margin:0 0 10px">${esc(p)}</li>`;
  const html = `<!DOCTYPE html><html><body style="margin:0;background:#F4F5F9;font-family:Helvetica,Arial,sans-serif;color:#1A1D56">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#F4F5F9;padding:24px 0"><tr><td align="center">
<table role="presentation" width="560" cellspacing="0" cellpadding="0" style="max-width:560px;width:100%;background:#ffffff;border-radius:12px;overflow:hidden">
<tr><td style="background:#1A1D56;padding:22px 28px;color:#ffffff;font-size:20px;font-weight:bold;letter-spacing:0.5px">Daftime</td></tr>
<tr><td style="height:4px;background:#D8D403;line-height:4px;font-size:0">&nbsp;</td></tr>
<tr><td style="padding:28px;font-size:15px;line-height:1.55">
<p style="margin:0 0 14px">${esc(hello)}</p>
<p style="margin:0 0 18px">Ton rapport de <strong>${esc(month)}</strong> pour <strong>${esc(i.establishment)}</strong> est prêt dans ton espace.</p>
${pts.length ? `<p style="margin:0 0 8px;font-size:12px;letter-spacing:1px;text-transform:uppercase;color:#5B5F86">Les 3 points du mois</p>
<ol style="margin:0 0 22px;padding-left:20px">${pts.map(li).join("")}</ol>` : ""}
<p style="margin:0 0 22px"><a href="${esc(i.link)}" style="display:inline-block;background:#1A1D56;color:#ffffff;text-decoration:none;padding:12px 22px;border-radius:8px;font-weight:bold">Ouvrir mon rapport</a></p>
<p style="margin:0">Une question sur un chiffre ? Réponds simplement à cet e-mail.</p>
</td></tr>
<tr><td style="padding:16px 28px;border-top:1px solid #ECEDF3;color:#8A8DA8;font-size:12px">Daftime Advisory · Direction financière externalisée</td></tr>
</table></td></tr></table></body></html>`;
  return { subject, html, text };
}
