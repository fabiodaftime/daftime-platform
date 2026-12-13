// Landing E-COMMERCE (Meta Ads → 100 % mobile). Conçue MOBILE-FIRST (375px d'abord).
// Offre : premier dashboard financier OFFERT (formulaire lead), pas de call de vente.
// Sans témoignage → la DÉMONSTRATION du produit est la preuve. Ton direct, tutoiement.
// Charte Daftime (octobre 2026) : en-tête, hero, manifeste et pied en bleu nuit ; lecture sur coton et beige ;
// blocs séparés par des filets (plus de cartes arrondies ombrées) ; titres en display, libellés en mono capitales.
import { useState, useEffect, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowRight, Check, ShieldCheck, Lock, Video, Target, Compass, type LucideIcon } from 'lucide-react';
import { DaftimeLogo } from '@/components/brand/Logo';
import { BoutonCharte, Etiquette } from '@/components/brand/charte';
import { BookingModal } from '@/components/booking/BookingModal';
import { trackLead, trackViewContent, trackFaqOpen } from '@/lib/tracking';
import { initCalTracking } from '@/lib/cal';
import { resolveBooking } from '@/lib/config';

const CTA = 'Recevoir mon audit gratuit';

const STEPS = [
  { n: 1, t: 'Tu réserves ton call', d: '20 min pour faire le point sur ton shop. On voit ensemble ce qui coince.' },
  { n: 2, t: 'On récupère tes accès', d: 'Shopify, Stripe, Meta Ads, relevés bancaires. On te guide, ça prend 5 min.' },
  { n: 3, t: 'On le décortique ensemble', d: 'Ton audit financier livré sous 2 jours, puis 1h de revue avec ton analyste : où tu gagnes, où tu perds, sur quoi agir.' },
];

const FAQ = [
  { q: 'C’est vraiment gratuit, c’est quoi le piège ?', a: 'Aucun piège. L’audit financier est offert pour te montrer concrètement où part ton argent — sans engagement. Ensuite, si tu veux qu’on pilote avec toi en continu (ton directeur financier externalisé), c’est à partir de 700 $/mois, résiliable quand tu veux.' },
  { q: 'Je sais sortir le même dashboard avec l’IA. Pourquoi payer ?', a: [
    'Et tu as raison — la visualisation, c’est la couche facile.',
    'Le vrai enjeu est en dessous : réconcilier tes différentes sources, mapper ta structure comme il faut et sortir une data consolidée correcte et propre. Une réconciliation approximative ou un mauvais mapping, et l’IA te sort une visualisation impeccable… basée sur du faux.',
    'Ce que tu paies, c’est un expert qui structure ta data pour qu’elle soit cohérente, puis l’analyse, la comprend et te l’explique — en te recommandant ce qui compte vraiment de suivre.',
    'Il situe ta marge, ton ROAS et ton AOV face à ton secteur, et te propose les bons leviers : si c’est l’emailing, TikTok Shop ou Google Ads, il t’oriente vers le spécialiste adéquat.',
    'Bref : de l’expertise, du temps, de l’interprétation, du conseil et de l’aide au pilotage. Le travail d’un directeur financier — pour le prix de moins d’une journée du sien, par mois.',
  ] },
  { q: 'Ça me prend combien de temps chaque mois ?', a: '1 à 2h par mois en call avec un expert, plus quelques points ponctuels si tu as besoin de clarifier ou d’un coup de main. Le reste — récupération des données, génération du dashboard — c’est géré de notre côté.' },
  { q: 'Mes chiffres sont un bordel total, c’est grave ?', a: 'Non. C’est le cas de 90 % des shops qu’on reprend.' },
  { q: 'Je dois changer d’outils ?', a: 'Non. On s’adapte à ce que tu utilises déjà.' },
  { q: 'Et si je veux arrêter ?', a: 'Sans engagement. Tu résilies quand tu veux, tu gardes tes dashboards.' },
  { q: 'Mes données sont en sécurité ?', a: 'Oui. Espace sécurisé, accès restreint, conformité RGPD. Tes fichiers ne servent qu’à produire tes rapports.' },
  { q: 'Vous êtes qui exactement ?', a: 'La branche conseil de Daftime Accounting, un cabinet comptable spécialisé e-commerce. La personne qui regarde tes chiffres, c’est Fabio (section plus haut).' },
];

const H2 = 'titre text-[32px] sm:text-[44px]';
const BTN = 'min-h-14 w-full sm:min-h-12';

export default function LandingEcommerce({ advisor }: { advisor?: string } = {}) {
  const navigate = useNavigate();
  const [booking, setBooking] = useState(false);
  const [showSticky, setShowSticky] = useState(false);

  // L'"audit gratuit" démarre par un call de cadrage → on ouvre le calendrier cal.com (modale rapide).
  // Clic = intention (Meta "Lead") ; RDV confirmé = conversion (Meta "Schedule", via initCalTracking).
  // Si l'iframe ne charge pas (rare, in-app), la modale affiche un lien "ouvrir dans le navigateur" en filet.
  const openLead = (source: string) => { trackLead(advisor ? `${source}_${advisor}` : source); setBooking(true); };

  useEffect(() => { initCalTracking(resolveBooking(advisor).url); }, [advisor]);

  // Sticky CTA après le 1er scroll + ViewContent au scroll 50 % (une fois).
  useEffect(() => {
    const onScroll = () => {
      const y = window.scrollY;
      const h = document.documentElement.scrollHeight - window.innerHeight;
      setShowSticky(y > window.innerHeight * 0.6);
      if (h > 0 && y / h >= 0.5) trackViewContent({ page: 'ecommerce' });
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  return (
    <div className="min-h-screen bg-background text-foreground antialiased">
      {/* ── HEADER sticky compact (56px) ── */}
      <header className="sur-nuit sticky top-0 z-40 h-14 border-b !bg-nuit/90 backdrop-blur">
        <div className="max-w-6xl mx-auto px-4 h-full flex items-center justify-between">
          <DaftimeLogo title="Daftime Advisory" className="h-[18px] w-auto text-coton" />
          <button onClick={() => navigate('/auth')} className="text-[13px] font-normal text-coton/70 hover:text-coton transition-colors">
            Accéder à mon espace
          </button>
        </div>
      </header>

      {/* ── HERO — tient dans le premier écran (dvh) ── */}
      <section className="sur-nuit trame border-b px-4 pt-6 pb-8 flex flex-col justify-center min-h-[calc(100dvh-3.5rem)]">
        <div className="max-w-lg mx-auto w-full">
          <Etiquette>Pour les marques e-commerce</Etiquette>
          <h1 className="titre mt-5 text-[38px] sm:text-[52px]">
            Ton shop fait du CA.<br />
            Mais est-ce qu’il gagne <span className="whitespace-nowrap text-ciel">vraiment</span> de l’argent&nbsp;?
          </h1>
          <p className="mt-4 text-base text-muted-foreground">
            Ton directeur financier externalisé, spécialisé e-commerce. On réconcilie Shopify, Stripe, Meta Ads, ta banque et ta compta, et on te dit où tu gagnes, où tu perds, sur quoi agir.
          </p>

          <BoutonCharte onClick={() => openLead('hero')} className={`mt-6 ${BTN}`}>
            {CTA}
          </BoutonCharte>
          <p className="mt-2.5 text-xs text-center text-muted-foreground">
            <span className="text-foreground font-medium">20 min de call</span>, puis ton audit financier livré sous 2 jours. <span className="text-foreground font-medium">Offert</span> — zéro pitch, tu décides après.
          </p>
          <p className="mt-1 text-xs text-muted-foreground text-center">
            Pensé pour les shops qui font 1 000 $/jour et plus. En dessous, un tableur suffit.
          </p>

          {/* Teaser 3 KPI — voir le produit avant de scroller */}
          <div className="mt-6 grid grid-cols-3 border-l border-t">
            <TeaserKpi label="ROAS" value="1,98" sub="point mort : 2,8" tone="bad" />
            <TeaserKpi label="Marge" value="−2 %" sub="vs +4 % M-1" tone="bad" />
            <TeaserKpi label="AOV" value="72,79 €" sub="−4 % vs M-1" tone="warn" />
          </div>
        </div>
      </section>

      {/* ── Barre de confiance ── */}
      <div className="sur-marine border-b">
        <p className="legende max-w-lg mx-auto px-4 py-3.5 text-center text-muted-foreground">
          <b className="font-normal text-ciel">+40 shops</b> accompagnés · <b className="font-normal text-ciel">50 M€</b> de CA e-commerce suivi
        </p>
      </div>

      {/* ── DASHBOARD DÉMO — la pièce maîtresse ── */}
      <section className="sur-beige border-b">
        <div className="max-w-5xl mx-auto px-4 py-12">
          <div className="text-center max-w-xl mx-auto">
            <h2 className={H2}>Voilà ce qu’on te livre.</h2>
            <p className="mt-3 text-muted-foreground text-sm">Le rendu de ton audit : tes vrais chiffres, lus et commentés par ton analyste. Pas un graphique de plus à interpréter seul.</p>
          </div>

          <div className="mt-8"><DashboardDemo /></div>
          <p className="legende mt-3 text-center text-muted-foreground">Exemple sur données anonymisées.</p>

          {/* Le raisonnement annoté — c'est ça qui vend */}
          <div className="mt-8 max-w-2xl mx-auto border bg-card p-5 sm:p-6">
            <div className="legende text-primary">La lecture du mois</div>
            <ul className="mt-3 space-y-2.5 text-[15px] leading-snug [&_b]:font-medium">
              <Reason><b>+12 % de CA</b>, et pourtant tu perds <b>2 700 €</b>. Le CA raconte une histoire, la marge dit la vérité.</Reason>
              <Reason>Ton ROAS tourne à <b>1,98</b>. Ton point mort, lui, est à <b>2,8</b> (= 1 ÷ ta marge après produit, livraison et frais de paiement).</Reason>
              <Reason>Sous ce seuil, <b>chaque euro de pub creuse le trou</b>. Tu ne scales pas ta marque, tu scales une fuite.</Reason>
            </ul>
            <p className="mt-4 text-sm text-muted-foreground">
              Personne n’achète un graphique. Ce que tu achètes, c’est quelqu’un qui interprète tes chiffres pour toi et t’aide à piloter.
            </p>
          </div>

          {/* AVANT / APRÈS sur 3 mois */}
          <div className="mt-10 max-w-2xl mx-auto">
            <h3 className="titre text-center text-[26px]">Le même shop, 3 mois plus tard.</h3>
            <div className="mt-5 grid grid-cols-2 border-l border-t">
              <BeforeAfter title="Juin" tone="bad" rows={[['Marge', '−2 %'], ['ROAS', '1,98'], ['Cash', '28 670 €']]} />
              <BeforeAfter title="Septembre" tone="good" rows={[['Marge', '+7 %'], ['ROAS', '3,1'], ['Cash', '61 200 €']]} />
            </div>
            <div className="border border-t-0 bg-card p-5">
              <div className="legende text-muted-foreground mb-3">Les 3 décisions prises</div>
              <ul className="space-y-2.5 text-sm">
                <Decision n={1}>Réalloué le budget vers les angles au-dessus du point mort, coupé ce qui perdait <span className="text-muted-foreground">(ROAS blended 1,98 → 3,1)</span></Decision>
                <Decision n={2}>Renégocié le COGS fournisseur <span className="text-muted-foreground">(+4 pts de marge par commande)</span></Decision>
                <Decision n={3}>Monté l’AOV avec un bundle <span className="text-muted-foreground">(+11 € → le point mort pub redescend)</span></Decision>
              </ul>
            </div>
          </div>
        </div>
      </section>

      {/* ── L'ACCOMPAGNEMENT (l'humain + le quotidien) ── */}
      <section className="px-4 py-14">
        <div className="max-w-2xl mx-auto">
          <div className="text-center max-w-xl mx-auto">
            <h2 className={H2}>Bien plus qu’un dashboard.</h2>
            <p className="mt-3 text-muted-foreground text-sm">Un vrai point chaque mois, et de quoi garder la main au quotidien — sans te noyer dans les chiffres.</p>
          </div>
          <div className="mt-8 border-y divide-y divide-border">
            <RitualRow icon={Video} t="Un gros point chaque mois — 1h en visio" d="On décortique ton dashboard ensemble, ligne par ligne. Les 3 points d’attention du mois, et un plan pour le mois d’après. Tu poses toutes tes questions." />
            <RitualRow icon={Target} t="Les KPI à suivre au quotidien, de ton côté" d="On te dit quels 3-4 chiffres regarder chaque jour (2 min), adaptés à TON shop. Tu gardes la main, sans checker 40 métriques." />
            <RitualRow icon={Compass} t="Un humain qui t’aide à piloter" d="Moi ou un analyste spécialisé e-commerce, qui interprète tes chiffres pour toi et t’aide à décider. Jamais un algo, jamais un template." />
          </div>
          <p className="mt-6 text-center text-sm text-muted-foreground">Le dashboard, c’est l’outil. La vraie valeur, c’est l’interprétation et les décisions qu’on prend ensemble.</p>
        </div>
      </section>

      {/* ── ORIGIN STORY (manifeste) — une phrase forte, posée sur la nuit et sa trame ── */}
      <section className="sur-nuit trame border-y px-4 py-16">
        <div className="max-w-xl mx-auto text-center">
          <p className="titre text-[26px] sm:text-[32px] !leading-[1.25] [&_b]:font-normal [&_b]:text-ciel">
            On est la branche conseil de <b>Daftime Accounting</b>, le cabinet comptable qui suit <b>+40 e-commerçants</b>. Rien que dans l’e-commerce, on voit passer <b>50 M€ de CA</b> par an.
            Et on s’est rendu compte d’un truc&nbsp;: presque aucun d’eux ne connaît sa vraie marge.
            <span className="block mt-4 text-ciel">Alors on a construit ce dashboard.</span>
          </p>
        </div>
      </section>

      {/* ── SECTION HUMAINE ── */}
      <section className="sur-beige border-b">
        <div className="max-w-xl mx-auto px-4 py-12 flex flex-col items-center text-center">
          <Avatar />
          <div className="titre mt-5 text-[26px]">Fabio Vieira</div>
          <div className="legende mt-1.5 text-muted-foreground">Founder · Daftime Advisory</div>
          <p className="mt-4 text-muted-foreground text-[15px] leading-relaxed max-w-md">
            Spécialisé e-commerce, issu de l’expertise comptable. Entre Dubaï, Lisbonne et Lyon.
          </p>
          <p className="titre mt-5 text-[22px] !leading-[1.25] max-w-md">« Un founder doit passer son temps sur son produit et son acquisition. Pas dans un tableur. »</p>
        </div>
      </section>

      {/* ── 3 ÉTAPES (côté effort client) ── */}
      <section className="px-4 py-14">
        <div className="max-w-2xl mx-auto">
          <h2 className={`${H2} text-center`}>Comment ça se passe</h2>
          <ol className="mt-8 ml-3.5 border-l border-marine/40 space-y-7">
            {STEPS.map((s) => (
              <li key={s.n} className="relative pl-7">
                <span className="legende absolute -left-[14px] -top-0.5 w-7 h-7 bg-primary text-primary-foreground flex items-center justify-center text-[12px]">{s.n}</span>
                <h3 className="font-medium">{s.t}</h3>
                <p className="text-muted-foreground text-sm mt-1">{s.d}</p>
              </li>
            ))}
          </ol>
          <p className="legende mt-7 text-center text-primary">Ton audit livré sous 2 jours.</p>
        </div>
      </section>

      {/* ── PRICING — le seul bloc encadré en bleu nuit : le point de bascule ── */}
      <section className="sur-beige border-y">
        <div className="max-w-md mx-auto px-4 py-14 text-center">
          <h2 className={H2}>Un pilotage S-Tier, sans payer un CFO 100k$</h2>
          <div className="sur-nuit trame mt-7 border p-5 text-left space-y-4">
            <div className="flex items-center justify-between text-sm text-muted-foreground">
              <span>CFO externe</span>
              <span className="tabular-nums line-through">1 000 $ / jour</span>
            </div>
            <div className="flex items-end justify-between gap-3 border-t pt-4">
              <span className="legende text-ciel pb-1.5">Daftime</span>
              <span className="text-right"><span className="text-sm text-muted-foreground">à partir de </span><span className="chiffre text-[40px]">700 $</span> <span className="text-sm text-muted-foreground">/ mois</span></span>
            </div>
          </div>
          <p className="mt-5 text-sm text-muted-foreground">
            <b className="font-medium text-foreground">Ton audit financier est offert.</b> Tu repars avec, quoi qu'il arrive — tu continues à partir de 700 $/mois seulement si ça t'apporte de la valeur.
          </p>
          <ul className="mt-5 inline-flex flex-col gap-2 text-left text-sm">
            {['Dashboard sur-mesure chaque mois', '1h de revue en visio avec ton analyste', 'Les 3 points d’attention + ton plan', 'Toutes tes sources réconciliées', 'Sans engagement'].map((x) => (
              <li key={x} className="flex items-center gap-2"><Check className="w-4 h-4 text-good shrink-0" /> {x}</li>
            ))}
          </ul>
          <BoutonCharte onClick={() => openLead('pricing')} className={`mt-7 ${BTN}`}>{CTA}</BoutonCharte>
          <p className="mt-3 text-xs text-muted-foreground flex items-center justify-center gap-1.5"><Lock className="w-3.5 h-3.5" /> Données sécurisées · RGPD · sans engagement</p>
        </div>
      </section>

      {/* ── FAQ — des filets, pas des cartes ── */}
      <section className="px-4 py-14">
        <div className="max-w-2xl mx-auto">
          <h2 className={`${H2} text-center mb-8`}>Les vraies questions</h2>
          <div className="border-t">
            {FAQ.map((f) => (
              <details key={f.q} onToggle={(e) => { if (e.currentTarget.open) trackFaqOpen(f.q, 'ecommerce'); }} className="group border-b">
                <summary className="flex items-start justify-between gap-3 cursor-pointer touch-manipulation py-5 font-medium leading-snug list-none [&::-webkit-details-marker]:hidden">
                  {f.q}
                  <ArrowRight className="w-4 h-4 mt-1 text-muted-foreground shrink-0 transition-transform group-open:rotate-90" />
                </summary>
                {Array.isArray(f.a)
                  ? <div className="pb-5 pr-7 space-y-2.5">{f.a.map((p, i) => <p key={i} className="text-muted-foreground text-sm">{p}</p>)}</div>
                  : <p className="text-muted-foreground text-sm pb-5 pr-7">{f.a}</p>}
              </details>
            ))}
          </div>
          {/* CTA au pic d'intention : juste après la levée d'objections. */}
          <BoutonCharte onClick={() => openLead('faq')} className={`mt-8 ${BTN}`}>{CTA}</BoutonCharte>
        </div>
      </section>

      {/* ── CTA FINAL — l'aplat bleu ciel, la respiration de la page ── */}
      <section className="sur-ciel trame">
        <div className="max-w-md mx-auto px-4 py-14 flex flex-col items-center text-center gap-4">
          <ShieldCheck className="w-8 h-8" />
          <h2 className="titre text-[32px]">Sache exactement où va ton argent.</h2>
          <p className="text-foreground/80 text-sm">On te livre ton audit financier réel : où va vraiment ton argent. Sans engagement, même si tu ne prends rien ensuite.</p>
          <BoutonCharte onClick={() => openLead('cta_final')} className={BTN}>{CTA}</BoutonCharte>
        </div>
      </section>

      {/* ── FOOTER ── */}
      <footer className="sur-nuit text-muted-foreground pb-20 sm:pb-8">
        <div className="max-w-6xl mx-auto px-4 py-8 flex flex-col items-center gap-4 text-center">
          <DaftimeLogo className="h-[22px] w-auto text-coton" />
          <nav className="flex flex-wrap items-center justify-center gap-x-5 gap-y-2 text-xs">
            <button onClick={() => navigate('/mentions-legales')} className="hover:text-foreground transition-colors">Mentions légales</button>
            <button onClick={() => navigate('/confidentialite')} className="hover:text-foreground transition-colors">Politique de confidentialité</button>
            <a href="mailto:fabio@daftime.ae" className="hover:text-foreground transition-colors">Contact</a>
          </nav>
          <p className="text-xs">© 2026 Daftime Advisory - FZCO · Dubai. Tous droits réservés.</p>
        </div>
      </footer>

      {/* ── STICKY CTA MOBILE ── */}
      <div className={`sur-nuit sm:hidden fixed inset-x-0 bottom-0 z-40 p-3 border-t transition-transform duration-300 ${showSticky ? 'translate-y-0' : 'translate-y-full'}`}>
        <BoutonCharte onClick={() => openLead('sticky')} className="w-full">{CTA}</BoutonCharte>
      </div>

      <BookingModal open={booking} onClose={() => setBooking(false)} advisor={advisor} />
    </div>
  );
}

// ───────────────────────── Dashboard démo (mobile-first) ─────────────────────────
// L'aperçu reste une interface claire (coton), cernée d'un filet marine : c'est ce que voit le client.
function DashboardDemo() {
  const kpis = [
    { l: 'CA du mois', v: '136 840 €', verdict: '+12 % vs M-1', tone: 'good' as const },
    { l: 'Marge nette · CM3', v: '−2 %', verdict: 'vs +4 % M-1', tone: 'bad' as const },
    { l: 'ROAS', v: '1,98', verdict: 'point mort : 2,8', tone: 'bad' as const },
    { l: 'AOV', v: '72,79 €', verdict: '−4 % vs M-1', tone: 'warn' as const },
    { l: 'Part de réachat', v: '22 %', verdict: 'ta croissance durable', tone: 'good' as const },
    { l: 'Cash', v: '28 670 €', verdict: '−9 330 € ce mois · point bas à venir', tone: 'warn' as const },
  ];
  // Couleurs de la charte : marine, ciel, sable, crème.
  const costs = [
    { label: 'Achats produit (COGS)', val: '40 %', color: 'hsl(var(--marine))' },
    { label: 'Publicité', val: '38 %', color: 'hsl(var(--ciel))' },
    { label: 'Livraison', val: '15 %', color: 'hsl(var(--sable))' },
    { label: 'Frais de paiement', val: '9 %', color: 'hsl(var(--creme))' },
  ];
  return (
    <div className="sur-coton border border-marine bg-card overflow-hidden">
      {/* En-tête */}
      <div className="sur-nuit px-4 py-3 flex items-center justify-between">
        <div>
          <div className="legende text-[10px] text-ciel">E-commerce · Juin 2026</div>
          <div className="font-medium text-sm mt-0.5">Ta marque</div>
        </div>
        <span className="legende text-[10px] bg-ciel text-nuit px-2 py-1 flex items-center gap-1.5">
          <span className="w-1.5 h-1.5 rounded-full bg-nuit" /> À jour
        </span>
      </div>

      <div className="p-3 sm:p-4 space-y-3">
        {/* KPIs : 1 colonne sur mobile, jamais écrasés */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 border-l border-t">
          {kpis.map((k) => (
            <div key={k.l} className="border-r border-b p-3 flex items-center justify-between sm:block">
              <div>
                <div className="legende text-muted-foreground">{k.l}</div>
                <div className="chiffre text-[26px] mt-1 tabular-nums">{k.v}</div>
              </div>
              <div className={`text-[11px] font-medium flex items-center gap-1.5 sm:mt-2 ${toneCls(k.tone)}`}>
                <span className={`w-1.5 h-1.5 rounded-full ${dotCls(k.tone)}`} /> {k.verdict}
              </div>
            </div>
          ))}
        </div>

        {/* Cascade de marge CM1 → CM2 → CM3 — le cœur de la lecture */}
        <div className="border p-3">
          <div className="legende text-muted-foreground mb-2.5">Ta marge en cascade · sur 100 € de CA</div>
          <div className="space-y-2">
            <CascadeRow label="CM1 · après achat produit" val="60 €" pct={60} tone="good" />
            <CascadeRow label="CM2 · après livraison + paiement" val="36 €" pct={36} tone="warn" note="→ point mort pub = 1 ÷ 36 % = 2,8" />
            <CascadeRow label="CM3 · après pub" val="−2 €" pct={4} tone="bad" note="le vrai chiffre : tu perds sur chaque 100 € vendus" />
          </div>
        </div>

        {/* CA réel vs prévu — ne déborde pas */}
        <div className="border p-3">
          <div className="flex items-baseline justify-between mb-1">
            <span className="legende text-muted-foreground">CA · réel vs prévu</span>
            <span className="text-[11px] font-medium text-warn">−6 % vs prév.</span>
          </div>
          <svg viewBox="0 0 320 80" className="w-full h-16" preserveAspectRatio="none">
            <defs>
              <linearGradient id="dArea" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="hsl(var(--marine))" stopOpacity="0.22" />
                <stop offset="100%" stopColor="hsl(var(--marine))" stopOpacity="0" />
              </linearGradient>
            </defs>
            <polygon points="6,64 70,56 132,50 194,44 256,36 314,26 314,80 6,80" fill="url(#dArea)" />
            <polyline points="6,58 70,50 132,42 194,36 256,26 314,16" fill="none" stroke="hsl(var(--sable))" strokeWidth="1.8" strokeDasharray="4 3" />
            <polyline points="6,64 70,56 132,50 194,44 256,36 314,26" fill="none" stroke="hsl(var(--marine))" strokeWidth="2.5" />
          </svg>
          <div className="flex items-center gap-3 mt-1.5 text-[10px] text-muted-foreground font-medium">
            <span className="flex items-center gap-1"><span className="inline-block w-3.5 h-[2px]" style={{ background: 'hsl(var(--marine))' }} /> Réel</span>
            <span className="flex items-center gap-1"><span className="inline-block w-3.5 border-t-2 border-dashed" style={{ borderColor: 'hsl(var(--sable))' }} /> Prévu</span>
          </div>
        </div>

        {/* Coûts en % du CA : liste chiffrée (mobile) + donut (desktop) */}
        <div className="border p-3">
          <div className="legende text-muted-foreground mb-2.5">Où part chaque 100 € de CA</div>
          <div className="flex items-center gap-4">
            {/* Donut : desktop seulement (illisible en petit) */}
            <div className="relative w-16 h-16 shrink-0 hidden sm:block" style={{ background: 'conic-gradient(hsl(var(--marine)) 0 39%, hsl(var(--ciel)) 39% 76%, hsl(var(--sable)) 76% 91%, hsl(var(--creme)) 91% 100%)', borderRadius: '9999px' }}>
              <div className="absolute inset-[6px] rounded-full bg-card" />
            </div>
            <div className="flex-1 space-y-1.5">
              {costs.map((c) => (
                <div key={c.label} className="flex items-center gap-2 text-[13px]">
                  <span className="w-2.5 h-2.5 shrink-0" style={{ background: c.color }} />
                  <span className="text-muted-foreground">{c.label}</span>
                  <span className="ml-auto font-medium tabular-nums">{c.val}</span>
                </div>
              ))}
            </div>
          </div>
          <div className="mt-2.5 pt-2.5 border-t text-[12px] font-medium text-bad">
            102 € dépensés pour 100 € vendus → tu perds 2 € à chaque vente.
          </div>
        </div>
      </div>
    </div>
  );
}

// Tons d'état de la charte (jetons good / warn / bad : ils suivent la surface, claire ou nuit).
function toneCls(t: 'good' | 'bad' | 'warn') {
  return t === 'good' ? 'text-good' : t === 'bad' ? 'text-bad' : 'text-warn';
}
function dotCls(t: 'good' | 'bad' | 'warn') {
  return t === 'good' ? 'bg-good' : t === 'bad' ? 'bg-bad' : 'bg-warn';
}

function TeaserKpi({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone: 'bad' | 'warn' | 'good' }) {
  return (
    <div className="border-r border-b bg-card px-2 py-3 text-center">
      <div className="legende text-[10px] text-muted-foreground truncate">{label}</div>
      <div className={`chiffre text-[24px] mt-1.5 tabular-nums ${toneCls(tone)}`}>{value}</div>
      {sub && <div className="text-[9px] text-muted-foreground mt-1.5 leading-tight">{sub}</div>}
    </div>
  );
}

function RitualRow({ icon: Icon, t, d }: { icon: LucideIcon; t: string; d: string }) {
  return (
    <div className="flex gap-4 py-5 items-start">
      <Icon className="w-6 h-6 shrink-0 mt-0.5 text-primary" />
      <div>
        <h3 className="font-medium">{t}</h3>
        <p className="text-muted-foreground text-sm mt-1">{d}</p>
      </div>
    </div>
  );
}

function CascadeRow({ label, val, pct, tone, note }: { label: string; val: string; pct: number; tone: 'good' | 'warn' | 'bad'; note?: string }) {
  return (
    <div>
      <div className="flex items-baseline justify-between text-[12px]">
        <span className="text-muted-foreground">{label}</span>
        <span className={`font-medium tabular-nums ${toneCls(tone)}`}>{val}</span>
      </div>
      <div className="h-1.5 bg-muted mt-1 overflow-hidden">
        <div className={`h-full ${dotCls(tone)}`} style={{ width: `${Math.max(pct, 4)}%` }} />
      </div>
      {note && <div className="text-[10px] text-muted-foreground mt-0.5">{note}</div>}
    </div>
  );
}

function Reason({ children }: { children: ReactNode }) {
  return (
    <li className="flex gap-2">
      <ArrowRight className="w-4 h-4 text-primary shrink-0 mt-1" />
      <span>{children}</span>
    </li>
  );
}

function Decision({ n, children }: { n: number; children: ReactNode }) {
  return (
    <li className="flex gap-3">
      <span className="legende w-5 h-5 shrink-0 border border-good/50 text-good flex items-center justify-center">{n}</span>
      <span>{children}</span>
    </li>
  );
}

function BeforeAfter({ title, tone, rows }: { title: string; tone: 'bad' | 'good'; rows: [string, string][] }) {
  return (
    <div className={`border-r border-b p-4 ${tone === 'good' ? 'bg-good/10' : 'bg-card'}`}>
      <div className={`legende ${tone === 'good' ? 'text-good' : 'text-muted-foreground'}`}>{title}</div>
      <div className="mt-3 space-y-2">
        {rows.map(([k, v]) => (
          <div key={k} className="flex items-center justify-between text-sm">
            <span className="text-muted-foreground">{k}</span>
            <span className={`font-medium tabular-nums ${tone === 'good' ? 'text-good' : ''}`}>{v}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

// Photo Fabio (bucket public Supabase) — repli sur initiales si l'image ne charge pas.
const FABIO_PHOTO = 'https://emsixhbnlvnhpfleecln.supabase.co/storage/v1/object/public/advisors/fabiophoto.jpeg';
function Avatar() {
  const [err, setErr] = useState(false);
  if (err) {
    return <div className="titre w-24 h-24 rounded-full bg-primary text-primary-foreground flex items-center justify-center text-[28px]">FV</div>;
  }
  return <img src={FABIO_PHOTO} alt="Fabio Vieira" loading="lazy" onError={() => setErr(true)} className="w-24 h-24 rounded-full object-cover border" />;
}
