// Calls clients (phase 57) : libellés et lectures communs à l'onglet « Calls » du dossier et à la boîte « Calls » de
// l'équipe. Les écritures passent par l'edge function `calls` (rattachement, analyse) ; le statut et le texte d'un
// retour se corrigent directement (droits RLS de l'équipe sur son périmètre).
import { supabase } from '@/integrations/supabase/client';

export type CallKind = 'onboarding' | 'mensuel' | 'autre';
export type CallStatus = 'a_classer' | 'en_attente' | 'en_cours' | 'analyse' | 'erreur' | 'ignore';
export type FeedbackStatus = 'actif' | 'ecarte' | 'remplace' | 'fait';

export interface CallRow {
  id: string; created_at: string; source: string; recorded_by: string | null; title: string | null; started_at: string | null;
  duration_s: number | null; summary: string | null; client_id: string | null; lead_id: string | null; match_by: string | null;
  kind: CallKind | null; period: string | null; status: CallStatus; analysis: { summary?: string; items?: number; confirmed?: number; context?: string; candidates?: string[]; parts?: number; chars?: number; emails?: string[]; notes_only?: boolean; docs?: { proposed?: number; error?: string } };
  analyzed_at: string | null; error: string | null;
  clients?: { name: string } | null; leads?: { name: string | null; company: string | null } | null;
}
export interface FeedbackItem {
  id: string; created_at: string; client_id: string; call_id: string | null; category: string; request: string; quote: string | null;
  at_s: number | null; status: FeedbackStatus; status_note: string | null;
}

export const SOURCE_LABELS: Record<string, string> = { gemini: 'Google Meet (Gemini)', plaud: 'Plaud', manuel: 'Ajouté à la main', autre: 'Autre' };
export const CALL_COLUMNS = 'id, created_at, source, recorded_by, title, started_at, duration_s, summary, client_id, lead_id, match_by, kind, period, status, analysis, analyzed_at, error';

export const KIND_LABELS: Record<CallKind, string> = { onboarding: 'Premier call / onboarding', mensuel: 'Call mensuel de rendu', autre: 'Autre call' };
export const KIND_SHORT: Record<CallKind, string> = { onboarding: 'Onboarding', mensuel: 'Mensuel', autre: 'Autre' };
export const STATUS_INFO: Record<CallStatus, { label: string; tone: string }> = {
  a_classer: { label: 'À classer', tone: 'bg-amber-100 text-amber-800' },
  en_attente: { label: 'Analyse en attente', tone: 'bg-muted text-muted-foreground' },
  en_cours: { label: 'Analyse en cours', tone: 'bg-primary/10 text-primary' },
  analyse: { label: 'Analysé', tone: 'bg-emerald-100 text-emerald-800' },
  erreur: { label: 'Erreur d\'analyse', tone: 'bg-red-100 text-red-800' },
  ignore: { label: 'Ignoré', tone: 'bg-muted text-muted-foreground' },
};
export const CATEGORY_LABELS: Record<string, string> = {
  ajouter: 'À ajouter', retirer: 'À retirer', modifier: 'À modifier', presentation: 'Présentation', analyse: 'Analyse attendue',
  donnee: 'Donnée à obtenir', correction: 'Chiffre contesté', autre: 'Autre',
};
export const MATCH_LABELS: Record<string, string> = { email: 'e-mail d\'un invité', rdv: 'rendez-vous cal.com', lead: 'nom du prospect', titre: 'nom du dossier dans le titre', manuel: 'rattaché à la main' };

/** Un call encore en analyse : la page se rafraîchit seule tant qu'il y en a. */
export const isPending = (c: Pick<CallRow, 'status'>) => c.status === 'en_attente' || c.status === 'en_cours';

export const fmtDay = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleDateString('fr-FR', { day: '2-digit', month: 'short', year: 'numeric' }) : '—';
export const fmtDateTime = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleString('fr-FR', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—';
export const fmtDuration = (s: number | null | undefined) => (s ? `${Math.round(s / 60)} min` : '');
export const fmtClock = (s: number | null | undefined) => (s == null ? '' : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`);

/** Noms des membres de l'équipe (profils), pour afficher qui a fait le call. Vide si les profils ne sont pas lisibles. */
export async function staffNames(ids: (string | null)[]): Promise<Record<string, string>> {
  const uniq = [...new Set(ids.filter(Boolean))] as string[];
  if (!uniq.length) return {};
  const { data } = await supabase.from('profiles').select('id, full_name, email').in('id', uniq);
  return Object.fromEntries((data ?? []).map((p) => [p.id, (p.full_name || p.email || '').split(' ')[0] || p.email]));
}
