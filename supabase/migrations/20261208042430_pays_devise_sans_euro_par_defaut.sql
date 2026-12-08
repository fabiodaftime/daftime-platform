-- Chantier P7 « Profil pays et devise du dossier », lot 1 (audit de production du 7 déc. 2026, constat C21).
-- Plus d'euro par défaut silencieux : la devise d'un dossier est choisie à sa création (fenêtre « Nouveau client »,
-- dossier d'essai dont la ville est reconnue). Un dossier d'essai dont la ville ne dit rien de sûr reste sans devise
-- jusqu'à ce que l'équipe la choisisse : le cockpit le signale, la lecture du mois et le rapport l'attendent.
-- Migration additive : aucune donnée n'est modifiée, les dossiers existants gardent leur devise.
ALTER TABLE public.clients ALTER COLUMN currency DROP DEFAULT;
ALTER TABLE public.clients ALTER COLUMN currency DROP NOT NULL;

COMMENT ON COLUMN public.clients.currency IS
  'Devise de reporting du dossier (code ISO). Choisie à la création, sans valeur par défaut depuis le 8 déc. 2026 (audit C21) ; vide = à renseigner (lecture et rapport en attente).';
COMMENT ON COLUMN public.clients.timezone IS
  'Fuseau horaire IANA du dossier (mois locaux des sources connectées). Choisi à la création depuis le 8 déc. 2026 ; vide = déduit (source, implantation, devise) et signalé dans le cockpit.';
