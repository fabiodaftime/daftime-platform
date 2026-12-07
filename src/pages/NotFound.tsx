// Adresse inconnue : page de la charte (v2, tutoiement), avec un chemin de retour.
import { Link, useLocation } from "react-router-dom";
import { useEffect } from "react";
import daftimeLogo from "@/assets/daftime-logo-trans.png";
import { useV2Theme } from "@/components/layout/theme";
import { Button } from "@/components/ui/button";

const NotFound = () => {
  const location = useLocation();
  useV2Theme();

  useEffect(() => {
    console.error("404 : adresse inconnue", location.pathname);
  }, [location.pathname]);

  return (
    <div className="v2 min-h-screen">
      <header className="glass sticky top-0 z-30 border-b">
        <div className="px-4 sm:px-6 lg:px-8 h-16 flex items-center">
          <img src={daftimeLogo} alt="Daftime" className="logo-auto h-[20px] w-auto shrink-0" />
        </div>
      </header>
      <main className="px-4 sm:px-6 lg:px-8 pt-10 pb-10">
        <div className="max-w-lg space-y-3">
          <span className="eyebrow">Erreur 404</span>
          <h1 className="text-2xl font-semibold tracking-tight">Cette page n'existe pas</h1>
          <p className="text-sm text-muted-foreground">
            L'adresse <span className="font-mono text-foreground break-all">{location.pathname}</span> ne mène à rien. Le lien est peut-être ancien ou incomplet.
          </p>
          <Button asChild className="mt-2"><Link to="/">Revenir à l'accueil</Link></Button>
        </div>
      </main>
    </div>
  );
};

export default NotFound;
