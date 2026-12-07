// Noms des banques de Hong Kong et des Émirats tels qu'ils apparaissent dans un libellé de compte (Xero, QuickBooks,
// Zoho Books, Pennylane, ou une banque reliée en direct par Finverse / Lean) — module PUR.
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
const KNOWN_BANKS = [...HK_BANKS, ...UAE_BANKS];

// Motif du nom de banque d'un libellé (« HSBC HKD ···1234 » → /hsbc/, « Emirates NBD AED ···3456 » → /emirates nbd/),
// à défaut le premier mot distinctif ; null si le libellé n'en a pas (« Banque HKD ···1234 »).
export function bankPattern(label: string): RegExp | null {
  const known = KNOWN_BANKS.find((re) => re.test(label));
  if (known) return known;
  const word = label.split(/\s+/).find((w) => w.length >= 3 && !/^(bank|the|of|banque|carte|prêt|épargne|placement|dépôt|[A-Z]{3}|···.*)$/i.test(w));
  return word ? new RegExp(`\\b${word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i") : null;
}
