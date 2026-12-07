// Données attendues d'un dossier, lien de dépôt et relances (phase 59) : logique pure, partagée par le cockpit, la
// page publique de dépôt et les edge functions client-upload / doc-reminders. Testée dans __tests__/docRequests.test.ts.
// Rédaction des messages au prospect : pas de tiret long (consigne de Fabio pour tout texte envoyé à un prospect).

// « a_refaire » (phase 65) : arrivée mais inutilisable (illisible, incomplète, mauvais mois) ; l'équipe dit pourquoi dans
// redo_reason, que le client lit. Elle compte comme manquante jusqu'au prochain dépôt.
export type DocStatus = "attendu" | "recu" | "non_dispo" | "a_refaire";
export type DocRequest = {
  id: string; grp: string | null; label: string; note: string | null; required: boolean; status: DocStatus; kinds?: string[] | null;
  redo_reason?: string | null;
};

/** Natures de fichier (docKinds) qui cochent un élément quand un fichier reconnu arrive, d'après son libellé. */
export function kindsForLabel(label: string, note = ""): string[] {
  const t = `${label} ${note}`.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
  const k = new Set<string>();
  if (/releve.*banc|bancaire|tous les comptes/.test(t)) k.add("bank");
  if (/caisse|z de cloture/.test(t) && !/terminal/.test(t)) k.add("pos");
  if (/par famille|par article|par jour|par service/.test(t)) k.add("pos_detail");
  if (/livraison|foodpanda|deliveroo|uber eats|talabat|keeta/.test(t)) k.add("delivery");
  if (/terminal de paiement|psp|stripe|shopify payments|paypal|frais\b|versements|payouts|paiements par/.test(t)) k.add("psp");
  if (/fournisseur|matieres|achats/.test(t) && !/inventaire/.test(t)) k.add("purchases");
  if (/inventaire|niveaux de stock/.test(t)) k.add("inventory");
  if (/\bpaie\b|salaires|payroll/.test(t)) k.add("payroll");
  if (/\bbail\b|loyer/.test(t)) k.add("rent");
  if (/energie|electricite|charges recurrentes/.test(t)) k.add("utilities");
  if (/compte de resultat|bilan|grand livre|etats financiers|\bcompta\b/.test(t)) k.add("accounting");
  return [...k];
}

export const isMissing = (r: Pick<DocRequest, "status">) => r.status === "attendu" || r.status === "a_refaire";
/** Statuts qu'un nouveau dépôt du client fait passer à « reçu ». */
export const RECEIVABLE: DocStatus[] = ["attendu", "a_refaire"];
export const missingRequired = <T extends Pick<DocRequest, "status" | "required">>(items: T[]) => items.filter((r) => r.required && isMissing(r));
export function progress(items: Pick<DocRequest, "status" | "required">[]) {
  const req = items.filter((r) => r.required);
  return {
    required: req.length, requiredDone: req.filter((r) => !isMissing(r)).length,
    total: items.length, done: items.filter((r) => !isMissing(r)).length,
  };
}

// ─────────────────────────────────────────────────────────── relances automatiques ──
// Trois e-mails au plus : 2 jours après l'activation, puis 3 jours plus tard (J+5), puis 5 jours plus tard (J+10).
// Envoi vers 8 h UTC : midi à Dubaï, 16 h à Hong Kong, 9 h à Paris.
export const MAX_REMINDERS = 3;
const GAPS_DAYS = [2, 3, 5];

export function nextReminderAt(sent: number, from: Date = new Date()): string | null {
  if (sent >= MAX_REMINDERS) return null;
  const d = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate() + GAPS_DAYS[sent], 8, 0, 0));
  return d.toISOString();
}

/** Après un dépôt du prospect : la prochaine relance attend au moins deux jours (il est en train d'envoyer). */
export function postponeAfterUpload(next: string | null, now: Date = new Date()): string | null {
  if (!next) return null;
  const min = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 2, 8, 0, 0));
  return new Date(next) < min ? min.toISOString() : next;
}

// ─────────────────────────────────────────────────────────────── messages ──
export type ReminderInput = {
  firstName?: string | null; establishment: string; link: string; missing: MissingItem[]; n?: number;
};
/** Une donnée encore attendue ; `redo` : elle est arrivée mais est à refaire, avec le mot de l'équipe. */
export type MissingItem = { label: string; required: boolean; redo?: string | null };
/** Libellé d'une donnée attendue dans un message : « Relevé (à refaire : la page 2 manque) ». */
export const missingLabel = (m: MissingItem) =>
  m.redo === undefined || m.redo === null ? m.label : `${m.label} (à refaire${m.redo.trim() ? ` : ${m.redo.trim()}` : ""})`;
/** Les données à citer dans une relance, depuis la liste du dossier. */
export const missingItems = (items: Pick<DocRequest, "label" | "required" | "status" | "redo_reason">[]): MissingItem[] =>
  items.filter(isMissing).map((r) => ({ label: r.label, required: r.required, ...(r.status === "a_refaire" ? { redo: r.redo_reason ?? "" } : {}) }));

const firstNameOf = (name?: string | null) => (name ?? "").trim().split(/\s+/)[0] ?? "";
const listOf = (missing: ReminderInput["missing"]) => {
  const req = missing.filter((m) => m.required), opt = missing.filter((m) => !m.required);
  return { req, opt };
};

/** Message court, pour WhatsApp ou un e-mail écrit par l'équipe. */
export function reminderText(i: ReminderInput): string {
  const hello = firstNameOf(i.firstName) ? `Bonjour ${firstNameOf(i.firstName)},` : "Bonjour,";
  const { req, opt } = listOf(i.missing);
  const lines = [hello, "", `Pour finaliser le tableau de bord de ${i.establishment}, il nous manque encore :`];
  for (const m of req) lines.push(`• ${missingLabel(m)}`);
  if (opt.length) {
    lines.push("", "Et si vous les avez sous la main (facultatif) :");
    for (const m of opt) lines.push(`• ${missingLabel(m)}`);
  }
  lines.push("", "Vous pouvez tout déposer ici, sans créer de compte :", i.link, "", "Merci, et à très vite.", "L'équipe Daftime");
  return lines.join("\n");
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** E-mail automatique, à la charte Daftime (bandeau bleu nuit, filet jaune, bouton de dépôt). */
export function reminderEmail(i: ReminderInput): { subject: string; html: string; text: string } {
  const n = i.n ?? 1;
  const subject = n >= MAX_REMINDERS
    ? `Dernier rappel : vos documents pour ${i.establishment}`
    : n === 1 ? `Vos documents pour le tableau de bord de ${i.establishment}` : `Rappel : quelques documents pour ${i.establishment}`;
  const { req, opt } = listOf(i.missing);
  const fn = firstNameOf(i.firstName);
  const li = (m: MissingItem) => `<li style="margin:0 0 6px">${esc(missingLabel(m))}</li>`;
  const html = `<!DOCTYPE html><html><body style="margin:0;background:#F4F5F9;font-family:Helvetica,Arial,sans-serif;color:#1A1D56">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#F4F5F9;padding:24px 0"><tr><td align="center">
<table role="presentation" width="560" cellspacing="0" cellpadding="0" style="max-width:560px;width:100%;background:#ffffff;border-radius:12px;overflow:hidden">
<tr><td style="background:#1A1D56;padding:22px 28px;color:#ffffff;font-size:20px;font-weight:bold;letter-spacing:0.5px">Daftime</td></tr>
<tr><td style="height:4px;background:#D8D403;line-height:4px;font-size:0">&nbsp;</td></tr>
<tr><td style="padding:28px;font-size:15px;line-height:1.55">
<p style="margin:0 0 14px">${fn ? `Bonjour ${esc(fn)},` : "Bonjour,"}</p>
<p style="margin:0 0 14px">Pour finaliser le tableau de bord de <strong>${esc(i.establishment)}</strong>, il nous manque encore :</p>
<ul style="margin:0 0 14px;padding-left:20px">${req.map(li).join("")}</ul>
${opt.length ? `<p style="margin:0 0 8px;color:#5B5F86">Et si vous les avez sous la main (facultatif) :</p><ul style="margin:0 0 14px;padding-left:20px;color:#5B5F86">${opt.map(li).join("")}</ul>` : ""}
<p style="margin:0 0 22px">Vous pouvez tout déposer en quelques clics, sans créer de compte. Un export ou une photo lisible suffit.</p>
<p style="margin:0 0 22px"><a href="${esc(i.link)}" style="display:inline-block;background:#1A1D56;color:#ffffff;text-decoration:none;padding:12px 22px;border-radius:8px;font-weight:bold">Déposer mes documents</a></p>
<p style="margin:0;color:#5B5F86;font-size:13px">Une question ? Répondez simplement à cet e-mail.</p>
</td></tr>
<tr><td style="padding:16px 28px;border-top:1px solid #ECEDF3;color:#8A8DA8;font-size:12px">Daftime Advisory · Direction financière externalisée</td></tr>
</table></td></tr></table></body></html>`;
  return { subject, html, text: reminderText(i) };
}

// ─────────────────────────────────────────────────────────── dépôt par lien ──
export const UPLOAD_MAX_FILES = 15;
export const UPLOAD_MAX_BYTES = 50 * 1024 * 1024;
export const UPLOAD_EXTENSIONS = ["pdf", "xls", "xlsx", "xlsm", "csv", "txt", "doc", "docx", "jpg", "jpeg", "png", "heic", "webp", "zip"];
export const extOf = (name: string) => (name.split(".").pop() ?? "").toLowerCase();

/** Nom de stockage libre dans le mois : « nom.ext », sinon « nom (2).ext », « nom (3).ext »… */
export function freeFileName(name: string, taken: Iterable<string>): string {
  const used = new Set([...taken].map((x) => x.toLowerCase()));
  if (!used.has(name.toLowerCase())) return name;
  const dot = name.lastIndexOf(".");
  const base = dot > 0 ? name.slice(0, dot) : name, ext = dot > 0 ? name.slice(dot) : "";
  for (let i = 2; ; i++) { const c = `${base} (${i})${ext}`; if (!used.has(c.toLowerCase())) return c; }
}
