<div align="center">
  <img src="assets/ADRI1-Photoroom.png" alt="Logo Adri1" width="180">

  # Adri1 Overlay

  **Un overlay Rocket League pour tes diffusions et tournois.**

  Panneau de contrôle et habillage OBS réunis dans une application Windows indépendante.
</div>

---

## Fonctionnalités

- Affichage du score, du chronomètre, de la manche et du format de série.
- Personnalisation des équipes, des joueurs et de leurs logos.
- Gestion des couleurs et inversion des côtés.
- Prévisualisation de l’overlay depuis le panneau de contrôle.
- Connexion aux statistiques de Rocket League via la Stats API.
- Configuration guidée de la Stats API au premier lancement.

## Télécharger

Récupère l’installateur Windows 64 bits dans le dossier [Téléchargement](download/README.md), puis lance `Adri1 Overlay Setup 4.0.0.exe`.

Après l’installation, ouvre **Adri1 Overlay** depuis le menu Démarrer.

## Utiliser avec OBS

1. Lance Adri1 Overlay.
2. Configure les équipes et les informations du match dans le panneau.
3. Dans OBS, ajoute une **Source navigateur**.
4. Utilise l’adresse `http://localhost:3000` et règle la taille sur **1920 × 1080**.
5. Lance Rocket League. L’overlay se met à jour lorsque l’application reçoit les statistiques du jeu.

Le panneau affiche l’état de connexion à Rocket League. L’adresse de l’overlay est aussi indiquée dans le panneau.

## Configurer Rocket League

Au premier démarrage, l’application cherche le fichier de configuration Stats API dans les installations Epic Games et Steam. Si elle le trouve, elle propose de le configurer automatiquement.

- Ferme Rocket League avant la configuration.
- Windows peut demander une autorisation administrateur si le jeu est installé dans `Program Files`.
- La configuration crée une sauvegarde du fichier d’origine à côté de celui-ci.
- Redémarre Rocket League une fois l’opération terminée.

Si le jeu n’est pas détecté, ou si tu as reporté la configuration, clique sur **Configurer Stats API** dans le panneau et sélectionne le dossier du jeu.

## Dépannage

**L’overlay reste vide ou ne reçoit pas de statistiques**

Vérifie que Rocket League a redémarré après la configuration, qu’une partie est en cours et que le panneau indique une connexion active.

**La connexion ne fonctionne plus après une réparation du jeu**

Steam ou Epic peut réinitialiser le fichier Stats API. Relance **Configurer Stats API** depuis le panneau.

**Vérifier la Stats API en développement**

```bash
npm run test:stats-api
```

Cette commande vérifie la connexion locale sur le port TCP `49123`.

## Développement

Prérequis : Windows et Node.js avec npm.

```bash
git clone https://github.com/Adri1rmp/Adri1_overlay_RL.git
cd Adri1_overlay_RL
npm install
npm start
```

Pour créer l’installateur Windows 64 bits :

```bash
npm run build
```

## Structure du projet

```text
├── assets/          # Logo et icône de l’application
├── control-panel/   # Interface de contrôle
├── download/        # Installateur Windows et instructions
├── public/          # Overlay affiché dans OBS
├── scripts/         # Configuration et diagnostic Stats API
├── main.js          # Démarrage de l’application Electron
├── server.js        # Serveur local et communication avec Rocket League
└── package.json     # Dépendances et commandes npm
```

## Signaler un problème

Ouvre une [issue GitHub](../../issues) en indiquant ta version de Windows, les étapes pour reproduire le problème et ce qui s’affiche dans le panneau.

---

*Adri1 Overlay est un projet indépendant et n’est ni affilié à Rocket League, Psyonix ou Epic Games, ni approuvé par eux.*

