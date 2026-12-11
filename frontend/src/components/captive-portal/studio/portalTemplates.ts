/**
 * Modèles de portail captif Mikxalink : pages login.html complètes, autonomes (CSS intégré, sans image
 * ni police externe, donc légères pour le routeur) et déjà reliées aux composants data-mx :
 * forfaits réels, achat en ligne, connexion par code, « Retrouver mon ticket », erreur du routeur.
 *
 * {{reseau}} est remplacé par le nom du Wi-Fi au moment d'appliquer le modèle.
 */
export interface PortalTemplate {
  id: string;
  name: string;
  description: string;
  /** Couleurs de la vignette dans la galerie. */
  swatch: [string, string, string];
  html: string;
}

const HEAD = (title: string, css: string) => `<!DOCTYPE html>
<html lang="fr">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta http-equiv="pragma" content="no-cache">
  <meta http-equiv="expires" content="-1">
  <title>${title}</title>
  <style>
${css.trim()}
  </style>
</head>`;

const BASE_CSS = `
    * { box-sizing: border-box; }
    body { margin: 0; font-family: -apple-system, "Segoe UI", Roboto, Arial, sans-serif; line-height: 1.45; }
    button, input { font: inherit; }
    [data-mx="erreur"] { display: none; }
    .mx-vide { text-align: center; opacity: .7; }`;

const CLAIR = `${HEAD('{{reseau}} — Wi-Fi', `${BASE_CSS}
    body { background: #f1f5f9; color: #0f172a; min-height: 100vh; display: flex; justify-content: center; padding: 24px 14px; }
    .carte { width: 100%; max-width: 420px; background: #fff; border-radius: 20px; padding: 26px 20px; box-shadow: 0 10px 30px rgba(15, 23, 42, .08); }
    .logo { width: 52px; height: 52px; border-radius: 14px; background: #2563eb; color: #fff; display: flex; align-items: center; justify-content: center; font-weight: 800; font-size: 22px; margin: 0 auto 10px; }
    h1 { text-align: center; font-size: 22px; margin: 0 0 4px; }
    .sous-titre { text-align: center; color: #64748b; margin: 0 0 20px; font-size: 14px; }
    .erreur { background: #fef2f2; color: #b91c1c; border-radius: 10px; padding: 10px 12px; font-size: 14px; }
    .connexion input { width: 100%; padding: 13px 14px; border: 1px solid #cbd5e1; border-radius: 12px; text-align: center; letter-spacing: 2px; font-weight: 700; margin-bottom: 10px; }
    .connexion button, .forfait button { width: 100%; border: 0; border-radius: 12px; padding: 13px; font-weight: 700; cursor: pointer; }
    .connexion button { background: #2563eb; color: #fff; }
    .separateur { text-align: center; color: #94a3b8; font-size: 13px; margin: 22px 0 12px; }
    .forfait { display: grid; grid-template-columns: 1fr auto; gap: 2px 10px; align-items: center; border: 1px solid #e2e8f0; border-radius: 14px; padding: 12px 14px; margin-bottom: 10px; }
    .forfait .duree { color: #64748b; font-size: 13px; }
    .forfait .prix { grid-row: 1 / 3; grid-column: 2; font-weight: 800; color: #2563eb; }
    .forfait button { grid-column: 1 / 3; margin-top: 8px; background: #eff6ff; color: #1d4ed8; }
    .liens { text-align: center; margin-top: 16px; font-size: 14px; }
    .liens a { color: #2563eb; }`)}
<body>
  <div class="carte">
    <div class="logo">W</div>
    <h1>{{reseau}}</h1>
    <p class="sous-titre">Connectez-vous avec le code de votre ticket</p>
    <p class="erreur" data-mx="erreur"></p>
    <form class="connexion" data-mx="connexion" data-mx-mode="code">
      <p data-mx="message" style="display:none"></p>
      <input name="code" placeholder="Code du ticket" autocomplete="off" autocapitalize="characters">
      <button type="submit">Se connecter</button>
    </form>
    <p class="separateur">Pas encore de ticket ? Achetez-le ici</p>
    <div data-mx="forfaits" data-mx-vide="Aucun forfait disponible pour le moment.">
      <div data-mx-modele class="forfait">
        <strong>{{nom}}</strong>
        <span class="prix">{{prix}}</span>
        <span class="duree">{{duree}}</span>
        <button type="button" data-mx="acheter" data-mx-forfait="{{id}}">Acheter</button>
      </div>
    </div>
    <p class="liens"><a href="#" data-mx="recuperer">Retrouver mon ticket</a></p>
  </div>
</body>
</html>
`;

const NUIT = `${HEAD('{{reseau}} — Wi-Fi', `${BASE_CSS}
    body { background: radial-gradient(circle at 20% 0%, #1e293b, #020617 70%); color: #e2e8f0; min-height: 100vh; padding: 28px 16px; }
    .page { max-width: 440px; margin: 0 auto; }
    .marque { display: flex; align-items: center; gap: 10px; margin-bottom: 22px; }
    .pastille { width: 12px; height: 12px; border-radius: 50%; background: #22d3ee; box-shadow: 0 0 14px #22d3ee; }
    .marque strong { font-size: 18px; letter-spacing: .5px; }
    h1 { font-size: 28px; line-height: 1.15; margin: 0 0 8px; }
    .accroche { color: #94a3b8; margin: 0 0 22px; }
    .erreur { background: rgba(239, 68, 68, .15); color: #fecaca; border: 1px solid rgba(239, 68, 68, .4); border-radius: 12px; padding: 10px 12px; }
    .bloc { background: rgba(255, 255, 255, .05); border: 1px solid rgba(255, 255, 255, .1); border-radius: 18px; padding: 18px; margin-bottom: 16px; }
    .bloc h2 { font-size: 15px; margin: 0 0 12px; color: #cbd5e1; }
    .connexion { display: flex; gap: 8px; }
    .connexion p { flex-basis: 100%; }
    .connexion input { flex: 1; min-width: 0; background: #0f172a; color: #fff; border: 1px solid #334155; border-radius: 12px; padding: 12px; letter-spacing: 2px; font-weight: 700; text-transform: uppercase; }
    .connexion button { background: #22d3ee; color: #020617; border: 0; border-radius: 12px; padding: 12px 16px; font-weight: 800; cursor: pointer; }
    .forfaits-grille .mx-forfaits-liste { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
    .forfait { background: #0f172a; border: 1px solid #1e293b; border-radius: 14px; padding: 14px 12px; text-align: center; }
    .forfait .nom { font-weight: 700; }
    .forfait .duree { color: #94a3b8; font-size: 13px; }
    .forfait .prix { display: block; font-size: 18px; font-weight: 800; color: #22d3ee; margin: 6px 0 10px; }
    .forfait button { width: 100%; background: transparent; color: #22d3ee; border: 1px solid #22d3ee; border-radius: 10px; padding: 9px; font-weight: 700; cursor: pointer; }
    .pied { text-align: center; font-size: 14px; }
    .pied a { color: #67e8f9; }`)}
<body>
  <div class="page">
    <div class="marque"><span class="pastille"></span><strong>{{reseau}}</strong></div>
    <h1>Internet rapide, sans engagement.</h1>
    <p class="accroche">Choisissez un forfait, payez par mobile money et connectez-vous en quelques secondes.</p>
    <p class="erreur" data-mx="erreur"></p>
    <div class="bloc">
      <h2>J'ai déjà un ticket</h2>
      <form class="connexion" data-mx="connexion" data-mx-mode="code">
        <p data-mx="message" style="display:none"></p>
        <input name="code" placeholder="Votre code" autocomplete="off" autocapitalize="characters">
        <button type="submit">Entrer</button>
      </form>
    </div>
    <div class="bloc">
      <h2>Acheter un forfait</h2>
      <div class="forfaits-grille" data-mx="forfaits" data-mx-vide="Aucun forfait disponible pour le moment.">
        <div data-mx-modele class="forfait">
          <div class="nom">{{nom}}</div>
          <div class="duree">{{duree}}</div>
          <span class="prix">{{prix}}</span>
          <button type="button" data-mx="acheter" data-mx-forfait="{{id}}">Choisir</button>
        </div>
      </div>
    </div>
    <p class="pied"><a href="#" data-mx="recuperer">Retrouver mon ticket</a></p>
  </div>
</body>
</html>
`;

const VITRINE = `${HEAD('{{reseau}} — Wi-Fi', `${BASE_CSS}
    body { background: #fff7ed; color: #1c1917; }
    .bandeau { background: linear-gradient(135deg, #f97316, #db2777); color: #fff; padding: 34px 18px 64px; text-align: center; }
    .bandeau h1 { margin: 0 0 6px; font-size: 26px; }
    .bandeau p { margin: 0; opacity: .9; }
    .contenu { max-width: 460px; margin: -44px auto 0; padding: 0 14px 30px; }
    .erreur { background: #fff; color: #b91c1c; border-left: 4px solid #dc2626; border-radius: 10px; padding: 10px 12px; box-shadow: 0 4px 14px rgba(0, 0, 0, .06); }
    .forfait { background: #fff; border-radius: 16px; padding: 14px 16px; margin-bottom: 10px; display: flex; align-items: center; gap: 12px; box-shadow: 0 4px 14px rgba(0, 0, 0, .06); }
    .forfait .infos { flex: 1; min-width: 0; }
    .forfait .nom { font-weight: 800; }
    .forfait .duree { font-size: 13px; color: #78716c; }
    .forfait .prix { font-weight: 800; color: #db2777; white-space: nowrap; }
    .forfait button { background: #1c1917; color: #fff; border: 0; border-radius: 999px; padding: 9px 14px; font-weight: 700; cursor: pointer; }
    .connexion { background: #fff; border-radius: 16px; padding: 16px; margin-top: 18px; box-shadow: 0 4px 14px rgba(0, 0, 0, .06); }
    .connexion label { display: block; font-weight: 700; margin-bottom: 8px; }
    .connexion input { width: 100%; padding: 12px; border: 2px solid #fed7aa; border-radius: 12px; text-align: center; letter-spacing: 2px; font-weight: 700; margin-bottom: 10px; }
    .connexion button { width: 100%; background: linear-gradient(135deg, #f97316, #db2777); color: #fff; border: 0; border-radius: 12px; padding: 12px; font-weight: 800; cursor: pointer; }
    .liens { text-align: center; margin-top: 16px; font-size: 14px; }
    .liens a { color: #c2410c; }`)}
<body>
  <div class="bandeau">
    <h1>{{reseau}}</h1>
    <p>Wi-Fi à petit prix, payé en un instant</p>
  </div>
  <div class="contenu">
    <p class="erreur" data-mx="erreur"></p>
    <div data-mx="forfaits" data-mx-vide="Aucun forfait disponible pour le moment.">
      <div data-mx-modele class="forfait">
        <div class="infos">
          <div class="nom">{{nom}}</div>
          <div class="duree">{{duree}}</div>
        </div>
        <span class="prix">{{prix}}</span>
        <button type="button" data-mx="acheter" data-mx-forfait="{{id}}">Acheter</button>
      </div>
    </div>
    <form class="connexion" data-mx="connexion" data-mx-mode="code">
      <label>Déjà un ticket ?</label>
      <p data-mx="message" style="display:none"></p>
      <input name="code" placeholder="Code du ticket" autocomplete="off" autocapitalize="characters">
      <button type="submit">Se connecter</button>
    </form>
    <p class="liens"><a href="#" data-mx="recuperer">Retrouver mon ticket</a></p>
  </div>
</body>
</html>
`;

const SAVANE = `${HEAD('{{reseau}} — Wi-Fi', `${BASE_CSS}
    body { background: #fefce8; color: #1a2e05; padding: 0 0 28px; }
    .haut { background: #3f6212; color: #fefce8; padding: 26px 18px 22px; border-bottom-left-radius: 28px; border-bottom-right-radius: 28px; }
    .haut h1 { margin: 0 0 4px; font-size: 24px; }
    .haut p { margin: 0; color: #d9f99d; font-size: 14px; }
    .contenu { max-width: 460px; margin: 0 auto; padding: 18px 14px 0; }
    .etapes { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; margin-bottom: 18px; }
    .etape { background: #fff; border: 1px solid #ecfccb; border-radius: 14px; padding: 10px 8px; text-align: center; font-size: 12px; }
    .etape b { display: block; width: 26px; height: 26px; line-height: 26px; margin: 0 auto 6px; border-radius: 50%; background: #ca8a04; color: #fff; }
    .erreur { background: #fef2f2; color: #b91c1c; border-radius: 12px; padding: 10px 12px; }
    h2 { font-size: 16px; margin: 18px 0 10px; }
    .forfait { background: #fff; border: 1px solid #ecfccb; border-radius: 16px; padding: 12px 14px; margin-bottom: 10px; display: flex; align-items: center; gap: 10px; }
    .forfait .infos { flex: 1; min-width: 0; }
    .forfait .nom { font-weight: 800; }
    .forfait .duree { font-size: 13px; color: #65a30d; }
    .forfait .prix { font-weight: 800; color: #a16207; white-space: nowrap; }
    .forfait button { background: #3f6212; color: #fff; border: 0; border-radius: 12px; padding: 9px 12px; font-weight: 700; cursor: pointer; }
    .connexion { background: #fff; border: 1px solid #ecfccb; border-radius: 16px; padding: 14px; }
    .connexion input { width: 100%; padding: 12px; border: 2px solid #d9f99d; border-radius: 12px; text-align: center; letter-spacing: 2px; font-weight: 700; margin-bottom: 10px; text-transform: uppercase; }
    .connexion button { width: 100%; background: #ca8a04; color: #fff; border: 0; border-radius: 12px; padding: 12px; font-weight: 800; cursor: pointer; }
    .liens { text-align: center; margin-top: 16px; font-size: 14px; }
    .liens a { color: #3f6212; font-weight: 600; }`)}
<body>
  <div class="haut">
    <h1>{{reseau}}</h1>
    <p>Le Wi-Fi du quartier, payé par mobile money</p>
  </div>
  <div class="contenu">
    <div class="etapes">
      <div class="etape"><b>1</b>Choisissez un forfait</div>
      <div class="etape"><b>2</b>Payez par mobile money</div>
      <div class="etape"><b>3</b>Vous êtes connecté</div>
    </div>
    <p class="erreur" data-mx="erreur"></p>
    <h2>Nos forfaits</h2>
    <div data-mx="forfaits" data-mx-vide="Aucun forfait disponible pour le moment.">
      <div data-mx-modele class="forfait">
        <div class="infos">
          <div class="nom">{{nom}}</div>
          <div class="duree">{{duree}}</div>
        </div>
        <span class="prix">{{prix}}</span>
        <button type="button" data-mx="acheter" data-mx-forfait="{{id}}">Payer</button>
      </div>
    </div>
    <h2>J'ai déjà un ticket</h2>
    <form class="connexion" data-mx="connexion" data-mx-mode="code">
      <p data-mx="message" style="display:none"></p>
      <input name="code" placeholder="Code du ticket" autocomplete="off" autocapitalize="characters">
      <button type="submit">Se connecter</button>
    </form>
    <p class="liens"><a href="#" data-mx="recuperer">Retrouver mon ticket</a></p>
  </div>
</body>
</html>
`;

const IDENTIFIANT = `${HEAD('{{reseau}} — Wi-Fi', `${BASE_CSS}
    body { background: linear-gradient(160deg, #ede9fe, #f8fafc 55%); color: #1e1b4b; min-height: 100vh; display: flex; justify-content: center; padding: 26px 14px; }
    .carte { width: 100%; max-width: 400px; }
    .titre { text-align: center; margin-bottom: 18px; }
    .titre h1 { margin: 0; font-size: 24px; }
    .titre p { margin: 4px 0 0; color: #6d28d9; font-size: 14px; }
    .erreur { background: #fef2f2; color: #b91c1c; border-radius: 12px; padding: 10px 12px; }
    .connexion { background: #fff; border-radius: 18px; padding: 18px; box-shadow: 0 10px 30px rgba(76, 29, 149, .1); }
    .connexion label { display: block; font-size: 13px; font-weight: 700; color: #4c1d95; margin: 0 0 5px; }
    .connexion input { width: 100%; padding: 12px 13px; border: 1px solid #ddd6fe; border-radius: 12px; margin-bottom: 12px; }
    .connexion button { width: 100%; background: #6d28d9; color: #fff; border: 0; border-radius: 12px; padding: 13px; font-weight: 800; cursor: pointer; }
    .separateur { text-align: center; color: #7c3aed; font-size: 13px; margin: 22px 0 10px; }
    .forfait { background: #fff; border-radius: 14px; padding: 11px 14px; margin-bottom: 8px; display: flex; align-items: center; gap: 10px; }
    .forfait .infos { flex: 1; min-width: 0; }
    .forfait .nom { font-weight: 700; }
    .forfait .duree { font-size: 12px; color: #64748b; }
    .forfait .prix { font-weight: 800; color: #6d28d9; white-space: nowrap; }
    .forfait button { background: #ede9fe; color: #5b21b6; border: 0; border-radius: 10px; padding: 8px 11px; font-weight: 700; cursor: pointer; }
    .liens { text-align: center; margin-top: 14px; font-size: 14px; }
    .liens a { color: #6d28d9; }`)}
<body>
  <div class="carte">
    <div class="titre">
      <h1>{{reseau}}</h1>
      <p>Connexion avec identifiant et mot de passe</p>
    </div>
    <p class="erreur" data-mx="erreur"></p>
    <form class="connexion" data-mx="connexion">
      <p data-mx="message" style="display:none"></p>
      <label>Identifiant</label>
      <input name="username" autocomplete="username" autocapitalize="none">
      <label>Mot de passe</label>
      <input name="password" type="password" autocomplete="current-password">
      <button type="submit">Se connecter</button>
    </form>
    <p class="separateur">Pas de compte ? Achetez un forfait</p>
    <div data-mx="forfaits" data-mx-vide="Aucun forfait disponible pour le moment.">
      <div data-mx-modele class="forfait">
        <div class="infos">
          <div class="nom">{{nom}}</div>
          <div class="duree">{{duree}}</div>
        </div>
        <span class="prix">{{prix}}</span>
        <button type="button" data-mx="acheter" data-mx-forfait="{{id}}">Acheter</button>
      </div>
    </div>
    <p class="liens"><a href="#" data-mx="recuperer">Retrouver mon ticket</a></p>
  </div>
</body>
</html>
`;

const LEGER = `${HEAD('{{reseau}} — Wi-Fi', `${BASE_CSS}
    body { background: #fff; color: #111; padding: 20px 14px; }
    .page { max-width: 420px; margin: 0 auto; }
    h1 { font-size: 20px; margin: 0 0 14px; border-bottom: 2px solid #111; padding-bottom: 8px; }
    .erreur { border: 1px solid #b91c1c; color: #b91c1c; padding: 8px 10px; }
    .connexion input { width: 100%; padding: 11px; border: 1px solid #111; margin-bottom: 8px; text-align: center; letter-spacing: 2px; text-transform: uppercase; }
    .connexion button { width: 100%; background: #111; color: #fff; border: 0; padding: 11px; font-weight: 700; cursor: pointer; }
    h2 { font-size: 15px; margin: 22px 0 8px; }
    .forfait { display: flex; align-items: center; gap: 8px; border-top: 1px solid #ddd; padding: 10px 0; }
    .forfait .infos { flex: 1; min-width: 0; }
    .forfait .duree { color: #555; font-size: 13px; }
    .forfait .prix { font-weight: 700; white-space: nowrap; }
    .forfait button { background: #fff; color: #111; border: 1px solid #111; padding: 7px 10px; font-weight: 700; cursor: pointer; }
    .liens { margin-top: 18px; font-size: 14px; }
    .liens a { color: #111; }`)}
<body>
  <div class="page">
    <h1>{{reseau}}</h1>
    <p class="erreur" data-mx="erreur"></p>
    <form class="connexion" data-mx="connexion" data-mx-mode="code">
      <p data-mx="message" style="display:none"></p>
      <input name="code" placeholder="Code du ticket" autocomplete="off" autocapitalize="characters">
      <button type="submit">Se connecter</button>
    </form>
    <h2>Forfaits</h2>
    <div data-mx="forfaits" data-mx-vide="Aucun forfait disponible pour le moment.">
      <div data-mx-modele class="forfait">
        <div class="infos">
          <strong>{{nom}}</strong>
          <div class="duree">{{duree}}</div>
        </div>
        <span class="prix">{{prix}}</span>
        <button type="button" data-mx="acheter" data-mx-forfait="{{id}}">Acheter</button>
      </div>
    </div>
    <p class="liens"><a href="#" data-mx="recuperer">Retrouver mon ticket</a></p>
  </div>
</body>
</html>
`;

export const PORTAL_TEMPLATES: PortalTemplate[] = [
  {
    id: 'clair',
    name: 'Clair',
    description: 'Carte centrée, connexion en premier puis forfaits. Sobre et lisible.',
    swatch: ['#f1f5f9', '#ffffff', '#2563eb'],
    html: CLAIR,
  },
  {
    id: 'nuit',
    name: 'Nuit',
    description: 'Fond sombre, forfaits en grille de deux colonnes. Moderne.',
    swatch: ['#020617', '#1e293b', '#22d3ee'],
    html: NUIT,
  },
  {
    id: 'vitrine',
    name: 'Vitrine',
    description: 'Bandeau coloré, forfaits mis en avant avant la connexion. Pour vendre.',
    swatch: ['#fff7ed', '#f97316', '#db2777'],
    html: VITRINE,
  },
  {
    id: 'savane',
    name: 'Savane',
    description: 'Tons chauds, « comment ça marche » en 3 étapes, puis forfaits. Pour expliquer aux nouveaux clients.',
    swatch: ['#fefce8', '#3f6212', '#ca8a04'],
    html: SAVANE,
  },
  {
    id: 'identifiant',
    name: 'Identifiant',
    description: 'Connexion par identifiant et mot de passe (tickets Mikhmon « user + pass »), forfaits en dessous.',
    swatch: ['#ede9fe', '#ffffff', '#6d28d9'],
    html: IDENTIFIANT,
  },
  {
    id: 'leger',
    name: 'Léger',
    description: 'Noir et blanc, très peu de style : s’affiche vite même sur les vieux téléphones.',
    swatch: ['#ffffff', '#dddddd', '#111111'],
    html: LEGER,
  },
];

function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** HTML du modèle avec le nom du Wi-Fi (les {{…}} des forfaits restent pour le composant data-mx). */
export function renderTemplate(template: PortalTemplate, networkName: string): string {
  const name = escapeHtml((networkName || '').trim() || 'Wi-Fi');
  return template.html.split('{{reseau}}').join(name);
}
