// Shell applicatif Daftime (front v2) : barre du haut en bleu nuit (logo en négatif, titre, menu utilisateur) et, si la page
// fournit une navigation, un menu latéral sur ordinateur + une barre d'onglets en bas sur mobile (façon app).
// Le style v2 (`.v2`, index.css) ne s'applique qu'aux pages qui utilisent ce shell.
//
// Disposition (charte d'interface, déc. 2026) : la barre du haut prend toute la largeur, le menu est épinglé au bord
// gauche de l'écran dans un panneau teinté sur toute la hauteur, et le contenu part du menu jusqu'au bord droit.
// Rien n'est centré : une page ne « saute » pas d'une largeur à l'autre et un grand écran n'a pas de vide d'un côté.
// Pleine largeur ne veut pas dire blocs étirés : sur grand écran, les pages posent leurs blocs côte à côte.
// Une page étroite (formulaire) passe son propre `maxWidth` : sa colonne de lecture reste calée à gauche.
// Sur téléphone, les actions de la page passent dans une rangée sous la barre du haut (défilable), comme sur le hub.
import { useEffect, useRef, useState, type ComponentType, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { useAuth } from '@/hooks/useAuth';
import { Button } from '@/components/ui/button';
import { ArrowLeft, Check, ChevronDown, KeyRound, LogOut, Monitor, Moon, MoreHorizontal, Sun, X } from 'lucide-react';
import { StaffCommand } from './StaffCommand';
import { useV2Theme } from './theme';
import { DaftimeLogo } from '@/components/brand/Logo';

const STAFF_ROLES = ['admin', 'manager', 'collaborateur', 'super_admin'];
// Entrée du contenu à chaque page : fondu court (la barre du haut ne bouge pas → pas de « coupure »).
const ENTER = { initial: { opacity: 0, y: 6 }, animate: { opacity: 1, y: 0 }, transition: { duration: 0.28, ease: [0.22, 1, 0.36, 1] } } as const;

// Largeur par défaut du contenu : jusqu'au bord droit (aucun plafond centré).
export const SHELL_WIDTH = 'max-w-none';
// Actions des pages : écrites pour une barre sombre (texte clair) : elles héritent des jetons de la surface nuit.
const ACTIONS_CLASS = 'flex items-center gap-2 [&_button:hover]:bg-muted [&_select]:border [&_input]:border';
const ACTIONS_STYLE = { ['--primary-foreground' as string]: 'var(--foreground)' };
// short : libellé de la barre mobile ; group : intertitre affiché au-dessus du premier élément du groupe ; count : compteur à droite ;
// done : étape terminée (coche à droite) ; badge : point d'attention (étape en cours, nouveauté) ;
// fold : le groupe de cet élément se replie (ce qu'on règle une fois : fermé tant qu'on n'y est pas, un clic sur
// l'intertitre l'ouvre, et le choix est gardé sur ce navigateur).
export interface ShellNavItem { key: string; label: string; short?: string; icon: ComponentType<{ className?: string }>; badge?: boolean; group?: string; count?: number; done?: boolean; fold?: boolean }

const FOLD_KEY = 'daftime.nav.ouverts';
const readOpen = (): Record<string, boolean> => { try { return JSON.parse(localStorage.getItem(FOLD_KEY) ?? '{}') ?? {}; } catch { return {}; } };

export function AppShell({
  title, onBack, actions, children, maxWidth = SHELL_WIDTH,
  nav, active, onNav, aside, navCompact = false, search = true,
}: {
  title?: ReactNode;
  onBack?: () => void;
  actions?: ReactNode;
  children: ReactNode;
  maxWidth?: string;                    // largeur maximale du contenu (pas de la barre du haut ni du menu)
  nav?: ShellNavItem[];                 // navigation de la page (optionnelle)
  active?: string;
  onNav?: (key: string) => void;
  aside?: ReactNode;                    // contenu sous le menu latéral (ex. carte du conseiller)
  navCompact?: boolean;                 // grand écran : menu latéral réduit aux icônes, pour laisser la largeur au contenu
  search?: boolean;                     // recherche de clients (Ctrl K) : sans objet dans un hub commercial
}) {
  const navigate = useNavigate();
  const { user, signOut, roles } = useAuth();
  const isStaff = (roles ?? []).some((r: { role: string }) => STAFF_ROLES.includes(r.role));
  const [menu, setMenu] = useState(false);
  const [more, setMore] = useState(false);
  const [theme, setTheme] = useV2Theme();
  const menuRef = useRef<HTMLDivElement>(null);
  // Menu du compte : un toucher ou un clic ailleurs, ou Échap, le ferme (le survol n'existe pas sur téléphone).
  useEffect(() => {
    if (!menu) return;
    const onDown = (e: PointerEvent) => { if (!menuRef.current?.contains(e.target as Node)) setMenu(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setMenu(false); };
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('pointerdown', onDown); document.removeEventListener('keydown', onKey); };
  }, [menu]);
  const doSignOut = async () => { await signOut(); navigate('/auth'); };
  const initials = (user?.email ?? '?').slice(0, 2).toUpperCase();

  // Groupes repliables du menu latéral : ouverts si on l'a demandé, ou si la page affichée s'y trouve.
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>(readOpen);
  const foldable = new Set((nav ?? []).filter((x) => x.fold && x.group).map((x) => x.group!));
  const activeGroup = nav?.find((x) => x.key === active)?.group;
  const isOpen = (g?: string) => !g || !foldable.has(g) || g === activeGroup || !!openGroups[g];
  const toggleGroup = (g: string) => setOpenGroups((cur) => {
    const next = { ...cur, [g]: !cur[g] };
    try { localStorage.setItem(FOLD_KEY, JSON.stringify(next)); } catch { /* navigation privée : le choix ne tient que pour la page */ }
    return next;
  });

  // Mobile : 4 onglets visibles, le reste dans « Plus ».
  const primary = nav ? (nav.length > 5 ? nav.slice(0, 4) : nav) : [];
  const overflow = nav && nav.length > 5 ? nav.slice(4) : [];
  const moreActive = overflow.some((n) => n.key === active);

  return (
    <div className="v2 min-h-screen overflow-x-clip">
      <header className="sur-nuit sticky top-0 z-30 border-b">
        <div className="px-4 sm:px-6 h-16 flex items-center gap-3">
          {onBack && (
            <Button variant="ghost" size="icon" onClick={onBack} className="-ml-2 shrink-0" aria-label="Retour"><ArrowLeft className="w-4 h-4" /></Button>
          )}
          <DaftimeLogo className="h-[20px] w-auto shrink-0" />
          {title && <div className="font-medium text-sm md:text-[15px] border-l pl-3 truncate text-foreground/90">{title}</div>}
          <div className="flex-1" />
          {isStaff && search && <StaffCommand />}
          {/* Ordinateur : actions dans la barre. Téléphone : rangée sous la barre (plus rien ne pousse le compte hors écran). */}
          {actions && <div className={`hidden md:flex ${ACTIONS_CLASS}`} style={ACTIONS_STYLE}>{actions}</div>}
          {user && (
            <div className="relative shrink-0" ref={menuRef}>
              <button onClick={() => setMenu((m) => !m)} aria-label="Mon compte" aria-expanded={menu}
                className="legende h-8 w-10 rounded-[8px] bg-ciel text-nuit grid place-items-center hover:bg-ciel/85 transition">
                {initials}
              </button>
              <AnimatePresence>
                {menu && (
                  <motion.div initial={{ opacity: 0, y: -6, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: -6, scale: 0.98 }} transition={{ duration: 0.16 }}
                    className="surface absolute right-0 mt-2 w-64 p-2 z-40" onMouseLeave={() => setMenu(false)}>
                    <div className="px-3 py-2 text-xs text-muted-foreground truncate">{user.email}</div>
                    <div className="px-3 pt-1 pb-2">
                      <div className="eyebrow mb-1.5">Apparence</div>
                      <div className="grid grid-cols-3 gap-1 rounded-lg bg-muted p-1">
                        {([['light', 'Clair', Sun], ['dark', 'Sombre', Moon], ['system', 'Système', Monitor]] as const).map(([k, l, Icon]) => (
                          <button key={k} onClick={() => setTheme(k)} aria-pressed={theme === k}
                            className={`flex flex-col items-center gap-1 rounded-md py-1.5 text-[11px] transition ${theme === k ? 'bg-card shadow-[var(--shadow-card)] text-foreground font-medium' : 'text-muted-foreground hover:text-foreground'}`}>
                            <Icon className="w-3.5 h-3.5" /> {l}
                          </button>
                        ))}
                      </div>
                    </div>
                    {/* Seul chemin vers /profile : changer son mot de passe une fois connecté, sans passer par un mail. */}
                    <button onClick={() => { setMenu(false); navigate('/profile'); }} className="w-full flex items-center gap-2 px-3 py-2 rounded-md text-sm hover:bg-muted transition"><KeyRound className="w-4 h-4" /> Profil et mot de passe</button>
                    <button onClick={doSignOut} className="w-full flex items-center gap-2 px-3 py-2 rounded-md text-sm hover:bg-muted transition"><LogOut className="w-4 h-4" /> Se déconnecter</button>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          )}
        </div>
        {actions && (
          <div className="md:hidden border-t">
            <div className={`px-4 py-2 overflow-x-auto overflow-y-hidden overscroll-x-contain touch-pan-x no-scrollbar [&>*]:shrink-0 ${ACTIONS_CLASS}`} style={ACTIONS_STYLE}>{actions}</div>
          </div>
        )}
      </header>

      {nav && nav.length ? (
        <div className={`grid grid-cols-1 lg:grid-cols-[240px_1fr] ${navCompact ? 'xl:grid-cols-[64px_1fr]' : ''} lg:min-h-[calc(100vh-4rem-1px)]`}>
          <aside className="hidden lg:block border-r bg-muted/40">
            <div className="sticky top-16 max-h-[calc(100vh-4rem)] overflow-y-auto no-scrollbar px-3 pt-6 pb-10 space-y-5">
              <nav className="space-y-0.5" aria-label="Sections">
                {nav.map((item, i) => {
                  const on = item.key === active;
                  const heading = item.group && item.group !== nav[i - 1]?.group ? item.group : null;
                  const folds = !!heading && foldable.has(heading), open = isOpen(item.group);
                  // Groupe replié : ses entrées ne s'affichent pas (menu réduit aux icônes : toutes restent visibles).
                  const hidden = open ? '' : navCompact ? 'hidden xl:flex' : 'hidden';
                  return (
                    <div key={item.key}>
                      {heading && !folds && <div className={`eyebrow px-3 pb-1.5 ${i > 0 ? 'pt-5' : ''} ${navCompact ? 'xl:hidden' : ''}`}>{heading}</div>}
                      {folds && (
                        <div className={`${i > 0 ? 'pt-5' : ''} ${navCompact ? 'xl:hidden' : ''}`}>
                          <button type="button" onClick={() => toggleGroup(heading!)} aria-expanded={open} disabled={heading === activeGroup}
                            className="eyebrow w-full flex items-center justify-between px-3 pb-1.5 rounded-md enabled:hover:text-foreground transition-colors">
                            {heading}<ChevronDown className={`w-3.5 h-3.5 transition-transform ${open ? '' : '-rotate-90'} ${heading === activeGroup ? 'opacity-0' : ''}`} />
                          </button>
                        </div>
                      )}
                      <button onClick={() => onNav?.(item.key)} aria-current={on ? 'page' : undefined} title={navCompact ? item.label : undefined}
                        className={`${hidden} relative w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm text-left transition-colors ${navCompact ? 'xl:justify-center xl:px-0' : ''} ${on ? 'text-primary font-medium' : 'text-muted-foreground hover:text-foreground hover:bg-muted/70'}`}>
                        {on && <motion.span layoutId="nav-pill" className="absolute inset-0 rounded-lg bg-card shadow-[var(--shadow-card)] border" transition={{ type: 'spring', stiffness: 420, damping: 36 }} />}
                        <item.icon className="relative w-4 h-4 shrink-0" />
                        <span className={`relative min-w-0 truncate ${navCompact ? 'xl:hidden' : ''}`}>{item.label}</span>
                        {item.count != null && item.count > 0 && <span className={`relative ml-auto num text-[11px] text-muted-foreground ${navCompact ? 'xl:hidden' : ''}`}>{item.count}</span>}
                        {item.done && <Check className={`relative ml-auto w-3.5 h-3.5 text-[hsl(var(--good))] ${navCompact ? 'xl:hidden' : ''}`} aria-label="Terminé" />}
                        {item.badge && <span className={`relative ml-auto h-2 w-2 rounded-full bg-sable shadow-[0_0_0_3px_hsl(var(--sable)/0.25)] ${navCompact ? 'xl:absolute xl:right-1 xl:top-1.5' : ''}`} />}
                      </button>
                    </div>
                  );
                })}
              </nav>
              {aside && <div className={navCompact ? 'xl:hidden' : ''}>{aside}</div>}
            </div>
          </aside>
          <div className="min-w-0 px-4 sm:px-6 lg:px-8 pt-6 pb-28 lg:pb-10">
            <motion.main className={`min-w-0 w-full ${maxWidth}`} {...ENTER}>{children}</motion.main>
          </div>
        </div>
      ) : (
        <div className="px-4 sm:px-6 lg:px-8 pt-6 pb-10">
          <motion.main className={`min-w-0 w-full ${maxWidth}`} {...ENTER}>{children}</motion.main>
        </div>
      )}

      {/* Barre d'onglets mobile */}
      {nav && nav.length > 0 && (
        <nav className="lg:hidden sur-nuit fixed bottom-0 inset-x-0 z-30 border-t pb-[env(safe-area-inset-bottom)]" aria-label="Sections">
          <div className="grid" style={{ gridTemplateColumns: `repeat(${primary.length + (overflow.length ? 1 : 0)}, minmax(0, 1fr))` }}>
            {primary.map((item) => {
              const on = item.key === active;
              return (
                <button key={item.key} onClick={() => onNav?.(item.key)} aria-current={on ? 'page' : undefined}
                  className={`relative flex flex-col items-center gap-1 pt-2.5 pb-2 text-[10.5px] ${on ? 'text-primary font-medium' : 'text-muted-foreground'}`}>
                  {on && <motion.span layoutId="tab-dot" className="absolute top-0 h-[2px] w-8 bg-ciel" />}
                  <span className="relative"><item.icon className="w-5 h-5" />{item.badge && <span className="absolute -right-1 -top-0.5 h-2 w-2 rounded-full bg-sable" />}</span>
                  <span className="truncate max-w-full px-1">{item.short ?? item.label}</span>
                </button>
              );
            })}
            {overflow.length > 0 && (
              <button onClick={() => setMore(true)} className={`relative flex flex-col items-center gap-1 pt-2.5 pb-2 text-[10.5px] ${moreActive ? 'text-primary font-medium' : 'text-muted-foreground'}`}>
                {moreActive && <span className="absolute top-0 h-[2px] w-8 bg-ciel" />}
                <MoreHorizontal className="w-5 h-5" /> Plus
              </button>
            )}
          </div>
        </nav>
      )}
      <AnimatePresence>
        {more && (
          <>
            <motion.div className="lg:hidden fixed inset-0 z-40 bg-black/30" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={() => setMore(false)} />
            <motion.div className="lg:hidden fixed inset-x-0 bottom-0 z-50 max-h-[85vh] overflow-y-auto rounded-t-2xl bg-card p-4 pb-[calc(1rem+env(safe-area-inset-bottom))] shadow-2xl"
              initial={{ y: '100%' }} animate={{ y: 0 }} exit={{ y: '100%' }} transition={{ type: 'spring', stiffness: 380, damping: 38 }}>
              <div className="flex items-center justify-between mb-2"><span className="eyebrow">Plus</span><button onClick={() => setMore(false)} aria-label="Fermer" className="p-1"><X className="w-4 h-4" /></button></div>
              {overflow.map((item, i) => (
                <div key={item.key}>
                  {/* Mêmes groupes que le menu latéral, quand la liste en porte plusieurs. */}
                  {item.group && i > 0 && item.group !== overflow[i - 1]?.group && <div className="eyebrow px-3 pt-3 pb-1">{item.group}</div>}
                  <button onClick={() => { onNav?.(item.key); setMore(false); }}
                    className={`w-full flex items-center gap-3 px-3 py-3 rounded-lg text-sm ${item.key === active ? 'bg-muted font-medium' : 'hover:bg-muted'}`}>
                    <item.icon className="w-4 h-4" /> {item.label}
                  </button>
                </div>
              ))}
            </motion.div>
          </>
        )}
      </AnimatePresence>
    </div>
  );
}
