import { describe, expect, it } from 'vitest';
import {
  EVENTS_PAGE, EVENTS_TAG, MAX_PAGES_ALL, MAX_PAGES_TAGGED, collectEvents, eventsPath, oldestFirst,
  type BrevoEvent, type EventPage, type FetchPage,
} from './mailEvents';

const ev = (messageId: string, event = 'requests', date = '2026-12-21T09:00:00Z'): BrevoEvent => ({ messageId, event, date });
const page = (events: BrevoEvent[]): EventPage => ({ ok: true, status: 200, events });
const fullPage = (prefix: string) => page(Array.from({ length: EVENTS_PAGE }, (_, i) => ev(`${prefix}-${i}`)));

/** Faux Brevo : `tagged` et `all` rendent la page demandée ; les appels sont notés. */
function fake(tagged: (offset: number) => EventPage, all: (offset: number) => EventPage) {
  const calls: string[] = [];
  const fetchPage: FetchPage = (offset, isTagged) => {
    calls.push(`${isTagged ? 'filtre' : 'complet'}@${offset}`);
    return Promise.resolve(isTagged ? tagged(offset) : all(offset));
  };
  return { fetchPage, calls };
}

describe('eventsPath', () => {
  it('filtre sur l’étiquette des séquences, en tableau encodé', () => {
    const q = new URLSearchParams(eventsPath(2500, true).split('?')[1]);
    expect(q.get('tags')).toBe(JSON.stringify([EVENTS_TAG]));
    expect(q.get('offset')).toBe('2500');
    expect(q.get('limit')).toBe(String(EVENTS_PAGE));
    expect(q.get('sort')).toBe('desc');
    expect(eventsPath(0, true)).toContain('tags=%5B%22sequence%22%5D');
  });
  it('ne pose aucun filtre pour la lecture complète', () => {
    expect(eventsPath(0, false)).not.toContain('tags=');
  });
});

describe('collectEvents', () => {
  it('s’en tient à la lecture filtrée quand elle rend tous les mails partis', async () => {
    const f = fake(() => page([ev('a'), ev('a', 'opened'), ev('b')]), () => { throw new Error('lecture complète inutile'); });
    const r = await collectEvents(f.fetchPage, ['a', 'b']);
    expect(r).toMatchObject({ mode: 'filtre', pages: 1, tronque: false, introuvables: 0 });
    expect(r.filtre).toBeUndefined();
    expect(r.events).toHaveLength(3);
    expect(f.calls).toEqual(['filtre@0']);
  });

  it('sans mail parti récemment, une lecture filtrée vide suffit', async () => {
    const f = fake(() => page([]), () => { throw new Error('lecture complète inutile'); });
    expect(await collectEvents(f.fetchPage, [])).toMatchObject({ mode: 'filtre', events: [], introuvables: 0 });
  });

  it('lit les pages suivantes tant que la page est pleine', async () => {
    const f = fake((o) => (o === 0 ? fullPage('p0') : page([ev('fin')])), () => page([]));
    const r = await collectEvents(f.fetchPage, ['fin']);
    expect(r).toMatchObject({ mode: 'filtre', pages: 2 });
    expect(r.events).toHaveLength(EVENTS_PAGE + 1);
    expect(f.calls).toEqual(['filtre@0', `filtre@${EVENTS_PAGE}`]);
  });

  it('passe à la lecture complète si un mail parti manque à la lecture filtrée (filtre sans effet)', async () => {
    // Le filtre ne rend rien (mauvais format, par exemple) alors que deux mails sont partis.
    const f = fake(() => page([]), () => page([ev('autre-produit'), ev('a', 'delivered'), ev('b')]));
    const r = await collectEvents(f.fetchPage, ['a', 'b']);
    expect(r).toMatchObject({ mode: 'complet', introuvables: 0, tronque: false });
    expect(r.filtre).toBe('2 mail(s) parti(s) absent(s) de la lecture filtrée');
    expect(r.events.map((e) => e.messageId)).toEqual(expect.arrayContaining(['a', 'b']));
    expect(f.calls).toEqual(['filtre@0', 'complet@0']);
  });

  it('passe à la lecture complète si Brevo refuse le filtre', async () => {
    const f = fake(() => ({ ok: false, status: 400, events: [] }), () => page([ev('a')]));
    const r = await collectEvents(f.fetchPage, ['a']);
    expect(r).toMatchObject({ mode: 'complet', filtre: 'refusé par Brevo (Brevo 400)', introuvables: 0 });
    expect(r.erreur).toBeUndefined();
  });

  it('lit tout le journal d’un compte partagé, au-delà de la première page', async () => {
    // 2 500 événements d'un autre produit devant les nôtres : l'ancienne lecture (une page) les aurait manqués.
    const f = fake(() => page([]), (o) => (o === 0 ? fullPage('portugal') : page([ev('a', 'hardBounces')])));
    const r = await collectEvents(f.fetchPage, ['a']);
    expect(r).toMatchObject({ mode: 'complet', introuvables: 0, tronque: false });
    expect(r.events.some((e) => e.messageId === 'a' && e.event === 'hardBounces')).toBe(true);
  });

  it('signale une lecture tronquée quand le plafond est atteint', async () => {
    const f = fake((o) => fullPage(`t${o}`), (o) => fullPage(`c${o}`));
    const r = await collectEvents(f.fetchPage, []);
    expect(r).toMatchObject({ mode: 'complet', filtre: 'lecture filtrée incomplète', tronque: true, pages: MAX_PAGES_TAGGED + MAX_PAGES_ALL });
  });

  it('compte les mails partis que le journal ne montre nulle part', async () => {
    const f = fake(() => page([ev('a')]), () => page([ev('a'), ev('x')]));
    expect(await collectEvents(f.fetchPage, ['a', 'b'])).toMatchObject({ mode: 'complet', introuvables: 1 });
  });

  it('rend l’erreur de Brevo quand rien n’a pu être lu', async () => {
    const f = fake(() => ({ ok: false, status: 401, events: [] }), () => ({ ok: false, status: 401, events: [] }));
    const r = await collectEvents(f.fetchPage, []);
    expect(r).toMatchObject({ mode: 'complet', events: [], erreur: 'Brevo 401', tronque: false });
  });
});

describe('oldestFirst', () => {
  it('trie par date, du plus ancien au plus récent, même pour deux lectures mises bout à bout', () => {
    const out = oldestFirst([ev('a', 'opened', '2026-12-21T10:00:00Z'), ev('a', 'delivered', '2026-12-21T09:00:00Z'), ev('a', 'clicks', '2026-12-21T11:00:00Z')]);
    expect(out.map((e) => e.event)).toEqual(['delivered', 'opened', 'clicks']);
  });
  it('à date égale, garde l’ordre d’un journal lu du plus récent au plus ancien', () => {
    const out = oldestFirst([ev('a', 'opened'), ev('a', 'delivered')]);
    expect(out.map((e) => e.event)).toEqual(['delivered', 'opened']);
  });
});
