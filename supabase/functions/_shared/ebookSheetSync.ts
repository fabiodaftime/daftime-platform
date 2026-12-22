// Rapprochement du Google Sheet « Leads e-books restaurateurs » avec le suivi commercial de la plateforme.
//
// Pur TypeScript (ni Deno ni navigateur) : utilisé par l'edge function ebook-sheet-sync, testé par vitest.
//
// Le Sheet a une ligne par téléchargement (colonne ID = ebook_downloads.id) ; la plateforme a une fiche par
// prospect (leads). Trois informations vivent des deux côtés et doivent dire la même chose :
//   - Statut (Sheet)            ↔ étape de la fiche (leads.stage) ; plusieurs statuts valent une même étape
//                                 (« À appeler », « À contacter par… » = premier contact à faire ;
//                                  « Appelé · pas de réponse », « À relancer par… » = contacté, à relancer) ;
//   - Prochaine étape (Sheet)   ↔ prochaine action (leads.next_action) ;
//   - Notes de Clément (Sheet)  ↔ notes de la fiche (leads.notes), auxquelles s'ajoutent les notes d'historique
//                                 écrites sur la plateforme (« Ajouter une note »).
// « Dernier appel » n'existe que dans le Sheet : sa saisie laisse une ligne dans l'historique de la fiche, et fait
// passer un lead jamais contacté à « Contacté, à relancer ».
//
// Pour savoir QUI a changé, on garde par ligne la dernière valeur commune aux deux côtés (la « base »,
// table ebook_sheet_rows). À chaque passage, pour chaque information :
//   - seul le Sheet a bougé       → la plateforme prend la valeur du Sheet ;
//   - seule la plateforme a bougé → la cellule du Sheet est réécrite ;
//   - les deux ont bougé          → étape : la plus avancée gagne (une étape close l'emporte, le Sheet à égalité) ;
//                                    prochaine étape : le Sheet ; notes : on garde les deux textes.
// La base n'avance pour une cellule à écrire que si l'écriture du Sheet a abouti : sinon elle est retentée.

import { actionOf, type Grade, type Recontact } from './ebookScore.ts';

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
export type LeadState = { id: string; stage: Stage; notes: string | null; next_action: string | null; lost_reason: string | null };
export type NoteEvent = { lead_id: string; created_at: string; detail: string | null; author: string | null };
/** Dernière valeur commune connue, par ligne du Sheet (table ebook_sheet_rows). */
export type Base = { download_id: string; status: string; stage: string; next: string; notes: string; last_call: string; notes_cursor: string };

/** Statut posé par ebook-intake à l'arrivée du téléchargement (celui que Make a écrit dans le Sheet). */
export const initialStatus = (d: Pick<Download, 'grade' | 'recontact' | 'phone'>): string => actionOf(d.grade, d.recontact, Boolean(d.phone)).status;

/** Base d'une ligne jamais rapprochée : l'état laissé par ebook-intake (statut d'arrivée, fiche « Premier contact à faire »,
 *  rien d'écrit). Tout écart avec cet état est donc lu comme un changement fait depuis, d'un côté ou de l'autre. */
export const seedBase = (d: Download): Base => ({
  download_id: d.id, status: initialStatus(d), stage: 'nouveau', next: '', notes: '', last_call: '', notes_cursor: d.created_at,
});

/** Prochaine action posée automatiquement par ebook-intake (« Appeler sous 72 h · lead B (61/100), e-book … »).
 *  Le Sheet la montre déjà dans « Action conseillée » : elle n'est pas recopiée dans « Prochaine étape », et une
 *  cellule vide dans le Sheet ne l'efface pas. Une vraie prochaine étape, saisie d'un côté ou de l'autre, la remplace. */
const AUTO_NEXT = /^Appeler sous \d+ h · lead [A-D] \(\d+\/100\), e-book /;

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

export type SheetRow = { row: number; id: string; status: string; lastCall: string; next: string; notes: string };
export type Columns = { status: number; lastCall: number | null; next: number; notes: number; id: number };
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
  const lastCall = find((h) => h.startsWith('dernier appel'));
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
    rows.push({ row: i + 1, id: rid, status: norm(r[status]), lastCall: lastCall === null ? '' : norm(r[lastCall]), next: norm(r[next]), notes: norm(r[notes]) });
  }
  return { ok: true, cols: { status, lastCall, next, notes, id }, rows, duplicates };
}

/** Lettre(s) d'une colonne à partir de son rang (0 → A, 26 → AA). */
export function columnLetter(index: number): string {
  let n = index + 1, s = '';
  while (n > 0) { const r = (n - 1) % 26; s = String.fromCharCode(65 + r) + s; n = Math.floor((n - 1) / 26); }
  return s;
}

// ── Rapprochement ───────────────────────────────────────────────────────────────────────────────────────────

export type LeadPatch = { id: string; stage?: Stage; notes?: string | null; next_action?: string | null; next_action_at?: null; lost_reason?: string; touch?: boolean };
export type SyncEvent = { lead_id: string; kind: 'etape' | 'sheet'; detail: string };
export type SheetWrite = { download_id: string; row: number; field: 'status' | 'next' | 'notes'; value: string };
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
}): Plan {
  const downloads = new Map(input.downloads.map((d) => [d.id, d]));
  const leads = new Map(input.leads.map((l) => [l.id, l]));
  const stored = new Map(input.bases.map((b) => [b.download_id, b]));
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
    // « Dernier appel » rempli sur un lead jamais contacté : le premier contact est fait, même si le statut n'a pas
    // été changé. La fiche passe à « Contacté, à relancer » et le statut du Sheet suit (étape 4).
    let viaLastCall = false;
    if (stage === 'nouveau' && lead.stage === 'nouveau') {
      const called = lines.find(({ row, base }) => row.lastCall && row.lastCall !== norm(base.last_call));
      if (called) { stage = 'contacte'; source = called.row; viaLastCall = true; }
    }
    if (stage !== lead.stage && source) {
      patch.stage = stage;
      if (stage === 'perdu' && !norm(lead.lost_reason)) { patch.lost_reason = source.status; lostReason = source.status; }
      const why = viaLastCall ? `« Dernier appel » rempli dans le Sheet : ${source.lastCall}` : `statut « ${source.status} » dans le Sheet`;
      events.push({ lead_id: leadId, kind: 'etape', detail: `Étape : ${STAGE_LABEL[lead.stage]} → ${STAGE_LABEL[stage]} (${why})` });
    }

    // 2. Prochaine étape ↔ prochaine action : en cas de double saisie, le Sheet fait foi.
    const rawNext = norm(lead.next_action);
    const platformNext = AUTO_NEXT.test(rawNext) ? '' : rawNext;
    const next = settleText(platformNext, lines.map(({ row, base }) => ({ sheet: row.next, base: norm(base.next) })), (sheet) => sheet);
    if (next.final !== platformNext) {
      patch.next_action = next.final || null;
      if (!next.final) patch.next_action_at = null;               // plus d'action : sa date n'a plus de sens
      events.push({ lead_id: leadId, kind: 'sheet', detail: next.final ? `Prochaine étape saisie dans le Sheet : ${excerpt(next.final)}` : 'Prochaine étape effacée dans le Sheet' });
    }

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

      if (row.lastCall && row.lastCall !== norm(base.last_call) && !(viaLastCall && row === source)) events.push({ lead_id: leadId, kind: 'sheet', detail: `Dernier appel noté dans le Sheet : ${row.lastCall}` });

      const done: Base = { download_id: d.id, status, stage, next: next.final, notes: notes.final, last_call: row.lastCall, notes_cursor: input.now };
      plan.bases.push(done);
      plan.basesIfWriteFails.push({
        ...done,
        status: wrote.status ? base.status : status,
        stage: wrote.status ? base.stage : stage,
        next: wrote.next ? norm(base.next) : next.final,
        notes: wrote.notes ? norm(base.notes) : notes.final,
      });
    }

    const changed = patch.stage !== undefined || patch.next_action !== undefined || patch.notes !== undefined;
    const fromSheet = patch.stage !== undefined || next.fromSheet || notes.fromSheet;
    if (changed) { if (fromSheet) patch.touch = true; plan.patches.push(patch); }
    plan.events.push(...events);
    if (fromSheet || events.length) plan.report.vers_plateforme++;
  }
  plan.report.vers_sheet = new Set(plan.writes.map((w) => w.download_id)).size;
  return plan;
}

/** Corps de l'appel `values:batchUpdate` de l'API Google Sheets. RAW : un texte qui commence par « = » reste un texte. */
export function sheetUpdateBody(sheetName: string, cols: Columns, writes: SheetWrite[]): { valueInputOption: 'RAW'; data: { range: string; values: string[][] }[] } {
  const col = { status: cols.status, next: cols.next, notes: cols.notes };
  return {
    valueInputOption: 'RAW',
    data: writes.map((w) => ({ range: `'${sheetName.replace(/'/g, "''")}'!${columnLetter(col[w.field])}${w.row}`, values: [[w.value]] })),
  };
}
