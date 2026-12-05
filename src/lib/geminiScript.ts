// Calls clients (phase 57) : le script Google Apps que chaque membre de l'équipe installe UNE fois dans son compte
// Google. Toutes les 15 minutes, il cherche dans son Drive les documents « Notes par Gemini » de ses calls Google Meet
// et les envoie à la plateforme (edge function `call-intake`) avec leurs deux onglets : les notes et la TRANSCRIPTION
// complète. Rien ne passe par un outil tiers ; un document n'est envoyé qu'une fois (la plateforme ignore aussi les
// doublons). Les e-mails des invités, souvent en lien dans les notes, sont joints : ils désignent le dossier.

/** Le script, prêt à coller, avec l'adresse personnelle d'envoi de la personne. La clé part dans un en-tête, pas dans
 *  l'adresse : elle n'apparaît pas dans les journaux des requêtes. */
export function geminiScript(url: string): string {
  const u = new URL(url);
  const key = u.searchParams.get('token') ?? '';
  u.search = '';
  return `/**
 * Daftime : envoie à la plateforme les notes Gemini de tes calls Google Meet, avec la transcription complète.
 * Installation : colle ce script dans un nouveau projet sur script.google.com, À LA PLACE de tout le code existant,
 * enregistre, choisis la fonction « installer » dans la barre du haut, clique sur Exécuter et autorise l'accès.
 * Ensuite il tourne seul, toutes les 15 minutes. Version 2.
 */
const ADRESSE = '${u.toString()}';
const CLE = '${key}';                             // personnelle : ne la partage pas
const JOURS_A_REPRENDRE = 30;                    // à l'installation : les calls des 30 derniers jours
const IGNORER = ['hebdo', 'weekly', 'interne'];  // réunions d'équipe (mots du titre) : jamais envoyées

function installer() {
  ScriptApp.getProjectTriggers().forEach(function (t) { ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('envoyerNotesGemini').timeBased().everyMinutes(15).create();
  PropertiesService.getUserProperties().deleteAllProperties();
  envoyerNotesGemini();
}

function envoyerNotesGemini() {
  const props = PropertiesService.getUserProperties();
  const debut = Date.now();
  const envoyes = JSON.parse(props.getProperty('envoyes') || '{}');
  const depuis = Number(props.getProperty('depuis')) || debut - JOURS_A_REPRENDRE * 864e5;
  const fichiers = DriveApp.searchFiles("mimeType = 'application/vnd.google-apps.document' and title contains 'Gemini'"
    + " and 'me' in owners and modifiedDate > '" + new Date(depuis).toISOString().slice(0, 19) + "'");
  let fini = true;
  while (fichiers.hasNext()) {
    if (Date.now() - debut > 4.5 * 60e3) { fini = false; break; }   // la suite au prochain passage
    const f = fichiers.next();
    const id = f.getId(), nom = f.getName(), modifie = f.getLastUpdated().getTime();
    if (envoyes[id] || !/notes (par|by|de) gemini/i.test(nom)) continue;
    if (debut - modifie < 5 * 60e3) continue;                        // Gemini écrit encore
    if (IGNORER.some(function (m) { return nom.toLowerCase().indexOf(m) >= 0; })) { envoyes[id] = modifie; continue; }
    const notes = [], transcription = [], emails = [];
    const lire = function (onglets) {
      onglets.forEach(function (o) {
        const corps = o.asDocumentTab().getBody();
        if (/transcri/i.test(o.getTitle())) transcription.push(corps.getText());
        else {
          notes.push(corps.getText());
          // Invités affichés en « puces personne » : leur e-mail désigne le dossier du client.
          let puce = corps.findElement(DocumentApp.ElementType.PERSON);
          while (puce) { emails.push(puce.getElement().asPerson().getEmail()); puce = corps.findElement(DocumentApp.ElementType.PERSON, puce); }
          const texte = corps.editAsText();
          texte.getTextAttributeIndices().forEach(function (i) {
            const lien = texte.getLinkUrl(i);
            if (lien && lien.indexOf('mailto:') === 0) emails.push(lien.slice(7));
          });
        }
        lire(o.getChildTabs());
      });
    };
    lire(DocumentApp.openById(id).getTabs());
    const r = UrlFetchApp.fetch(ADRESSE, {
      method: 'post', contentType: 'application/json', muteHttpExceptions: true, headers: { 'x-call-token': CLE },
      payload: JSON.stringify({ source: 'gemini', id: id, title: nom, created_at: f.getDateCreated().toISOString(),
        notes: notes.join('\\n\\n'), transcript: transcription.join('\\n\\n'), emails: emails }),
    });
    const code = r.getResponseCode();
    if (code < 300 || code === 422) envoyes[id] = modifie;           // 422 : rien à analyser dans ce document
    else console.warn(nom + ' : ' + code + ' ' + r.getContentText().slice(0, 300));
  }
  if (fini) {
    Object.keys(envoyes).forEach(function (k) { if (envoyes[k] < debut - 3 * 864e5) delete envoyes[k]; });
    props.setProperty('depuis', String(debut - 2 * 864e5));
  }
  props.setProperty('envoyes', JSON.stringify(envoyes));
}
`;
}
