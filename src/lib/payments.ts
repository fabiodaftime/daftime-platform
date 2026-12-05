// Paiement d'un dossier essai par lien Stripe (phase 60) : lectures de l'équipe (droits RLS). La logique commune
// (lien marqué du dossier, montants, messages) vit dans supabase/functions/_shared/payments.ts.
import { supabase } from '@/integrations/supabase/client';
import type { Offer } from '../../supabase/functions/_shared/payments';

/* eslint-disable @typescript-eslint/no-explicit-any */
export type { Offer };
export type ClientPayment = {
  id: string; offer_id: string | null; checkout_session_id: string; subscription_id: string | null; email: string | null; name: string | null;
  amount_total: number | null; currency: string | null; livemode: boolean; paid_at: string;
};
export type WelcomeMail = { id: string; email: string; status: 'a_envoyer' | 'envoye' | 'annule'; created_at: string; sent_at: string | null };

export async function loadOffers(): Promise<Offer[]> {
  const { data, error } = await supabase.from('payment_offers' as any).select('id, label, currency, setup_amount, monthly_amount, url, active')
    .eq('active', true).order('position').order('created_at');
  if (error) throw error;
  return (data as any[]) ?? [];
}

export async function loadPayments(clientId: string): Promise<{ payments: ClientPayment[]; welcomes: WelcomeMail[] }> {
  const [p, w] = await Promise.all([
    supabase.from('client_payments' as any).select('id, offer_id, checkout_session_id, subscription_id, email, name, amount_total, currency, livemode, paid_at')
      .eq('client_id', clientId).order('paid_at', { ascending: false }),
    supabase.from('client_welcome_mails' as any).select('id, email, status, created_at, sent_at').eq('client_id', clientId).order('created_at', { ascending: false }),
  ]);
  if (p.error) throw p.error;
  if (w.error) throw w.error;
  return { payments: (p.data as any[]) ?? [], welcomes: (w.data as any[]) ?? [] };
}

/** Annule un e-mail de bienvenue pas encore parti (l'équipe préfère envoyer l'accès elle-même). */
export async function cancelWelcome(id: string): Promise<void> {
  const { error } = await supabase.from('client_welcome_mails' as any).update({ status: 'annule', link: null }).eq('id', id).eq('status', 'a_envoyer');
  if (error) throw error;
}

/** Lien de paiement envoyé à la main : noté dans l'historique du prospect. */
export async function notePaymentLinkSent(clientId: string, offerLabel: string, channel: 'whatsapp' | 'email' | 'copie', userId: string | null): Promise<void> {
  const now = new Date().toISOString();
  const { data: leads } = await supabase.from('leads' as any).select('id').eq('client_id', clientId);
  const how = { whatsapp: 'WhatsApp', email: 'e-mail', copie: 'lien copié' }[channel];
  for (const l of (leads as any[]) ?? []) {
    await supabase.from('lead_events' as any).insert({ lead_id: l.id, kind: 'paiement', detail: `Lien de paiement envoyé : ${offerLabel} (${how})`, author_id: userId });
    await supabase.from('leads' as any).update({ last_event_at: now }).eq('id', l.id);
  }
}
