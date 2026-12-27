// Rapprochement du Google Sheet « Leads e-books restaurateurs » avec le suivi commercial de la plateforme.
//
// Pur TypeScript (ni Deno ni navigateur) : utilisé par l'edge function ebook-sheet-sync, testé par vitest.
//
// Le Sheet a une ligne par téléchargement (colonne ID = ebook_downloads.id) ; la plateforme a une fiche par
// prospect (leads). Ces informations vivent des deux côtés et doivent dire la même chose :
//   - Statut (Sheet)            ↔ étape de la fiche (leads.stage) ; plusieurs statuts valent une même étape
//                                 (« À appeler », « À contacter par… » = premier contact à faire ;
//                                  « Appelé · pas de réponse », « À relancer par… » = contacté, à relancer) ;
//   - Prochaine étape (Sheet)   ↔ prochaine action (leads.next_action) ;
//   - Notes de Clément (Sheet)  ↔ notes de la fiche (leads.notes), auxquelles s'ajoutent les notes d'historique
//                                 écrites sur la plateforme (« Ajouter une note »).
//   - Dernier contact (Sheet)   ↔ dernier appel ou message (leads.last_contact_at). Rempli sur un lead jamais contacté,
//                                 il le fait passer à « Contacté, à relancer » ;
//   - Prochain contact (Sheet)  ↔ date de relance : 72 h après le dernier contact sans réponse (leadFollowUp.ts). Une
//                                 date saisie à la main (Sheet ou fiche) la remplace, une cellule vidée rend la règle.
// « Contacts » (nombre de contacts) va seulement de la plateforme vers le Sheet.
//
// Pour savoir QUI a changé, on garde par ligne la dernière valeur commune aux deux côtés (la « base »,
// table ebook_sheet_rows). À chaque passage, pour chaque information :
//   - seul le Sheet a bougé       → la plateforme prend la valeur du Sheet ;
//   - seule la plateforme a bougé → la cellule du Sheet est réécrite ;
//   - les deux ont bougé          → étape : la plus avancée gagne (une étape close l'emporte, le Sheet à égalité) ;
//                                    prochaine étape : le Sheet ; notes : on garde les deux textes.
// La base n'avance pour une cellule à écrire que si l'écriture du Sheet a abouti : sinon elle est retentée.

import { actionOf, type Grade, type Recontact } from './ebookScore.ts';
import { AUTO_NEXT, dubaiDay, followUp } from './leadFollowUp.ts';

export type Stage = 'nouveau' | 'contacte' | 'rdv_pris' | 'rdv_fait' | 'diagnostic' | 'proposition' | 'gagne' | 'perdu';

export const STAGE_LABEL: Record<Stage, string> = {
  nouveau: 'Premier contact à faire', contacte: 'Contacté, à relancer', rdv_pris: 'RDV pris', rdv_fait: 'RDV fait',
  diagnostic: 'Diagnostic', proposition: 'Proposition', gagne: 'Gagné', perdu: 'Perdu',
};

/** Statuts de la liste déroulante du Sheet → étape de la plateforme.
 *  Les quatre premiers = « Premier contact à faire » : personne n'a encore contacté le lead (statut posé à l'arrivée).
 *  Les trois suivants = « Contacté, à relancer » : un premier appel ou message est parti.
 *  La plateforme ne distingue pas les nuances d'une même étape, elle en garde la trace dans l'historique. */
export const SHEET_STATUS_STAGE: Record<string, Stage> = {
  'À appeler': 'nouveau',
  'À contacter par WhatsApp': 'nouveau',
  'À contacter par e-mail': 'nouveau',
  'E-book seulement': 'nouveau',
  'Appelé · pas de réponse': 'contacte',
  'À relancer par WhatsApp': 'contacte',
  'À relancer par e-mail': 'contacte',
  'RDV pris': 'rdv_pris',
  'RDV fait': 'rdv_fait',
  Diagnostic: 'diagnostic',
  Proposition: 'proposition',
  'Client signé': 'gagne',
  'Pas intéressé': 'perdu',
  'Faux numéro': 'perdu',
};

/** Rang d'une étape quand les deux côtés ont bougé en même temps : la plus avancée gagne, une étape close d'abord. */
const RANK: Record<Stage, number> = { nouveau: 0, contacte: 1, rdv_pris: 2, rdv_fait: 3, diagnostic: 4, proposition: 5, gagne: 6, perdu: 6 };

const key = (s: string) => s.normalize('NFC').toLowerCase().replace(/[’`]/g, "'").replace(/\s+/g, ' ').trim();
const STATUS_BY_KEY = new Map(Object.entries(SHEET_STATUS_STAGE).map(([label, stage]) => [key(label), stage]));

/** Étape correspondant à un statut du Sheet, ou null si le texte n'est pas un statut connu (saisie libre). */
export const stageOfStatus = (status: string): Stage | null => STATUS_BY_KEY.get(key(status)) ?? null;

/** Texte comparable : fins de ligne unifiées, espaces de bord retirés. */
export const norm = (v: unknown): string => (typeof v === 'string' ? v : v == null ? '' : String(v)).replace(/\r\n?/g, '\n').trim();
const sameStatus = (a: string, b: string) => key(a) === key(b);

export type Download = { id: string; lead_id: string | null; created_at: string; grade: Grade; recontact: Recontact; phone: string | null };
export type LeadState = {
  id: string; stage: Stage; notes: string | null; next_action: string | null; lost_reason: string | null;
  created_at: string; next_action_at: string | null; last_contact_at: string | null; contact_count: number; awaiting_reply: boolean;
  booking_start: string | null; booking_status: string | null;
};
export type NoteEvent = { lead_id: string; created_at: string; detail: string | null; author: string | null };
/** Dernière valeur commune connue, par ligne du Sheet (table ebook_sheet_rows). */
export type Base = { download_id: string; status: string; stage: string; next: string; notes: string; last_call: string; next_contact: string; notes_cursor: string };

/** Statut posé par ebook-intake à l'arrivée du téléchargement (celui que Make a écrit dans le Sheet). */
export const initialStatus = (d: Pick<Download, 'grade' | 'recontact' | 'phone'>): string => actionOf(d.grade, d.recontact, Boolean(d.phone)).status;

/** Base d'une ligne jamais rapprochée : l'état laissé par ebook-intake (statut d'arrivée, fiche « Premier contact à faire »,
 *  rien d'écrit). Tout écart avec cet état est donc lu comme un changement fait depuis, d'un côté ou de l'autre. */
export const seedBase = (d: Download): Base => ({
  download_id: d.id, status: initialStatus(d), stage: 'nouveau', next: '', notes: '', last_call: '', next_contact: '', notes_cursor: d.created_at,
});

// La prochaine action automatique (AUTO_NEXT, « Appeler sous 72 h · lead B… ») n'est pas recopiée dans « Prochaine
// étape » : le Sheet la montre déjà dans « Action conseillée ». Une cellule vide dans le Sheet ne l'efface pas, et une
// vraie prochaine étape, saisie d'un côté ou de l'autre, la remplace.

/** Statut à afficher dans le Sheet pour une étape de la plateforme. */
export function statusForStage(stage: Stage, d: Pick<Download, 'grade' | 'recontact' | 'phone'>, lostReason: string | null): string {
  switch (stage) {
    case 'nouveau': return initialStatus(d);
    // Lead contacté sans que le Sheet dise comment : le canal de relance se déduit de ce qui était prévu à l'arrivée
    // (un lead à appeler a été appelé ; sinon WhatsApp s'il a laissé son numéro, e-mail à défaut).
    case 'contacte': return initialStatus(d) === 'À appeler' ? 'Appelé · pas de réponse' : d.phone ? 'À relancer par WhatsApp' : 'À relancer par e-mail';
    case 'rdv_pris': return 'RDV pris';
    case 'rdv_fait': return 'RDV fait';
    case 'diagnostic': return 'Diagnostic';
    case 'proposition': return 'Proposition';
    case 'gagne': return 'Client signé';
    case 'perdu': return /faux\s*num/i.test(lostReason ?? '') ? 'Faux numéro' : 'Pas intéressé';
  }
}

// ── Lecture du Sheet ────────────────────────────────────────────────────────────────────────────────────────

export type SheetRow = { row: number; id: string; status: string; lastCall: string; nextContact: string; contacts: string; next: string; notes: string };
/** Les trois colonnes de relance sont facultatives : sans elles, le reste continue de se synchroniser. */
export type Columns = { status: number; lastCall: number | null; nextContact: number | null; contacts: number | null; next: number; notes: number; id: number };
export type ParsedSheet = { ok: true; cols: Columns; rows: SheetRow[]; duplicates: number } | { ok: false; error: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Repère les colonnes par leur en-tête (une colonne déplacée ou insérée ne casse rien) et garde les lignes qui
 *  portent un identifiant de téléchargement. Une ligne sans identifiant (note libre, ligne vide) est ignorée. */
export function parseSheet(values: unknown): ParsedSheet {
  if (!Array.isArray(values) || !Array.isArray(values[0])) return { ok: false, error: 'onglet Leads vide ou illisible' };
  const head = (values[0] as unknown[]).map((h) => key(norm(h)));
  const find = (test: (h: string) => boolean) => { const i = head.findIndex(test); return i < 0 ? null : i; };
  const status = find((h) => h === 'statut');
  const next = find((h) => h.startsWith('prochaine'));
  const notes = find((h) => h.startsWith('notes'));
  const id = find((h) => h === 'id');
  const lastCall = find((h) => h.startsWith('dernier contact') || h.startsWith('dernier appel'));   // « Dernier appel » : nom d'avant le 27 déc. 2026
  const nextContact = find((h) => h.startsWith('prochain contact'));
  const contacts = find((h) => h === 'contacts');
  const cell = (r: unknown[], i: number | null) => (i === null ? '' : norm(r[i]));
  const missing = [status === null && 'Statut', next === null && 'Prochaine étape', notes === null && 'Notes', id === null && 'ID'].filter(Boolean);
  if (status === null || next === null || notes === null || id === null) return { ok: false, error: `colonne introuvable dans l’onglet Leads : ${missing.join(', ')}` };

  const rows: SheetRow[] = [];
  const seen = new Set<string>();
  let duplicates = 0;
  for (let i = 1; i < values.length; i++) {
    const r = values[i];
    if (!Array.isArray(r)) continue;
    const rid = norm(r[id]).toLowerCase();
    if (!UUID.test(rid)) continue;
    if (seen.has(rid)) { duplicates++; continue; }   // même téléchargement recopié : seule la première ligne compte
    seen.add(rid);
    rows.push({ row: i + 1, id: rid, status: norm(r[status]), lastCall: cell(r, lastCall), nextContact: cell(r, nextContact), contacts: cell(r, contacts), next: norm(r[next]), notes: norm(r[notes]) });
  }
  return { ok: true, cols: { status, lastCall, nextContact, contacts, next, notes, id }, rows, duplicates };
}

/** Lettre(s) d'une colonne à partir de son rang (0 → A, 26 → AA). */
export function columnLetter(index: number): string {
  let n = index + 1, s = '';
  while (n > 0) { const r = (n - 1) % 26; s = String.fromCharCode(65 + r) + s; n = Math.floor((n - 1) / 26); }
  return s;
}

// ── Dates du Sheet ──────────────────────────────────────────────────────────────────────────────────────────

/** AAAA-MM-JJ → jj/mm/aaaa, tel que le Sheet l'affiche ('' si vide). */
export const frDay = (day: string): string => (day ? `${day.slice(8, 10)}/${day.slice(5, 7)}/${day.slice(0, 4)}` : '');

/** Date lue dans une cellule → AAAA-MM-JJ ; '' si la cellule est vide, null si aucune date n'y est lisible. Une date
 *  sans année est prise dans l'année en cours. Un texte autour (« 23/12 ok mail ») ne gêne pas. */
export function parseDay(text: string, today: string): string | null {
  if (!text) return '';
  const iso = /(\d{4})-(\d{2})-(\d{2})/.exec(text);
  const fr = iso ? null : /(?<!\d)(\d{1,2})[/.-](\d{1,2})(?:[/.-](\d{4}|\d{2}))?(?!\d)/.exec(text);
  if (!iso && !fr) return null;
  const year = iso ? iso[1] : fr![3] ? (fr![3].length === 2 ? `20${fr![3]}` : fr![3]) : today.slice(0, 4);
  const day = `${year}-${(iso ? iso[2] : fr![2]).padStart(2, '0')}-${(iso ? iso[3] : fr![1]).padStart(2, '0')}`;
  const t = Date.parse(`${day}T00:00:00Z`);
  return Number.isNaN(t) || new Date(t).toISOString().slice(0, 10) !== day ? null : day;   // 31/02 : pas une date
}

/** Numéro de série d'une date (format interne de Google Sheets) : écrit tel quel, la cellule reste une vraie date. */
export const sheetSerial = (day: string): number => Math.round(Date.parse(`${day}T00:00:00Z`) / 86_400_000) + 25_569;

// ── Rapprochement ───────────────────────────────────────────────────────────────────────────────────────────

export type LeadPatch = { id: string; stage?: Stage; notes?: string | null; next_action?: string | null; next_action_at?: string | null; lost_reason?: string;
  last_contact_at?: string | null; contact_count?: number; awaiting_reply?: boolean; touch?: boolean };
export type SyncEvent = { lead_id: string; kind: 'etape' | 'sheet'; detail: string };
export type SheetWrite = { download_id: string; row: number; field: 'status' | 'next' | 'notes' | 'lastCall' | 'nextContact' | 'contacts'; value: string | number };
export type Report = {
  lignes: number; fiches: number; vers_plateforme: number; vers_sheet: number; conflits: number;
  statuts_inconnus: number; lignes_sans_fiche: number; absents_du_sheet: number; doublons: number;
};
export type Plan = {
  patches: LeadPatch[]; events: SyncEvent[]; writes: SheetWrite[];
  /** Bases à enregistrer si les écritures du Sheet aboutissent. */
  bases: Base[];
  /** Bases à enregistrer si elles échouent : les cellules à écrire gardent leur ancienne base, donc repartent au passage suivant. */
  basesIfWriteFails: Base[];
  report: Report;
};

const excerpt = (s: string, max = 280) => { const one = s.replace(/\s*\n\s*/g, ' · '); return one.length > max ? `${one.slice(0, max - 1)}…` : one; };

/** Réunion de deux textes de notes, ligne à ligne et sans doublon (les deux côtés ont écrit en même temps). */
export function mergeNotes(sheet: string, platform: string): string {
  const out = sheet.split('\n').map((l) => l.trim()).filter(Boolean);
  const seen = new Set(out.map(key));
  for (const l of platform.split('\n').map((x) => x.trim()).filter(Boolean)) if (!seen.has(key(l))) { out.push(l); seen.add(key(l)); }
  return out.join('\n');
}

/** « 22/12 » à l'heure de Dubaï (fuseau du Sheet). */
function dayStamp(iso: string): string {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Dubai', day: '2-digit', month: '2-digit' }).formatToParts(new Date(iso)).map((x) => [x.type, x.value]));
  return `${p.day}/${p.month}`;
}

type TextResult = { final: string; fromSheet: boolean; conflict: boolean };

/** Une information en texte libre, portée par la fiche (`platform`) et par chaque ligne du Sheet de ce prospect. */
function settleText(platform: string, cells: { sheet: string; base: string }[], onConflict: (sheet: string, current: string) => string): TextResult {
  let final = platform, fromSheet = false, conflict = false;
  for (const c of cells) {
    if (c.sheet === c.base || c.sheet === final) continue;      // cellule intacte, ou déjà d'accord
    if (platform === c.base) final = c.sheet;                     // seul le Sheet a bougé
    else { final = onConflict(c.sheet, final); conflict = true; } // les deux ont bougé
    fromSheet = true;
  }
  return { final, fromSheet, conflict };
}

export function reconcile(input: {
  rows: SheetRow[]; downloads: Download[]; leads: LeadState[]; bases: Base[]; notes: NoteEvent[];
  /** Heure du passage (ISO) : les notes d'historique plus récentes attendent le passage suivant. */
  now: string;
  /** Téléchargements de la plateforme, pour compter ceux que le Sheet n'a pas (information seulement). */
  knownDownloadIds?: string[];
  duplicates?: number;
  /** Colonnes de relance présentes dans le Sheet (toutes par défaut) : on n'écrit pas dans une colonne absente. */
  has?: { lastCall: boolean; nextContact: boolean; contacts: boolean };
}): Plan {
  const downloads = new Map(input.downloads.map((d) => [d.id, d]));
  const leads = new Map(input.leads.map((l) => [l.id, l]));
  const stored = new Map(input.bases.map((b) => [b.download_id, b]));
  const has = input.has ?? { lastCall: true, nextContact: true, contacts: true };
  const now = new Date(input.now), today = dubaiDay(now);
  const plan: Plan = {
    patches: [], events: [], writes: [], bases: [], basesIfWriteFails: [],
    report: { lignes: input.rows.length, fiches: 0, vers_plateforme: 0, vers_sheet: 0, conflits: 0, statuts_inconnus: 0, lignes_sans_fiche: 0, absents_du_sheet: 0, doublons: input.duplicates ?? 0 },
  };
  if (input.knownDownloadIds) {
    const inSheet = new Set(input.rows.map((r) => r.id));
    plan.report.absents_du_sheet = input.knownDownloadIds.filter((id) => !inSheet.has(id)).length;
  }

  // Lignes regroupées par fiche, dans l'ordre du Sheet.
  const byLead = new Map<string, { row: SheetRow; d: Download; base: Base }[]>();
  for (const row of input.rows) {
    const d = downloads.get(row.id);
    const lead = d?.lead_id ? leads.get(d.lead_id) : undefined;
    if (!d || !lead) { plan.report.lignes_sans_fiche++; continue; }
    const list = byLead.get(lead.id) ?? [];
    list.push({ row, d, base: stored.get(d.id) ?? seedBase(d) });
    byLead.set(lead.id, list);
  }
  plan.report.fiches = byLead.size;

  for (const [leadId, lines] of byLead) {
    const lead = leads.get(leadId)!;
    const patch: LeadPatch = { id: leadId };
    const events: SyncEvent[] = [];

    // 1. Statut ↔ étape.
    let stage = lead.stage;
    let source: SheetRow | null = null;
    let lostReason = lead.lost_reason;
    for (const { row, base } of lines) {
      if (sameStatus(row.status, base.status)) continue;          // statut intact dans le Sheet
      const target = stageOfStatus(row.status);
      if (!target) { plan.report.statuts_inconnus++; continue; }  // saisie libre : on n'en déduit rien
      const platformMoved = lead.stage !== base.stage;
      if (platformMoved && target !== stage) plan.report.conflits++;
      if (!platformMoved || RANK[target] >= RANK[stage]) {
        if (target !== stage) { stage = target; source = row; }
        else if (target === lead.stage) events.push({ lead_id: leadId, kind: 'sheet', detail: `Statut dans le Sheet : « ${row.status} »` });
      } else {
        events.push({ lead_id: leadId, kind: 'sheet', detail: `Statut « ${row.status} » saisi dans le Sheet, non retenu : la fiche était passée entre-temps à « ${STAGE_LABEL[stage]} »` });
      }
    }
    // « Dernier contact » rempli sur un lead jamais contacté : le premier contact est fait, même si le statut n'a pas
    // été changé. La fiche passe à « Contacté, à relancer » et le statut du Sheet suit (étape 4).
    let viaLastCall = false;
    if (stage === 'nouveau' && lead.stage === 'nouveau') {
      const called = lines.find(({ row, base }) => row.lastCall && row.lastCall !== norm(base.last_call));
      if (called) { stage = 'contacte'; source = called.row; viaLastCall = true; }
    }
    if (stage !== lead.stage && source) {
      patch.stage = stage;
      if (stage === 'perdu' && !norm(lead.lost_reason)) { patch.lost_reason = source.status; lostReason = source.status; }
      const why = viaLastCall ? `« Dernier contact » rempli dans le Sheet : ${source.lastCall}` : `statut « ${source.status} » dans le Sheet`;
      events.push({ lead_id: leadId, kind: 'etape', detail: `Étape : ${STAGE_LABEL[lead.stage]} → ${STAGE_LABEL[stage]} (${why})` });
    }

    // 1 bis. Dernier contact. Saisi dans le Sheet, ou déduit du statut : un premier contact, ou « Appelé · pas de
    // réponse » choisi à l'instant, viennent d'avoir lieu.
    const platformContact = lead.last_contact_at ? dubaiDay(lead.last_contact_at) : '';
    let contact = platformContact, contactTyped = false;
    for (const { row, base } of lines) {
      if (!has.lastCall || row.lastCall === norm(base.last_call)) continue;   // colonne absente, ou cellule intacte
      const typed = parseDay(row.lastCall, today);
      if (typed !== null && typed > today) {
        events.push({ lead_id: leadId, kind: 'sheet', detail: `Dernier contact « ${row.lastCall} » saisi dans le Sheet, non retenu : la date est à venir` });
        continue;
      }
      const day = typed ?? today;                                    // texte sans date (« ok mail ») : contact du jour
      if (day === contact) continue;
      const platformMoved = platformContact !== parseDay(norm(base.last_call), today);
      if (platformMoved && day < contact) continue;                  // les deux ont bougé : le plus récent gagne
      contact = day; contactTyped = true;
      if (!viaLastCall) events.push({ lead_id: leadId, kind: 'sheet', detail: day ? `Dernier contact noté dans le Sheet : ${row.lastCall}` : 'Dernier contact effacé dans le Sheet' });
    }
    if (!contactTyped && stage === 'contacte') {
      const justCalled = lines.some(({ row, base }) => !sameStatus(row.status, base.status) && sameStatus(row.status, 'Appelé · pas de réponse'));
      if ((lead.stage === 'nouveau' || justCalled) && contact !== today) contact = today;
    }
    let contacts = lead.contact_count;
    if (stage === 'nouveau' && lead.stage !== 'nouveau') {            // remis à « Premier contact à faire » : jamais contacté
      contact = ''; contacts = 0;
      patch.last_contact_at = null; patch.contact_count = 0;
    } else if (contact !== platformContact) {
      patch.last_contact_at = !contact ? null : contact === today ? input.now : `${contact}T08:00:00.000Z`;   // midi à Dubaï
      if (contact > platformContact) contacts += 1;
      if (contacts !== lead.contact_count) patch.contact_count = contacts;
      // La date choisie à la main est tenue : la règle des 72 h reprend.
      if (contact && lead.next_action_at && lead.next_action_at <= contact) patch.next_action_at = null;
    }
    // Relancé sans réponse : toujours le cas à « Contacté » ; plus loin dans le parcours, si un contact vient d'être noté.
    const awaiting = stage === 'contacte' || (stage === lead.stage && (lead.awaiting_reply || contact > platformContact));
    if (awaiting !== lead.awaiting_reply && stage === lead.stage) patch.awaiting_reply = awaiting;

    // 2. Prochaine étape ↔ prochaine action : en cas de double saisie, le Sheet fait foi.
    const rawNext = norm(lead.next_action);
    const platformNext = AUTO_NEXT.test(rawNext) ? '' : rawNext;
    const next = settleText(platformNext, lines.map(({ row, base }) => ({ sheet: row.next, base: norm(base.next) })), (sheet) => sheet);
    if (next.final !== platformNext) {
      patch.next_action = next.final || null;
      if (!next.final) patch.next_action_at = null;               // plus d'action : sa date n'a plus de sens
      events.push({ lead_id: leadId, kind: 'sheet', detail: next.final ? `Prochaine étape saisie dans le Sheet : ${excerpt(next.final)}` : 'Prochaine étape effacée dans le Sheet' });
    }

    // 2 bis. Prochain contact : la date de la règle, sauf si une date a été choisie à la main dans le Sheet.
    const planned = (at: string | null) => followUp({
      ...lead, stage, last_contact_at: contact ? `${contact}T08:00:00.000Z` : null, awaiting_reply: awaiting,
      next_action: patch.next_action !== undefined ? patch.next_action : lead.next_action, next_action_at: at,
    }, now)?.on ?? '';
    // « Appeler sous 72 h… » (posé à l'arrivée) ne vaut que pour le premier contact.
    const staleAuto = stage !== 'nouveau' && AUTO_NEXT.test(rawNext) && patch.next_action === undefined;
    let chosen = patch.next_action_at !== undefined ? patch.next_action_at : staleAuto ? null : lead.next_action_at;
    let dateTyped = false;
    for (const { row, base } of lines) {
      if (!has.nextContact || row.nextContact === norm(base.next_contact)) continue;   // colonne absente, ou cellule intacte
      const day = parseDay(row.nextContact, today);
      if (day === null || day === planned(chosen)) continue;          // illisible (réécrite), ou déjà d'accord
      if (!day) { if (chosen) { chosen = null; dateTyped = true; } continue; }
      if (planned(day) !== day) continue;                             // déjà tenue par un contact plus récent, ou lead clos
      chosen = day; dateTyped = true;
    }
    if (dateTyped) {
      patch.next_action_at = chosen;
      events.push({ lead_id: leadId, kind: 'sheet', detail: chosen ? `À recontacter le ${frDay(chosen)} (date choisie dans le Sheet)` : 'Date de relance effacée dans le Sheet : retour à la règle des 72 h' });
    }
    const nextContact = planned(chosen);

    // 3. Notes : celles de la fiche, plus les notes d'historique ajoutées sur la plateforme depuis le dernier passage.
    const at = (iso: string) => new Date(iso).getTime();
    const cursor = Math.max(...lines.map(({ base }) => at(base.notes_cursor)));
    const fresh = input.notes
      .filter((n) => n.lead_id === leadId && norm(n.detail) && at(n.created_at) > cursor && at(n.created_at) <= at(input.now))
      .sort((a, b) => a.created_at.localeCompare(b.created_at))
      .map((n) => `${dayStamp(n.created_at)}${n.author ? ` ${n.author}` : ''} : ${norm(n.detail).replace(/\s*\n\s*/g, ' ')}`);
    const storedNotes = norm(lead.notes);
    const platformNotes = fresh.length ? [storedNotes, ...fresh].filter(Boolean).join('\n') : storedNotes;
    const notes = settleText(platformNotes, lines.map(({ row, base }) => ({ sheet: row.notes, base: norm(base.notes) })), mergeNotes);
    if (notes.final !== storedNotes) patch.notes = notes.final || null;
    if (notes.fromSheet) events.push({ lead_id: leadId, kind: 'sheet', detail: notes.final ? `Notes saisies dans le Sheet : ${excerpt(notes.final)}` : 'Notes effacées dans le Sheet' });
    if (next.conflict) plan.report.conflits++;
    if (notes.conflict) plan.report.conflits++;

    // 4. Ce que chaque ligne doit afficher, et la nouvelle base.
    for (const { row, d, base } of lines) {
      const known = stageOfStatus(row.status);
      // Statut libre que personne n'a contredit : on le laisse. Dès que l'étape bouge sur la plateforme, il est remplacé.
      const keepFree = known === null && !(sameStatus(row.status, base.status) && stage !== base.stage);
      const status = known === stage || keepFree ? row.status : statusForStage(stage, d, lostReason);
      const wrote = { status: status !== row.status, next: next.final !== row.next, notes: notes.final !== row.notes };
      if (wrote.status) plan.writes.push({ download_id: d.id, row: row.row, field: 'status', value: status });
      if (wrote.next) plan.writes.push({ download_id: d.id, row: row.row, field: 'next', value: next.final });
      if (wrote.notes) plan.writes.push({ download_id: d.id, row: row.row, field: 'notes', value: notes.final });
      // Dates : numéro de série, pour que la cellule reste une vraie date (tri, couleurs).
      const day = (cell: string, final: string) => parseDay(cell, today) !== final;
      const wroteCall = has.lastCall && day(row.lastCall, contact);
      const wroteNext = has.nextContact && day(row.nextContact, nextContact);
      if (wroteNext) plan.writes.push({ download_id: d.id, row: row.row, field: 'nextContact', value: nextContact ? sheetSerial(nextContact) : '' });
      if (wroteCall) plan.writes.push({ download_id: d.id, row: row.row, field: 'lastCall', value: contact ? sheetSerial(contact) : '' });
      const count = contacts ? String(contacts) : '';
      if (has.contacts && row.contacts !== count) plan.writes.push({ download_id: d.id, row: row.row, field: 'contacts', value: contacts || '' });

      const done: Base = {
        download_id: d.id, status, stage, next: next.final, notes: notes.final, notes_cursor: input.now,
        last_call: wroteCall ? frDay(contact) : has.lastCall ? row.lastCall : norm(base.last_call),
        next_contact: wroteNext ? frDay(nextContact) : has.nextContact ? row.nextContact : norm(base.next_contact),
      };
      plan.bases.push(done);
      plan.basesIfWriteFails.push({
        ...done,
        status: wrote.status ? base.status : status,
        stage: wrote.status ? base.stage : stage,
        next: wrote.next ? norm(base.next) : next.final,
        notes: wrote.notes ? norm(base.notes) : notes.final,
        last_call: wroteCall ? norm(base.last_call) : done.last_call,
        next_contact: wroteNext ? norm(base.next_contact) : done.next_contact,
      });
    }

    const changed = Object.keys(patch).length > 1;                    // autre chose que l'identifiant
    const fromSheet = patch.stage !== undefined || next.fromSheet || notes.fromSheet || contact !== platformContact || dateTyped;
    if (changed) { if (fromSheet) patch.touch = true; plan.patches.push(patch); }
    plan.events.push(...events);
    if (fromSheet || events.length) plan.report.vers_plateforme++;
  }
  plan.report.vers_sheet = new Set(plan.writes.map((w) => w.download_id)).size;
  return plan;
}

/** Corps de l'appel `values:batchUpdate` de l'API Google Sheets. RAW : un texte qui commence par « = » reste un texte. */
export function sheetUpdateBody(sheetName: string, cols: Columns, writes: SheetWrite[]): { valueInputOption: 'RAW'; data: { range: string; values: (string | number)[][] }[] } {
  const col = { status: cols.status, next: cols.next, notes: cols.notes, lastCall: cols.lastCall ?? -1, nextContact: cols.nextContact ?? -1, contacts: cols.contacts ?? -1 };
  return {
    valueInputOption: 'RAW',
    data: writes.filter((w) => col[w.field] >= 0).map((w) => ({ range: `'${sheetName.replace(/'/g, "''")}'!${columnLetter(col[w.field])}${w.row}`, values: [[w.value]] })),
  };
}
