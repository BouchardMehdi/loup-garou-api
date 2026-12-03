# Consignes communes aux agents — Loup-Garou API

Ce document s'adresse à Codex et à Claude Code. Le projet est réalisé en binôme pour un cours de développement back-end. Les développeurs doivent comprendre le code et pouvoir justifier les choix à l'oral.

## Synchronisation obligatoire

- `AGENTS.md` et `CLAUDE.md` doivent toujours avoir un contenu strictement identique.
- Toute modification de l'un doit être reproduite dans l'autre, y compris les commentaires, dans le même commit.
- Lire les deux fichiers avant de travailler. En cas de divergence, examiner le diff et l'historique ; ne pas écraser silencieusement les changements du collègue.
- Documenter les décisions validées dans les sections correspondantes. Inscrire les idées et évolutions non validées dans les commentaires HTML de la section finale, avec date, statut et contexte.
- Un commentaire d'évolution est une note de suivi, pas une autorisation d'implémenter une fonctionnalité.
- À chaque modification de ces consignes, vérifier l'égalité exacte des deux fichiers.

## État et périmètre

- Nom provisoire : Loup-Garou API. Dépôt GitHub : `BouchardMehdi/loup-garou-api`.
- Le socle et les comptes sont implémentés : inscription, sessions Redis, déconnexion et profil privé. Salons et participations sont également implémentés ; lancement et rôles initiaux sont disponibles ; actions, résolution des phases et victoire sont disponibles ; chats Socket.IO et historiques de messages sont disponibles ; historique des parties et statistiques restent à développer.
- La stack ci-dessous est validée. Consulter back/package.json, le README et deploy.md pour les versions, commandes et procédures disponibles.
- Ne pas démarrer une nouvelle étape de développement sur la seule base de ce document : respecter la demande en cours.
- Communiquer et écrire la documentation en français. Utiliser l'anglais pour les identifiants de code et des noms cohérents dans l'API.

## Fonctionnalités validées

- Comptes utilisateurs : inscription, connexion et déconnexion.
- Salons publics listés et salons privés accessibles par code.
- Lancement par le créateur du salon et attribution aléatoire, confidentielle des rôles.
- Trois rôles de départ : villageois, loup-garou et voyante.
- Alternance jour/nuit, actions nocturnes, votes, éliminations et détection de victoire.
- Historique des parties et statistiques simples.
- Trois chats distincts pendant la partie, en temps réel, puis un canal commun d’après-partie.
- Prévoir l'ajout ultérieur de rôles inventés et exclusifs ; leurs pouvoirs et règles restent à définir avec les développeurs.

## Règles de la première version

- Source de vérité fonctionnelle : `docs/specifications.md` ; MCD : `docs/data-model.md` ; interfaces futures : `docs/interfaces.md` ; conformité : `docs/requirements.md`.
- Ces documents décrivent le jeu cible. Les lots comptes, salons, lancement et moteur sont disponibles ; consulter `docs/authentication.md`, `docs/lobbies.md`, `docs/game-start.md`, `docs/game-engine.md` et `docs/chat.md` pour les contrats implémentés et exemples pour le front.
- 6 à 12 joueurs ; une voyante, un loup pour 6–7 joueurs, deux pour 8–10 et trois pour 11–12, autres joueurs villageois.
- Victoire du village sans loup vivant ; victoire des loups à parité ou majorité des vivants. Les morts partagent le résultat de leur camp.
- Départ de nuit, puis débat et vote. Durées entières réglables de 30 à 300 secondes ; valeurs initiales débat/vote/nuit : 180/60/60.
- Nuit et vote se terminent dès validation de tous les acteurs attendus, ou à l'échéance ; le débat garde sa durée. Choix définitifs, abstention possible, action manquante sans effet.
- Vote du village et choix des loups : maximum unique uniquement ; égalité ou absence de voix = aucune victime. Pas de cible soi-même, pas de cible loup pour les loups.
- La voyante peut découvrir le rôle exact d'un autre vivant, uniquement pour elle. Les éliminations ne révèlent pas les rôles au village avant la fin.
- Les déconnexions ne suppriment pas la participation ni n'arrêtent les délais ; restaurer l'état autorisé à la reconnexion.
- Une partie par salon en V1 ; aucun nouveau participant ni réglage après lancement. Les conventions complémentaires et scénarios d'acceptation sont dans les spécifications.

## Règles impératives des chats

Les accès sont indépendants de la phase jour/nuit. Le chat public est commun aux participants de la partie, même pour un salon privé.

| État et rôle | Public | Loups-garous | Morts |
| --- | --- | --- | --- |
| Villageois vivant | Oui | Non | Non |
| Voyante vivante | Oui | Non | Non |
| Loup-garou vivant | Oui | Oui | Non |
| Mort, quel que soit son rôle | Non | Non | Oui |

- Appliquer ces règles à la lecture de l'historique, à l'envoi et à la réception en temps réel.
- Vérifier l'identité, l'appartenance à la partie, l'état et le rôle côté serveur. Le client ne choisit jamais librement ses rooms.
- À l'élimination, retirer toutes les connexions du joueur des canaux des vivants et autoriser uniquement celui des morts.
- Réévaluer les accès après reconnexion ; une ancienne connexion ou session ne doit pas conserver des droits périmés.
- Avant-partie : aucun chat prévu en V1 ; spectateurs exclus. Après-partie : révéler les rôles aux seuls participants et ouvrir POST_GAME à tous ces participants. Les trois anciens canaux deviennent des historiques en lecture seule, accessibles selon le rôle et l’état final du joueur ; un mort ne retrouve pas les canaux des vivants.

## Stack validée

| Usage | Technologie |
| --- | --- |
| Langage et serveur | TypeScript, Node.js LTS, Express.js |
| Données et ORM | PostgreSQL, Prisma, migrations versionnées |
| Temps réel | Socket.IO |
| Validation des entrées | Zod pour HTTP et les événements Socket.IO |
| Authentification | Sessions serveur dans Redis, cookie HttpOnly, hachage Argon2id |
| Cache | Redis, notamment pour les statistiques publiques |
| API et documentation | REST avec HAL, OpenAPI et Swagger UI |
| Tests | Vitest, Supertest, client Socket.IO pour les tests temps réel |
| Charge | k6 pour HTTP ; stratégie de charge Socket.IO à définir |
| Conteneurs | Docker et Docker Compose |
| CI/CD et images | GitHub Actions et GitHub Container Registry |
| Répartition de charge | Nginx |
| Observabilité | OpenTelemetry, Jaeger et logs structurés |

- Redis sert aussi à l'adaptateur Socket.IO lorsque plusieurs instances sont déployées. Configurer l'affinité des sessions si le transport long-polling est conservé.
- PostgreSQL conserve les données durables, dont les messages. Ne pas utiliser la mémoire d'une instance comme seule source de vérité des parties en déploiement multiple.
- Fixer des versions compatibles et committer le verrou npm. Overrides de sécurité ws=8.23.0 et effect=3.22.1 : conserver leurs correctifs ou les réévaluer avec audit et tests ; voir docs/chat.md.

## Architecture et fiabilité

- Une seule application back-end modulaire : comptes, salons, moteur de jeu, chat et historique/statistiques.
- Séparer les routes HTTP, les événements Socket.IO, les règles métier et l'accès aux données. HTTP et Socket.IO réutilisent les mêmes règles d'autorisation.
- Le serveur est l'arbitre : il calcule rôles, phases, actions valides, éliminations et victoire.
- Préserver la cohérence lors de requêtes simultanées et de doublons : transactions, contraintes et contrôle des transitions à prévoir.
- Protéger les informations secrètes dans les réponses, événements, caches, traces et logs. Chaque destinataire reçoit uniquement les informations autorisées.
- Conserver le moteur de jeu testable indépendamment du réseau et extensible pour les futurs rôles, sans construire un système de plugins prématuré.

## Sécurité et vérification

- Ne jamais committer de secrets, de mots de passe ni de fichiers `.env`. Fournir uniquement un `.env.example` sans valeurs sensibles lorsque nécessaire.
- Valider les entrées, limiter les requêtes et messages, configurer les origines autorisées et protéger les requêtes authentifiées par cookie contre les attaques CSRF.
- Vérifier les autorisations côté serveur pour chaque action sensible, y compris les actions en temps réel.
- Tester les règles métier modifiées : accès aux chats, confidentialité des rôles, votes, éliminations, transitions, victoire et concurrence selon la portée du changement.
- Exécuter les vérifications pertinentes disponibles : types, lint et tests. Ne pas annoncer un test réussi s'il n'a pas été exécuté ; indiquer ce qui manque.
- Garder OpenAPI, les schémas d'architecture et les instructions de lancement cohérents avec l'implémentation.

## Travail en binôme et Git

- Examiner le statut Git et les instructions du dépôt avant toute modification.
- Ne pas écraser, supprimer ou réinitialiser le travail du collègue ou de l'utilisateur.
- Pour les développements, utiliser des branches courtes `feat/...`, `fix/...` ou `docs/...` et des pull requests vers `main`. Pas de push forcé ni de réécriture d'historique sans demande explicite.
- Faire des commits ciblés avec des messages explicites, par exemple `feat: add private lobby creation`.
- Ne committer que les fichiers de la tâche ; vérifier le diff et l'absence de secrets avant commit.
- La CI doit progressivement vérifier le code et les tests avant construction et publication des images versionnées.
- Distinguer clairement ce qui est réalisé, testé, prévu ou bloqué dans le compte rendu.

## Structure et déploiement VPS

- Notre périmètre de travail est le back-end. Le front Vue ajouté par le collègue est présent dans `front/` ; préserver son code et ne pas le modifier sans demande explicite. Documenter les contrats API nécessaires à son intégration.
- Depuis `back/` : `npm ci`, `npm run typecheck`, `npm run lint`, `npm test`, `npm run build`, `npm run prisma:validate`.
- Prisma contient User, Lobby et LobbyMembership avec leurs migrations. Génération avant typecheck/build, adaptateur PostgreSQL et repository utilisés pour les comptes ; le client généré reste ignoré par Git. Role, Game, GameParticipant et GamePhase sont désormais présents ; NightAction et VillageVote sont ajoutés par la quatrième migration ; ChatMessage est ajouté par la cinquième migration.
- Infrastructure : VPS Linux de l’école, confirmé par l’utilisateur ; Nginx et Certbot sur l’hôte ; API, PostgreSQL et Redis dans Docker Compose. DNS des sous-domaines chez Hostinger ; site principal conservé chez Hostinger.
- Le dépôt GitHub est public, selon confirmation de l’utilisateur le 19 novembre 2026. Ne pas traiter cette visibilité comme une autorisation de publier des secrets ; GHCR possède ses propres droits d’accès.
- Conserver à la racine `docker-compose.yml`, `.env.example`, `README.md` et `deploy.md`, à actualiser avec chaque nouvelle variable ou étape d'exploitation.
- Lancement : `docker compose up -d --build` après configuration de `.env`. Ne pas utiliser le Compose de développement sur le VPS.
- Publier les ports applicatifs uniquement sur `127.0.0.1`, avec un port distinct des autres projets. Aucun port de base de données publié en production.
- Le port 3009 et `loup-garou.bouchard-mehdi.fr` sont des exemples à vérifier, sans port réservé ni DNS créé.
- Nginx transmet `/api/` et `/socket.io/`, avec upgrade WebSocket et en-têtes du proxy. Préserver les modifications TLS de Certbot.
- Conserver les volumes PostgreSQL/Redis. Pour les mises à jour habituelles : `git pull --ff-only` puis `docker compose up -d --build`, sans `docker compose down` ni suppression de volumes.
- Prévoir sauvegarde et migration contrôlée lors des futures évolutions de schéma. Les secrets restent hors Git.
- Une partie complète est jouable via HTTP : comptes, salons, lancement, actions, résolution et victoire sont disponibles ; chats et historiques de messages disponibles ; statistiques à développer. OpenTelemetry/Jaeger, plusieurs instances et déploiement sans interruption restent à intégrer.
- Aucun déploiement distant autorisé par ces seules consignes : suivre la demande de l'utilisateur.

## Contrat des comptes et coordination du front

- Routes implémentées : GET /api/csrf, POST /api/users, POST /api/sessions, GET /api/me, GET /api/users/{id} pour soi uniquement, GET/DELETE /api/sessions/current.
- Inscription sans connexion automatique ; login renouvelle identifiant de session et jeton CSRF. Les mutations exigent Origin égal à APP_ORIGIN et X-CSRF-Token de la même session.
- Le front utilise credentials: include ; ne pas substituer des JWT ou localStorage aux cookies HttpOnly. Lire `docs/authentication.md` avant toute évolution du contrat.
- SESSION_SECRET obligatoire (32 caractères minimum), expiration absolue 8 heures par défaut, cookies Secure en production HTTPS, SameSite configurable. Jamais de fallback MemoryStore en production.
- Mots de passe hachés avec Argon2id ; e-mails et pseudonymes normalisés pour les unicités ; aucun hash, identifiant de session ni clé Redis dans les réponses ou logs.
- Le rate-limiting est partagé dans Redis et atomique. Sa panne doit refuser les requêtes protégées plutôt que contourner les limites.
- Compose lance le service ponctuel migrate avant l’API. Ne pas contourner une migration échouée ni réinitialiser les volumes pour la faire passer.
- Tests réels PostgreSQL/Redis : uniquement sur une instance isolée avec RUN_INTEGRATION=1 et npm run test:integration. Ne pas lancer les smoke tests sur les données réelles.

## Contrat des salons

- Source du contrat implémenté : `docs/lobbies.md`. Routes : GET/POST /api/lobbies, GET /api/lobbies/{id}, POST /api/lobbies/{id}/memberships, GET/DELETE /api/lobbies/{id}/memberships/me.
- La chaîne de sécurité du routeur comptes doit précéder les salons : session, expiration, CSRF, Origin et limite globale ; aucune route de salon sans authentification.
- Seuls les salons publics WAITING sont listés. Un détail privé exige une adhésion active ; code faux/absent et salon privé inaccessible renvoient 404 générique.
- L’invitation privée contient identifiant du salon + code. Code aléatoire 24 hex uniquement dans la réponse de création, empreinte SHA-256 en base ; ne jamais renvoyer code, empreinte ou e-mails dans les autres représentations.
- Capacité 6–12, durées 30–300 secondes ; valeurs initiales capacité 12 et débat/vote/nuit 180/60/60. Aucun changement de réglages ; le lancement est maintenant disponible selon `docs/game-start.md`.
- Arrivées/départs dans une transaction verrouillant la ligne Lobby avec SELECT FOR UPDATE. Le lancement utilise le même verrou pour fermer atomiquement les inscriptions.
- Un index unique partiel SQL garantit une seule adhésion active par utilisateur/salon ; conserver cet index et les CHECK lors des futures migrations. Une réadhésion crée une nouvelle ligne ; leftAt conserve l’historique des départs.
- Départ du propriétaire : transfert au plus ancien membre restant, départage par ID ; dernier départ : CLOSED. Une déconnexion n’est pas un départ. Les mutations sont refusées hors WAITING.
- Les membres sont projetés par userId, username et joinedAt, sans données de compte privées. Pagination HAL 25 par défaut, taille 1–100, tri createdAt/id décroissant.
- Le front existant utilise encore ses données simulées ; ne pas prétendre qu’il est connecté aux nouvelles routes. Socket.IO accepte les sessions de chat authentifiées mais n’émet pas encore lobby:updated.

## Contrat du lancement des parties

- Routes disponibles : POST /api/lobbies/{id}/games, GET /api/games/{id}, GET /api/games/{id}/participants/me. Contrat et limites dans `docs/game-start.md`.
- Seul le propriétaire membre d’un salon WAITING peut lancer avec 6–12 joueurs dans la capacité ; corps vide uniquement. Refuser les rôles ou réglages envoyés par le client.
- Création sous le même verrou parent Lobby que join/leave : snapshot des membres, pseudonymes et durées, attribution cryptographique, partie, participants, première nuit et statut IN_GAME enregistrés dans une seule transaction.
- Unicité de Game par Lobby, de GameParticipant par utilisateur/partie et index partiel d’une seule phase non résolue. Conserver les index SQL partiels lors des migrations futures.
- Le catalogue Role contient VILLAGER/SEER (VILLAGE) et WEREWOLF (WEREWOLVES), initialisés par migration. Aucun rôle de partie stocké sur User ni en session Redis.
- La réponse de lancement et la projection collective avant FINISHED excluent tous les rôles et camps individuels. Après FINISHED, la projection collective révèle ces rôles aux participants uniquement. Ces lectures sont réservées aux participants, même si le salon était public.
- La route personnelle retourne uniquement son rôle ; coéquipiers loups vivants uniquement à un loup vivant. Jamais de route permettant de consulter arbitrairement le rôle d’un autre utilisateur.
- Le salon expose gameId et un lien game pour retrouver la partie après lancement. Les arrivées, départs et doubles lancements sont alors refusés.
- La première NIGHT et son échéance sont persistées. Le moteur résout maintenant les phases au dernier choix attendu ou à échéance ; la reprise serveur conserve rôles, choix et durées. Voir docs/game-engine.md.
- Ne pas sérialiser ou journaliser les objets ORM de partie : ils contiennent des rôles secrets. Utiliser les projections publique/personnelle explicites.
- Tests Redis : chaque suite utilise des espaces distincts pour sessions et compteurs ; le préfixe partagé de production reste inchangé.

## Contrat du moteur de jeu

- Source : `docs/game-engine.md`. POST night-actions/votes sous `/api/games/{gameId}/phases/{phaseId}`, GET de son choix sous `/me` ; corps strict `{targetUserId: UUID|null}`, choix définitif. Ne pas envoyer rôle, kind ou horloge.
- GameEngine reste indépendant des frameworks ; prismaEngine verrouille Game avant toute soumission/résolution et conserve l’unicité des choix et de la phase ouverte. Clés étrangères composites : phase, acteur et cible de la même partie.
- NIGHT attend les loups et la voyante vivants ; DAY_VOTE attend tous les vivants ; abstention explicite compte comme choix soumis. DAY_DISCUSSION ne se termine pas tôt. Égalité ou absence de voix : aucune victime.
- Worker inclus dans l’API, contrôle toutes les GAME_TICK_INTERVAL_MS (1000 par défaut, 250–60000), lots de 50. Reprise des échéances persistées au démarrage ; nouvelle phase à la résolution effective avec sa durée entière. Aucune route de résolution manuelle.
- À partir de l’échéance, refuser le choix ; une résolution échue reste committée même si le choix tardif est refusé. Vérifier après acquisition du verrou.
- Projection collective : phase, états vivants/morts, lastResolution et victoire ; pas de choix ni inspection. Route personnelle : currentChoice et inspections de la voyante, conservées après élimination. Rôles collectifs révélés aux participants après FINISHED seulement.
- Victoire : partie FINISHED et salon FINISHED atomiquement, aucune phase ouverte, mutations refusées. HTTP reste interrogé périodiquement pour les phases ; les chats Socket.IO sont disponibles. Ne pas présenter les statistiques comme disponibles.

## Contrat des chats livrés

- Source : `docs/chat.md`. Connexion Socket.IO par cookie/session Redis et auth.csrfToken, Origin exact APP_ORIGIN ; middleware partagé HTTP/Engine.IO. Front recommandé en transport websocket ; aucun JWT/localStorage.
- `game:subscribe {gameId}` remplace l’abonnement courant ; rooms exclusivement côté serveur. `chat:send {gameId,channel,clientMessageId,text}` exige abonnement, accusé et droits actuels. `chat:message` ne diffuse que les champs du message ; `chat:access` actualise les droits après résolution.
- Texte brut nettoyé, 1–1000 unités UTF-16 ; refuser contrôles sauf saut de ligne et champs supplémentaires. UUID client unique par partie/canal/auteur ; même contenu renvoyé sans duplication, contenu différent refusé. Vue doit échapper le texte.
- Lecture HAL : GET /api/games/{id}/channels/{channel}/messages, page 1, pageSize 25, max100, tri createdAt/id décroissants, no-store. Même matrice d’accès pour lecture, envoi et réception ; pas d’élargissement après mort ou reconnexion.
- ChatService reste indépendant du transport. Repository et diffusion utilisent le verrou Game du moteur ; messages committés avant diffusion/ack. Session relue avant commandes et destinataires, sans deuxième connexion PostgreSQL sous verrou. Les rooms seules ne donnent jamais le droit de recevoir.
- Logout/renouvellement de session retire ses sockets locales ; contrôle périodique des connexions inactives et expiration absolue. Redis indisponible : refus. Limites partagées par utilisateur : 120 commandes/min, 20 envois/10s ; 60 handshakes/min/adresse TCP du pair, 6 sockets/utilisateur/instance et 4 commandes en cours/socket.
- Une seule instance API à ce stade. Avant déploiement multiple : adaptateur Redis Socket.IO et propagation des révocations/résolutions à ajouter. Reconnexion : refaire subscribe et relire l’historique, fusion par id ; pas de récupération automatique des rooms/paquets secrets.
- POST_GAME ouvert à tous les participants après victoire ; anciens canaux en lecture seule selon état/rôle final. Messages immuables, conservation/purge à définir. Aucun événement de lancement/phase/salon émis par ce lot.

## Décisions encore ouvertes

- Pouvoirs, camps, interactions et droits des futurs rôles exclusifs ; sélection des rôles par salon au-delà de la composition V1.
- Politique de conservation et de suppression de compte avant utilisation de données réelles.
- Événements Socket.IO de phases/salons : à définir ; messages chat figés dans docs/chat.md ; entrées HTTP du moteur documentées dans docs/game-engine.md. Le contrat des comptes et le cycle des sessions sont documentés dans `docs/authentication.md`.
- Traduction des entités de partie du MCD en schéma Prisma, transactions et migrations compatibles ; User, Lobby, LobbyMembership, Role, Game, GameParticipant, GamePhase, NightAction, VillageVote et ChatMessage sont déjà implémentés.
- Revanche dans le même salon, spectateurs, modération et abandon explicite : hors V1, ne pas les ajouter implicitement.

Ne pas présenter ces points comme déjà décidés. Demander une précision lorsqu'une décision conditionne le comportement à implémenter ; poursuivre les travaux indépendants utiles.

## Commentaires de suivi et évolutions futures

<!--
2026-11-19 | IMPLÉMENTÉ | Lancement des parties et rôles secrets
Lancement atomique réservé au propriétaire, participants figés, attribution cryptographique de rôles, nuit initiale persistée et projections collective/personnelle ajoutés. Les actions, transitions, éliminations et victoire restent pour le moteur de jeu. Front du collègue conservé ; contrat dans docs/game-start.md.
-->


<!--
2026-11-19 | IMPLÉMENTÉ | Salons publics et privés
Routes HAL de salons et participations, invitation privée à usage d’affichage unique, pagination, capacité, transfert de propriété, historique et migrations ajoutés. Concurrence vérifiée sur PostgreSQL réel dans Docker. Front Vue du collègue conservé sans modification ; intégration réseau et moteur de jeu restent à réaliser.
-->


<!--
2026-11-19 | IMPLÉMENTÉ | Comptes back-end et coordination front
Inscription/connexion/déconnexion, profil privé, User Prisma et migration, sessions Redis, Argon2id, CSRF, limites partagées et OpenAPI ajoutés. Le collègue développe le front séparément ; aucun front applicatif ajouté. Contrat d’intégration dans docs/authentication.md. Socket.IO reste refusé tant que les droits du jeu ne sont pas développés.
-->


<!--
2026-11-19 | VALIDÉ ET DOCUMENTÉ | Conception de la première version
Décisions de jeu recueillies auprès de l’utilisateur : 6–12 joueurs, composition, parité, délais réglables, égalités sans victime, reconnexion et canal d’après-partie. Spécifications, MCD, contexte C4, contrats préliminaires et matrice des exigences ajoutés. VPS confirmé comme celui de l’école et dépôt rendu public par l’utilisateur. Aucun code métier ni migration livré par cette branche.
-->


<!--
2026-11-18 | IMPLÉMENTÉ | Socle et cible VPS
Structure back-end, Docker Compose, modèle Nginx avec Socket.IO, CI et guide VPS créés. Infrastructure validée par l'utilisateur. Aucun déploiement distant effectué. Construction Docker locale à vérifier lorsque le moteur sera démarré.
-->


<!--
2026-11-18 | VALIDÉ | Socle du projet
Stack et périmètre issus des décisions des développeurs. Trois rôles classiques pour la première version ; extension à des rôles exclusifs prévue, sans pouvoirs encore définis.
-->

<!--
2026-11-18 | À DÉFINIR | Rôles exclusifs
Pour chaque proposition : nom, camp, pouvoir, phase d'action, limites d'utilisation, interactions, conditions de victoire et droits de chat. Attendre validation avant implémentation.
-->

<!--
MODÈLE DE NOTE À COPIER DANS LES DEUX FICHIERS
AAAA-MM-JJ | PROPOSÉ / VALIDÉ / IMPLÉMENTÉ / ABANDONNÉ | Sujet
Contexte, décision ou proposition, impact, référence éventuelle à une issue ou une PR.
Une fois une décision validée, mettre aussi à jour la section concernée ci-dessus.
-->

<!--
2026-11-19 | IMPLÉMENTÉ | Moteur de jeu HTTP
Actions nocturnes privées, inspection, débat et vote, abstentions, égalités, éliminations, deux victoires et reprise des échéances persistées ajoutés. Transactions sous verrou Game, contraintes composites et quatrième migration. Front préservé ; contrat docs/game-engine.md. Chat et notifications Socket.IO restent pour le prochain lot.
-->

<!--
2026-12-03 | IMPLÉMENTÉ | Chats Socket.IO et historique protégé
Quatre canaux public/loups/morts/après-partie, sessions/CSRF partagés, messages PostgreSQL, déduplication, pagination HAL et révocation sur toutes les sockets locales ajoutés. Matrice rôle/état appliquée à lecture/envoi/diffusion ; cinquième migration additive. Front préservé ; intégration dans docs/chat.md. Historique des parties, statistiques et déploiement multi-instance restent à développer.
-->
