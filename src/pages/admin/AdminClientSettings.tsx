// Les réglages d'un dossier vivent dans le menu du dossier (onglet « Réglages » du cockpit, ClientSettingsPanel).
// L'adresse /admin/clients/:id/settings reste pour les signets et les liens existants, et y renvoie.
import { Navigate, useParams } from 'react-router-dom';

export default function AdminClientSettings() {
  const { id } = useParams<{ id: string }>();
  return <Navigate to={`/admin/clients/${id}?tab=settings`} replace />;
}
