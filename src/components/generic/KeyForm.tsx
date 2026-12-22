// Formulaire où le client (ou le cabinet) colle la clé ou le jeton créé dans son logiciel : Loyverse, Vendus,
// InvoiceXpress, Qonto, Airwallex. La clé part au serveur (<key>-connect, action « save »), qui la vérifie auprès de
// l'éditeur et la garde chiffrée ; elle ne revient jamais à l'écran.
import { useState, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { Loader2 } from 'lucide-react';
import { LOYVERSE_TOKEN_PAGE } from '@/lib/loyverse';

type FormSpec = {
  /** « clé » ou « jeton » : bouton « Changer de … ». */
  word: string;
  /** Étapes ; `mine` : « Dans ton » (client) ou « Dans le » (cabinet). */
  steps: (mine: string) => ReactNode[];
  /** Premier champ (identifiant), si le logiciel en donne un avec la clé. */
  id?: string;
  placeholder: string;
  min: number;
  body: (id: string, value: string) => Record<string, string>;
  /** À quoi sert la clé, et comment couper l'accès. `you` : « Tu peux » ou « Le client peut ». */
  note: (you: string) => string;
  /** Autre parcours, sans clé (Airwallex partenaire). */
  other?: string;
};
export const KEY_FORMS: Record<string, FormSpec> = {
  airwallex: {
    word: 'clé', id: 'Client ID', placeholder: 'Clé API', min: 20, other: 'Autoriser chez Airwallex (partenaire)',
    steps: (mine) => [
      <>{mine} compte Airwallex : <b>Settings → Developer → API keys</b>, crée une clé <b>restreinte (scoped)</b> nommée « Daftime ».</>,
      <>Coche seulement <b>Read</b> sur <b>Balances</b>, rien en Write. Jamais une clé « admin » : elle permettrait de payer et de virer.</>,
      <>Colle ici l'identifiant (Client ID) et la clé :</>,
    ],
    body: (id, value) => ({ aw_client_id: id, api_key: value }),
    note: (you) => `La clé est vérifiée auprès d'Airwallex puis gardée chiffrée : elle ne sert qu'à lire les mouvements et les soldes. ${you} la supprimer à tout moment dans Airwallex pour couper l'accès.`,
  },
  qonto: {
    word: 'clé', id: 'Identifiant', placeholder: 'Clé secrète', min: 16,
    steps: (mine) => [
      <>{mine} compte Qonto, sur ordinateur : <b>Intégrations et partenariats → Clé API</b>.</>,
      <>Clique sur <b>Générer</b> si aucune clé secrète n'existe encore.</>,
      <>Colle ici l'identifiant et la clé secrète :</>,
    ],
    body: (id, value) => ({ login: id, secret: value }),
    note: (you) => `La clé est vérifiée auprès de Qonto puis gardée chiffrée : Daftime ne s'en sert que pour lire les mouvements et les soldes. ${you} en générer une autre à tout moment dans Qonto pour couper l'accès.`,
  },
  vendus: {
    word: 'clé', placeholder: 'Clé API Vendus', min: 16,
    steps: (mine) => [
      <>{mine} back-office Vendus, avec un utilisateur administrateur : menu <b>Apps → API</b>.</>,
      <>Copie la clé API et colle-la ici :</>,
    ],
    body: (_id, value) => ({ token: value }),
    note: (you) => `La clé est vérifiée auprès de Vendus puis gardée chiffrée : Daftime ne s'en sert que pour lire le fichier des ventes (SAF-T) de chaque mois. ${you} en changer à tout moment dans Vendus pour couper l'accès.`,
  },
  invoicexpress: {
    word: 'clé', placeholder: 'Clé API InvoiceXpress', min: 16,
    steps: (mine) => [
      <>{mine} compte InvoiceXpress, avec un utilisateur administrateur : menu <b>Configurações → API</b>.</>,
      <>Copie la clé API et colle-la ici :</>,
    ],
    body: (_id, value) => ({ token: value }),
    note: (you) => `La clé est vérifiée auprès d'InvoiceXpress puis gardée chiffrée : Daftime ne s'en sert que pour lire le fichier des ventes (SAF-T) de chaque mois. ${you} en changer à tout moment dans InvoiceXpress pour couper l'accès.`,
  },
  loyverse: {
    word: 'jeton', placeholder: "Jeton d'accès Loyverse", min: 20,
    steps: (mine) => [
      <>{mine} back-office Loyverse : <a href={LOYVERSE_TOKEN_PAGE} target="_blank" rel="noreferrer" className="underline">Paramètres → Intégrations → Jetons d'accès</a>, bouton <b>+ Ajouter un jeton</b>, nom « Daftime », sans date d'expiration.</>,
      <>Copie le jeton et colle-le ici :</>,
    ],
    body: (_id, value) => ({ token: value }),
    note: (you) => `Le jeton est vérifié auprès de Loyverse puis gardé chiffré : il ne sert qu'à lire les reçus. ${you} le supprimer à tout moment dans Loyverse pour couper l'accès.`,
  },
};

export function KeyForm({ provider, clientMode, busy, saving, onSave, onCancel, onOther }: {
  provider: string; clientMode: boolean; busy: boolean; saving: boolean; onSave: (body: Record<string, string>) => void; onCancel: () => void; onOther: () => void;
}) {
  const f = KEY_FORMS[provider];
  const [id, setId] = useState('');
  const [value, setValue] = useState('');
  if (!f) return null;
  const input = 'w-full h-7 rounded border bg-background px-2 font-mono text-xs';
  return (
    <form className="rounded-md border bg-muted/40 p-2 text-xs space-y-1.5" onSubmit={(e) => { e.preventDefault(); onSave(f.body(id.trim(), value.trim())); }}>
      {f.steps(clientMode ? 'Dans ton' : 'Dans le').map((s, i) => <p key={i}>{i + 1}. {s}</p>)}
      {f.id && <input value={id} onChange={(e) => setId(e.target.value)} autoComplete="off" spellCheck={false} placeholder={f.id} aria-label={f.id} className={input} />}
      <input value={value} onChange={(e) => setValue(e.target.value)} type="password" autoComplete="new-password" spellCheck={false} placeholder={f.placeholder} aria-label={f.placeholder} className={input} />
      <div className="flex items-center gap-2">
        <Button type="submit" size="sm" className="h-7" disabled={busy || (!!f.id && !id.trim()) || value.trim().length < f.min}>
          {saving ? <><Loader2 className="w-3.5 h-3.5 mr-1 animate-spin" />Vérification…</> : 'Relier'}
        </Button>
        <button type="button" className="text-xs text-muted-foreground underline" onClick={onCancel}>Annuler</button>
        {f.other && <button type="button" className="ml-auto text-xs text-muted-foreground underline disabled:opacity-50" disabled={busy} onClick={onOther}>{f.other}</button>}
      </div>
      <p className="text-xs text-muted-foreground">{f.note(clientMode ? 'Tu peux' : 'Le client peut')}</p>
    </form>
  );
}
