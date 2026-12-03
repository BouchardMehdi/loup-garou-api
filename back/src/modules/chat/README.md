# Module chat

- `domain.ts` : matrice d’accès et projection des messages sans framework.
- `service.ts` : envoi définitif, déduplication et historique avec droits actuels.
- `infrastructure.ts` : persistance Prisma sous le même verrou Game que le moteur.
- `validation.ts` : commandes Socket.IO strictes Zod.
- `http.ts` / `openapi.ts` : historique HAL paginé réservé aux participants autorisés.
- `../../realtime/index.ts` : sessions HTTP partagées, abonnements, révocations et diffusion contrôlée.

Contrat d’intégration : [docs/chat.md](../../../../docs/chat.md). Aucun message ou snapshot de rôle ne doit entrer dans les logs.
