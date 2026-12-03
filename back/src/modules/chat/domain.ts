export const channels = ['PUBLIC', 'WOLVES', 'DEAD', 'POST_GAME'] as const;
export type Channel = typeof channels[number];
export interface ChatPlayer { id: string; userId: string; username: string; role: string; status: 'ALIVE' | 'DEAD' }
export interface ChatGame { id: string; status: 'IN_PROGRESS' | 'FINISHED'; participants: ChatPlayer[] }
export interface Message {
  id: string; gameId: string; channel: Channel; clientMessageId: string;
  author: { userId: string; username: string }; text: string; createdAt: Date;
}
export type ChatErrorCode = 'GAME_NOT_FOUND' | 'CHANNEL_FORBIDDEN' | 'CHANNEL_READ_ONLY' | 'MESSAGE_ID_CONFLICT';
export class ChatError extends Error { constructor(public readonly code: ChatErrorCode) { super(code); } }
export interface ChatTransaction {
  game: ChatGame;
  find(channel: Channel, authorId: string, clientMessageId: string): Promise<Message | null>;
  insert(input: {channel: Channel; authorId: string; clientMessageId: string; text: string}): Promise<Message>;
  list(channel: Channel, page: number, pageSize: number): Promise<{messages: Message[]; total: number}>;
}
export interface ChatRepository {
  withGame<T>(id: string, work: (tx: ChatTransaction) => Promise<T>): Promise<T>;
}
export function access(game: ChatGame, userId: string) {
  const player = game.participants.find(p => p.userId === userId);
  if (!player) throw new ChatError('GAME_NOT_FOUND');
  const allowed: Channel[] = player.status === 'DEAD' ? ['DEAD'] : player.role === 'WEREWOLF' ? ['PUBLIC', 'WOLVES'] : ['PUBLIC'];
  if (game.status === 'FINISHED') allowed.push('POST_GAME');
  return allowed.map(channel => ({ channel, canWrite: game.status === 'FINISHED' ? channel === 'POST_GAME' : channel !== 'POST_GAME' }));
}
export function requireChannel(game: ChatGame, userId: string, channel: Channel, write = false) {
  const rule = access(game, userId).find(a => a.channel === channel);
  if (!rule) throw new ChatError('CHANNEL_FORBIDDEN');
  if (write && !rule.canWrite) throw new ChatError('CHANNEL_READ_ONLY');
}
export function messageView(message: Message) {
  return { id: message.id, gameId: message.gameId, channel: message.channel, clientMessageId: message.clientMessageId,
    author: {userId: message.author.userId, username: message.author.username}, text: message.text, createdAt: message.createdAt.toISOString(), _links: {
    history: { href: `/api/games/${message.gameId}/channels/${message.channel}/messages` },
    game: { href: `/api/games/${message.gameId}` },
  } };
}
