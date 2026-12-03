import { z } from 'zod';
import { channels } from './domain.js';
export const channelSchema = z.enum(channels);
export const subscriptionSchema = z.strictObject({gameId: z.uuid()});
export const messageSchema = z.strictObject({
  gameId: z.uuid(), channel: channelSchema, clientMessageId: z.uuid(),
  text: z.string().trim().min(1).max(1000).refine(text => [...text].every(c => {
    const code = c.codePointAt(0)!;
    return code === 10 || (code >= 32 && (code < 127 || code > 159));
  }), 'Unsupported control character'),
});
