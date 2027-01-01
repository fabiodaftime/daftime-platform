import { lazy, Suspense, useEffect } from "react";
// Landing pub en EAGER (dans le bundle principal) : pas d'aller-retour réseau supplémentaire au
// chargement de la page qui reçoit le trafic pub → meilleur FCP/LCP. Depuis le 28/09/2026 c'est /ecommerce-2
// (seule LP en diffusion) ; /ecommerce passe en chargement à la demande.
import LandingEcommerce2 from "./pages/LandingEcommerce2";
const LandingEcommerce = lazy(() => import("./pages/LandingEcommerce"));
import { Toaster as Sonner } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Routes, Route } from "react-router-dom";
import { AuthProvider } from "@/hooks/useAuth";
import { ProtectedRoute } from "@/components/ProtectedRoute";
import { AppLoading } from "@/components/layout/AppLoading";
import { RouteTitle } from "@/components/layout/RouteTitle";
import { RouteErrorBoundary } from "@/components/generic/ErrorBoundary";
import { ConfirmHost } from "@/components/common/ConfirmDialog";

// Pages principales du front v2 : chargées en tâche de fond dès que le navigateur est libre, pour que le passage
// d'une page à l'autre soit immédiat (pas d'écran d'attente le temps de télécharger la page).
const load = {
  Index: () => import("./pages/Index"),
  Auth: () => import("./pages/Auth"),
  Welcome: () => import("./pages/Welcome"),
  ClientSpace: () => import("./pages/ClientSpace"),
  AdminClientCockpit: () => import("./pages/admin/AdminClientCockpit"),
};
function usePrefetchPages() {
  useEffect(() => {
    const run = () => Object.values(load).forEach((f) => f().catch(() => { /* réessayé à la navigation */ }));
    const w = window as Window & { requestIdleCallback?: (cb: () => void) => number };
    if (w.requestIdleCallback) w.requestIdleCallback(run); else setTimeout(run, 1200);
  }, []);
}
// Pages en lazy-loading : chaque route devient un chunk séparé (chargé à la demande).
// → la landing ne télécharge plus toute l'app (dashboards, admin, recharts…), d'où un FCP/LCP bien plus rapide.
const Index = lazy(load.Index);
const MentionsLegales = lazy(() => import("./pages/MentionsLegales"));
const Confidentialite = lazy(() => import("./pages/Confidentialite"));
const Depot = lazy(() => import("./pages/Depot")); // dépôt de documents sans compte (phase 59)
const Desinscription = lazy(() => import("./pages/Desinscription")); // désinscription des mails de séquence, sans compte (phase 73)
const Analyse = lazy(() => import("./pages/Analyse")); // analyse privée d'un restaurant prospecté, sans compte (phase 93)
const ProspectionImpression = lazy(() => import("./pages/ProspectionImpression")); // tournée papier : analyses à imprimer
const ShopifyInstall = lazy(() => import("./pages/ShopifyInstall"));
const ConnectFoodics = lazy(() => import("./pages/ConnectFoodics")); // caisse Foodics en direct (phase 62)
const ConnectAirwallex = lazy(() => import("./pages/ConnectAirwallex")); // retour d'Airwallex, compte relié en OAuth partenaire
const ConnectEnableBanking = lazy(() => import("./pages/ConnectEnableBanking")); // retour d'Enable Banking, banque portugaise reliée
const ConnectFinverse = lazy(() => import("./pages/ConnectFinverse")); // retour de Finverse, banque de Hong Kong reliée
const ConnectCloudbeds = lazy(() => import("./pages/ConnectCloudbeds")); // retour de Cloudbeds, hôtel relié (logiciel hôtelier)
const ConnectLean = lazy(() => import("./pages/ConnectLean")); // retour de la banque, connexion Lean en open finance (phase 64)
const Welcome = lazy(load.Welcome);
const Auth = lazy(load.Auth);
const ResetPassword = lazy(() => import("./pages/ResetPassword"));
const UpdatePassword = lazy(() => import("./pages/UpdatePassword"));
const Profile = lazy(() => import("./pages/Profile"));
// Anciens tableaux de bord sur mesure (/dashboard-…/:id) : retirés du site, une seule page les remplace.
const LegacyDashboardRetired = lazy(() => import("./pages/LegacyDashboardRetired"));
// Outils d'équipe des anciens tableaux (imports PC Group, saisies Digit, diagnostics, import Labarile) : retirés avec eux,
// leur code embarquait les mêmes chiffres.
const LEGACY_TOOL_PATHS = ["/admin/pcgroup-diagnostics", "/admin/pcgroup-entities", "/admin/entity-inputs", "/admin/data-sources", "/admin/csv-import", "/admin/labarile-import"];
const LEGACY_DASHBOARD_PATHS = [
  "/dashboard/:id",
  "/dashboard-bocuse/:id",
  "/dashboard-labarile/:id",
  "/dashboard-richissime/:id",
  "/dashboard-cwp-pl-2025/:id",
  "/dashboard-nowmade/:id",
  "/dashboard-prime-circle/:id",
  "/dashboard-prime-circle-agency/:id",
  "/dashboard-digit/:id",
  "/dashboard-digit-core/:id",
  "/dashboard-spy/:id",
  "/dashboard-comment/:id",
  "/dashboard-pc-group/:id",
  "/dashboard-nexus/:id",
  "/dashboard-hotel-x/:id",
  "/dashboard-skalis/:id",
  "/dashboard-ampfora/:id",
];
const CompanyForm = lazy(() => import("./pages/CompanyForm"));
const AdminUsers = lazy(() => import("./pages/AdminUsers"));
const AdminDataroomUpload = lazy(() => import("./pages/AdminDataroomUpload"));
const AdminClients = lazy(() => import("./pages/admin/AdminClients"));
const AdminClientCockpit = lazy(load.AdminClientCockpit);
const AdminClientSettings = lazy(() => import("./pages/admin/AdminClientSettings"));
const AdminAdvisors = lazy(() => import("./pages/admin/AdminAdvisors"));
const AdminActivities = lazy(() => import("./pages/admin/AdminActivities"));
const AdminCatalog = lazy(() => import("./pages/admin/AdminCatalog"));
const AdminProspects = lazy(() => import("./pages/admin/AdminProspects"));
const ClientSpace = lazy(load.ClientSpace);
const HubHk = lazy(() => import("./hub-hk/HubHk")); // hub commercial et marketing Hong Kong (phase 72)
const NotFound = lazy(() => import("./pages/NotFound"));

const queryClient = new QueryClient();

const PageLoader = () => <AppLoading />;

const App = () => {
  usePrefetchPages();
  return (
  <QueryClientProvider client={queryClient}>
    <TooltipProvider>
      <Sonner />
      <ConfirmHost />
      <BrowserRouter future={{ v7_startTransition: true }}>
        <RouteTitle />
        <AuthProvider>
          <RouteErrorBoundary>
          <Suspense fallback={<PageLoader />}>
          <Routes>
            <Route path="/ecommerce" element={<LandingEcommerce />} />
            <Route path="/ecommerce-f" element={<LandingEcommerce advisor="fred" />} />
            <Route path="/ecommerce-2" element={<LandingEcommerce2 />} />
            <Route path="/ecommerce-2-f" element={<LandingEcommerce2 advisor="fred" />} />
            <Route path="/mentions-legales" element={<MentionsLegales />} />
            <Route path="/confidentialite" element={<Confidentialite />} />
            <Route path="/depot/:token" element={<Depot />} />
            <Route path="/desinscription" element={<Desinscription />} />
            <Route path="/analyse/:token" element={<Analyse />} />
            <Route path="/prospection/impression" element={<ProtectedRoute requireStaff><ProspectionImpression /></ProtectedRoute>} />
            <Route path="/shopify" element={<ShopifyInstall />} />
            <Route path="/connect/foodics" element={<ProtectedRoute><ConnectFoodics /></ProtectedRoute>} />
            <Route path="/connect/foodics/callback" element={<ProtectedRoute><ConnectFoodics callback /></ProtectedRoute>} />
            <Route path="/connect/airwallex/callback" element={<ProtectedRoute><ConnectAirwallex /></ProtectedRoute>} />
            <Route path="/connect/enablebanking/callback" element={<ProtectedRoute><ConnectEnableBanking /></ProtectedRoute>} />
            <Route path="/connect/finverse/callback" element={<ProtectedRoute><ConnectFinverse /></ProtectedRoute>} />
            <Route path="/connect/cloudbeds/callback" element={<ProtectedRoute><ConnectCloudbeds /></ProtectedRoute>} />
            <Route path="/connect/lean/callback" element={<ProtectedRoute><ConnectLean /></ProtectedRoute>} />
            <Route path="/connect/lean/callback/echec" element={<ProtectedRoute><ConnectLean failed /></ProtectedRoute>} />
            <Route path="/bienvenue" element={<Welcome />} />
            <Route path="/auth" element={<Auth />} />
            <Route path="/auth/reset-password" element={<ResetPassword />} />
            <Route path="/auth/update-password" element={<UpdatePassword />} />
            <Route 
              path="/profile" 
              element={
                <ProtectedRoute>
                  <Profile />
                </ProtectedRoute>
              } 
            />
            <Route path="/" element={<Index />} />
            {/* Anciens tableaux de bord sur mesure : retirés du site le 7 déc. 2026 (chiffres écrits dans le code public). */}
            {LEGACY_DASHBOARD_PATHS.map((path) => (
              <Route key={path} path={path} element={<LegacyDashboardRetired />} />
            ))}
            {LEGACY_TOOL_PATHS.map((path) => (
              <Route key={path} path={path} element={<ProtectedRoute requireStaff><LegacyDashboardRetired tool /></ProtectedRoute>} />
            ))}
            <Route
              path="/admin/company/:id"
              element={
                <ProtectedRoute requireSuperAdmin>
                  <CompanyForm />
                </ProtectedRoute>
              } 
            />
            <Route 
              path="/admin/users" 
              element={
                <ProtectedRoute requireSuperAdmin>
                  <AdminUsers />
                </ProtectedRoute>
              } 
            />
            <Route
              path="/admin/prospects"
              element={
                <ProtectedRoute requireAllClients>
                  <AdminProspects />
                </ProtectedRoute>
              }
            />
            <Route
              path="/admin/dataroom-upload"
              element={
                <ProtectedRoute requireSuperAdmin>
                  <AdminDataroomUpload />
                </ProtectedRoute>
              }
            />
            <Route
              path="/admin/clients"
              element={
                <ProtectedRoute requireStaff>
                  <AdminClients />
                </ProtectedRoute>
              }
            />
            <Route
              path="/admin/clients/:id"
              element={
                <ProtectedRoute requireStaff>
                  <AdminClientCockpit />
                </ProtectedRoute>
              }
            />
            <Route
              path="/admin/clients/:id/settings"
              element={
                <ProtectedRoute requireStaff>
                  <AdminClientSettings />
                </ProtectedRoute>
              }
            />
            <Route
              path="/admin/advisors"
              element={
                <ProtectedRoute requireSuperAdmin>
                  <AdminAdvisors />
                </ProtectedRoute>
              }
            />
            <Route
              path="/admin/activities"
              element={
                <ProtectedRoute requireSuperAdmin>
                  <AdminActivities />
                </ProtectedRoute>
              }
            />
            <Route
              path="/admin/activities/:id"
              element={
                <ProtectedRoute requireSuperAdmin>
                  <AdminCatalog />
                </ProtectedRoute>
              }
            />
            <Route
              path="/client/:id"
              element={
                <ProtectedRoute>
                  <ClientSpace />
                </ProtectedRoute>
              }
            />
            <Route path="/hub-hk/*" element={<HubHk />} />
            <Route path="*" element={<NotFound />} />
          </Routes>
          </Suspense>
          </RouteErrorBoundary>
        </AuthProvider>
      </BrowserRouter>
    </TooltipProvider>
  </QueryClientProvider>
);
};

export default App;
