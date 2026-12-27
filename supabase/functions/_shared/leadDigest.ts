// Mail du matin du suivi des leads (demande de Fabio, 27 déc. 2026) : chaque jour ouvré, la personne qui suit les leads
// reçoit ce qui est en retard et ce qu'elle doit envoyer aujourd'hui, avec les messages déjà rédigés.
//
// Pur TypeScript (ni Deno ni navigateur) : utilisé par l'edge function lead-morning-digest, testé par vitest.
// Qui est à recontacter, et quand : règle commune de leadFollowUp.ts, donc les mêmes leads que l'écran et le Sheet.
//
// Les leads e-book reçoivent déjà des mails automatiques (mail-sequences) : on demande ici un appel ou un message
// PERSONNEL. L'e-mail n'est l'action principale que pour un lead sans numéro.

import { MAIL, MAIL_LABEL, MAIL_LINK, MAIL_SOFT, mailButton, mailShell } from "./emailBrand.ts";
import { bookingToConfirm, daysBetween, dubaiDay, followUp, nothingPlanned, type FollowUpLead } from "./leadFollowUp.ts";
import { firstNameOf } from "./mailSequences.ts";

export const DIGEST_URL = "https://www.daftime-advisory-platform.com/?view=commercial&vue=liste";

export type DigestLead = FollowUpLead & {
  id: string; name: string | null; company: string | null; city: string | null; phone: string | null; email: string | null; origin: string | null;
  contact_count?: number | null;
  /** Pourquoi ne plus lui écrire par e-mail (mail_optouts.reason), ou null. */
  optout?: string | null;
  /** Un mail automatique part vers lui aujourd'hui. */
  auto_today?: boolean;
};
export type DigestItem = {
  id: string; name: string; who: string; why: string; what: string; alerts: string[];
  tel: string | null; whatsapp: string | null; mail: string | null;
};
export type Digest = { day: string; late: DigestItem[]; today: DigestItem[]; meetings: DigestItem[]; confirm: DigestItem[]; idle: string[] };

const dayMonth = (day: string) => `${day.slice(8, 10)}/${day.slice(5, 7)}`;
const hour = (iso: string) => new Intl.DateTimeFormat("fr-FR", { timeZone: "Asia/Dubai", hour: "2-digit", minute: "2-digit" }).format(new Date(iso)).replace(":", " h ");

// ── Numéro ─────────────────────────────────────────────────────────────────────────────────────────────────
/** Nombre de chiffres après l'indicatif, pour les pays où il est fixe. */
const NATIONAL: Record<string, number> = { "351": 9, "852": 8, "33": 9, "34": 9 };
export function phoneCheck(phone: string | null): { digits: string; odd: boolean } {
  const digits = (phone ?? "").replace(/\D/g, "");
  if (digits.length < 8) return { digits: "", odd: !!digits };
  const dial = Object.keys(NATIONAL).find((d) => digits.startsWith(d));
  return { digits, odd: !!dial && digits.length - dial.length !== NATIONAL[dial] };
}

// ── Messages prêts à partir : tutoiement, courts, modifiables avant envoi ──────────────────────────────────────
const SUBJECT: Record<string, string> = { "ebook-10-chiffres": "les 10 chiffres du restaurateur", "ebook-tresorerie": "la trésorerie à 3 mois" };
export type Draft = { subject: string; text: string };
/** Premier contact, première relance, puis relances suivantes. null : pas de message type (échange déjà avancé, ou lead
 *  arrivé par une page en anglais). */
export function draftFor(l: DigestLead): Draft | null {
  if ((l.stage !== "nouveau" && l.stage !== "contacte") || l.origin?.endsWith("-en")) return null;
  const first = firstNameOf(l.name);
  const hello = `Bonjour${first ? ` ${first}` : ""}, c'est Clément de Daftime.`;
  const title = (s: string) => (first ? `${first}, ${s}` : s.charAt(0).toUpperCase() + s.slice(1));
  const ebook = SUBJECT[l.origin ?? ""];
  if (l.stage === "nouveau") {
    return {
      subject: title("10 minutes pour regarder tes chiffres ?"),
      text: `${hello} ${ebook ? `Tu as téléchargé notre e-book sur ${ebook}` : "Tu nous as contactés au sujet du suivi de tes chiffres"} : as-tu 10 minutes cette semaine pour qu'on regarde tes chiffres ensemble ?`,
    };
  }
  const about = ebook ? `notre e-book sur ${ebook}` : "tes chiffres";
  return (l.contact_count ?? 0) <= 1
    ? { subject: title("on se parle 10 minutes cette semaine ?"), text: `${hello} Je reviens vers toi au sujet de ${about}. Tu as 10 minutes cette semaine pour en parler ? Dis-moi le moment qui t'arrange, je t'appelle.` }
    : { subject: title("je te recontacte plus tard ?"), text: `${hello} Je n'ai pas réussi à te joindre au sujet de ${about}. Si ce n'est pas le bon moment, dis-moi simplement quand te recontacter, je m'adapte.` };
}

const OPTOUT: Record<string, string> = {
  adresse_invalide: "son adresse e-mail est rejetée, ne lui écris pas par e-mail",
  desinscrit: "s'est désinscrit des e-mails, ne lui écris pas par e-mail",
  signalement: "a signalé nos e-mails comme indésirables, ne lui écris pas par e-mail",
};

function item(l: DigestLead, why: string, what: string | null, account: string): DigestItem {
  const { digits, odd } = phoneCheck(l.phone);
  const draft = draftFor(l);
  const canMail = !!l.email && !l.optout;
  const custom = l.next_action?.trim() && !/^Appeler sous \d+ h/.test(l.next_action) ? l.next_action.trim().slice(0, 140) : null;
  // Numéro douteux ET plus d'e-mail possible : inutile de lui demander d'appeler.
  const act = odd && !canMail ? "Injoignable pour l'instant : retrouve son numéro, ou classe-le « Perdu »." : digits
    ? l.stage === "nouveau" ? "Appelle. Pas de réponse : envoie le WhatsApp." : "Rappelle. Pas de réponse : envoie le WhatsApp."
    : canMail ? "Envoie l'e-mail." : "Trouve un autre moyen de le joindre, ou classe-le « Perdu ».";
  const alerts: string[] = [];
  if (odd) alerts.push("numéro à vérifier, il n'a pas le bon nombre de chiffres");
  if (l.optout) alerts.push(OPTOUT[l.optout] ?? "ne plus lui écrire par e-mail");
  if (!digits && canMail && l.auto_today) alerts.push("un mail automatique lui arrive aussi aujourd'hui, reste court et personnel");
  const mail = canMail
    ? `https://mail.google.com/mail/u/${encodeURIComponent(account)}/?${[["view", "cm"], ["fs", "1"], ["to", l.email!], ...(draft ? [["su", draft.subject], ["body", `${draft.text}\n\nClément\nDaftime Advisory`]] : [])].map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join("&")}`
    : null;
  return {
    id: l.id, name: l.name?.trim() || l.email || "Sans nom", who: [l.company, l.city].filter(Boolean).join(" · "), why,
    what: what ?? (custom ? `${custom.replace(/[.\s]+$/, "")}.` : act), alerts,
    tel: digits ? `+${digits}` : null,
    whatsapp: digits ? `https://wa.me/${digits}${draft ? `?text=${encodeURIComponent(draft.text)}` : ""}` : null,
    mail,
  };
}

/** Les leads du jour, à l'heure de Dubaï. `account` : adresse Gmail de la personne qui reçoit le mail. */
export function buildDigest(leads: DigestLead[], account: string, now = new Date()): Digest {
  const day = dubaiDay(now);
  const out: Digest = { day, late: [], today: [], meetings: [], confirm: [], idle: [] };
  const due: { l: DigestLead; on: string }[] = [];
  for (const l of leads) {
    if (l.stage === "gagne" || l.stage === "perdu") continue;
    if (bookingToConfirm(l, now) && dubaiDay(l.booking_start!) < day) {
      out.confirm.push(item(l, `Rendez-vous prévu le ${dayMonth(dubaiDay(l.booking_start!))}`, "Dis sur sa fiche s'il a eu lieu, ou pas.", account));
      continue;
    }
    if (l.booking_status === "active" && l.booking_start && dubaiDay(l.booking_start) === day) {
      out.meetings.push(item(l, `Aujourd'hui à ${hour(l.booking_start)} (Dubaï)`, null, account));
      continue;
    }
    const f = followUp(l, now);
    if (f && f.on <= day) due.push({ l, on: f.on });
    else if (nothingPlanned(l, now)) out.idle.push(l.name?.trim() || l.email || "Sans nom");
  }
  // Le plus en retard d'abord ; à égalité, les premiers contacts avant les relances.
  due.sort((a, b) => a.on.localeCompare(b.on) || Number(b.l.stage === "nouveau") - Number(a.l.stage === "nouveau") || a.l.created_at.localeCompare(b.l.created_at));
  for (const { l, on } of due) {
    const late = daysBetween(on, day);
    const n = l.contact_count ?? 0;
    const base = l.stage === "nouveau"
      ? `Premier contact, arrivé le ${dayMonth(dubaiDay(l.created_at))}`
      : [l.last_contact_at ? `Dernier contact le ${dayMonth(dubaiDay(l.last_contact_at))}` : null, n > 1 ? `${n} contacts sans réponse` : null].filter(Boolean).join(", ") || "Déjà contacté, date non notée";
    (late > 0 ? out.late : out.today).push(item(l, late > 0 ? `${late} jour${late > 1 ? "s" : ""} de retard. ${base}` : base, null, account));
  }
  return out;
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/« /g, "«&nbsp;").replace(/ »/g, "&nbsp;»");
const count = (n: number, one: string, many = one) => `${n} ${n > 1 ? many : one}`;

export function renderDigest(d: Digest, firstName: string): { subject: string; html: string; text: string } {
  const date = new Intl.DateTimeFormat("fr-FR", { timeZone: "UTC", weekday: "long", day: "numeric", month: "long" }).format(new Date(`${d.day}T00:00:00Z`));
  const parts = [d.late.length ? `${d.late.length} en retard` : null, d.today.length ? `${d.today.length} à contacter aujourd'hui` : null, d.meetings.length ? `${d.meetings.length} rendez-vous` : null].filter(Boolean) as string[];
  const subject = `Tes leads du ${date} : ${parts.length ? parts.join(", ") : "rien en retard"}`;
  const nothing = !d.late.length && !d.today.length && !d.meetings.length && !d.confirm.length;
  const intro = nothing
    ? "D'après la plateforme, tu es à jour : personne en retard, personne à contacter aujourd'hui."
    : d.late.length
      ? `D'après la plateforme, il te reste ${count(d.late.length, "lead")}${d.late.length > 1 ? "s" : ""} en retard. Commence par là, puis passe à ceux du jour. Les messages sont déjà rédigés : relis, ajuste, envoie.`
      : "D'après la plateforme, tu n'as aucun retard. Voici ce qui est prévu aujourd'hui. Les messages sont déjà rédigés : relis, ajuste, envoie.";
  const after = "Après chaque appel ou message, note-le sur la fiche (« Appel sans réponse », « WhatsApp envoyé » ou « E-mail envoyé ») ou dans Dernier contact du Sheet. Le lead revient tout seul 72 h plus tard. Sans ça, il sera compté en retard demain matin.";
  const idle = d.idle.length ? `Sans aucune date prévue : ${d.idle.join(", ")}. Mets une date sur leur fiche, ou classe-les « Perdu ».` : "";
  const sections: [string, DigestItem[]][] = [["En retard", d.late], ["Rendez-vous du jour", d.meetings], ["À contacter aujourd'hui", d.today], ["Rendez-vous passés à confirmer", d.confirm]];

  const row = (i: DigestItem) => {
    const links = [
      i.tel ? `<a href="tel:${esc(i.tel)}" style="${MAIL_LINK}">${esc(i.tel)}</a>` : "",
      i.whatsapp ? `<a href="${esc(i.whatsapp)}" style="${MAIL_LINK}">WhatsApp</a>` : "",
      i.mail ? `<a href="${esc(i.mail)}" style="${MAIL_LINK}">E-mail</a>` : "",
    ].filter(Boolean).join(" &nbsp;·&nbsp; ");
    return `<tr><td style="padding:12px 0;border-top:1px solid ${MAIL.creme}"><strong>${esc(i.name)}</strong>${i.who ? ` <span style="${MAIL_SOFT}">${esc(i.who)}</span>` : ""}<br>` +
      `<span style="${MAIL_SOFT};font-size:13px">${esc(i.why)}</span><br>${esc(i.what)}` +
      i.alerts.map((a) => `<br><span style="font-size:13px">Attention : ${esc(a)}.</span>`).join("") + (links ? `<br>${links}` : "") + `</td></tr>`;
  };
  const html = mailShell(
    `<p style="margin:0 0 14px">Bonjour ${esc(firstName)},</p><p style="margin:0 0 20px">${esc(intro)}</p>` +
    sections.filter(([, l]) => l.length).map(([t, l]) => `<div style="${MAIL_LABEL};margin:0 0 8px">${esc(t)} (${l.length})</div><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin:0 0 24px;font-size:15px;line-height:1.55">${l.map(row).join("")}</table>`).join("") +
    (idle ? `<p style="margin:0 0 20px">${esc(idle)}</p>` : "") + mailButton(DIGEST_URL, "Ouvrir le suivi des leads") + (nothing ? "" : `<p style="margin:0;${MAIL_SOFT};font-size:13px">${esc(after)}</p>`),
  );
  const text = [
    `Bonjour ${firstName},`, intro,
    ...sections.filter(([, l]) => l.length).map(([t, l]) => `${t.toUpperCase()} (${l.length})\n` + l.map((i) =>
      [`- ${i.name}${i.who ? ` (${i.who})` : ""}`, `  ${i.why}`, `  ${i.what}`, ...i.alerts.map((a) => `  Attention : ${a}.`), i.tel ? `  ${i.tel}` : "", i.whatsapp ? `  WhatsApp : ${i.whatsapp}` : "", i.mail ? `  E-mail : ${i.mail}` : ""].filter(Boolean).join("\n")).join("\n\n")),
    ...(idle ? [idle] : []), `Suivi des leads : ${DIGEST_URL}`, ...(nothing ? [] : [after]),
  ].join("\n\n");
  return { subject, html, text };
}
