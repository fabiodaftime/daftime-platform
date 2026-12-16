// Reprise du Google Sheet « Daftime HK - Suivi des leads » : lecture des cellules copiées (tabulations) ou d'un export
// CSV, une fiche par prospect. Sans React ni Supabase. Rien n'est inventé : une cellule illisible est signalée.
import { callIsPast, dayOf, type HkLead, type HkStage } from './hkLeads';

const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[’']/g, ' ').replace(/\s+/g, ' ').trim();

/** Découpe un collage de tableur ou un CSV, guillemets et retours à la ligne dans les cellules compris. */
export function parseTable(text: string): string[][] {
  const src = (text.charCodeAt(0) === 0xfeff ? text.slice(1) : text).replace(/\r\n?/g, '\n');
  const first = src.split('\n', 1)[0];
  const sep = first.includes('\t') ? '\t' : first.includes(';') && !first.includes(',') ? ';' : ',';
  const rows: string[][] = [];
  let row: string[] = [], cell = '', quoted = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quoted) {
      if (c === '"' && src[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"' && cell === '') quoted = true;
    else if (c === sep) { row.push(cell); cell = ''; }
    else if (c === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += c;
  }
  row.push(cell); rows.push(row);
  return rows.map((r) => r.map((x) => x.trim())).filter((r) => r.some(Boolean));
}

const HEADERS = {
  prospect: 'name', societe: 'company', email: 'email', telephone: 'phone', source: 'source', 'date du call': 'call_on',
  situation: 'situation', 'offre posee': 'offer', 'dernier contact': 'last_contact_on', canal: 'channel', statut: 'stage',
  'prochaine action': 'next_action', 'date de relance': 'next_action_at', notes: 'notes',
} as const;
type Field = (typeof HEADERS)[keyof typeof HEADERS];

const STATUS: Record<string, HkStage> = {
  'rdv a venir': 'rdv_a_venir', 'no-show': 'no_show', 'no show': 'no_show', 'en discussion': 'en_discussion', 'offre envoyee': 'offre_envoyee',
  'en attente du prospect': 'en_attente', 'a relancer': 'a_relancer', gagne: 'gagne', perdu: 'perdu',
};

/** « 25/11/2026 » → « 2026-11-25 » ; null si la date n'existe pas. */
export function parseDay(v: string): string | null {
  const m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(v) ?? null;
  const iso = m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null;
  if (!iso) return null;
  const d = new Date(`${iso}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === iso ? iso : null;
}
export const phoneKey = (p: string | null | undefined) => { const d = (p ?? '').replace(/\D/g, ''); return d.length >= 8 ? d.slice(-8) : null; };
/** Ce qui identifie un prospect : son e-mail, sinon son téléphone. */
export const sameProspect = (a: Pick<HkLead, 'email' | 'phone'> & { alt_emails?: string[] | null }, b: Pick<HkLead, 'email' | 'phone'>) =>
  (!!b.email && [a.email, ...(a.alt_emails ?? [])].some((e) => e?.toLowerCase() === b.email!.toLowerCase())) ||
  (!!phoneKey(a.phone) && phoneKey(a.phone) === phoneKey(b.phone));

export type HkImportRow = Pick<HkLead, 'name' | 'company' | 'email' | 'phone' | 'source' | 'call_on' | 'situation' | 'offer' | 'last_contact_on' | 'channel' | 'stage' | 'next_action' | 'next_action_at' | 'notes' | 'lost_reason' | 'call_outcome' | 'created_at' | 'last_event_at'>;
export type HkImport = { rows: HkImportRow[]; merged: number; warnings: string[]; error: string | null };

const missed = (s: string | null) => /pas eu lieu|no-?show|a annule/.test(fold(s ?? ''));

export function readHkSheet(text: string, now = new Date()): HkImport {
  const table = parseTable(text);
  const empty = { rows: [], merged: 0, warnings: [] };
  const head = (table[0] ?? []).map((h) => (HEADERS as Record<string, Field>)[fold(h)] ?? null);
  if (!head.includes('name') || !head.includes('stage')) return { ...empty, error: 'Ligne de titres introuvable : copie le tableau depuis la cellule A1, titres compris.' };
  const warnings: string[] = [];
  const rows: HkImportRow[] = [];
  let merged = 0;
  table.slice(1).forEach((cells, i) => {
    const v = {} as Record<Field, string | null>;
    for (const f of Object.values(HEADERS)) v[f] = null;
    head.forEach((f, c) => { if (f) v[f] = cells[c]?.replace(/^'/, '') || null; });
    const line = `Ligne ${i + 2} (${v.name ?? v.company ?? v.email ?? 'sans nom'})`;
    if (!v.name && !v.company && !v.email && !v.phone) return;
    const day = (f: 'call_on' | 'last_contact_on' | 'next_action_at', label: string) => {
      if (!v[f]) return null;
      const d = parseDay(v[f]!);
      if (!d) warnings.push(`${line} : ${label} « ${v[f]} » illisible, laissée vide.`);
      return d;
    };
    const stage = v.stage ? STATUS[fold(v.stage)] : undefined;
    if (!stage) warnings.push(`${line} : statut ${v.stage ? `« ${v.stage} » inconnu` : 'vide'}, rangé dans « En discussion ».`);
    const email = v.email && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v.email) ? v.email.toLowerCase() : null;
    if (v.email && !email) warnings.push(`${line} : e-mail « ${v.email} » illisible, laissé vide.`);
    const call_on = day('call_on', 'date du call'), last_contact_on = day('last_contact_on', 'date du dernier contact');
    const past = callIsPast({ booking_start: null, call_on }, now);
    const s: HkStage = stage ?? 'en_discussion';
    const row: HkImportRow = {
      name: v.name, company: v.company, email, phone: v.phone, source: v.source, call_on, situation: v.situation, offer: v.offer,
      last_contact_on, channel: v.channel, stage: s, next_action: v.next_action, next_action_at: day('next_action_at', 'date de relance'), notes: v.notes,
      lost_reason: s === 'perdu' ? v.notes ?? 'Motif non noté dans le Sheet' : null,
      // Absent au call : dit par le statut ou la situation. Présent : étape d'après-call ou offre posée. Sinon, inconnu.
      call_outcome: s === 'no_show' || missed(v.situation) ? 'no_show' : v.offer || (past && s !== 'rdv_a_venir' && s !== 'perdu') ? 'held' : null,
      ...dates([call_on, last_contact_on], now),
    };
    const twin = rows.find((r) => sameProspect(r, row));
    if (!twin) { rows.push(row); return; }
    // Deux lignes pour la même personne : la plus basse (la plus récente) complète ou remplace, les notes s'ajoutent.
    merged += 1;
    const notes = [twin.notes, row.notes].filter((n, k, a) => n && a.indexOf(n) === k).join('\n') || null;
    for (const [k, val] of Object.entries(row)) if (val !== null && k !== 'created_at') (twin as Record<string, unknown>)[k] = val;
    twin.notes = notes;
    if (twin.stage !== 'perdu') twin.lost_reason = null;
  });
  return { rows, merged, warnings, error: rows.length ? null : 'Aucune ligne lisible sous les titres.' };
}

// Arrivée du lead : le Sheet ne la note pas, on prend la première date connue (call ou contact), jamais dans le futur.
function dates(days: (string | null)[], now: Date): { created_at: string; last_event_at: string } {
  const today = dayOf(now);
  const known = days.filter((d): d is string => !!d && d <= today).sort();
  const at = (d?: string) => (d && d < today ? `${d}T08:00:00.000Z` : now.toISOString());
  return { created_at: at(known[0]), last_event_at: at(known[known.length - 1]) };
}
