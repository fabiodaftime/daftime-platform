// Noms des banques de Hong Kong, des Émirats et du Portugal tels qu'ils apparaissent dans un libellé de compte (Xero, QuickBooks,
// Zoho Books, Pennylane, ou une banque reliée en direct par Finverse / Lean / Enable Banking / Qonto) — module PUR.
// Sert à écarter, quand une banque est reliée EN DIRECT, les MÊMES comptes lus dans un logiciel comptable : jamais les
// autres banques (voir preferDirectBank dans registry.ts).

// Hong Kong (Finverse).
const HK_BANKS: RegExp[] = [
  /\bhsbc\b|hongkong and shanghai/i, /hang\s*seng/i, /bank of china|\bboc(hk)?\b/i, /standard chartered|\bscb\b|\bstanchart\b/i,
  /\bdbs\b/i, /\bciti(bank)?\b/i, /bank of east asia|\bbea\b/i, /\bocbc\b|wing hang/i, /dah sing/i, /chong hing/i, /\bicbc\b/i,
  /china construction|\bccb\b/i, /\bfubon\b/i, /\bcitic\b/i, /public bank/i, /shanghai commercial/i, /\bza\s*bank\b/i, /\bmox\b/i,
  /\bwelab\b/i, /airstar/i, /livi\s*bank/i, /\bfusion bank\b/i, /\bant bank\b/i, /\bpaob\b|ping an one/i,
];
// Émirats (Lean). Les plus précis d'abord : « Emirates Islamic » n'est pas « Emirates NBD », « United Arab Bank » n'est
// pas « Arab Bank », « Abu Dhabi Islamic » n'est pas « Abu Dhabi Commercial ».
const UAE_BANKS: RegExp[] = [
  /emirates\s*nbd|\benbd\b/i, /emirates\s*islamic/i, /first\s*abu\s*dhabi|\bfab\b|\bnbad\b/i, /abu\s*dhabi\s*commercial|\badcb\b/i,
  /abu\s*dhabi\s*islamic|\badib\b/i, /dubai\s*islamic|\bdib\b/i, /rak\s*bank|national bank of ras al khaimah/i, /mashreq/i, /\bwio\b/i,
  /commercial\s*bank\s*of\s*dubai|\bcbd\b/i, /sharjah\s*islamic|\bsib\b/i, /ajman\s*bank/i, /national\s*bank\s*of\s*fujairah|\bnbf\b/i,
  /united\s*arab\s*bank|\buab\b/i, /(?<!united\s)\barab\s*bank\b/i, /al\s*hilal/i, /\bliv\b/i, /\bzand\b/i, /\bruya\b/i, /invest\s*bank/i,
  /umm\s*al\s*qaiwain|\bnbq\b/i, /\bmbank\b/i,
];
// Portugal (Enable Banking, Qonto). « Caixa » seul n'est pas une banque : c'est la caisse (espèces) dans une comptabilité portugaise.
const PT_BANKS: RegExp[] = [
  /caixa\s*geral|\bcgd\b/i, /millennium|\bbcp\b/i, /santander/i, /novo\s*banco/i, /\bbpi\b/i, /cr[eé]dito\s*agr[ií]cola|\bccam\b/i, /montepio/i,
  /bankinter/i, /activo\s*bank/i, /\babanca\b/i, /\bbbva\b/i, /banco\s*(de\s*investimento\s*global|big\b)/i, /banco\s*portugu[eê]s\s*de\s*gest[aã]o|\bbpg\b/i,
  /banco\s*atl[aâ]ntico|atl[aâ]ntico\s*europa/i, /\bbni\b/i, /euro\s*bic/i, /unicre/i, /openbank/i, /revolut/i, /\bn26\b/i, /\bwise\b/i, /\bbunq\b/i, /\bviva(\.com|\s*wallet)?\b/i, /sum\s*up/i, /qonto/i,
];
const KNOWN_BANKS = [...HK_BANKS, ...UAE_BANKS, ...PT_BANKS];

// Motif du nom de banque d'un libellé (« HSBC HKD ···1234 » → /hsbc/, « Emirates NBD AED ···3456 » → /emirates nbd/),
// à défaut le premier mot distinctif ; null si le libellé n'en a pas (« Banque HKD ···1234 »).
export function bankPattern(label: string): RegExp | null {
  const known = KNOWN_BANKS.find((re) => re.test(label));
  if (known) return known;
  const word = label.split(/\s+/).find((w) => w.length >= 3 && !/^(bank|the|of|banque|carte|prêt|épargne|placement|dépôt|[A-Z]{3}|···.*)$/i.test(w));
  return word ? new RegExp(`\\b${word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i") : null;
}
