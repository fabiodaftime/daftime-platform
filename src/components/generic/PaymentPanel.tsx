// Paiement d'un dossier (phase 60) : l'équipe choisit l'offre et envoie au prospect son lien Stripe (compte Daftime
// Advisory), marqué du numéro du dossier. Au paiement, le webhook passe le dossier en production, le prospect en
// « gagné », et l'e-mail de bienvenue avec l'accès part tout seul. Ce panneau montre aussi les paiements reçus.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Check, Copy, CreditCard, ExternalLink, Mail, MessageCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { leadOf, loadLink, type LeadContact, type UploadLink } from '@/lib/docRequests';
import { cancelWelcome, loadOffers, loadPayments, notePaymentLinkSent, type ClientPayment, type Offer, type WelcomeMail } from '@/lib/payments';
import { formatAmount, offerSummary, paymentLinkUrl, paymentMessage } from '../../../supabase/functions/_shared/payments';
import { useGmailCompose } from '@/lib/gmail';
import { askConfirm } from '@/components/common/ConfirmDialog';

const day = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' }) : '');
const WELCOME_LABEL: Record<WelcomeMail['status'], string> = { a_envoyer: 'part dans le quart d\'heure', envoye: 'envoyé', annule: 'annulé' };

export function PaymentPanel({ clientId, clientName, userId, canSend }: { clientId: string; clientName: string; userId: string | null; canSend: boolean }) {
  const [offers, setOffers] = useState<Offer[] | null>(null);
  const [payments, setPayments] = useState<ClientPayment[]>([]);
  const [welcomes, setWelcomes] = useState<WelcomeMail[]>([]);
  const [link, setLink] = useState<UploadLink | null>(null);
  const [lead, setLead] = useState<LeadContact | null>(null);
  const [offerId, setOfferId] = useState<string>('');
  const [email, setEmail] = useState<string | null>(null);   // e-mail du payeur, prérempli depuis le contact
  const [message, setMessage] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const gmail = useGmailCompose();

  const reload = useCallback(async () => {
    try {
      const [o, p, l, ld] = await Promise.all([loadOffers(), loadPayments(clientId), loadLink(clientId), leadOf(clientId)]);
      setOffers(o); setPayments(p.payments); setWelcomes(p.welcomes); setLink(l); setLead(ld); setError(null);
      setOfferId((cur) => cur || o[0]?.id || '');
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  }, [clientId]);
  useEffect(() => { reload(); }, [reload]);

  const copy = async (key: string, text: string) => {
    try { await navigator.clipboard.writeText(text); setCopied(key); setTimeout(() => setCopied(null), 2000); } catch { /* presse-papiers indisponible */ }
  };

  const offer = offers?.find((o) => o.id === offerId) ?? null;
  const payer = (email ?? link?.contact_email ?? lead?.email ?? '').trim();
  const phone = (link?.contact_phone ?? lead?.phone ?? '').replace(/[^0-9]/g, '');
  const url = useMemo(() => (offer ? paymentLinkUrl(offer.url, clientId, payer || null) : ''), [offer, clientId, payer]);
  const draft = offer ? paymentMessage({ firstName: link?.contact_name ?? lead?.name, establishment: clientName, offer, link: url }) : '';
  const text = message ?? draft;

  if (!canSend && !payments.length && !welcomes.length) return null; // dossier sans paiement Stripe : rien à montrer
  return (
    <div className="surface p-4 sm:p-5 space-y-4">
      <div className="flex items-center gap-2">
        <CreditCard className="w-4 h-4 text-primary" />
        <h3 className="font-semibold">Paiement</h3>
        <span className="text-xs text-muted-foreground">compte Stripe Daftime Advisory</span>
      </div>
      {error && <p className="text-sm text-destructive">{error}</p>}

      {payments.length > 0 && (
        <ul className="space-y-1.5 text-sm">
          {payments.map((p) => (
            <li key={p.id} className="flex flex-wrap items-baseline gap-x-2">
              <Check className="w-3.5 h-3.5 text-[hsl(var(--good))] self-center" />
              <span className="font-medium">Payé le {day(p.paid_at)}</span>
              {p.amount_total != null && p.currency && <span>{formatAmount(p.amount_total, p.currency)}</span>}
              {p.email && <span className="text-muted-foreground">par {p.email}</span>}
              {!p.livemode && <span className="text-[11px] rounded bg-amber-100 text-amber-800 px-1.5">test</span>}
            </li>
          ))}
          {welcomes.map((w) => (
            <li key={w.id} className="flex flex-wrap items-center gap-x-2 text-[13px] text-muted-foreground pl-5">
              <span>E-mail de bienvenue à {w.email} : {WELCOME_LABEL[w.status]}{w.sent_at ? ` le ${day(w.sent_at)}` : ''}</span>
              {w.status === 'a_envoyer' && (
                <button className="underline hover:text-foreground" onClick={async () => { if (await askConfirm({ title: 'Annuler l’e-mail de bienvenue ?', description: 'Tu enverras l’accès toi-même depuis l’onglet Accès.', confirmLabel: 'Annuler l’e-mail', cancelLabel: 'Garder l’e-mail' })) cancelWelcome(w.id).then(reload).catch((e) => setError(String(e?.message ?? e))); }}>Annuler</button>
              )}
            </li>
          ))}
        </ul>
      )}

      {canSend && (offers === null ? null : offers.length === 0 ? (
        <p className="text-sm text-muted-foreground">Aucune offre de paiement configurée pour l'instant.</p>
      ) : (
        <div className="space-y-3">
          <div className="grid gap-2 sm:grid-cols-2">
            {offers.map((o) => (
              <button key={o.id} type="button" onClick={() => { setOfferId(o.id); setMessage(null); }}
                className={`text-left rounded-xl border px-3 py-2.5 transition ${o.id === offerId ? 'border-primary ring-2 ring-primary/20' : 'hover:bg-muted/50'}`}>
                <div className="text-sm font-medium">{o.label}</div>
                <div className="text-xs text-muted-foreground">{offerSummary(o)}</div>
              </button>
            ))}
          </div>
          <Input value={payer} onChange={(e) => { setEmail(e.target.value); setMessage(null); }} placeholder="E-mail du payeur (prérempli sur Stripe)" type="email" className="h-9" aria-label="E-mail du payeur" />
          {offer && (
            <>
              <div className="flex gap-2">
                <Input readOnly value={url} className="h-9 text-xs font-mono" onFocus={(e) => e.currentTarget.select()} aria-label="Lien de paiement" />
                <Button size="sm" variant="outline" className="h-9 shrink-0" onClick={() => copy('url', url)}>{copied === 'url' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}</Button>
                <Button size="sm" variant="outline" className="h-9 shrink-0" asChild><a href={url} target="_blank" rel="noopener noreferrer" aria-label="Ouvrir la page de paiement"><ExternalLink className="w-3.5 h-3.5" /></a></Button>
              </div>
              <textarea value={text} onChange={(e) => setMessage(e.target.value)} rows={8} aria-label="Message avec le lien de paiement"
                className="w-full rounded-lg border bg-background px-3 py-2 text-[13px] leading-relaxed outline-none focus:ring-2 focus:ring-primary/25" />
              <div className="flex flex-wrap gap-2">
                {phone && (
                  <Button size="sm" asChild onClick={() => notePaymentLinkSent(clientId, offer.label, 'whatsapp', userId)}>
                    <a href={`https://wa.me/${phone}?text=${encodeURIComponent(text)}`} target="_blank" rel="noopener noreferrer"><MessageCircle className="w-3.5 h-3.5 mr-1.5" /> WhatsApp</a>
                  </Button>
                )}
                {payer && (
                  <Button size="sm" variant={phone ? 'outline' : 'default'} asChild onClick={() => notePaymentLinkSent(clientId, offer.label, 'email', userId)}>
                    <a href={gmail({ to: payer, subject: `Démarrage du suivi de ${clientName}`, body: text })} target="_blank" rel="noopener noreferrer"><Mail className="w-3.5 h-3.5 mr-1.5" /> E-mail</a>
                  </Button>
                )}
                <Button size="sm" variant="outline" onClick={() => { copy('msg', text); notePaymentLinkSent(clientId, offer.label, 'copie', userId); }}>
                  {copied === 'msg' ? <Check className="w-3.5 h-3.5 mr-1.5" /> : <Copy className="w-3.5 h-3.5 mr-1.5" />} Copier
                </Button>
                {message !== null && <Button size="sm" variant="ghost" onClick={() => setMessage(null)}>Texte d'origine</Button>}
              </div>
              <p className="text-xs text-muted-foreground">
                Au paiement, le dossier passe en production, le prospect en « gagné », et le client reçoit son accès par e-mail dans le quart d'heure.
              </p>
            </>
          )}
        </div>
      ))}
    </div>
  );
}
