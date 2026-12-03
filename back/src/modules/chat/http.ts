import { Router } from 'express';
import { z } from 'zod';
import type { AccountService } from '../accounts/service.js';
import type { ChatService } from './service.js';
import { channelSchema } from './validation.js';
import { messageView } from './domain.js';
import { HttpError } from '../../http/errors.js';
const integer = z.string().regex(/^[1-9]\d*$/).transform(Number).pipe(z.number().int().max(2147483647));
const pagination = z.strictObject({page: integer.optional(), pageSize: integer.pipe(z.number().max(100)).optional()});
export function chatRouter(chat: ChatService, accounts: AccountService) {
  const router = Router();
  router.get('/games/:gameId/channels/:channel/messages', async (req, res) => {
    if (!req.session?.userId || !(await accounts.profile(req.session.userId))) throw new HttpError(401, 'UNAUTHENTICATED', 'Authentication required');
    const id = z.uuid().safeParse(req.params.gameId); const channel = channelSchema.safeParse(req.params.channel); const query = pagination.safeParse(req.query);
    if (!id.success || !channel.success || !query.success) throw new HttpError(400, 'VALIDATION_ERROR', 'Invalid chat identifiers or pagination');
    const page = query.data.page ?? 1; const pageSize = query.data.pageSize ?? 25;
    if ((page - 1) * pageSize > 2147483647) throw new HttpError(400, 'VALIDATION_ERROR', 'Page offset too large');
    const result = await chat.history(id.data, req.session.userId, channel.data, page, pageSize);
    const last = Math.max(1, Math.ceil(result.total / pageSize));
    const link = (p: number) => ({href: `/api/games/${id.data}/channels/${channel.data}/messages?page=${p}&pageSize=${pageSize}`});
    res.type('application/hal+json').json({page, pageSize, total: result.total, _embedded: {messages: result.messages.map(messageView)},
      _links: {self: link(page), first: link(1), last: link(last), ...(page > 1 ? {prev: link(Math.min(page - 1, last))} : {}), ...(page < last ? {next: link(page + 1)} : {})}});
  });
  return router;
}
