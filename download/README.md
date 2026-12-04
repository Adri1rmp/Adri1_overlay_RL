# Rocket League Overlay — téléchargement

[**Télécharger Rocket League Overlay Setup 3.0.0 pour Windows (64 bits)**](./Rocket%20League%20Overlay%20Setup%203.0.0.exe?raw=true)

## Installation

1. Télécharge le fichier `.exe` ci-dessus.
2. Ouvre-le et suis les étapes de l’installateur.
3. Lance **Rocket League Overlay** depuis le menu Démarrer.

Overlay Windows indépendant pour Rocket League. Le projet Fortnite est publié dans un dépôt séparé.

# Configurer la Stats API de Rocket League

Cette étape indique à Rocket League d'envoyer les données de match à l'overlay.
Sans elle, l'overlay ne reçoit rien pendant une partie.

## Ce qu'il faut régler

Le fichier `DefaultStatsAPI.ini` contient ces trois lignes :

```ini
[TAGame.MatchStatsExporter_TA]

Port=49123
WebPort=49124
PacketSendRate=30
```

| Clé | Valeur attendue | Rôle |
|---|---|---|
| `Port` | `49123` | Port TCP sur lequel l'overlay (`server.js`) se connecte. Ne pas changer. |
| `PacketSendRate` | **`30`** | Nombre de mises à jour envoyées par seconde. **Avec `0`, le jeu n'envoie plus rien.** |

> ⚠️ `PacketSendRate=0` désactive l'envoi des données. Si c'est la valeur dans ton fichier, l'overlay ne se mettra jamais à jour.

## Étape 1 : trouver le fichier

Le fichier se trouve dans le dossier d'installation du jeu, à cet emplacement :

```
TAGame\Config\DefaultStatsAPI.ini
```

Selon ta version du jeu :

- **Epic Games** : `C:\Program Files\Epic Games\rocketleague\TAGame\Config\DefaultStatsAPI.ini`
- **Steam** : `C:\Program Files (x86)\Steam\steamapps\common\rocketleague\TAGame\Config\DefaultStatsAPI.ini`

Si tu ne le trouves pas, ouvre la recherche Windows et tape `DefaultStatsAPI`, ou fais un clic droit sur le jeu dans Steam, puis **Gérer > Parcourir les fichiers locaux**.

## Étape 2 : modifier la valeur

1. Ferme Rocket League complètement.
2. Ouvre le Bloc-notes **en administrateur** : clique droit sur Bloc-notes > **Exécuter en tant qu'administrateur**. Sans ça, Windows refuse l'enregistrement dans `Program Files`.
3. Dans le Bloc-notes, ouvre `DefaultStatsAPI.ini` (Fichier > Ouvrir).
4. Repère la ligne `PacketSendRate=` et mets `30` :

   ```ini
   PacketSendRate=30
   ```

5. Enregistre (Ctrl+S) et ferme le fichier.

> Si Steam vérifie l'intégrité des fichiers du jeu, il peut réécrire ce fichier et remettre l'ancienne valeur. Dans ce cas, refais l'étape 2 après la vérification.

## Étape 3 : redémarrer le jeu

Le jeu lit ce fichier au lancement. Une modification faite pendant que le jeu tourne n'a aucun effet. Relance Rocket League après l'avoir enregistrée.

## Étape 4 : vérifier

1. Lance une partie.
2. Dans le dossier du projet, ouvre un terminal et lance :

   ```
   node rl-test.js
   ```

3. Tu dois voir `OK : connexion TCP établie avec la Stats API`, puis des paquets qui arrivent en continu.
4. Lance l'overlay (`npm start`). Le terminal doit afficher `[RL] Connecté à la Stats API de Rocket League (TCP 49123)`, et le panel doit passer à **RL: Connected**.

## Dépannage

| Symptôme | Cause probable | Solution |
|---|---|---|
| `ECONNREFUSED` dans `rl-test.js` | Le jeu n'est pas lancé, ou `Port=0` | Lance Rocket League. Vérifie que `Port=49123`. |
| Connecté mais aucun paquet | `PacketSendRate=0`, ou pas de partie en cours | Mets `PacketSendRate=30`, redémarre le jeu, et lance une partie. |
| La modification disparaît | Steam a réécrit le fichier | Refais l'étape 2 après la vérification Steam. |
| Impossible d'enregistrer le fichier | Pas de droits administrateur | Ouvre le Bloc-notes en administrateur. |
| Les données arrivent mais l'overlay reste vide | Overlay pas lancé ou fichiers mal placés | Lance `npm start` et vérifie que `index.html`, `overlay.js` et `style.css` sont dans `public/`. |

## Résumé

1. Ouvre `TAGame\Config\DefaultStatsAPI.ini` dans le dossier du jeu.
2. Vérifie `Port=49123` et mets `PacketSendRate=30`.
3. Enregistre en administrateur, puis redémarre Rocket League.
4. Lance une partie, puis `node rl-test.js` pour vérifier.



