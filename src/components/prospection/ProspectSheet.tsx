// Fiche d'un restaurant prospecté, dans le volet de droite. Tant que la fiche est « à valider », on y corrige les
// faits, les hypothèses et le mail, et le point mort se recalcule pendant la saisie ; ensuite elle se lit seulement.
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { motion } from 'framer-motion';
import { ExternalLink, Mail, Phone, Send, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { BoutonCharte } from '@/components/brand/charte';
import { askConfirm } from '@/components/common/ConfirmDialog';
import { StatusBadge, TONE_BANNER } from '@/components/common/StatusBadge';
import { MISSING } from '@/lib/format';
import { useGmailCompose } from '@/lib/gmail';
import { cn } from '@/lib/utils';
import {
  ALL_HYPOTHESIS_KEYS, DETAIL_HYPOTHESIS_KEYS, EXTRA_HYPOTHESIS_KEYS, HYPOTHESIS_KEYS, HYPOTHESIS_LABEL, PROSPECT_STEP_LABEL, PROVENANCE_LABEL, PUBLIC_SITE_URL, analysisUrl, effectiveHypotheses, emailDraft, isExpired, money, prospectStep, prospectView,
  type EmailDraft, type HypothesisKey, type ProspectRow,
} from '../../../supabase/functions/_shared/prospects';
import type { Provenance } from '../../../supabase/functions/_shared/prospectAnalysis';
import {
  STEP_TONE, adjustedLines, awaitsSending, breakEvenOf, correctionsOf, draftEmail, draftOf, draftRow, hasOtherDetail, outgoingMail, placeLabel, requestOf, unreadableKeys,
  type CorrectionPatch, type ProspectDraft,
} from './prospectionView';
import { KNOWN_SCOPE, knownConfirm, knownLeadLink, knownLevel, knownLine, knownTitle, knownWhy, type KnownMatch } from './knownContacts';
import { useProspectEvents } from './prospectsApi';

const field = 'rounded-lg border px-3 text-sm focus:outline-none focus:ring-2 focus:ring-primary/25 h-10 w-full bg-background disabled:opacity-60';
const dateTime = (iso: string) => new Date(iso).toLocaleString('fr-FR', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });

/** Provenances qu'on choisit à la main ; « chiffre du patron » ne se pose que depuis sa page. */
const PICKABLE: Provenance[] = ['vu', 'suppose', 'repere'];
/** Côté équipe, un chiffre saisi par le patron se lit « son chiffre » (sa page, elle, lui dit « votre chiffre »). */
const provenanceLabel = (k: Provenance) => (k === 'declare' ? 'son chiffre' : PROVENANCE_LABEL[k]);
const PERCENT_KEYS: HypothesisKey[] = ['foodCostPct', 'paymentPct'];
const unitOf = (k: HypothesisKey, currency: string | undefined) =>
  k === 'openDays' ? 'jours par mois' : PERCENT_KEYS.includes(k) ? '% des ventes' : k === 'seats' ? 'places'
    : `${currency === 'EUR' ? '€' : currency ?? ''}${k === 'ticket' ? '' : ' par mois'}`.trim();
const valueOf = (k: HypothesisKey, v: number | null | undefined, currency: string | undefined) =>
  typeof v !== 'number' || !Number.isFinite(v) ? MISSING
    : k === 'openDays' ? `${v} jours par mois` : PERCENT_KEYS.includes(k) ? `${String(v).replace('.', ',')} % des ventes` : k === 'seats' ? `${v} places`
      : `${money(v, currency ?? '')}${k === 'ticket' ? '' : ' par mois'}`;
/** Ce qu'on attend dans la note d'un chiffre, selon sa nature. */
const notePlaceholder = (k: HypothesisKey) =>
  DETAIL_HYPOTHESIS_KEYS.includes(k as never) || k === 'paymentPct' || k === 'ownerPay' ? 'Note (le repère et sa source)' : 'Note (votre carte, vos horaires…)';

const EVENT_LABEL: Record<string, string> = {
  preparee: 'Fiche préparée par la recherche',
  valide: 'Fiche validée', envoi: 'Mail envoyé depuis Gmail', ecarte: 'Fiche écartée', corrige: 'Corrections enregistrées', traite: 'Demande traitée', papier: 'Analyse remise en main propre',
  ouverture: 'Analyse ouverte', ajustement: 'Chiffres ajustés par le patron', clic_rdv: 'Clic sur le rendez-vous', rappel_demande: 'Rappel demandé',
  depot: 'Z déposé', pdf_demande: 'Analyse téléchargée en PDF', stop: 'Ne veut plus rien recevoir',
};

function Section({ title, aside, children }: { title: string; aside?: ReactNode; children: ReactNode }) {
  return (
    <section>
      <div className="flex items-baseline justify-between gap-3">
        <h3 className="eyebrow">{title}</h3>
        {aside}
      </div>
      <div className="mt-2">{children}</div>
    </section>
  );
}

export function ProspectSheet({ prospect: p, busy, known, knownState, sender, onClose, onSave, onValidate, onSent, onDiscard, onHandled }: {
  prospect: ProspectRow;
  busy: boolean;
  /** Contacts déjà connus de Daftime rapprochés de cette fiche (vide : aucun). */
  known: KnownMatch[];
  /** Où en est ce contrôle : s'il n'a pas tourné, la fiche le dit au lieu de laisser croire qu'il n'y a personne. */
  knownState: 'ok' | 'loading' | 'error';
  /** Compte Google de la personne connectée : c'est de sa boîte Gmail que le mail part. */
  sender: string | null;
  onClose: () => void;
  /** Enregistre les corrections ; rend la fiche enregistrée, ou null si l'écriture a échoué. */
  onSave: (patch: CorrectionPatch) => Promise<ProspectRow | null>;
  /** Enregistre les corrections s'il y en a, puis valide avec le mail relu. */
  onValidate: (patch: CorrectionPatch, mail: EmailDraft) => Promise<boolean>;
  /** Le mail est parti de la boîte Gmail : la fiche passe « envoyée ». */
  onSent: () => Promise<boolean>;
  onDiscard: () => Promise<boolean>;
  onHandled: () => Promise<boolean>;
}) {
  const gmail = useGmailCompose();
  // Le lien écrit dans le mail mène au site public ; « Voir l'analyse » ouvre la page en aperçu (rien n'est noté).
  const url = analysisUrl(PUBLIC_SITE_URL, p.token);
  const previewUrl = `${analysisUrl(window.location.origin, p.token)}?apercu=1`;
  const editable = p.status === 'a_valider';
  const [draft, setDraft] = useState<ProspectDraft>(() => draftOf(p, url));
  const [editFacts, setEditFacts] = useState(false);
  const events = useProspectEvents(p.id);

  const next = useMemo(() => draftRow(p, draft), [p, draft]);
  const shown = editable ? next : p;
  const breakEven = useMemo(() => breakEvenOf(shown), [shown]);
  const mail = useMemo(() => (editable ? draftEmail(p, draft, url) : (p.email_subject && p.email_body ? { subject: p.email_subject, body: p.email_body } : emailDraft(p, url))), [editable, p, draft, url]);
  const patch = useMemo(() => (editable ? correctionsOf(p, draft, url) : {}), [editable, p, draft, url]);
  const dirty = Object.keys(patch).length > 0;
  const unreadable = unreadableKeys(draft);
  // Dès qu'une ligne du détail est remplie, le total des autres charges se calcule : il ne se saisit plus.
  const detailed = hasOtherDetail(draft);
  const canSave = dirty && unreadable.length === 0 && !busy;
  const canValidate = breakEven.ok && !!mail?.subject.trim() && !!mail?.body.trim() && unreadable.length === 0 && !busy;
  const step = prospectStep(p);
  // Fiche validée dont le mail attend : il s'ouvre tout prêt dans Gmail, l'équipe l'envoie puis le note ici.
  const toSend = awaitsSending(p);
  const outgoing = useMemo(() => (toSend ? outgoingMail(p, url) : null), [toSend, p, url]);
  const composeUrl = toSend && outgoing && p.email ? gmail({ to: p.email.trim(), subject: outgoing.subject, body: outgoing.body }) : null;
  const willMail = editable && !!draft.email.trim();
  const toHandle = prospectView(p) === 'a_traiter';
  const request = requestOf(p);
  const effective = effectiveHypotheses(p);
  const figures = adjustedLines(p);

  const close = async () => {
    if (dirty && !(await askConfirm({ title: 'Fermer sans enregistrer ?', description: 'Tes corrections sur cette fiche seront perdues.', confirmLabel: 'Fermer sans enregistrer', cancelLabel: 'Continuer', danger: true }))) return;
    onClose();
  };
  // Échap ferme la fiche, sauf si des corrections sont en cours : elles ne se perdent pas sur une touche.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !dirty && !document.querySelector('[role="alertdialog"]')) onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [dirty, onClose]);

  const hypothesisField = (k: HypothesisKey) => {
    const computed = k === 'otherFixed' && detailed;
    return (
      <div key={k}>
        <label htmlFor={`hyp-${k}`} className="text-[13px] font-medium">{HYPOTHESIS_LABEL[k]} <span className="font-normal text-muted-foreground">({unitOf(k, p.hypotheses?.currency)}{computed ? ', somme du détail' : ''})</span></label>
        <div className="mt-1 grid grid-cols-2 gap-2 sm:grid-cols-[8rem_8rem_minmax(0,1fr)]">
          <input id={`hyp-${k}`} inputMode="decimal" className={`${field} tabular-nums ${unreadable.includes(k) ? 'border-warn' : ''}`} disabled={computed}
            value={computed ? String(Math.round(next.hypotheses.otherFixed)) : draft.values[k]} onChange={(e) => setValue(k, e.target.value)} />
          <select className={field} aria-label={`${HYPOTHESIS_LABEL[k]} : d’où vient le chiffre`} value={draft.sources[k].kind} onChange={(e) => setSource(k, { kind: e.target.value as Provenance })}>
            {[...PICKABLE, ...(PICKABLE.includes(draft.sources[k].kind) ? [] : [draft.sources[k].kind])].map((o) => <option key={o} value={o}>{provenanceLabel(o)}</option>)}
          </select>
          <input className={`${field} col-span-2 sm:col-span-1`} aria-label={`${HYPOTHESIS_LABEL[k]} : note`} placeholder={notePlaceholder(k)} value={draft.sources[k].note} onChange={(e) => setSource(k, { note: e.target.value })} />
        </div>
      </div>
    );
  };

  const set = (change: Partial<ProspectDraft>) => setDraft((d) => ({ ...d, ...change }));
  const setValue = (k: HypothesisKey, v: string) => setDraft((d) => ({ ...d, values: { ...d.values, [k]: v } }));
  const setSource = (k: HypothesisKey, change: Partial<ProspectDraft['sources'][HypothesisKey]>) =>
    setDraft((d) => ({ ...d, sources: { ...d.sources, [k]: { ...d.sources[k], ...change } } }));
  const setFact = (i: number, change: Partial<ProspectDraft['facts'][number]>) =>
    setDraft((d) => ({ ...d, facts: d.facts.map((f, j) => (j === i ? { ...f, ...change } : f)) }));
  // Dès qu'on touche au mail, il cesse de suivre les hypothèses : c'est le texte saisi qui partira.
  const setMail = (change: Partial<EmailDraft>) => setDraft((d) => ({ ...d, emailAuto: false, subject: mail?.subject ?? '', body: mail?.body ?? '', ...change }));

  const save = async () => { const saved = await onSave(patch); if (saved) { setDraft(draftOf(saved, url)); setEditFacts(false); } };
  const validate = async () => {
    if (!mail) return;
    // Déjà connu de Daftime : on prévient, on n'interdit pas.
    if (known.length && !(await askConfirm({ ...knownConfirm(p.restaurant, known), confirmLabel: 'Valider quand même', cancelLabel: 'Ne pas valider', danger: true }))) return;
    const relu = { subject: mail.subject.trim(), body: mail.body.trim() };
    const to = draft.email.trim();
    if (!(await onValidate(patch, relu)) || !to) return;
    // Validée : le mail s'ouvre tout prêt dans Gmail. Si le navigateur bloque l'onglet, le bouton de la fiche l'ouvre.
    window.open(gmail({ to, ...relu }), '_blank', 'noopener,noreferrer');
  };
  const sent = async () => {
    if (!(await askConfirm({
      title: `Le mail pour ${p.restaurant} est bien parti ?`,
      description: 'La fiche passe « Envoyé » : le lien de son analyse devient actif pour 30 jours, et ce que le patron y fait est suivi ici.',
      confirmLabel: 'Oui, il est parti', cancelLabel: 'Pas encore',
    }))) return;
    await onSent();
  };
  const discard = async () => {
    if (!(await askConfirm({ title: `Écarter ${p.restaurant} ?`, description: 'Rien ne lui sera envoyé. La fiche quitte la liste à valider.', confirmLabel: 'Écarter', danger: true }))) return;
    await onDiscard();
  };

  const dates: [string, string | null][] = [
    ['Validé', p.validated_at], ['Envoyé', p.sent_at], ['Dernière relance', p.followup_count > 0 ? p.last_email_at : null],
    ['Analyse remise en main propre', p.paper_given_at], ['Analyse ouverte', p.opened_at], ['Chiffres ajustés', p.adjusted_at],
    [p.pdf_email ? `Analyse téléchargée en PDF (${p.pdf_email})` : 'Analyse téléchargée en PDF', p.pdf_requested_at], ['Clic sur le rendez-vous', p.booking_clicked_at], ['Rappel demandé', p.callback_requested_at], ['Z déposé', p.deposit_at],
    ['A répondu', p.replied_at], ['Ne veut plus rien recevoir', p.unsubscribed_at], ['Demande traitée', p.handled_at],
  ];
  const tel = (p.callback_phone || p.phone || '').replace(/[^0-9+]/g, '');

  return (
    <>
      <motion.div key="voile" className="fixed inset-0 z-40 !mt-0 bg-black/25" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={close} />
      <motion.aside role="dialog" aria-modal="true" aria-label={`Fiche de ${p.restaurant}`}
        className="fixed inset-y-0 right-0 z-50 !mt-0 flex w-full max-w-[560px] flex-col border-l bg-background"
        initial={{ x: '100%' }} animate={{ x: 0 }} exit={{ x: '100%' }} transition={{ type: 'spring', stiffness: 380, damping: 38 }}>
        <header className="flex items-start gap-3 border-b px-5 py-4">
          <div className="min-w-0 flex-1">
            <StatusBadge tone={STEP_TONE[step]}>{PROSPECT_STEP_LABEL[step]}</StatusBadge>
            <h2 className="mt-2 truncate text-lg font-semibold tracking-tight">{p.restaurant}</h2>
            <p className="truncate text-sm text-muted-foreground">{[placeLabel(p), p.district, p.batch].filter(Boolean).join(' · ')}</p>
          </div>
          <button type="button" onClick={close} aria-label="Fermer la fiche" className="rounded-lg p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground"><X className="h-4 w-4" /></button>
        </header>

        <div className="flex-1 space-y-6 overflow-y-auto px-5 py-5">
          {toHandle && (
            <div className="surface space-y-1 p-3.5 text-sm">
              <div className="font-medium text-warn">{request.label}{request.at ? `, ${dateTime(request.at)}` : ''}</div>
              {p.callback_phone && <a href={`tel:${tel}`} className="inline-flex items-center gap-2 text-primary hover:underline"><Phone className="h-4 w-4 shrink-0" /> {p.callback_phone}</a>}
            </div>
          )}

          {toSend && (
            <div role="status" className={cn('space-y-1 rounded-lg border p-3.5 text-sm', TONE_BANNER.info)}>
              <p className="font-medium">Mail prêt, pas encore parti</p>
              {composeUrl
                ? <p>Ouvre-le dans Gmail{sender ? ` (compte ${sender})` : ''}, relis, envoie, puis reviens noter qu’il est parti. Tant que ce n’est pas noté, le lien reste en aperçu et rien n’est suivi.</p>
                : <p>Le mail ne peut pas être préparé : les hypothèses de cette fiche ne permettent pas le calcul.</p>}
            </div>
          )}

          {known.length > 0 ? (
            <div role="status" className={cn('space-y-2 rounded-lg border p-3.5 text-sm', TONE_BANNER[knownLevel(known) === 'sur' ? 'bad' : 'warn'])}>
              <p className="font-medium">{knownTitle(known)}</p>
              <ul className="space-y-1.5">
                {known.map((m, i) => {
                  const lead = knownLeadLink(m);
                  return (
                    <li key={`${m.source}-${m.contact_ref ?? i}`}>
                      {knownLine(m)} <span className="text-muted-foreground">Rapproché par {knownWhy(m)}.</span>
                      {lead && <> <Link to={lead} className="whitespace-nowrap text-primary underline-offset-2 hover:underline">Ouvrir le lead</Link></>}
                    </li>
                  );
                })}
              </ul>
              <p className="text-xs text-muted-foreground">{editable ? 'Si c’est bien lui, écarte la fiche. ' : ''}{KNOWN_SCOPE}</p>
            </div>
          ) : editable && knownState === 'ok' ? (
            <p className="text-xs text-muted-foreground">Aucun contact déjà connu ne correspond à cette fiche. {KNOWN_SCOPE}</p>
          ) : editable && knownState === 'error' ? (
            <p className="text-xs text-warn">Le contrôle « déjà connu de Daftime » n’a pas pu tourner : cette fiche n’est pas comparée à nos contacts.</p>
          ) : null}

          <div className="surface p-3.5">
            <p className="eyebrow">{figures.length ? 'Point mort, avec ses chiffres' : 'Point mort'}</p>
            {breakEven.ok
              ? <p className="mt-1 text-lg font-semibold leading-snug" aria-live="polite">{breakEven.text}</p>
              : <p className="mt-1 text-sm" aria-live="polite"><span className="font-semibold text-warn">{breakEven.text}</span> : {breakEven.reason}.</p>}
            {figures.length > 0 && <p className="mt-1 text-[13px] text-muted-foreground">Ses chiffres : {figures.join(' · ')}.</p>}
            <a href={previewUrl} target="_blank" rel="noopener noreferrer" className="mt-2 inline-flex items-center gap-1.5 text-sm text-primary hover:underline">
              <ExternalLink className="h-4 w-4 shrink-0" /> Voir l’analyse
            </a>
            {p.expires_at && <p className="mt-1 text-xs text-muted-foreground">{isExpired(p) ? 'Lien expiré depuis le' : 'Lien valable jusqu’au'} {dateTime(p.expires_at)}.</p>}
          </div>

          <Section title="Patron">
            {editable ? (
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="text-[13px] font-medium">Prénom
                  <input className={`${field} mt-1`} value={draft.owner_first_name} onChange={(e) => set({ owner_first_name: e.target.value })} />
                </label>
                <label className="text-[13px] font-medium">Nom complet
                  <input className={`${field} mt-1`} value={draft.owner_name} onChange={(e) => set({ owner_name: e.target.value })} />
                </label>
                <label className="text-[13px] font-medium">Adresse e-mail
                  <input type="email" className={`${field} mt-1`} value={draft.email} onChange={(e) => set({ email: e.target.value })} />
                </label>
                <label className="text-[13px] font-medium">Cette adresse est celle
                  <select className={`${field} mt-1`} value={draft.email_kind} onChange={(e) => set({ email_kind: e.target.value as ProspectDraft['email_kind'] })}>
                    <option value="">non précisé</option>
                    <option value="patron">du patron</option>
                    <option value="general">du restaurant (générale)</option>
                  </select>
                </label>
              </div>
            ) : (
              <div className="flex flex-col gap-1.5 text-sm">
                <div>{p.owner_name || p.owner_first_name || 'Nom inconnu'}</div>
                {p.email && (
                  <a href={gmail({ to: p.email })} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-2 text-primary hover:underline">
                    <Mail className="h-4 w-4 shrink-0" /> <span className="truncate">{p.email}</span>
                    {p.email_kind && <span className="text-muted-foreground">({p.email_kind === 'patron' ? 'patron' : 'générale'})</span>}
                  </a>
                )}
              </div>
            )}
            <div className="mt-2 flex flex-col gap-1 text-[13px] text-muted-foreground">
              {p.address && <span>{p.address}</span>}
              {p.phone && <span>Téléphone du restaurant : {p.phone}</span>}
              {p.website && <a href={/^https?:\/\//.test(p.website) ? p.website : `https://${p.website}`} target="_blank" rel="noopener noreferrer" className="truncate text-primary hover:underline">{p.website}</a>}
            </div>
          </Section>

          <Section title="Faits publics relevés"
            aside={editable && draft.facts.length > 0 && <button type="button" onClick={() => setEditFacts((v) => !v)} className="text-xs text-primary underline underline-offset-2">{editFacts ? 'Terminer' : 'Modifier'}</button>}>
            {draft.facts.length === 0 ? <p className="text-sm text-muted-foreground">Aucun fait relevé sur cette fiche.</p> : editable && editFacts ? (
              <div className="space-y-3">
                {draft.facts.map((f, i) => (
                  <div key={i} className="grid gap-2 sm:grid-cols-[1fr_1.4fr_1fr]">
                    <input className={field} aria-label={`Fait ${i + 1} : intitulé`} value={f.label} onChange={(e) => setFact(i, { label: e.target.value })} />
                    <input className={field} aria-label={`Fait ${i + 1} : ce qui a été relevé`} value={f.value} onChange={(e) => setFact(i, { value: e.target.value })} />
                    <input className={field} aria-label={`Fait ${i + 1} : source`} placeholder="Source" value={f.source} onChange={(e) => setFact(i, { source: e.target.value })} />
                  </div>
                ))}
              </div>
            ) : (
              <ul className="space-y-1.5 text-sm">
                {draft.facts.map((f, i) => (
                  <li key={i}><span className="font-medium">{f.label}</span> : {f.value} <span className="text-muted-foreground">({f.source || 'source non notée'})</span></li>
                ))}
              </ul>
            )}
          </Section>

          <Section title="Hypothèses">
            {editable ? (
              <div className="space-y-3">
                {HYPOTHESIS_KEYS.map((k) => hypothesisField(k))}
                <div className="space-y-3 rounded-lg border border-dashed p-3">
                  <p className="text-[13px] text-muted-foreground">
                    <span className="font-medium text-foreground">Détail des autres charges.</span> Dès qu’une ligne est remplie, leur somme remplace le total ci-dessus. Vide : le calcul garde le total.
                  </p>
                  {DETAIL_HYPOTHESIS_KEYS.map((k) => hypothesisField(k))}
                </div>
                <div className="space-y-3 rounded-lg border border-dashed p-3">
                  <p className="text-[13px] text-muted-foreground">
                    <span className="font-medium text-foreground">Pour un point mort plus solide.</span> Les frais de carte s’ajoutent aux matières, les places disent combien de fois il faut remplir la salle, la rémunération donne le second seuil. Vide : la page n’en parle pas.
                  </p>
                  {EXTRA_HYPOTHESIS_KEYS.map((k) => hypothesisField(k))}
                </div>
                {unreadable.length > 0 && <p className="text-[13px] text-warn">Chiffre à saisir : {unreadable.map((k) => HYPOTHESIS_LABEL[k].toLowerCase()).join(', ')}.</p>}
              </div>
            ) : (
              <ul className="space-y-1.5 text-sm">
                {ALL_HYPOTHESIS_KEYS.filter((k) => HYPOTHESIS_KEYS.includes(k as never) || typeof effective.hypotheses[k] === 'number').map((k) => {
                  const src = effective.sources[k];
                  return (
                    <li key={k} className="flex flex-wrap items-baseline justify-between gap-x-3">
                      <span>{HYPOTHESIS_LABEL[k]}</span>
                      <span className="text-right"><span className="tabular-nums font-medium">{valueOf(k, effective.hypotheses[k], effective.hypotheses.currency)}</span>{' '}
                        <span className="text-muted-foreground">{provenanceLabel(src?.kind ?? 'suppose')}{src?.note ? ` (${src.note})` : ''}</span></span>
                    </li>
                  );
                })}
              </ul>
            )}
          </Section>

          <Section title="E-mail">
            {!mail ? (
              <p className="text-sm text-muted-foreground">Le mail se prépare dès que les hypothèses permettent le calcul.</p>
            ) : editable ? (
              <div className="space-y-2">
                <label className="block text-[13px] font-medium">Objet
                  <input className={`${field} mt-1`} value={mail.subject} onChange={(e) => setMail({ subject: e.target.value })} />
                </label>
                <label className="block text-[13px] font-medium">Texte
                  <textarea className={`${field} mt-1 h-72 py-2 leading-relaxed`} value={mail.body} onChange={(e) => setMail({ body: e.target.value })} />
                </label>
                <p className="text-xs text-muted-foreground">
                  {draft.emailAuto ? 'Texte proposé : il suit les hypothèses tant que tu n’y touches pas.' : 'Texte modifié à la main : il ne suit plus les hypothèses, vérifie qu’il dit encore le bon point mort.'}
                  {!draft.emailAuto && <> <button type="button" onClick={() => set({ emailAuto: true })} className="text-primary underline underline-offset-2">Reprendre le texte proposé</button></>}
                </p>
              </div>
            ) : (
              <details className="text-sm">
                <summary className="cursor-pointer text-primary underline-offset-2 hover:underline">{mail.subject}</summary>
                <p className="mt-2 whitespace-pre-wrap rounded-lg border bg-muted/40 p-3 leading-relaxed">{mail.body}</p>
              </details>
            )}
          </Section>

          {!editable && dates.some(([, at]) => at) && (
            <Section title="Suivi">
              <ul className="space-y-1 text-sm">
                {dates.filter(([, at]) => at).map(([label, at]) => (
                  <li key={label} className="flex flex-wrap justify-between gap-x-3"><span>{label}</span><span className="tabular-nums text-muted-foreground">{dateTime(at!)}</span></li>
                ))}
                {p.followup_count > 0 && <li className="flex justify-between gap-x-3"><span>Relances envoyées</span><span className="tabular-nums text-muted-foreground">{p.followup_count}</span></li>}
              </ul>
            </Section>
          )}

          {p.notes && <Section title="Note interne"><p className="whitespace-pre-wrap text-sm">{p.notes}</p></Section>}

          <details>
            <summary className="eyebrow cursor-pointer">Historique</summary>
            {events.isLoading ? <p className="mt-2 text-sm text-muted-foreground">Chargement…</p>
              : events.error ? <p className="mt-2 text-sm text-destructive">{(events.error as Error).message}</p>
              : !events.data?.length ? <p className="mt-2 text-sm text-muted-foreground">Rien dans l’historique.</p> : (
                <ol className="mt-3 space-y-3 border-l pl-4">
                  {events.data.map((ev) => (
                    <li key={ev.id} className="relative text-sm">
                      <span className="absolute -left-[21px] top-1.5 h-2 w-2 rounded-full bg-primary ring-4 ring-background" />
                      <div>{EVENT_LABEL[ev.kind] ?? ev.kind}</div>
                      <div className="mt-0.5 text-xs text-muted-foreground">{dateTime(ev.created_at)} · {ev.author_id ? 'équipe' : 'automatique'}</div>
                    </li>
                  ))}
                </ol>
              )}
          </details>
        </div>

        {(editable || toHandle || toSend) && (
          <footer className="flex flex-wrap items-center gap-2 border-t px-5 py-3">
            {editable ? (
              <>
                <BoutonCharte petit onClick={validate} disabled={!canValidate} fleche={busy ? 'attente' : 'avance'}>{willMail ? 'Valider et ouvrir dans Gmail' : 'Valider'}</BoutonCharte>
                <Button variant="outline" size="sm" className="h-10" onClick={save} disabled={!canSave}>Enregistrer les corrections</Button>
                <Button variant="ghost" size="sm" className="ml-auto h-10 text-muted-foreground hover:text-destructive" onClick={discard} disabled={busy}>Écarter</Button>
              </>
            ) : (
              <>
                {toHandle && <BoutonCharte petit onClick={() => { void onHandled(); }} disabled={busy} fleche={busy ? 'attente' : 'avance'}>Marquer comme traité</BoutonCharte>}
                {toSend && composeUrl && (
                  <>
                    <Button asChild variant="outline" size="sm" className="h-10">
                      <a href={composeUrl} target="_blank" rel="noopener noreferrer"><Send className="h-4 w-4 shrink-0" /> Ouvrir le mail dans Gmail</a>
                    </Button>
                    <Button variant={toHandle ? 'outline' : 'default'} size="sm" className="h-10" onClick={sent} disabled={busy}>Le mail est parti</Button>
                  </>
                )}
              </>
            )}
          </footer>
        )}
      </motion.aside>
    </>
  );
}
