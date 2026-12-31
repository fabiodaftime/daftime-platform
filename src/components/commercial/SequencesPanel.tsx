// Commercial → Séquences (phase 73) : les mails automatiques envoyés aux leads Advisory, par Brevo.
//
// Une séquence = quelques mails écrits une fois, envoyés seuls à chaque lead qui y entre. L'écran sert à :
//   - lire chaque mail tel qu'il part, pour un pays et un secteur donnés (le rendu est celui de l'envoi, calculé
//     ici avec le même code partagé) ;
//   - approuver une séquence (admin) : tant qu'elle ne l'est pas, ou si son texte a changé depuis, rien ne part ;
//   - voir qui entrerait, qui est inscrit, ce qui est parti et ce que ça a donné, séquence par séquence et mail par
//     mail (ouvertures, clics, rendez-vous pris depuis le bouton du mail : voir sequenceStats.ts) ;
//   - arrêter la séquence d'un lead, corriger son pays ou son secteur.
// Le texte se modifie dans le code (supabase/functions/_shared/mailSequenceContent.ts), pas ici.
import { useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { ChevronDown, ChevronRight, Send as SendIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { cn } from '@/lib/utils';
import { askConfirm } from '@/components/common/ConfirmDialog';
import { StatusBadge, TONE_BANNER, type Tone } from '@/components/common/StatusBadge';
import { SEQUENCES } from '../../../supabase/functions/_shared/mailSequenceContent';
import {
  COUNTRY_LABEL, SAMPLE_COMPANY, SECTOR_LABEL, SEND_HOUR, STOP_LABEL, bookingUrl, isCountry, isSector, renderMail,
  type Country, type Sector, type SequenceKey,
} from '../../../supabase/functions/_shared/mailSequences';
import { useMailAction, useMailState, type Enrollment, type MailState, type Send, type SequenceState } from './sequencesApi';
import { sequenceStats, share, type SequenceStats } from './sequenceStats';

const tool = 'rounded-lg border px-3 text-sm focus:outline-none focus:ring-2 focus:ring-primary/25 h-9 bg-card';
const dateTimeFr = (iso: string | null) => (iso ? new Date(iso).toLocaleString('fr-FR', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—');
const dateFr = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString('fr-FR', { day: '2-digit', month: 'short', year: 'numeric' }) : '—');
const plural = (n: number, one: string, many: string) => `${n} ${n > 1 ? many : one}`;
const who = (l: { name: string | null; company: string | null; email: string | null }) => [l.name, l.company].filter(Boolean).join(' · ') || l.email || 'Lead supprimé';

const STATUS: Record<string, { label: string; tone: Tone }> = {
  brouillon: { label: 'À approuver', tone: 'warn' },
  approuvee: { label: 'Approuvée', tone: 'good' },
  en_pause: { label: 'En pause', tone: 'neutral' },
  changed: { label: 'Texte modifié, à réapprouver', tone: 'warn' },
};
const statusOf = (s: SequenceState) => STATUS[s.changed ? 'changed' : s.status];

function CountrySelect({ value, onChange, label }: { value: Country | null; onChange: (v: Country | null) => void; label: string }) {
  return (
    <select className={tool} aria-label={label} value={value ?? ''} onChange={(e) => onChange(isCountry(e.target.value) ? e.target.value : null)}>
      <option value="">Pays inconnu</option>
      {(Object.keys(COUNTRY_LABEL) as Country[]).map((k) => <option key={k} value={k}>{COUNTRY_LABEL[k]}</option>)}
    </select>
  );
}
function SectorSelect({ value, onChange, label }: { value: Sector | null; onChange: (v: Sector | null) => void; label: string }) {
  return (
    <select className={tool} aria-label={label} value={value ?? ''} onChange={(e) => onChange(isSector(e.target.value) ? e.target.value : null)}>
      <option value="">Secteur inconnu</option>
      {(Object.keys(SECTOR_LABEL) as Sector[]).map((k) => <option key={k} value={k}>{SECTOR_LABEL[k]}</option>)}
    </select>
  );
}

/** Lecture d'une séquence : chaque mail tel qu'il part, pour le pays et le secteur choisis. */
function Preview({ seqKey, canTest }: { seqKey: SequenceKey; canTest: boolean }) {
  const def = SEQUENCES[seqKey];
  const [step, setStep] = useState(1);
  const [country, setCountry] = useState<Country | null>('ae');
  const [sector, setSector] = useState<Sector | null>('restaurant');
  const action = useMailAction();
  const mail = useMemo(
    () => renderMail(def, step, { prenom: 'Karim', country, sector, company: SAMPLE_COMPANY }, { booking: bookingUrl(seqKey, step, sector), unsubscribe: '#' }),
    [def, seqKey, step, country, sector],
  );
  const day = def.mails.slice(0, step).reduce((n, m) => n + m.delayDays, 0);
  const test = () => action.mutate({ action: 'test', key: seqKey, step, country, sector }, {
    onSuccess: (r) => toast.success(`Mail d’essai envoyé à ${r.to}.`),
    onError: (e) => toast.error((e as Error).message),
  });

  return (
    <div className="border-t p-4 space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex flex-wrap gap-1" role="tablist" aria-label="Mails de la séquence">
          {def.mails.map((_, i) => (
            <button key={i} role="tab" aria-selected={step === i + 1} onClick={() => setStep(i + 1)}
              className={cn('h-9 rounded-lg border px-3 text-sm', step === i + 1 ? 'bg-primary text-primary-foreground border-primary' : 'bg-card hover:bg-muted')}>
              Mail {i + 1}
            </button>
          ))}
        </div>
        <span className="text-xs text-muted-foreground">Lu comme :</span>
        <CountrySelect value={country} onChange={setCountry} label="Pays du lecteur" />
        <SectorSelect value={sector} onChange={setSector} label="Secteur du lecteur" />
        {canTest && (
          <Button variant="outline" size="sm" className="ml-auto" onClick={test} disabled={action.isPending}>
            <SendIcon className="h-4 w-4 mr-2" />M’envoyer ce mail en essai
          </Button>
        )}
      </div>
      <div className="text-sm">
        <div><span className="text-muted-foreground">Objet : </span><span className="font-medium">{mail.subject}</span></div>
        <div className="text-xs text-muted-foreground mt-0.5">
          {step === 1 ? `Part ${def.mails[0].delayDays ? `${def.mails[0].delayDays} jours après l’entrée` : 'dès l’entrée'}` : `Part ${def.mails[step - 1].delayDays} jours après le mail ${step - 1} (jour ${day} de la séquence)`}
          {`, en semaine, à ${SEND_HOUR} h heure du lead. Aperçu du texte : ${mail.preheader}`}
        </div>
      </div>
      <iframe title={`Mail ${step} : ${mail.subject}`} srcDoc={mail.html} sandbox="" className="w-full h-[640px] rounded-lg border bg-white" />
    </div>
  );
}

/** Ce que chaque mail de la séquence a donné : c'est ici qu'on voit lequel est lu, cliqué, et lequel amène des rendez-vous. */
function MailTable({ seqKey, stats }: { seqKey: SequenceKey; stats: SequenceStats }) {
  const def = SEQUENCES[seqKey];
  let day = 0;
  const num = 'px-3 py-2 text-right tabular-nums whitespace-nowrap';
  const rate = (n: number, total: number) => (total > 0 ? <>{n} <span className="text-xs text-muted-foreground">{share(n, total)}</span></> : <span className="text-muted-foreground">—</span>);
  return (
    <div>
      <h3 className="eyebrow">Mail par mail</h3>
      <div className="mt-2 overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-xs text-muted-foreground">
              <th className="py-2 pr-3 font-medium">Mail</th>
              <th className="px-3 py-2 font-medium text-right">Partis</th>
              <th className="px-3 py-2 font-medium text-right">Ouverts</th>
              <th className="px-3 py-2 font-medium text-right">Cliqués</th>
              <th className="px-3 py-2 font-medium text-right">Rendez-vous</th>
              <th className="pl-3 py-2 font-medium text-right">Désinscrits</th>
            </tr>
          </thead>
          <tbody>
            {stats.mails.map((m) => {
              const mail = def.mails[m.step - 1];
              day += mail.delayDays;
              return (
                <tr key={m.step} className="border-t align-top">
                  <td className="py-2 pr-3 min-w-[11rem] sm:min-w-[16rem]">
                    <div><span className="tabular-nums text-muted-foreground">{m.step}.</span> {mail.subject({ prenom: '', country: null, sector: null })}</div>
                    <div className="text-xs text-muted-foreground">jour {day}{m.bounced ? ` · ${plural(m.bounced, 'adresse rejetée', 'adresses rejetées')}` : ''}</div>
                  </td>
                  <td className={num}>{m.sent || <span className="text-muted-foreground">—</span>}</td>
                  <td className={num}>
                    {rate(m.opened, m.sent)}
                    {m.proxyOnly > 0 && <div className="text-xs font-normal text-muted-foreground">+ {m.proxyOnly} par relais</div>}
                  </td>
                  <td className={num}>{rate(m.clicked, m.sent)}</td>
                  <td className={cn(num, m.booked > 0 && 'font-semibold')}>{m.sent > 0 ? m.booked : <span className="text-muted-foreground">—</span>}</td>
                  <td className={cn(num, 'pr-0')}>{m.sent > 0 ? m.optouts : <span className="text-muted-foreground">—</span>}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-xs text-muted-foreground">
        Rendez-vous : réservations faites depuis le bouton de ce mail, les seules comptées ici (un rendez-vous obtenu par un appel de l’équipe se lit dans le suivi des leads).
        Cliqués : clics sur un lien du mail, hors lien de désinscription. Désinscrits : leads partis alors que ce mail était le dernier reçu.
        Les ouvertures sont indicatives (certaines messageries ouvrent les mails toutes seules) ; les clics et les rendez-vous sont fiables.
        « Par relais » : mails ouverts seulement par un relais comme celui d’Apple Mail, qui les charge souvent sans que la personne les lise. Ils ne sont pas ajoutés aux ouverts.
      </p>
    </div>
  );
}

function SequenceCard({ s, state, sends, enrollments }: { s: SequenceState; state: MailState; sends: Send[]; enrollments: Enrollment[] }) {
  const def = SEQUENCES[s.key];
  const [open, setOpen] = useState(false);
  const [showWho, setShowWho] = useState(false);
  const action = useMailAction();
  const st = statusOf(s);
  const totals = useMemo(() => sequenceStats(s.key, def.mails.length, enrollments, sends), [s.key, def.mails.length, enrollments, sends]);
  const stats = [
    { label: 'En cours', value: totals.active, hint: totals.entered > totals.active ? `${totals.entered} entrés en tout` : '' },
    { label: 'Mails partis', value: totals.sent, hint: totals.bounced ? plural(totals.bounced, 'adresse rejetée', 'adresses rejetées') : '' },
    {
      label: 'Ouverts', value: totals.opened,
      hint: totals.sent ? `${share(totals.opened, totals.sent)} des mails partis${totals.proxyOnly ? ` · + ${totals.proxyOnly} par relais (Apple Mail)` : ''}` : '',
    },
    { label: 'Cliqués', value: totals.clicked, hint: totals.sent ? `${share(totals.clicked, totals.sent)} des mails partis · hors lien de désinscription` : '' },
    {
      label: 'Rendez-vous pris', value: totals.booked,
      // Seules les réservations faites depuis le bouton d'un mail sont comptées : c'est ce que la séquence amène
      // elle-même. Les fiches arrivées en rendez-vous ou plus loin autrement (appels de l'équipe surtout) sont dites, à part.
      hint: [
        totals.entered ? `depuis le bouton d’un mail${totals.booked ? ` · ${share(totals.booked, totals.entered)} des leads entrés` : ''}` : '',
        totals.bookedElsewhere ? plural(totals.bookedElsewhere, 'lead avancé par l’équipe, non compté', 'leads avancés par l’équipe, non comptés') : '',
      ].filter(Boolean).join(' · '),
    },
  ];
  const n = s.candidates.length;

  const approve = async () => {
    const ok = await askConfirm({
      title: `Approuver « ${def.name} » ?`,
      description: (
        <>
          Les {def.mails.length} mails partiront seuls, tels que tu viens de les lire, à chaque lead qui entre dans la séquence.{' '}
          {n ? `${plural(n, 'lead entre', 'leads entrent')} dès le prochain passage (chaque heure) : ${s.candidates.slice(0, 6).map(who).join(', ')}${n > 6 ? '…' : ''}.` : 'Aucun lead n’y entre pour l’instant.'}
          {state.blocked ? ` Rien ne partira tant que ceci n’est pas réglé : ${state.blocked}` : ''}
        </>
      ),
      confirmLabel: 'Approuver',
    });
    if (!ok) return;
    action.mutate({ action: 'approve', key: s.key }, { onSuccess: () => toast.success('Séquence approuvée.'), onError: (e) => toast.error((e as Error).message) });
  };
  const pause = async () => {
    if (!(await askConfirm({ title: `Mettre « ${def.name} » en pause ?`, description: 'Plus aucun mail ne part pour cette séquence. Les leads inscrits attendent : ils reprennent là où ils en étaient quand tu la réapprouves.', confirmLabel: 'Mettre en pause' }))) return;
    action.mutate({ action: 'pause', key: s.key }, { onSuccess: () => toast.success('Séquence en pause.'), onError: (e) => toast.error((e as Error).message) });
  };

  return (
    <section className="surface min-w-0">
      <div className="p-4 space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-semibold">{def.name}</h2>
              <StatusBadge tone={st.tone}>{st.label}</StatusBadge>
            </div>
            <p className="text-sm text-muted-foreground mt-1">{def.entry}</p>
            <p className="text-xs text-muted-foreground mt-1">
              {def.mails.length} mails sur {def.mails.reduce((a, m) => a + m.delayDays, 0)} jours
              {s.approved_at && s.status !== 'brouillon' ? ` · approuvée le ${dateFr(s.approved_at)}` : ''}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" size="sm" onClick={() => setOpen(!open)} aria-expanded={open}>
              {open ? <ChevronDown className="h-4 w-4 mr-1" /> : <ChevronRight className="h-4 w-4 mr-1" />}Lire les mails
            </Button>
            {state.can_admin && !s.live && <Button size="sm" onClick={approve} disabled={action.isPending}>{s.status === 'brouillon' ? 'Approuver' : 'Réapprouver'}</Button>}
            {state.can_admin && s.status === 'approuvee' && <Button variant="outline" size="sm" onClick={pause} disabled={action.isPending}>Mettre en pause</Button>}
          </div>
        </div>
        <dl className="grid grid-cols-2 sm:grid-cols-5 gap-3">
          {stats.map((x) => (
            <div key={x.label}>
              <dt className="eyebrow">{x.label}</dt>
              <dd className="text-xl font-semibold tabular-nums">{x.value}</dd>
              {x.hint && <dd className="text-xs text-muted-foreground">{x.hint}</dd>}
            </div>
          ))}
        </dl>
        <MailTable seqKey={s.key} stats={totals} />
        <div className="text-sm">
          {n === 0 ? <span className="text-muted-foreground">Aucun lead n’entrerait aujourd’hui.</span> : (
            <button className="inline-flex items-center gap-1 underline-offset-2 hover:underline" onClick={() => setShowWho(!showWho)} aria-expanded={showWho}>
              {showWho ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
              {s.live ? `${plural(n, 'lead entre', 'leads entrent')} au prochain passage` : `${plural(n, 'lead entrerait', 'leads entreraient')} si tu approuves`}
            </button>
          )}
          {showWho && n > 0 && (
            <ul className="mt-2 space-y-1 text-sm">
              {s.candidates.map((c) => (
                <li key={c.id} className="flex flex-wrap gap-x-3 gap-y-0.5">
                  <span className="font-medium">{who(c)}</span>
                  <span className="text-muted-foreground">{c.country ? COUNTRY_LABEL[c.country] : 'pays inconnu'} · {c.sector ? SECTOR_LABEL[c.sector] : 'secteur inconnu'}</span>
                  <span className="text-muted-foreground">accord : {c.consent}</span>
                  <span className="text-muted-foreground">premier mail le {dateTimeFr(c.first_send_at)}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
      {open && <Preview seqKey={s.key} canTest={state.brevo.configured && !!state.settings.sender_email} />}
    </section>
  );
}

/** Interrupteur général, expéditeur, adresse de réponse (admin). */
function SettingsCard({ state }: { state: MailState }) {
  const action = useMailAction();
  const [form, setForm] = useState({ sender_name: '', sender_email: '', reply_to: '' });
  const s = state.settings;
  useEffect(() => setForm({ sender_name: s.sender_name, sender_email: s.sender_email ?? '', reply_to: s.reply_to ?? '' }), [s.sender_name, s.sender_email, s.reply_to]);
  const dirty = form.sender_name !== s.sender_name || form.sender_email !== (s.sender_email ?? '') || form.reply_to !== (s.reply_to ?? '');
  const save = () => action.mutate({ action: 'settings', ...form }, { onSuccess: () => toast.success('Réglages enregistrés.'), onError: (e) => toast.error((e as Error).message) });
  const toggle = async (enabled: boolean) => {
    if (enabled && !(await askConfirm({ title: 'Activer l’envoi ?', description: 'Les séquences approuvées commencent à envoyer leurs mails au prochain passage (chaque heure). Tu peux couper à tout moment.', confirmLabel: 'Activer' }))) return;
    action.mutate({ action: 'settings', enabled }, { onSuccess: () => toast.success(enabled ? 'Envoi activé.' : 'Envoi coupé.'), onError: (e) => toast.error((e as Error).message) });
  };
  return (
    <section className="surface p-4 space-y-4 min-w-0">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="eyebrow">Envoi</h2>
          <p className="text-sm mt-1">
            {state.brevo.configured ? 'Brevo est branché.' : 'Brevo n’est pas encore branché.'}
            {state.brevo.sender_ok === true && ' L’adresse d’expédition est validée dans Brevo.'}
            {state.brevo.sender_ok === false && <span className="text-warn"> L’adresse d’expédition n’est pas validée dans Brevo : les envois seront refusés.</span>}
          </p>
        </div>
        <label className="flex items-center gap-2 text-sm font-medium">
          <Switch checked={s.enabled} onCheckedChange={toggle} disabled={!state.can_admin || action.isPending} aria-label="Envoi des séquences" />
          {s.enabled ? 'Envoi activé' : 'Envoi coupé'}
        </label>
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        <div><Label htmlFor="seq-name">Nom affiché</Label><Input id="seq-name" value={form.sender_name} disabled={!state.can_admin} onChange={(e) => setForm({ ...form, sender_name: e.target.value })} /></div>
        <div><Label htmlFor="seq-from">Adresse d’expédition</Label><Input id="seq-from" type="email" placeholder="adresse validée dans Brevo" value={form.sender_email} disabled={!state.can_admin} onChange={(e) => setForm({ ...form, sender_email: e.target.value })} /></div>
        <div><Label htmlFor="seq-reply">Les réponses arrivent à</Label><Input id="seq-reply" type="email" placeholder="ta boîte" value={form.reply_to} disabled={!state.can_admin} onChange={(e) => setForm({ ...form, reply_to: e.target.value })} /></div>
      </div>
      {!state.brevo.configured && (
        <div className="text-sm">
          <h3 className="eyebrow">Marche à suivre</h3>
          <ol className="mt-2 list-decimal pl-5 space-y-1 text-muted-foreground">
            <li>Créer un compte Brevo au nom de Daftime Advisory (l’offre gratuite suffit pour démarrer).</li>
            <li>Dans Brevo, authentifier le domaine d’envoi et valider l’adresse d’expédition.</li>
            <li>Créer une clé API dans Brevo et la poser dans les secrets des fonctions Supabase, sous le nom BREVO_API_KEY.</li>
            <li>Revenir ici : renseigner l’adresse d’expédition, lire et approuver les séquences, puis activer l’envoi.</li>
          </ol>
        </div>
      )}
      {state.can_admin
        ? <Button size="sm" onClick={save} disabled={!dirty || action.isPending}>Enregistrer</Button>
        : <p className="text-xs text-muted-foreground">Seul un administrateur modifie ces réglages et approuve une séquence.</p>}
    </section>
  );
}

function EnrollmentRow({ e, lastSend, bookedSend }: { e: Enrollment; lastSend: Send | undefined; bookedSend: Send | undefined }) {
  const action = useMailAction();
  const total = SEQUENCES[e.sequence_key]?.mails.length ?? 0;
  const active = e.status === 'active';
  const stop = async () => {
    if (!(await askConfirm({ title: `Arrêter la séquence de ${who(e.lead)} ?`, description: 'Ce lead ne recevra plus les mails de cette séquence. Il ne peut pas y rentrer une seconde fois.', confirmLabel: 'Arrêter', danger: true }))) return;
    action.mutate({ action: 'stop', enrollment_id: e.id }, { onSuccess: () => toast.success('Séquence arrêtée pour ce lead.'), onError: (err) => toast.error((err as Error).message) });
  };
  const segment = (country: Country | null, sector: Sector | null) =>
    action.mutate({ action: 'segment', enrollment_id: e.id, country, sector }, { onError: (err) => toast.error((err as Error).message) });
  return (
    <tr className="border-t align-top">
      <td className="px-4 py-2.5">
        <div className="font-medium">{who(e.lead)}</div>
        <div className="text-xs text-muted-foreground">{e.lead.email}</div>
      </td>
      <td className="px-4 py-2.5">{SEQUENCES[e.sequence_key]?.name ?? e.sequence_key}<div className="text-xs text-muted-foreground">Accord : {e.consent_source}</div></td>
      <td className="px-4 py-2.5">
        {active ? (
          <div className="flex flex-wrap gap-1.5">
            <CountrySelect value={e.country} onChange={(v) => segment(v, e.sector)} label={`Pays de ${who(e.lead)}`} />
            <SectorSelect value={e.sector} onChange={(v) => segment(e.country, v)} label={`Secteur de ${who(e.lead)}`} />
          </div>
        ) : <span className="text-muted-foreground">{e.country ? COUNTRY_LABEL[e.country] : 'Pays inconnu'} · {e.sector ? SECTOR_LABEL[e.sector] : 'secteur inconnu'}</span>}
      </td>
      <td className="px-4 py-2.5 tabular-nums">
        {e.step} / {total}
        {lastSend && <div className="text-xs text-muted-foreground">{lastSend.clicked_at ? 'dernier mail cliqué' : lastSend.opened_at ? 'dernier mail ouvert' : lastSend.proxy_opened_at ? 'dernier mail ouvert par relais' : lastSend.status === 'echec' ? 'dernier envoi en échec' : 'dernier mail parti'}</div>}
      </td>
      <td className="px-4 py-2.5">
        {active ? <>Prochain mail le {dateTimeFr(e.next_send_at)}</>
          : e.status === 'terminee' ? <StatusBadge tone="neutral">Terminée</StatusBadge>
          : <StatusBadge tone={e.stop_reason === 'rdv_pris' || e.stop_reason === 'suite' || e.stop_reason === 'client' ? 'good' : 'neutral'}>{STOP_LABEL[e.stop_reason ?? ''] ?? 'Arrêtée'}</StatusBadge>}
        {bookedSend && <div className="text-xs text-muted-foreground mt-1">Rendez-vous pris depuis le mail {bookedSend.step}, le {dateTimeFr(bookedSend.booked_at ?? null)}</div>}
      </td>
      <td className="px-4 py-2.5 text-right">{active && <Button variant="ghost" size="sm" onClick={stop} disabled={action.isPending}>Arrêter</Button>}</td>
    </tr>
  );
}

export function SequencesPanel() {
  const q = useMailState();
  const header = (
    <div>
      <span className="eyebrow">Commercial</span>
      <h1 className="mt-1 text-2xl font-semibold tracking-tight">Séquences de mails</h1>
      <p className="text-sm text-muted-foreground">
        Des mails écrits une fois, envoyés seuls aux leads qui ont donné leur accord, pour les amener au rendez-vous. Chaque mail s’adapte au pays et au secteur du lead.
      </p>
    </div>
  );
  if (q.isLoading) return <>{header}<p className="text-sm text-muted-foreground">Chargement…</p></>;
  if (q.error || !q.data) return <>{header}<p className="text-sm text-destructive">Lecture des séquences impossible : {(q.error as Error | null)?.message ?? 'réponse vide'}</p></>;
  const state = q.data;
  const lastSendOf = (id: string) => state.sends.filter((s) => s.enrollment_id === id).sort((a, b) => b.step - a.step)[0];
  const bookedSendOf = (id: string) => state.sends.find((s) => s.enrollment_id === id && s.booked_at);
  const rows = [...state.enrollments].sort((a, b) => Number(b.status === 'active') - Number(a.status === 'active') || b.enrolled_at.localeCompare(a.enrolled_at));
  const anyLive = state.sequences.some((s) => s.live);

  return (
    <>
      {header}
      <div className={cn('rounded-lg border p-4 text-sm', TONE_BANNER[state.blocked ? 'warn' : anyLive ? 'good' : 'info'])} role="status">
        {state.blocked
          ? <><span className="font-medium">Aucun mail ne part pour l’instant.</span> {state.blocked}</>
          : anyLive
            ? <><span className="font-medium">L’envoi est actif.</span> Les séquences approuvées envoient leurs mails chaque heure, en semaine, à {SEND_HOUR} h heure du lead.</>
            : <><span className="font-medium">Tout est branché, aucune séquence n’est approuvée.</span> Lis les mails, puis approuve celles que tu veux lancer.</>}
        <span className="text-muted-foreground">
          {state.last_run ? ` Dernier passage le ${dateTimeFr(state.last_run.ran_at)}.` : ' Aucun passage pour l’instant.'}
          {state.optouts ? ` ${plural(state.optouts, 'adresse désinscrite', 'adresses désinscrites')}.` : ''}
        </span>
      </div>

      <SettingsCard state={state} />

      {state.sequences.map((s) => <SequenceCard key={s.key} s={s} state={state} sends={state.sends} enrollments={state.enrollments} />)}

      <section className="surface min-w-0">
        <div className="p-4"><h2 className="eyebrow">Leads inscrits</h2></div>
        {rows.length === 0 ? <p className="px-4 pb-4 text-sm text-muted-foreground">Personne n’est encore entré dans une séquence.</p> : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs text-muted-foreground">
                  <th className="px-4 py-2 font-medium">Lead</th><th className="px-4 py-2 font-medium">Séquence</th><th className="px-4 py-2 font-medium">Pays et secteur</th>
                  <th className="px-4 py-2 font-medium">Mails partis</th><th className="px-4 py-2 font-medium">État</th><th className="px-4 py-2" />
                </tr>
              </thead>
              <tbody>{rows.map((e) => <EnrollmentRow key={e.id} e={e} lastSend={lastSendOf(e.id)} bookedSend={bookedSendOf(e.id)} />)}</tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}
