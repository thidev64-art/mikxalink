/**
 * Composants fonctionnels Mikxalink insérables depuis le studio de code.
 * Le HTML et les classes sont libres : seuls les attributs data-mx portent le comportement
 * (forfaits réels, achat, connexion RouterOS, récupération de ticket).
 */
export interface PortalComponentSnippet {
  id: string;
  label: string;
  description: string;
  code: string;
}

export const PORTAL_COMPONENT_SNIPPETS: PortalComponentSnippet[] = [
  {
    id: 'forfaits',
    label: 'Liste des forfaits',
    description:
      "Affiche les forfaits réellement en vente sur ce routeur. Le bloc data-mx-modele est répété pour chaque forfait : {{nom}}, {{prix}}, {{duree}}, {{description}}, {{debit}}, {{id}}.",
    code: `<div data-mx="forfaits" data-mx-vide="Aucun forfait disponible pour le moment.">
  <div data-mx-modele class="forfait">
    <strong>{{nom}}</strong>
    <span>{{duree}}</span>
    <span class="prix">{{prix}}</span>
    <button type="button" data-mx="acheter" data-mx-forfait="{{id}}">Acheter</button>
  </div>
</div>
`,
  },
  {
    id: 'acheter',
    label: "Bouton d'achat",
    description:
      "Ouvre le paiement Mikxalink. Sans data-mx-forfait, le client choisit son forfait dans la liste.",
    code: `<button type="button" data-mx="acheter">Acheter un ticket Wi-Fi</button>
`,
  },
  {
    id: 'connexion-code',
    label: 'Connexion par code',
    description: 'Formulaire de connexion avec un code unique (ticket voucher). Mot de passe haché en CHAP par Mikxalink.',
    code: `<form data-mx="connexion" data-mx-mode="code">
  <p data-mx="message" style="display:none"></p>
  <input name="code" placeholder="Votre code Wi-Fi" autocomplete="off" autocapitalize="characters">
  <button type="submit">Se connecter</button>
</form>
`,
  },
  {
    id: 'connexion-identifiants',
    label: 'Connexion identifiant + mot de passe',
    description: 'Formulaire de connexion avec identifiant et mot de passe séparés.',
    code: `<form data-mx="connexion">
  <p data-mx="message" style="display:none"></p>
  <input name="username" placeholder="Identifiant" autocomplete="username">
  <input name="password" type="password" placeholder="Mot de passe" autocomplete="current-password">
  <button type="submit">Se connecter</button>
</form>
`,
  },
  {
    id: 'recuperer',
    label: 'Récupérer mon ticket',
    description: "Retrouver un ticket : acheté chez un vendeur (reconnexion du même téléphone) ou payé en ligne (commande).",
    code: `<a href="#" data-mx="recuperer">Retrouver mon ticket</a>
`,
  },
  {
    id: 'erreur',
    label: "Message d'erreur du routeur",
    description: 'Affiche le message du routeur (code invalide, session expirée…). Masqué quand il n’y a pas d’erreur.',
    code: `<p class="erreur" data-mx="erreur"></p>
`,
  },
];
