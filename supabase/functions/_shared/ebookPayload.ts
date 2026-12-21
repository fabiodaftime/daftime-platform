// Ce que ebook-intake envoie à Make pour un téléchargement d'e-book : la ligne du Google Sheet de l'équipe,
// l'e-mail avec l'e-book et l'alerte pour les leads A et B.
//
// Pur TypeScript (ni Deno ni navigateur), testé par vitest. Tout est reconstruit depuis la ligne ebook_downloads,
// pour que l'envoi donne le même résultat qu'il parte du formulaire ou, plus tard, du passage planifié.

import {
  COUNTRIES, EBOOKS, GRADE_ACTION, RECONTACT, ROLES, SITES, UNANSWERED_LABEL, WHATSAPP_ACTION, actionOf,
  revenueLabel, scoreContactOnly, scoreLead,
  type Country, type Ebook, type Grade, type Recontact, type Revenue, type Role, type Sites,
} from './ebookScore.ts';

export const SITE = 'https://www.daftime-advisory-platform.com';

export type DownloadRow = {
  id: string; created_at: string; ebook: Ebook; lead_id: string | null; email: string; first_name: string | null;
  company: string | null; phone: string | null; country: Country; market: string | null;
  role: Role | null; sites: Sites | null; revenue_band: Revenue | null; recontact: Recontact | null;
  score: number; grade: Grade; utm: Record<string, string> | null; qualified_at: string | null;
};
export const DOWNLOAD_COLUMNS =
  'id, created_at, ebook, lead_id, email, first_name, company, phone, country, market, role, sites, revenue_band, recontact, score, grade, utm, qualified_at';

export const ebookLabel = (ebook: Ebook) => (ebook === 'tresorerie' ? 'Trésorerie à 3 mois' : 'Les 10 chiffres');
export const downloadUrlOf = (ebook: Ebook) => `${SITE}/ebooks/${EBOOKS[ebook].file}`;

/** Les questions ont-elles toutes une réponse ? (sinon : contact seul, voir `scoreContactOnly`) */
export const isAnswered = (r: Pick<DownloadRow, 'role' | 'sites' | 'revenue_band' | 'recontact'>): boolean =>
  Boolean(r.role && r.sites && r.revenue_band && r.recontact);

/** Action conseillée d'une ligne : celle de sa note ; un contact seul joignable est relancé par WhatsApp. */
export function actionOfRow(r: Pick<DownloadRow, 'role' | 'sites' | 'revenue_band' | 'recontact' | 'grade' | 'phone'>) {
  const hasPhone = Boolean((r.phone ?? '').replace(/\D/g, ''));
  if (isAnswered(r)) return actionOf(r.grade, r.recontact as Recontact, hasPhone);
  return hasPhone ? WHATSAPP_ACTION : GRADE_ACTION.C;
}

/** Date et heure de Dubaï, au format que Google Sheets reconnaît comme une date dans toutes les langues. */
export function dubaiStamp(d: Date): string {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Dubai', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
      .formatToParts(d).map((x) => [x.type, x.value]),
  );
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}`;
}

/** Lien WhatsApp prêt à l'emploi pour l'équipe : le premier message remet l'e-book, comme la page le promet
 *  sous le champ du numéro (« on te l'envoie aussi sur WhatsApp »). Modifiable avant envoi. */
export function whatsappUrl(digits: string, firstName: string, ebook: Ebook): string {
  if (!digits) return '';
  const sujet = ebook === 'tresorerie' ? 'la trésorerie à 3 mois' : 'les 10 chiffres du restaurateur';
  const text =
    `Bonjour ${firstName}, c'est Clément de Daftime. Comme promis, voici ton e-book sur ${sujet} : ${downloadUrlOf(ebook)}\n\n` +
    `As-tu 10 minutes cette semaine pour qu'on regarde tes chiffres ensemble ?`;
  return `https://wa.me/${digits}?text=${encodeURIComponent(text)}`;
}

/** Le message envoyé au webhook Make.
 *  `repeat` : ce prospect avait déjà téléchargé un e-book.
 *  `late`   : les réponses arrivent alors que la ligne « contact seul » est déjà partie (plus de 5 minutes après) :
 *             Make ajoute une deuxième ligne, signalée dans la colonne « Source » pour que l'équipe garde celle-ci. */
export function ebookPayload(row: DownloadRow, opts: { repeat?: boolean; late?: boolean } = {}): Record<string, unknown> {
  const digits = (row.phone ?? '').replace(/\D/g, '');
  const firstName = row.first_name ?? '';
  const utm = row.utm ?? {};
  const market = row.market ?? '';
  const answered = isAnswered(row);
  const act = actionOfRow(row);

  let scoreDetail: string;
  if (answered) {
    const { detail } = scoreLead({ country: row.country, role: row.role as Role, sites: row.sites as Sites, revenue: row.revenue_band as Revenue, recontact: row.recontact as Recontact });
    scoreDetail = `Rappel ${detail.rappel} · CA ${detail.ca} · Rôle ${detail.role} · Établissements ${detail.etablissements} · Pays ${detail.pays}`;
  } else {
    scoreDetail = `Questions sans réponse : note C par défaut · Pays ${scoreContactOnly(row.country).detail.pays}`;
  }

  const origin = [utm.utm_source, utm.utm_content ? `pub ${utm.utm_content}` : '', market ? `lien ${market}` : ''].filter(Boolean).join(' · ') || 'direct';
  const source = opts.late ? `Réponses arrivées après coup : garder cette ligne, l'autre est en double · ${origin}` : origin;

  return {
    type: 'ebook_download',
    id: row.id,
    created_at: row.created_at,
    date_dubai: dubaiStamp(new Date(row.created_at)),
    ebook: row.ebook,
    ebook_label: ebookLabel(row.ebook),
    ebook_title: EBOOKS[row.ebook].title,
    download_url: downloadUrlOf(row.ebook),
    first_name: firstName,
    email: row.email,
    company: row.company ?? '',
    phone: digits ? `+${digits}` : '',
    whatsapp_url: whatsappUrl(digits, firstName, row.ebook),
    country: row.country,
    country_label: COUNTRIES[row.country].label,
    role_label: answered ? ROLES[row.role as Role].label : UNANSWERED_LABEL,
    sites_label: answered ? SITES[row.sites as Sites].label : UNANSWERED_LABEL,
    revenue_label: answered ? revenueLabel(row.country, row.revenue_band as Revenue) : UNANSWERED_LABEL,
    recontact: row.recontact ?? '',
    recontact_label: answered ? RECONTACT[row.recontact as Recontact].label : UNANSWERED_LABEL,
    answered,
    late: Boolean(opts.late),
    score: row.score,
    grade: row.grade,
    score_detail: scoreDetail,
    action: act.action,
    status: act.status,
    alert: row.grade === 'A' || row.grade === 'B',
    repeat: Boolean(opts.repeat),
    source,
    utm_campaign: utm.utm_campaign ?? '',
    utm_content: utm.utm_content ?? '',
    lead_id: row.lead_id ?? '',
    crm_url: `${SITE}/?view=commercial`,
  };
}
