// Ancienne liste « Clients — pipeline IA » : il n'y a plus qu'une liste de clients, le Portefeuille de l'accueil
// (création d'un dossier dans une fenêtre, suppression dans les réglages du dossier). L'adresse reste pour les
// signets et renvoie au Portefeuille.
import { Navigate } from 'react-router-dom';

export default function AdminClients() {
  return <Navigate to="/?view=clients" replace />;
}
