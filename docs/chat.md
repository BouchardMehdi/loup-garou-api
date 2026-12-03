# Chats temps réel — contrat back-end

Le back-end fournit les messages persistés dans PostgreSQL, leur historique HAL paginé et Socket.IO authentifié par les sessions Redis existantes. Le front Vue du collègue reste à intégrer. Les statistiques et la collection des parties terminées restent à développer.

## Canaux et autorisations

Les accès ne dépendent pas du jour ou de la nuit. PUBLIC désigne le chat des participants de la partie, y compris pour un salon privé ; aucun visiteur ou spectateur n’y accède.

| État pendant la partie | Lecture et écriture |
| --- | --- |
| Villageois ou voyante vivant | PUBLIC |
| Loup vivant | PUBLIC, WOLVES |
| Mort, quel que soit le rôle | DEAD |

Après FINISHED, tous les participants peuvent lire et écrire dans POST_GAME. Les trois anciens canaux deviennent des historiques en lecture seule, selon l’état final et le rôle : un mort conserve DEAD et ne retrouve ni PUBLIC ni WOLVES. Un vivant conserve PUBLIC, et WOLVES seulement s’il est loup. Aucune conversation avant lancement.

À l’élimination, le moteur déclenche une réévaluation de toutes les connexions abonnées à la partie. Les rooms sont choisies par le serveur ; le client n’envoie ni room ni identité. Toute diffusion relit les droits sous le même verrou PostgreSQL Game que le moteur, même si les rooms étaient déjà renseignées. Les messages, rôles, cookies, jetons et sessions ne sont pas journalisés.

## Connexion depuis le front

Utiliser `socket.io-client` 4 et les cookies du parcours [d’authentification](authentication.md). Récupérer le jeton CSRF après connexion ; sa valeur change au login. Aucun JWT ou secret de session dans le front.

```ts
import { io } from 'socket.io-client';

const socket = io(API_ORIGIN, {
  path: '/socket.io',
  transports: ['websocket'],
  withCredentials: true,
  auth: { csrfToken },
});

socket.on('connect', async () => {
  const result = await socket.timeout(5000).emitWithAck('game:subscribe', { gameId });
  if (result.ok) {
    // Restaurer les messages autorisés par HTTP et les fusionner par id.
  }
});
socket.on('chat:message', message => { /* Afficher du texte, jamais du HTML brut. */ });
socket.on('chat:access', state => { /* Remplacer les droits des canaux affichés. */ });
```

Le navigateur fournit Origin au handshake WebSocket. Il doit correspondre exactement à APP_ORIGIN. Origine absente ou différente refusée, y compris avant le handshake Socket.IO. Le polling fonctionne également lorsqu’il fournit cette origine ; l’exemple force WebSocket pour éviter le GET polling sans Origin en même origine. Nginx doit transmettre Upgrade/Connection sur `/socket.io/` (configuration déjà présente).

La connexion exige un cookie signé valide, un utilisateur existant et `auth: {csrfToken}` valide pour cette même session. Les champs supplémentaires sont refusés. Les erreurs `connect_error` portent `error.data` avec `{ok: false, code}` ; aucune donnée interne. Le middleware de session est partagé avec HTTP. Les sessions sont relues avant chaque commande et diffusion, et chaque seconde pour les connexions inactives. Leur expiration absolue programme aussi une déconnexion. Logout et renouvellement d’une session déconnectent immédiatement toutes ses connexions locales. Une panne Redis refuse l’accès ; une session ne se prolonge pas parce que la socket reste ouverte.

## Événements et accusés

Chaque commande doit fournir un callback d’accusé ou utiliser `emitWithAck`. Sans accusé, elle est ignorée. Une connexion suit une seule partie à la fois ; une nouvelle souscription valide remplace la précédente. Aucun événement de sélection arbitraire de room n’existe.

| Sens | Événement | Corps ou résultat |
| --- | --- | --- |
| Client → serveur | `game:subscribe` | `{gameId: UUID}` ; vérifie la participation et choisit les canaux |
| Client → serveur | `chat:send` | `{gameId, channel, clientMessageId, text}` |
| Serveur → participants autorisés | `chat:message` | Message persisté et projeté sans rôle ni secret |
| Serveur → connexion concernée | `chat:access` | `{gameId, channels: [{channel, canWrite}]}` après une résolution du moteur |

Accusé réussi : `{ok: true, data}`. Pour subscribe, data contient gameId et les canaux accessibles avec canWrite. Pour send, data vaut `{message, created}`. Erreur : `{ok: false, code, retryAfterMs?}`. Les événements de phase, lancement et salon listés dans les interfaces cibles ne sont pas encore émis ; continuer à relire l’état du jeu par HTTP.

Envoyer un message :

```ts
const pending = {
  gameId,
  channel: 'PUBLIC',
  clientMessageId: crypto.randomUUID(),
  text: 'Je soupçonne un loup parmi nous.',
};
const result = await socket.timeout(5000).emitWithAck('chat:send', pending);
```

Le texte est nettoyé des espaces de début/fin, de 1 à 1000 unités UTF-16 ; pas de caractères de contrôle sauf saut de ligne. Il s’agit de texte brut : le front doit l’afficher avec l’échappement normal de Vue. Un identifiant client UUID est unique par partie/canal/auteur. Conserver le même UUID et le même texte lors d’un renvoi après timeout : une seule ligne et une seule diffusion initiale, `created: false` au renvoi. Réutiliser cet UUID avec un texte différent renvoie MESSAGE_ID_CONFLICT. Les droits actuels sont vérifiés avant tout renvoi, même si le message existe déjà.

Le commit précède la diffusion et l’accusé positif. Les événements sont une livraison en direct sans garantie de rattrapage : incident réseau, processus arrêté après commit ou échec de diffusion → relire l’historique. Aucune récupération automatique de rooms ou de paquets secrets n’est activée côté Socket.IO. Après reconnexion, renouveler le jeton si nécessaire, refaire subscribe, relire les historiques autorisés et fusionner les messages par id pour éviter les doublons événement/historique/accusé. `io server disconnect` demande une nouvelle authentification/connexion explicite si la session a expiré.

## Historique HTTP

`GET /api/games/{gameId}/channels/{channel}/messages?page=1&pageSize=25`

Session obligatoire, autorisation actuelle sur le canal, `Cache-Control: no-store`. 200 HAL : page, pageSize, total, `_embedded.messages`, `_links` (self, first, last, prev/next si applicables). Page commence à 1 ; taille 1–100, 25 par défaut ; tri createdAt puis id décroissants. Page au-delà du total : liste vide. Une nouvelle insertion peut décaler les pages : fusionner par id, sans supposer un instantané entre plusieurs requêtes.

Un message contient id, gameId, channel, clientMessageId, author `{userId, username}`, text, createdAt UTC et liens vers historique/partie. Le pseudonyme est celui figé dans la participation. Aucun rôle, camp, e-mail ou identifiant de session. Les messages sont immuables ; pas de suppression ni d’édition en V1.

## Erreurs et limites

| Code | Signification |
| --- | --- |
| SESSION_INVALID | Cookie/session/CSRF invalide, révoqué ou expiré ; connexion refusée ou coupée |
| VALIDATION_ERROR | Champs, longueur, identifiants ou canal invalides |
| GAME_NOT_FOUND | Partie absente ou utilisateur extérieur ; 404 en HTTP |
| GAME_NOT_SUBSCRIBED | Faire subscribe pour cette partie avant send |
| CHANNEL_FORBIDDEN | Canal non accessible à cet état/rôle ; 403 en HTTP |
| CHANNEL_READ_ONLY | Ancien canal après fin ; écriture refusée |
| MESSAGE_ID_CONFLICT | UUID déjà utilisé avec un texte différent |
| RATE_LIMITED / CONNECTION_LIMIT | Attendre retryAfterMs si présent ; six sockets maximum par utilisateur sur cette instance |
| SERVICE_UNAVAILABLE | Limiteur ou traitement indisponible, sans détails internes |

Compteurs atomiques Redis : 60 handshakes/minute/adresse réseau du pair, 120 commandes/minute/utilisateur, 20 tentatives d’envoi/10 secondes/utilisateur, partagées entre onglets. Quatre commandes au plus en cours par connexion. Le compteur handshake utilise l’adresse du pair TCP ; derrière Nginx elle est commune au proxy, à adapter dans un lot de charge plutôt que de faire confiance à un X-Forwarded-For client. HTTP conserve sa limite générale existante. Taille maximale de paquet : 32 Kio.

## Stockage, exploitation et tests

La cinquième migration `20261203000100_create_chat` ajoute ChatMessage, son enum de quatre canaux, les clés étrangères auteur/partie, l’unicité de déduplication et l’index de lecture chronologique. Les canaux sont des valeurs fixes, sans table à administrer. Pas de purge ni de politique de conservation implicite ; à définir avant utilisation de données réelles.

Toutes les opérations sensibles utilisent le même verrou Game que les résolutions. Les messages PostgreSQL restent après redémarrage ; les sockets doivent se reconnecter et relire leurs droits. Le déploiement actuel conserve **une instance d’API**. Avant plusieurs instances, il faudra l’adaptateur Redis Socket.IO, la propagation des révocations/résolutions et les vérifications de charge ; aucune diffusion globale non autorisée ne doit remplacer ces contrôles.

Les tests couvrent permissions, historique, concurrence, deux onglets, élimination par le moteur, victoire, session révoquée/expirée, polling/WebSocket, origines et déduplication. Les tests PostgreSQL/Redis et le smoke Socket.IO de l’image runtime sont réservés aux projets Docker éphémères.

```bash
docker compose --profile test run --no-deps --rm integration node tests/smoke/chat.mjs
```

Cette commande crée/supprime ses comptes et parties synthétiques : ne pas l’utiliser sur la base de production ni sur des données locales réelles. Elle complète les smoke tests comptes et partie existants ; la CI les exécute sur ses seules bases isolées.

## Dépendances corrigées le 3 décembre 2026

Le verrou npm met à jour Engine.IO, socket.io-adapter et cross-spawn dans leurs versions compatibles. Les overrides `ws=8.23.0` et `effect=3.22.1` imposent les correctifs à leurs dépendances consommatrices sans changer de version majeure de Prisma. Ces overrides devront être réévalués lors des futures mises à jour, pas supprimés sans nouvel audit. Références : [Engine.IO](https://github.com/advisories/GHSA-v775-f652-7rv6), [ws](https://github.com/advisories/GHSA-37g9-w4hg-h9qr), [Effect](https://github.com/advisories/GHSA-7589-6fvf-x4pw), [cross-spawn](https://github.com/advisories/GHSA-ghv9-86vm-4v8m).
