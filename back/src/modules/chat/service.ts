import { ChatError, requireChannel, type ChatRepository, type Channel } from './domain.js';

export class ChatService {
  constructor(public readonly repository: ChatRepository) {}
  async send(gameId: string, userId: string, input: {channel: Channel; clientMessageId: string; text: string}, guard?: () => Promise<void>) {
    return this.repository.withGame(gameId, async tx => {
      await guard?.();
      requireChannel(tx.game, userId, input.channel, true);
      const author = tx.game.participants.find(p => p.userId === userId)!;
      const existing = await tx.find(input.channel, author.id, input.clientMessageId);
      if (existing) {
        if (existing.text !== input.text) throw new ChatError('MESSAGE_ID_CONFLICT');
        return {message: existing, created: false};
      }
      return {message: await tx.insert({...input, authorId: author.id}), created: true};
    });
  }
  async history(gameId: string, userId: string, channel: Channel, page: number, pageSize: number) {
    return this.repository.withGame(gameId, async tx => {
      requireChannel(tx.game, userId, channel);
      return tx.list(channel, page, pageSize);
    });
  }
}
