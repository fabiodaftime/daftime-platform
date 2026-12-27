// Requêtes de Commercial → Séquences (phase 73). Tout passe par l'edge function mail-sequences : elle seule connaît
// l'état de Brevo, l'empreinte du texte approuvé et qui entrerait dans chaque séquence.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import type { Country, Sector, SequenceKey } from '../../../supabase/functions/_shared/mailSequences';

export type LeadRef = { id: string | null; name: string | null; company: string | null; email: string | null; stage: string | null };
export type SequenceState = {
  key: SequenceKey; status: 'brouillon' | 'approuvee' | 'en_pause'; hash: string; approved_at: string | null;
  /** Le texte a changé depuis l'approbation : plus rien ne part tant qu'il n'est pas réapprouvé. */
  changed: boolean;
  /** Approuvée et texte inchangé. */
  live: boolean;
  candidates: (LeadRef & { country: Country | null; sector: Sector | null; consent: string; first_send_at: string | null })[];
};
export type Enrollment = {
  id: string; sequence_key: SequenceKey; status: 'active' | 'terminee' | 'arretee'; stop_reason: string | null;
  country: Country | null; sector: Sector | null; consent_source: string; step: number; next_send_at: string | null;
  enrolled_at: string; ended_at: string | null; lead: LeadRef;
  /** Séquence e-book : date à laquelle l'historique du lead prouve son rendez-vous ; null s'il n'en a pas ou si
   *  l'historique ne le dit pas. Absent tant que la fonction n'est pas à jour. */
  rdv_at?: string | null;
};
export type Send = {
  id: string; enrollment_id: string; lead_id: string; sequence_key: SequenceKey; step: number; subject: string;
  status: 'en_cours' | 'envoye' | 'echec'; error: string | null; sent_at: string | null; delivered_at: string | null;
  opened_at: string | null; clicked_at: string | null; bounced_at: string | null;
  /** Rendez-vous pris depuis le bouton de ce mail (phase 74) ; absent tant que la base n'a pas la colonne. */
  booked_at?: string | null;
  /** Première ouverture par relais (Apple Mail surtout), phase 81 : signal faible, compté à part de opened_at. */
  proxy_opened_at?: string | null;
};
export type MailState = {
  can_admin: boolean;
  settings: { enabled: boolean; sender_name: string; sender_email: string | null; reply_to: string | null };
  brevo: { configured: boolean; sender_ok: boolean | null };
  /** Pourquoi rien ne peut partir, en clair ; null si l'envoi est possible. */
  blocked: string | null;
  sequences: SequenceState[];
  enrollments: Enrollment[];
  sends: Send[];
  optouts: number;
  last_run: { ran_at: string; detail: Record<string, unknown> | null } | null;
};

async function call<T = { ok: true }>(body: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.functions.invoke('mail-sequences', { body });
  if (error) {
    // Refus de la fonction : son message est dans le corps de la réponse.
    let message = error.message;
    try { const b = await (error as { context?: Response }).context?.json(); if (b?.error) message = String(b.error); } catch { /* corps illisible */ }
    throw new Error(message);
  }
  if (!data?.ok) throw new Error(data?.error ?? 'Réponse inattendue.');
  return data as T;
}

const KEY = ['commercial', 'sequences'] as const;

export function useMailState() {
  return useQuery({ queryKey: KEY, queryFn: () => call<MailState & { ok: true }>({ action: 'state' }) });
}

/** Une action de l'équipe, puis relecture de l'état. */
export function useMailAction() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: Record<string, unknown>) => call<{ ok: true; to?: string } & Record<string, unknown>>(body),
    onSettled: () => void qc.invalidateQueries({ queryKey: KEY }),
  });
}
