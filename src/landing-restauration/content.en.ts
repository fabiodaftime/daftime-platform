// Textes ANGLAIS de la landing « restauration » (/restauration-en), faite pour les flyers imprimés en anglais
// (15 déc. 2026). Mêmes exports et mêmes clés que content.fr.ts : content.ts expose ceux de la langue servie.
//
// Ce qui diffère volontairement de la version française (au-delà de la langue) :
//   - AUCUNE DEVISE dans l'écran de caisse ni dans les titres : un flyer en anglais peut être distribué
//     à Dubaï comme à Hong Kong, un montant en euros dirait « ce n'est pas pour toi » ;
//   - pas de « comme annoncé dans la vidéo » : le visiteur arrive d'un flyer, pas d'une pub vidéo ;
//   - le rendez-vous est annoncé « in English or French ».
// `?a=1..8` garde le même sens qu'en français (une accroche par pub), pour de futures pubs en anglais.
//
// RIEN D'INVENTÉ, comme en français : pas de nombre de clients, pas de logo, pas de prix.
// Anglais britannique (Dubaï, Hong Kong). Aucun tiret cadratin dans les textes affichés.

import type { HeroVariant } from './content.fr';

const EYEBROW = 'Restaurants, cafés, hotels';

/** `?a=N` → hero title. 0 = arrival without parameter (the flyers). */
export const HERO_VARIANTS: Record<number, HeroVariant> = {
  0: { eyebrow: EYEBROW, title: 'Run your venue on reliable numbers, not on your bank balance.' },
  1: { eyebrow: EYEBROW, title: 'Your POS, your bank and your accountant don’t give you the same number. Which one do you trust?' },
  2: { eyebrow: EYEBROW, title: 'Your POS gives you 50 numbers. Just one of them can cost you thousands a month.' },
  3: { eyebrow: EYEBROW, title: 'A full house every night, and still the margin is melting away.' },
  4: { eyebrow: EYEBROW, title: 'In March, she saw July’s cash gap coming.' },
  5: { eyebrow: EYEBROW, title: 'Full house, empty account? Your financial diagnosis in 48 hours.' },
  6: { eyebrow: EYEBROW, title: 'Why do you have the sales, but not the cash?' },
  7: { eyebrow: EYEBROW, title: 'How many covers does your restaurant need to turn a profit?' },
  8: { eyebrow: EYEBROW, title: 'Why does your restaurant need a CFO? Your POS, your bank and your accountant don’t tell the same story.' },  // Retargeting ad (`?a=9`): the offer, stated plainly.
  9: {
    eyebrow: EYEBROW,
    title: 'Your first diagnosis is free. You get it within 48 hours.',
    sub: 'A CFO reconciles your POS, your bank and your books, and tells you where your margin goes. A 30-minute video call to get started.',
  },
};

/** The person the visitor books a call with (line under the hero subtitle). */
export const ADVISOR = { name: 'Fabio Vieira', role: 'Partner', photo: '/consultation/fabio.webp' } as const;

export const HERO_SUBTITLE =
  'A CFO audits your numbers, delivers your dashboard and tells you what to decide. ' +
  'First reliability and margin diagnosis within 48 hours.';

/** Document <title>. */
export const DOC_TITLE = 'Financial management for restaurants and hotels · Daftime Advisory';
/** Header label, next to the logo. */
export const HEADER_LABEL = 'Hospitality';

/** The two actions of the page: same labels everywhere. */
export const CTA = {
  booking: 'Book a call',
  documents: 'Send my documents',
  /** Short labels for the mobile sticky bar (two buttons side by side on 375 px). */
  bookingShort: 'Book a call',
  documentsShort: 'My documents',
} as const;

/** Reassurance line under the hero buttons. */
export const HERO_REASSURANCE = {
  strong: 'Free first diagnosis',
  rest: ' within 48\u00a0hours. A 30-minute video call, no commitment.',
} as const;

/** Micro-reassurance under the mid-page and end-of-page buttons. */
export const CTA_REASSURANCE =
  'Free, no commitment. You leave with a clear read of your numbers, even if you never work with us.';

/** Proof strip, right under the hero. */
export const PROOF: { label: string; detail: string }[] = [
  { label: 'A CFO', detail: 'Not one more piece of software: someone who reads your numbers and tells you what to do with them.' },
  { label: 'Your industry', detail: 'Food cost, payroll, delivery, seasonality: it’s all we talk about.' },
  { label: '48 hours', detail: 'Between receiving your documents and your first diagnosis.' },
  { label: 'Four offices', detail: 'Dubai, Paris, Lisbon and Hong Kong. And everything can be done remotely.' },
];

/** The hero visual: a POS screen with a single line lit up. Illustrative values, no currency. */
export const KPI_PREVIEW = {
  title: 'POS',
  badge: '50 numbers',
  cells: [
    ['Revenue', '68,400'],
    ['Covers', '2,310'],
    ['Average check', '29.60'],
    ['Discounts', '1,180'],
    ['Voids', '410'],
    ['Delivery', '19,150'],
  ] as [string, string][],
  hot: { label: 'Platform commissions', value: '- 3,000' },
  caption: 'Illustration. On your screen, the line that costs you money isn’t in red: finding it is our job.',
} as const;

/** The two ways to get started. */
export const OPTIONS = {
  title: 'Two ways to get started',
  intro: 'Pick the one that suits you. Either way, your first diagnosis is free and you receive it within 48 hours.',
  items: [
    {
      step: 'Option 1',
      label: 'You book a call',
      body:
        'A 30-minute video call, in English or French. We look at your situation, collect your documents during the call, ' +
        'and 48 hours later you receive your reliability and margin diagnosis.',
      cta: 'booking' as const,
    },
    {
      step: 'Option 2',
      label: 'You send your documents',
      body:
        'Upload what you have right here: POS exports, bank statements, delivery reports. ' +
        'If something is missing, we ask you for it. Diagnosis within 48 hours, with no call needed first.',
      cta: 'documents' as const,
    },
  ],
} as const;

/** No e-book option on the English page: both e-books exist in French only (see content.fr.ts, EBOOK). */
export const EBOOK = null;

/** The report excerpts are screenshots of the French report: not shown on the English page. */
export const EXAMPLE = null;

/** Low-effort contact: a WhatsApp message. Shown only when a number is set (config.ts, WHATSAPP_NUMBER). */
export const WHATSAPP = {
  heroLink: 'WhatsApp',
  calBefore: 'No slot that suits you? ',
  footerBefore: 'A question first? ',
  link: 'Message us on WhatsApp',
  message: 'Hello, I am coming from the Daftime Advisory restaurant page. I would like my free first diagnosis.',
} as const;

/** The offer block (the only framed object on the page). */
export const OFFER = {
  title: 'What you get',
  intro: 'Not one more report to file away. A CFO by your side, from the first audit to the decisions.',
  headline: 'One audit, one dashboard, one CFO.',
  included: [
    'A reliability audit of your numbers: POS, bank and accounting reconciled.',
    'Your management dashboard: margin, food cost, staff cost, delivery, 13-week cash forecast.',
    'A walkthrough with a CFO, who takes you through the dashboard and what it shows.',
    'Recommendations backed by numbers, ready to apply in your venue.',
  ],
  footnote:
    'The fee depends on the size of your venue and the number of sites. ' +
    'You receive the quote after the first diagnosis, which is free.',
} as const;

export const FAQ: { q: string; a: string }[] = [
  {
    q: 'Which documents should I send?',
    a:
      'Ideally: your POS exports for the last 3 to 12 months, your bank statements, the reports from your ' +
      'delivery platforms, your payroll, and your latest profit and loss statement if you have one. ' +
      'Send whatever you have to hand: we’ll ask you for the rest.',
  },
  {
    q: 'What kind of venue is this for?',
    a:
      'Restaurants, cafés, bars, dark kitchens, hotels, and multi-site groups. ' +
      'As long as you have a POS, a bank account and the urge to know where your margin goes.',
  },
  {
    q: 'Where do you operate?',
    a:
      'Everywhere. Our offices are in Dubai, Paris, Lisbon and Hong Kong, and everything can be done remotely: ' +
      'documents online, walkthrough by video call. The benchmarks change from one country to the next, the method doesn’t.',
  },
  {
    q: 'Do you replace my accountant?',
    a:
      'No. Your accountant keeps your books and handles your filings. We look after the steering: ' +
      'reading your numbers every month, spotting what costs you money, and helping you decide. We work with their numbers, not against them.',
  },
  {
    q: 'Are my documents safe?',
    a:
      'They are kept in a private storage space, accessible only to the Daftime team, and are used solely ' +
      'to prepare your diagnosis. They are not shared with anyone. You can ask us to delete them at any time by email.',
  },
  {
    q: 'How much does it cost?',
    a:
      'The first diagnosis is free and commits you to nothing. The fee depends on the size of your venue ' +
      'and the number of sites: you receive the quote after the first diagnosis, before you decide anything.',
  },
];

/** « Send my documents » section. */
export const DOCS = {
  title: 'Send your documents',
  sub: 'Three minutes. Upload what you have, we ask for the rest if needed, and you receive your diagnosis within 48 hours.',
  checklistTitle: 'What helps us',
  checklist: [
    'POS exports (last 3 to 12 months)',
    'Bank statements',
    'Delivery platform reports',
    'Payroll, latest profit and loss statement',
  ],
  fields: {
    name: 'First and last name',
    establishment: 'Venue name',
    kind: 'Type of venue',
    city: 'City',
    email: 'Email',
    whatsapp: 'WhatsApp or phone',
    message: 'A few words about your situation (optional)',
  },
  whatsappHint: 'So we can reach you faster if a document is missing.',
  filesLabel: 'Your documents',
  filesCta: 'Choose files',
  filesHint: (maxFiles: number, maxMb: number) =>
    `PDF, Excel, CSV, Word or photos. Up to ${maxFiles} files, ${maxMb} MB each.`,
  noFilesNote: 'Don’t have your documents to hand? Send anyway: we’ll get back to you to collect them.',
  submit: 'Send',
  submitNoFiles: 'Send my request',
  sending: 'Sending…',
  consent:
    'By submitting this form, you agree that Daftime Advisory may process this information and these documents to prepare your diagnosis.',
  successTitle: 'Received.',
  successWithFiles: 'Your documents have arrived. You’ll receive your diagnosis within 48 hours, or a follow-up request if anything is missing.',
  successNoFiles: 'Your request is saved. We’ll get back to you shortly to collect your documents.',
  successPartial: (n: number) =>
    `Your request is saved, but ${n} file${n > 1 ? 's' : ''} could not be uploaded. We’ll get back to you to collect ${n > 1 ? 'them' : 'it'}.`,
  errors: {
    required: 'Please fill in your name, your venue and your email.',
    email: 'This email address doesn’t look valid.',
    tooMany: (max: number) => `Up to ${max} files per submission.`,
    tooBig: (name: string, maxMb: number) => `“${name}” is larger than ${maxMb} MB.`,
    badType: (name: string) => `“${name}”: file type not accepted (PDF, Excel, CSV, Word or photo).`,
    generic: 'Your submission didn’t go through. Try again in a minute, or email us.',
    rate: 'Too many submissions from this connection. Try again later, or email us.',
  },
} as const;

/** Booking section. */
export const BOOKING = {
  title: 'Pick your slot',
  sub: '30 minutes, by video call, in English or French. Your name and email are all we need.',
  confirmed: 'Call confirmed. You’ll receive the invitation and the video link by email.',
} as const;

/** Labels of the venue types. The value sent to the team stays the French one (config.ts, KINDS). */
export const KIND_LABELS: Record<string, string> = {
  'Hôtel': 'Hotel',
  'Dark kitchen / livraison': 'Dark kitchen / delivery',
  'Groupe multi-sites': 'Multi-site group',
  'Autre': 'Other',
};

/** Small interface texts (hero, calendar, form, footer). */
export const UI = {
  advisorBefore: 'With ',
  advisorAfter: (role: string) => `, ${role} at Daftime Advisory`,
  faqTitle: 'Frequently asked questions',
  hosting: 'Hosting:',
  discover: 'Discover Daftime',
  /** La politique de confidentialité de la plateforme n'existe qu'en français : le lien le dit. */
  privacy: 'Privacy policy (in French)',
  rights: (year: number, name: string) =>
    `© ${year} ${name}. All rights reserved. The figures quoted on this page are examples and are neither a promise of results nor personalised advice.`,
  cal: {
    inApp: '📱 Calendar not showing? Tap here to open it →',
    loading: 'Loading the calendar…',
    iframeTitle: 'Book a call with Daftime Advisory (30 minutes)',
    fallback: 'Calendar not showing?',
    fallbackAction: 'Open it in your browser →',
  },
  form: {
    honeypot: 'Website',
    sent: 'Sent',
    failed: 'Failed',
    remove: (name: string) => `Remove ${name}`,
    mb: 'MB',
    kb: 'KB',
    decimal: '.',
  },
};
