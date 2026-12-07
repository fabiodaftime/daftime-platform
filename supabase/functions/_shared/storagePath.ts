// Une pièce ne se lit que dans le dossier de son client (audit de production du 7 déc. 2026, C47).
//
// Le moteur télécharge les pièces avec tous les droits (clé de service). Une ligne `files` d'un dossier pourrait
// pourtant porter le chemin de stockage d'un AUTRE dossier (le chemin est saisi au dépôt) : ses chiffres
// entreraient alors dans ce dossier. Règle : le chemin commence par « <client_id>/ », sans segment « .. » ;
// sinon la pièce n'est pas lue et le dit. Module pur (testé sans Deno).

export const OUTSIDE_CLIENT_REASON =
  "pièce non lue : son chemin de stockage n'est pas dans le dossier de ce client — redépose-la depuis le dossier";

export function pathBelongsToClient(path: string | null | undefined, clientId: string | null | undefined): boolean {
  const p = String(path ?? "").trim();
  const c = String(clientId ?? "").trim().toLowerCase();
  if (!p || !c) return false;
  if (!p.toLowerCase().startsWith(`${c}/`)) return false;
  const rest = p.slice(c.length + 1);
  if (!rest) return false;
  return !rest.split("/").some((seg) => seg === ".." || seg === ".");
}
