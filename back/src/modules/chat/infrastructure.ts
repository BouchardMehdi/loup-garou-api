import type { PrismaClient, Prisma } from '../../generated/prisma/client.js';
import { ChatError, type ChatRepository, type Message } from './domain.js';
const include = {author: {select: {userId: true, usernameSnapshot: true}}} satisfies Prisma.ChatMessageInclude;
type StoredMessage = Prisma.ChatMessageGetPayload<{include: typeof include}>;
function map(row: StoredMessage): Message {
  return {id: row.id, gameId: row.gameId, channel: row.channel, clientMessageId: row.clientMessageId,
    author: {userId: row.author.userId, username: row.author.usernameSnapshot}, text: row.text, createdAt: row.createdAt};
}
export function prismaChat(prisma: PrismaClient): ChatRepository {
  return {withGame: (id, work) => prisma.$transaction(async tx => {
    // Same parent lock as the game engine: no elimination can race an access check or delivery.
    const rows = await tx.$queryRaw<Array<{id: string}>>`SELECT id FROM "Game" WHERE id = ${id}::uuid FOR UPDATE`;
    if (!rows.length) throw new ChatError('GAME_NOT_FOUND');
    const row = await tx.game.findUniqueOrThrow({where: {id}, select: {id: true, status: true,
      participants: {select: {id: true, userId: true, usernameSnapshot: true, roleCode: true, status: true}}}});
    const game = {...row, participants: row.participants.map(p => ({id: p.id, userId: p.userId, username: p.usernameSnapshot, role: p.roleCode, status: p.status}))};
    return work({game,
      find: async (channel, authorId, clientMessageId) => {
        const found = await tx.chatMessage.findUnique({where: {gameId_channel_authorId_clientMessageId: {gameId: id, channel, authorId, clientMessageId}}, include});
        return found ? map(found) : null;
      },
      insert: async input => map(await tx.chatMessage.create({data: {gameId: id, ...input}, include})),
      list: async (channel, page, pageSize) => {
        const where = {gameId: id, channel};
        const total = await tx.chatMessage.count({where});
        const messages = await tx.chatMessage.findMany({where, include, orderBy: [{createdAt: 'desc'}, {id: 'desc'}], skip: (page - 1) * pageSize, take: pageSize});
        return {total, messages: messages.map(map)};
      },
    });
  }, {isolationLevel: 'ReadCommitted', timeout: 10000})};
}
