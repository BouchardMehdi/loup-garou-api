const ref = (name: string) => ({$ref: `#/components/schemas/${name}`});
export const chatSchemas = {
  ChatMessage: {type: 'object', required: ['id','gameId','channel','clientMessageId','author','text','createdAt','_links'], properties: {
    id: {type: 'string', format: 'uuid'}, gameId: {type: 'string', format: 'uuid'}, channel: {type: 'string', enum: ['PUBLIC','WOLVES','DEAD','POST_GAME']},
    clientMessageId: {type: 'string', format: 'uuid'}, text: {type: 'string', minLength: 1, maxLength: 1000}, createdAt: {type: 'string', format: 'date-time'},
    author: {type: 'object', properties: {userId: {type: 'string', format: 'uuid'}, username: {type: 'string'}}}, _links: {type: 'object'},
  }},
  ChatMessagePage: {type: 'object', properties: {page: {type: 'integer'}, pageSize: {type: 'integer'}, total: {type: 'integer'},
    _embedded: {type: 'object', properties: {messages: {type: 'array', items: ref('ChatMessage')}}}, _links: {type: 'object'}}},
};
export const chatPaths = {
  '/api/games/{gameId}/channels/{channel}/messages': {get: {
    summary: 'Read authorized persisted chat history, newest first',
    description: 'Participant only. Alive: PUBLIC; living wolves: also WOLVES; dead: DEAD only. POST_GAME is available after FINISHED. Final state governs read-only old histories. Sending uses authenticated Socket.IO chat:send; see docs/chat.md.',
    security: [{sessionCookie: []}], parameters: [
      {name: 'gameId', in: 'path', required: true, schema: {type: 'string', format: 'uuid'}},
      {name: 'channel', in: 'path', required: true, schema: {type: 'string', enum: ['PUBLIC','WOLVES','DEAD','POST_GAME']}},
      {name: 'page', in: 'query', schema: {type: 'integer', minimum: 1, default: 1}},
      {name: 'pageSize', in: 'query', schema: {type: 'integer', minimum: 1, maximum: 100, default: 25}},
    ], responses: {
      '200': {description: 'HAL message collection, Cache-Control: no-store', content: {'application/hal+json': {schema: ref('ChatMessagePage')}}},
      '400': {description: 'Invalid UUID, channel or pagination'}, '401': {description: 'Session required'},
      '403': {description: 'CHANNEL_FORBIDDEN'}, '404': {description: 'GAME_NOT_FOUND: missing game or non-participant'},
      '429': {description: 'Global HTTP rate limit', headers: {'Retry-After': {schema: {type: 'integer'}}}},
      '503': {description: 'Shared limiter unavailable'},
    },
  }},
};
