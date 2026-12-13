// Lockup de marque Daftime : logotype officiel + « Advisory » en mono (étiquette de la charte).
// variant 'default' (bleu nuit sur fond clair, couleur du texte courant) ou 'light' (coton, pour fond foncé).
import { DaftimeLogo } from '@/components/brand/Logo';

export function BrandLockup({
  variant = 'default',
  center = true,
  logoClass = 'h-[22px]',
  className = '',
}: {
  variant?: 'default' | 'light';
  center?: boolean;
  logoClass?: string;
  className?: string;
}) {
  const light = variant === 'light';
  return (
    <div className={`flex flex-col leading-none ${center ? 'items-center' : 'items-start'} ${light ? 'text-coton' : 'text-foreground'} ${className}`}>
      <DaftimeLogo title="Daftime Advisory" className={`${logoClass} w-auto`} />
      <span className={`legende mt-2.5 ${light ? 'text-ciel' : 'text-muted-foreground'}`}>Advisory</span>
    </div>
  );
}
