// Shell des pages internes de l'équipe : AppShell + le menu d'équipe (useStaffNav). À utiliser pour tout écran
// de pilotage, commercial ou de configuration, afin que le menu de gauche reste identique d'une page à l'autre.
// Les espaces de travail d'un dossier (cockpit, réglages, espace client) gardent leur propre menu, celui du dossier.
import type { ComponentProps } from 'react';
import { AppShell } from './AppShell';
import { useStaffNav } from './useStaffNav';

type Props = Omit<ComponentProps<typeof AppShell>, 'nav' | 'active' | 'onNav'>;

export function StaffShell(props: Props) {
  const { nav, active, onNav } = useStaffNav();
  return <AppShell {...props} nav={nav} active={active} onNav={onNav} />;
}
