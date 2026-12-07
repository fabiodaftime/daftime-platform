// Barrière d'erreur : évite l'écran blanc si un composant enfant lève une exception au rendu.
// Affiche un message lisible (et le détail de l'erreur) au lieu de démonter tout l'arbre React.
//   <ErrorBoundary label="…">       : un bloc d'écran ;
//   <RouteErrorBoundary>             : toute l'application (App.tsx), remise à zéro à chaque changement de page.
import { Component, type ReactNode } from 'react';
import { useLocation } from 'react-router-dom';

type Props = { children: ReactNode; label?: string; page?: boolean; resetKey?: string };
type State = { error: Error | null };

export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };
  static getDerivedStateFromError(error: Error): State { return { error }; }
  componentDidCatch(error: Error) { console.error('[ErrorBoundary]', this.props.label ?? '', error); }
  // Changer de page efface l'erreur sans remonter tout l'arbre.
  componentDidUpdate(prev: Props) { if (this.state.error && prev.resetKey !== this.props.resetKey) this.setState({ error: null }); }
  render() {
    if (!this.state.error) return this.props.children;
    const detail = String(this.state.error?.message ?? this.state.error);
    const box = (
      <div role="alert" className="rounded-xl border border-bad/40 bg-bad/[0.05] p-5">
        <div className="font-semibold text-bad">{this.props.page ? 'Cette page n\'a pas pu s\'afficher' : 'Cet écran n\'a pas pu s\'afficher'}</div>
        <p className="text-sm text-muted-foreground mt-1">
          {this.props.page ? 'Recharge la page. Si ça recommence, signale-le à ton conseiller (ou à l\'équipe) avec le détail ci-dessous.' : 'Réessaie plus tard, ou signale-le à ton conseiller.'}
        </p>
        {this.props.page && (
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" onClick={() => window.location.reload()} className="h-9 rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground hover:bg-primary/90">Recharger la page</button>
            <a href="/" className="h-9 inline-flex items-center rounded-md border px-4 text-sm font-medium hover:bg-muted">Revenir à l'accueil</a>
          </div>
        )}
        <pre className="mt-3 text-xs text-muted-foreground whitespace-pre-wrap break-words max-h-40 overflow-auto">{detail}</pre>
      </div>
    );
    return this.props.page
      ? <div className="v2 min-h-screen px-4 sm:px-6 lg:px-8 pt-10"><div className="max-w-2xl">{box}</div></div>
      : box;
  }
}

/** Barrière de toute l'application : une page qui plante n'emporte pas les autres (changer de page la remet à zéro). */
export function RouteErrorBoundary({ children }: { children: ReactNode }) {
  const { pathname } = useLocation();
  return <ErrorBoundary resetKey={pathname} label="application" page>{children}</ErrorBoundary>;
}
