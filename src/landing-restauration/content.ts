// Textes de la landing « restauration », dans la langue de l'entrée HTML servie (voir locale.ts) :
//   content.fr.ts → /restauration      content.en.ts → /restauration-en
// Les composants importent d'ici, sans savoir quelle langue est servie. Le type `Texts` est le contrat :
// une clé absente d'une des deux langues, ou d'une autre forme, ne compile pas.
import * as fr from './content.fr';
import * as en from './content.en';
import { LANG } from './locale';

export type { HeroVariant } from './content.fr';
import type { HeroVariant } from './content.fr';
import type { EbookKey, ExampleKey } from './config';

export type Texts = {
  HERO_VARIANTS: Readonly<Record<number, HeroVariant>>;
  ADVISOR: { name: string; role: string; photo: string };
  HERO_SUBTITLE: string;
  DOC_TITLE: string;
  HEADER_LABEL: string;
  CTA: { booking: string; documents: string; bookingShort: string; documentsShort: string };
  HERO_REASSURANCE: { strong: string; rest: string };
  CTA_REASSURANCE: string;
  PROOF: readonly { label: string; detail: string }[];
  KPI_PREVIEW: {
    title: string;
    badge: string;
    cells: readonly (readonly [string, string])[];
    hot: { label: string; value: string };
    caption: string;
  };
  OPTIONS: {
    title: string;
    intro: string;
    items: readonly { step: string; label: string; body: string; cta: 'booking' | 'documents' }[];
  };
  /** Option e-book ; `null` dans une langue où les e-books n'existent pas (anglais). */
  EBOOK: {
    heroBefore: string;
    heroLink: string;
    heroLinkShort: string;
    eyebrow: string;
    title: string;
    cta: string;
    footerBefore: string;
    books: Readonly<Record<EbookKey, { name: string; pitch: string; meta: string }>>;
  } | null;
  /** Extraits du rapport ; `null` dans une langue où le rapport n'est pas capturé (anglais). */
  EXAMPLE: {
    eyebrow: string;
    title: string;
    intro: string;
    items: readonly { key: ExampleKey; label: string; detail: string; alt: string }[];
    note: string;
  } | null;
  WHATSAPP: { heroLink: string; calBefore: string; footerBefore: string; link: string; message: string };
  OFFER: { title: string; intro: string; headline: string; included: readonly string[]; footnote: string };
  FAQ: readonly { q: string; a: string }[];
  DOCS: {
    title: string;
    sub: string;
    checklistTitle: string;
    checklist: readonly string[];
    fields: { name: string; establishment: string; kind: string; city: string; email: string; whatsapp: string; message: string };
    whatsappHint: string;
    filesLabel: string;
    filesCta: string;
    filesHint: (maxFiles: number, maxMb: number) => string;
    noFilesNote: string;
    submit: string;
    submitNoFiles: string;
    sending: string;
    consent: string;
    successTitle: string;
    successWithFiles: string;
    successNoFiles: string;
    successPartial: (n: number) => string;
    errors: {
      required: string;
      email: string;
      tooMany: (max: number) => string;
      tooBig: (name: string, maxMb: number) => string;
      badType: (name: string) => string;
      generic: string;
      rate: string;
    };
  };
  BOOKING: { title: string; sub: string; confirmed: string };
  KIND_LABELS: Readonly<Record<string, string>>;
  UI: {
    advisorBefore: string;
    advisorAfter: (role: string) => string;
    faqTitle: string;
    hosting: string;
    discover: string;
    privacy: string;
    rights: (year: number, name: string) => string;
    cal: { inApp: string; loading: string; iframeTitle: string; fallback: string; fallbackAction: string };
    form: { honeypot: string; sent: string; failed: string; remove: (name: string) => string; mb: string; kb: string; decimal: string };
  };
};

const FR: Texts = fr;
const EN: Texts = en;
const T = LANG === 'en' ? EN : FR;

export const {
  HERO_VARIANTS, ADVISOR, HERO_SUBTITLE, DOC_TITLE, HEADER_LABEL, CTA, HERO_REASSURANCE,
  CTA_REASSURANCE, PROOF, KPI_PREVIEW, OPTIONS, EBOOK, EXAMPLE, WHATSAPP, OFFER, FAQ, DOCS, BOOKING, KIND_LABELS, UI,
} = T;
