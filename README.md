# Rocket League Overlay

<img src="assets/ADRI1-Photoroom.png" alt="Logo Adri1" width="220">

Overlay Windows indépendant pour Rocket League. Le projet Fortnite est publié dans un dépôt séparé.

## Téléchargement et installation

Télécharge l’installeur Windows depuis le dossier [`download`](download/README.md), puis lance **Rocket League Overlay** depuis le menu Démarrer.

## Configuration automatique de Rocket League

Au premier lancement, l’application cherche le fichier Stats API de Rocket League dans les installations Epic Games et Steam. Si elle trouve un fichier à configurer, elle propose de le faire automatiquement. Ferme Rocket League avant d’accepter : Windows peut demander une autorisation administrateur, car le jeu est souvent installé dans `Program Files`.

L’application sauvegarde le fichier d’origine à côté sous un nom `*.adri1-backup-*.bak`, puis règle les valeurs nécessaires (`Port=49123`, `WebPort=49124` et `PacketSendRate=30`). Redémarre Rocket League après la configuration.

Si l’installation n’est pas détectée automatiquement, ou si tu as choisi « Plus tard », utilise le bouton **Configurer Stats API** dans le panneau. Il permet de sélectionner le dossier du jeu et de relancer la configuration à tout moment.

## Dépannage

- Si l’overlay ne reçoit pas de statistiques, vérifie que Rocket League a été redémarré après la configuration et qu’une partie est en cours.
- Si Steam ou Epic réinitialise le fichier après une vérification/réparation du jeu, relance **Configurer Stats API** dans le panneau.
- Pour vérifier la connexion en développement, lance `npm start` et consulte le terminal : il indique l’état de connexion à la Stats API sur le port TCP 49123.

## Développement

```bash
npm install
npm start
```

Générer l’installeur Windows : `npm run build`.
