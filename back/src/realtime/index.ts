import { createHash, timingSafeEqual } from 'node:crypto';
import type { Server as HttpServer } from 'node:http';
import type { Request } from 'express';
import type { SessionData } from 'express-session';
import { Server, type Socket } from 'socket.io';
import { z } from 'zod';
import { createSessionMiddleware, type AccountHttpOptions } from '../modules/accounts/http.js';
import { access, ChatError, messageView, type ChatGame, type Message } from '../modules/chat/domain.js';
import type { ChatService } from '../modules/chat/service.js';
import { messageSchema, subscriptionSchema } from '../modules/chat/validation.js';

class RealtimeError extends Error {
  constructor(public readonly code: string, public readonly retryAfterMs?: number) { super(code); }
}
interface Identity { sessionId: string; userId: string; csrfToken: string; expiresAt: number; gameId?: string }
interface Options { accounts: AccountHttpOptions; chat: ChatService; onError?: () => void }
function sameToken(a: string, b: string) {
  return Buffer.byteLength(a) === Buffer.byteLength(b) && timingSafeEqual(Buffer.from(a), Buffer.from(b));
}
export function createRealtimeServer(server: HttpServer, origin: string, options?: Options) {
  const io = new Server(server, {
    path: '/socket.io', cors: {origin, credentials: true}, maxHttpBufferSize: 32 * 1024,
    allowRequest: (req, done) => { done(null, req.headers.origin === origin); },
    // No recovery of stale rooms or missed secret packets; clients reload authorized HTTP history.
    connectionStateRecovery: undefined,
  });
  const identities = new WeakMap<Socket, Identity>();
  const now = options?.accounts.now ?? Date.now;
  if (options) io.engine.use(options.accounts.sessionMiddleware ?? createSessionMiddleware(options.accounts));

  async function limit(key: string, max: number, windowMs: number) {
    try {
      const result = await options!.accounts.limiter.consume(key, windowMs);
      if (result.count > max) throw new RealtimeError('RATE_LIMITED', Math.max(1, result.retryAfterMs));
    } catch (error) {
      throw error instanceof RealtimeError ? error : new RealtimeError('SERVICE_UNAVAILABLE');
    }
  }
  async function authenticate(socket: Socket, checkProfile = true) {
    const identity = identities.get(socket);
    if (!identity || !options) throw new RealtimeError('SESSION_INVALID');
    const saved = await new Promise<SessionData | null | undefined>((resolve, reject) => {
      options.accounts.sessionStore.get(identity.sessionId, (error, data) => error ? reject(new RealtimeError('SESSION_INVALID')) : resolve(data));
    });
    if (!saved?.userId || saved.userId !== identity.userId || !saved.csrfToken || !sameToken(identity.csrfToken, saved.csrfToken) ||
      saved.issuedAt === undefined || now() >= saved.issuedAt + options.accounts.ttlSeconds * 1000 ||
      (saved.cookie?.expires && now() >= new Date(saved.cookie.expires).getTime()) || (checkProfile && !(await options.accounts.service.profile(saved.userId)))) {
      throw new RealtimeError('SESSION_INVALID');
    }
    identity.expiresAt = Math.min(saved.issuedAt + options.accounts.ttlSeconds * 1000,
      saved.cookie?.expires ? new Date(saved.cookie.expires).getTime() : Infinity);
    return identity;
  }
  function failure(error: unknown) {
    if (error instanceof ChatError || error instanceof RealtimeError) return {ok: false, code: error.code,
      ...(error instanceof RealtimeError && error.retryAfterMs ? {retryAfterMs: error.retryAfterMs} : {})};
    options?.onError?.(); return {ok: false, code: 'SERVICE_UNAVAILABLE'};
  }
  function revokeSession(id: string) {
    for (const socket of io.sockets.sockets.values()) if (identities.get(socket)?.sessionId === id) socket.disconnect(true);
  }
  async function rooms(socket: Socket, game: ChatGame, identity: Identity) {
    for (const room of socket.rooms) if (room.startsWith('game:')) await socket.leave(room);
    const channels = access(game, identity.userId);
    for (const rule of channels) await socket.join(`game:${game.id}:${rule.channel}`);
    return {gameId: game.id, channels};
  }
  async function withRecipients(gameId: string, notify: (socket: Socket, game: ChatGame, identity: Identity) => Promise<void>) {
    if (!options) return;
    await options.chat.repository.withGame(gameId, async tx => {
      // Hold Game through checks and enqueueing. Its participant FK guarantees an existing account.
      // Do not open a second DB connection for profiles under this lock (pool starvation).
      for (const socket of io.sockets.sockets.values()) {
        if (identities.get(socket)?.gameId !== gameId) continue;
        let identity: Identity;
        try { identity = await authenticate(socket, false); }
        catch { socket.disconnect(true); continue; }
        if (!socket.connected || now() >= identity.expiresAt) continue;
        await notify(socket, tx.game, identity);
      }
    });
  }
  async function refreshGame(gameId: string) {
    await withRecipients(gameId, async (socket, game, identity) => {
      const data = await rooms(socket, game, identity);
      socket.emit('chat:access', data);
    });
  }
  async function deliver(message: Message) {
    await withRecipients(message.gameId, async (socket, game, identity) => {
      await rooms(socket, game, identity);
      if (socket.connected && now() < identity.expiresAt && access(game, identity.userId).some(a => a.channel === message.channel)) socket.emit('chat:message', messageView(message));
    });
  }

  io.use(async (socket, next) => {
    if (!options) { next(new Error('Authentication not implemented')); return; }
    try {
      const ip = createHash('sha256').update(socket.handshake.address).digest('hex');
      await limit(`socket-connect:${ip}`, 60, 60000);
      if (socket.handshake.headers.origin !== origin) throw new RealtimeError('ORIGIN_FORBIDDEN');
      const auth = z.strictObject({csrfToken: z.string().length(64)}).safeParse(socket.handshake.auth);
      const req = socket.request as Request;
      if (!auth.success || !req.session?.userId) throw new RealtimeError('SESSION_INVALID');
      identities.set(socket, {sessionId: req.sessionID, userId: req.session.userId, csrfToken: auth.data.csrfToken, expiresAt: 0});
      await authenticate(socket);
      const count = [...io.sockets.sockets.values()].filter(s => identities.get(s)?.userId === req.session.userId).length;
      if (count >= 6) throw new RealtimeError('CONNECTION_LIMIT');
      next();
    } catch (error) {
      const result = failure(error); next(Object.assign(new Error('Connection refused'), {data: result}));
    }
  });
  io.on('connection', socket => {
    let checking = false; let pending = 0;
    const timer = setInterval(() => {
      if (checking) return; checking = true;
      void authenticate(socket).catch(() => { socket.disconnect(true); }).finally(() => { checking = false; });
    }, 1000); timer.unref();
    const expires = setTimeout(() => { socket.disconnect(true); }, Math.max(1, (identities.get(socket)?.expiresAt ?? now()) - now())); expires.unref();
    socket.on('disconnect', () => { clearInterval(timer); clearTimeout(expires); });
    function command(event: string, work: (payload: unknown, identity: Identity) => Promise<unknown>) {
      socket.on(event, async (payload: unknown, ack: unknown) => {
        if (typeof ack !== 'function') return;
        if (pending >= 4) { ack({ok: false, code: 'RATE_LIMITED', retryAfterMs: 1000}); return; }
        pending++;
        try {
          const identity = await authenticate(socket);
          await limit(`socket-command:${identity.userId}`, 120, 60000);
          const data = await work(payload, identity);
          if (socket.connected) ack({ok: true, data});
        } catch (error) {
          ack(failure(error));
          if (error instanceof RealtimeError && error.code === 'SESSION_INVALID') socket.disconnect(true);
        } finally { pending--; }
      });
    }
    command('game:subscribe', async (payload, identity) => {
      const parsed = subscriptionSchema.safeParse(payload);
      if (!parsed.success) throw new RealtimeError('VALIDATION_ERROR');
      return options!.chat.repository.withGame(parsed.data.gameId, async tx => {
        await authenticate(socket, false);
        if (!socket.connected) throw new RealtimeError('SESSION_INVALID');
        access(tx.game, identity.userId);
        const data = await rooms(socket, tx.game, identity); identity.gameId = tx.game.id;
        return data;
      });
    });
    command('chat:send', async (payload, identity) => {
      await limit(`chat-send:${identity.userId}`, 20, 10000);
      const parsed = messageSchema.safeParse(payload);
      if (!parsed.success) throw new RealtimeError('VALIDATION_ERROR');
      if (identity.gameId !== parsed.data.gameId) throw new RealtimeError('GAME_NOT_SUBSCRIBED');
      const result = await options!.chat.send(parsed.data.gameId, identity.userId, parsed.data, async () => {
        await authenticate(socket, false); if (!socket.connected) throw new RealtimeError('SESSION_INVALID');
      });
      // Durable commit precedes delivery/ack. A failed live delivery is recovered through HTTP history.
      if (result.created) { try { await deliver(result.message); } catch { options?.onError?.(); } }
      return {message: messageView(result.message), created: result.created};
    });
  });
  return Object.assign(io, {refreshGame, revokeSession});
}
