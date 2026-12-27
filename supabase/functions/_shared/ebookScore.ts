// Grille de notation des leads e-books (landings /ebook/10-chiffres et /ebook/tresorerie).
//
// Pur TypeScript (ni Deno ni navigateur) : utilisé par l'edge function ebook-intake, testé par vitest.
// La même grille est recopiée dans l'onglet « Grille de notation » du Google Sheet de l'équipe commerciale :
// toute modification ici doit y être reportée.
//
// Score sur 100 = rappel souhaité (30) + chiffre d'affaires mensuel (25) + rôle (20) + établissements (15) + pays (10).
// Lettre : A ≥ 70, B ≥ 50, C ≥ 30, D en dessous. Un prospect qui répond « Non merci » au rappel n'est jamais
// appelé : sa lettre est plafonnée à C. Tout le monde a un premier contact sous 24 h (décision de Fabio, 27 déc. 2026) :
// un appel pour A et B, un message écrit pour C et D (WhatsApp s'il a laissé son numéro, sinon e-mail). La suite, sans
// réponse, est dans leadFollowUp.ts.

export type Ebook = '10-chiffres' | 'tresorerie';
export type Country = 'ae' | 'hk' | 'pt' | 'fr' | 'autre';
export type Role = 'proprietaire' | 'gerant' | 'finance' | 'autre';
export type Sites = '1' | '2-3' | '4+' | 'projet';
export type Revenue = 't1' | 't2' | 't3' | 't4' | 'nsp';
export type Recontact = 'semaine' | 'plus_tard' | 'non';
export type Grade = 'A' | 'B' | 'C' | 'D';

export const EBOOKS: Record<Ebook, { title: string; file: string }> = {
  '10-chiffres': { title: 'Les 10 chiffres qu’un restaurateur doit regarder chaque semaine', file: '10-chiffres-restaurateur-daftime.pdf' },
  tresorerie: { title: 'Trésorerie : ne plus jamais être surpris à 3 mois', file: 'tresorerie-3-mois-restaurateur-daftime.pdf' },
};

export const COUNTRIES: Record<Country, { label: string; currency: 'AED' | 'HKD' | 'EUR'; dial: string; points: number }> = {
  ae: { label: 'Émirats', currency: 'AED', dial: '971', points: 10 },
  hk: { label: 'Hong Kong', currency: 'HKD', dial: '852', points: 10 },
  pt: { label: 'Portugal', currency: 'EUR', dial: '351', points: 10 },
  fr: { label: 'France', currency: 'EUR', dial: '33', points: 6 },
  autre: { label: 'Autre pays', currency: 'EUR', dial: '', points: 3 },
};

export const ROLES: Record<Role, { label: string; points: number }> = {
  proprietaire: { label: 'Propriétaire ou associé', points: 20 },
  gerant: { label: 'Gérant ou directeur', points: 14 },
  finance: { label: 'Finance ou comptabilité', points: 10 },
  autre: { label: 'Autre', points: 2 },
};

export const SITES: Record<Sites, { label: string; points: number }> = {
  '1': { label: '1 établissement', points: 8 },
  '2-3': { label: '2 ou 3 établissements', points: 12 },
  '4+': { label: '4 établissements ou plus', points: 15 },
  projet: { label: 'Projet d’ouverture', points: 4 },
};

/** Tranches de CA mensuel HT, dans la devise du pays (ordre de grandeur : 1 € ≈ 4,2 AED ≈ 9 HKD). */
export const REVENUE_BANDS: Record<'EUR' | 'AED' | 'HKD', Record<Exclude<Revenue, 'nsp'>, string>> = {
  EUR: { t1: 'Moins de 30 000 €', t2: '30 000 à 80 000 €', t3: '80 000 à 200 000 €', t4: 'Plus de 200 000 €' },
  AED: { t1: 'Moins de 120 000 AED', t2: '120 000 à 350 000 AED', t3: '350 000 à 850 000 AED', t4: 'Plus de 850 000 AED' },
  HKD: { t1: 'Moins de 250 000 HKD', t2: '250 000 à 700 000 HKD', t3: '700 000 à 1,8 M HKD', t4: 'Plus de 1,8 M HKD' },
};
export const REVENUE_POINTS: Record<Revenue, number> = { t1: 3, t2: 12, t3: 20, t4: 25, nsp: 8 };
export const REVENUE_NSP_LABEL = 'Je préfère ne pas le dire';

export const RECONTACT: Record<Recontact, { label: string; points: number }> = {
  semaine: { label: 'Oui, cette semaine', points: 30 },
  plus_tard: { label: 'Oui, mais plus tard', points: 15 },
  non: { label: 'Non merci, juste l’e-book', points: 0 },
};

export const GRADE_ACTION: Record<Grade, { action: string; status: string; callWithinDays: number | null }> = {
  A: { action: 'Appeler sous 24 h', status: 'À appeler', callWithinDays: 1 },
  B: { action: 'Appeler sous 24 h', status: 'À appeler', callWithinDays: 1 },
  C: { action: 'Premier message par e-mail sous 24 h', status: 'À contacter par e-mail', callWithinDays: null },
  D: { action: 'Premier message par e-mail sous 24 h', status: 'À contacter par e-mail', callWithinDays: null },
};
/** Lead C ou D qui a laissé son numéro : un message WhatsApp plutôt qu'un e-mail (décision de Fabio, 21 déc. 2026).
 *  Toujours pas d'appel : `callWithinDays` reste vide, l'action vit dans la file du Google Sheet.
 *  Ces statuts d'arrivée disent « à contacter » : personne n'a encore écrit au lead. « À relancer par… » est
 *  réservé à la suite, une fois le premier message parti (étape « Contacté, à relancer », 22 déc. 2026). */
export const WHATSAPP_ACTION: (typeof GRADE_ACTION)[Grade] = { action: 'Premier message par WhatsApp sous 24 h', status: 'À contacter par WhatsApp', callWithinDays: null };

export type Answers = { country: Country; role: Role; sites: Sites; revenue: Revenue; recontact: Recontact };

const has = <T extends string>(o: Record<T, unknown>, k: unknown): k is T => typeof k === 'string' && Object.prototype.hasOwnProperty.call(o, k);
export const isEbook = (v: unknown): v is Ebook => has(EBOOKS, v);
export const isCountry = (v: unknown): v is Country => has(COUNTRIES, v);
export const isRole = (v: unknown): v is Role => has(ROLES, v);
export const isSites = (v: unknown): v is Sites => has(SITES, v);
export const isRevenue = (v: unknown): v is Revenue => has(REVENUE_POINTS, v);
export const isRecontact = (v: unknown): v is Recontact => has(RECONTACT, v);

export function gradeOf(score: number, recontact: Recontact): Grade {
  const g: Grade = score >= 70 ? 'A' : score >= 50 ? 'B' : score >= 30 ? 'C' : 'D';
  // « Non merci » : on respecte le choix, jamais d'appel (au mieux une relance écrite, WhatsApp ou e-mail).
  if (recontact === 'non' && (g === 'A' || g === 'B')) return 'C';
  return g;
}

/** Action conseillée : celle de la note, sauf un lead C ou D joignable par WhatsApp (`hasPhone`), à qui on écrit là
 *  plutôt que par e-mail. */
export function actionOf(grade: Grade, hasPhone = false): (typeof GRADE_ACTION)[Grade] {
  if ((grade === 'C' || grade === 'D') && hasPhone) return WHATSAPP_ACTION;
  return GRADE_ACTION[grade];
}

export function scoreLead(a: Answers): { score: number; grade: Grade; detail: Record<string, number> } {
  const detail = {
    rappel: RECONTACT[a.recontact].points,
    ca: REVENUE_POINTS[a.revenue],
    role: ROLES[a.role].points,
    etablissements: SITES[a.sites].points,
    pays: COUNTRIES[a.country].points,
  };
  const score = Object.values(detail).reduce((s, n) => s + n, 0);
  return { score, grade: gradeOf(score, a.recontact), detail };
}

export const revenueLabel = (country: Country, r: Revenue) =>
  r === 'nsp' ? REVENUE_NSP_LABEL : REVENUE_BANDS[COUNTRIES[country].currency][r];

/** Numéro au format international sans « + » (pour wa.me), ou '' s'il n'est pas plausible.
 *  Le numéro est obligatoire pour télécharger : cette règle sert au formulaire et à l'edge function.
 *  Plausible = 8 à 15 chiffres, au moins 7 après l'indicatif du pays, pas un seul chiffre répété. */
export function intlDigits(phone: string, country: Country): string {
  const raw = phone.trim();
  let d = raw.replace(/\D/g, '');
  if (!d) return '';
  const dial = COUNTRIES[country].dial;
  if (!raw.startsWith('+')) {
    if (d.startsWith('00')) d = d.slice(2);
    else if (dial && !d.startsWith(dial)) d = dial + d.replace(/^0+/, '');
  }
  // « +33 (0)6… » ou « +971 050… » : le zéro après l'indicatif ne se compose pas depuis l'étranger.
  if (dial && d.startsWith(dial + '0')) d = dial + d.slice(dial.length).replace(/^0+/, '');
  if (d.length < 8 || d.length > 15) return '';
  const national = dial && d.startsWith(dial) ? d.slice(dial.length) : d;
  if (national.length < 7 || /^(\d)\1+$/.test(national)) return '';
  return d;
}
