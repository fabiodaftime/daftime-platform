import { describe, expect, it } from 'vitest';
import { CONNECTORS, KIND_LABELS, KIND_ORDER, connectorDoc, connectorTitle, guideText, type Guide } from '../connectorCatalog';

const FAMILY: Record<string, string> = { bank: 'Banque en direct · ', accounting: 'Comptabilité · ', pos: 'Caisse · ', pms: 'Hôtel · ', shop: 'Boutique · ' };
const complete = (g: Guide) => g.who.length > 20 && g.steps.length >= 3 && g.after.length > 10 && g.stop.length > 10 && g.need.length >= 1;

describe('catalogue des connexions', () => {
  it('a une clé unique par connexion et une famille connue', () => {
    expect(new Set(CONNECTORS.map((c) => c.key)).size).toBe(CONNECTORS.length);
    for (const c of CONNECTORS) expect(KIND_ORDER).toContain(c.kind);
    for (const k of KIND_ORDER) expect(KIND_LABELS[k].team.length).toBeGreaterThan(3);
  });

  it('nomme chaque connexion « Famille · … », le prestataire entre parenthèses côté cabinet seulement', () => {
    for (const c of CONNECTORS) {
      expect(c.label.startsWith(FAMILY[c.kind]), c.key).toBe(true);
      expect(c.label).not.toMatch(/[()]/);
      expect(c.clientLabel).toMatch(/^(Ma|Mon) /);
      expect(c.clientLabel).not.toMatch(/Lean|Finverse|Enable Banking/);          // le client ne connaît pas le prestataire technique
    }
    expect(connectorTitle(connectorDoc('lean')!, 'team')).toBe('Banque en direct · Émirats (Lean)');
    expect(connectorTitle(connectorDoc('finverse')!, 'team')).toBe('Banque en direct · Hong Kong (Finverse)');
    expect(connectorTitle(connectorDoc('enablebanking')!, 'team')).toBe('Banque en direct · Portugal (Enable Banking)');
    expect(connectorTitle(connectorDoc('lean')!, 'client')).toBe('Ma banque · Émirats');
    expect(connectorTitle(connectorDoc('xero')!, 'team')).toBe('Comptabilité · Xero');
  });

  it('donne un guide complet au cabinet pour chaque connexion, et au client quand il peut la faire lui-même', () => {
    for (const c of CONNECTORS) {
      expect(complete(c.guide.team), `cabinet ${c.key}`).toBe(true);
      if (c.guide.client) {
        expect(complete(c.guide.client), `client ${c.key}`).toBe(true);
        expect(c.clientHint, c.key).toBeTruthy();
        // Le guide du client lui parle à lui : pas de « le client », pas de consigne d'équipe.
        const txt = JSON.stringify(c.guide.client);
        expect(txt, c.key).not.toMatch(/[Ll]e client|Synchroniser|préviens Fabio|dossier/);
      }
    }
    // Faites par le cabinet seulement.
    expect(CONNECTORS.filter((c) => !c.guide.client).map((c) => c.key).sort()).toEqual(['pennylane', 'shopify']);
  });

  it('ne recommande jamais une clé Airwallex « admin »', () => {
    const a = connectorDoc('airwallex')!;
    for (const g of [a.guide.team, a.guide.client!]) {
      expect(g.steps.join(' ')).toMatch(/Read sur Balances/);
      expect((g.watch ?? []).join(' ')).toMatch(/[Jj]amais une clé « admin »/);
    }
  });

  it('écrit le guide en texte simple, prêt à envoyer', () => {
    const t = guideText(connectorDoc('loyverse')!, 'client');
    expect(t.split('\n')[0]).toBe('Relier ta caisse Loyverse à ton espace Daftime');
    expect(guideText(connectorDoc('lean')!, 'client').split('\n')[0]).toBe('Relier ta banque (Émirats) à ton espace Daftime');
    expect(t).toMatch(/Les étapes :\n1\. /);
    expect(t).toMatch(/Pour couper l'accès : /);
    expect(guideText(connectorDoc('airwallex')!, 'client').split('\n')[0]).toBe('Relier ton compte Airwallex à ton espace Daftime');
    expect(guideText(connectorDoc('cloudbeds')!, 'client').split('\n')[0]).toBe('Relier ton logiciel hôtelier Cloudbeds à ton espace Daftime');
    expect(connectorTitle(connectorDoc('cloudbeds')!, 'team')).toBe('Hôtel · Cloudbeds');
    expect(guideText(connectorDoc('pennylane')!, 'client')).toBe('');
    expect(guideText(connectorDoc('lean')!, 'team')).toMatch(/^Banque en direct · Émirats \(Lean\) : comment connecter/);
  });
});
