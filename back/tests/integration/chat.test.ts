import {randomUUID} from 'node:crypto';
import {createServer} from 'node:http';
import {Pool} from 'pg';
import {PrismaPg} from '@prisma/adapter-pg';
import {RedisStore} from 'connect-redis';
import {createClient} from 'redis';
import request from 'supertest';
import {io as connect,type Socket} from 'socket.io-client';
import {beforeAll,afterAll,afterEach,expect,it} from 'vitest';
import {PrismaClient} from '../../src/generated/prisma/client.js';
import {databaseUrl} from '../../src/config/database-url.js';
import {ChatService} from '../../src/modules/chat/service.js';
import {prismaChat} from '../../src/modules/chat/infrastructure.js';
import {GameEngine} from '../../src/modules/game/engine.js';
import {prismaEngine} from '../../src/modules/game/engine-repository.js';
import {GameService} from '../../src/modules/game/service.js';
import {prismaGames} from '../../src/modules/game/infrastructure.js';
import {LobbyService} from '../../src/modules/lobbies/service.js';
import {prismaLobbies} from '../../src/modules/lobbies/infrastructure.js';
import {AccountService} from '../../src/modules/accounts/service.js';
import {prismaUsers,argonPasswords} from '../../src/modules/accounts/infrastructure.js';
import {createSessionMiddleware,type AccountHttpOptions} from '../../src/modules/accounts/http.js';
import {redisLimiter} from '../../src/http/rate-limit.js';
import {createApp} from '../../src/app.js';
import {createRealtimeServer} from '../../src/realtime/index.js';
import {command,event} from '../helpers/chat.js';
import type {Game} from '../../src/modules/game/domain.js';
if(process.env.RUN_INTEGRATION!=='1')throw new Error('Isolated database and RUN_INTEGRATION=1 required');
const pool=new Pool({connectionString:databaseUrl(process.env),max:8});const prisma=new PrismaClient({adapter:new PrismaPg(pool)});
const redis=createClient({url:process.env.REDIS_URL});redis.on('error',()=>{});
const prefix=`test:chat-session:${randomUUID()}:`;const limitPrefix=prefix.replace('session','limit');const origin='http://localhost:5173';
const users:Array<{id:string;email:string}>=[];const lobbyIds:string[]=[];const sockets:Socket[]=[];
let time=new Date('2030-01-01');const now=()=>time;const games=new GameService(prismaGames(prisma),now,n=>n-1);const lobbies=new LobbyService(prismaLobbies(prisma));
const chat=new ChatService(prismaChat(prisma));
let io:ReturnType<typeof createRealtimeServer>;let app:ReturnType<typeof createApp>;let url:string;let accounts:AccountHttpOptions;
const clients=new Map<string,{agent:ReturnType<typeof request.agent>;cookie:string;csrf:string}>();
const engine=new GameEngine(prismaEngine(prisma,async id=>{await io.refreshGame(id);}),now);
beforeAll(async()=>{
  await redis.connect();const passwordHash=await argonPasswords.hash('chat-integration-password');const seed=randomUUID().slice(0,8);
  for(let i=0;i<8;i++){const u=await prisma.user.create({data:{username:`Chat_${seed}_${i}`,usernameKey:`chat_${seed}_${i}`,email:`chat_${seed}_${i}@example.test`,passwordHash}});users.push({id:u.id,email:u.email});}
  accounts={service:await AccountService.create(prismaUsers(prisma),argonPasswords),sessionStore:new RedisStore({client:redis,prefix,disableTouch:true}),limiter:redisLimiter(redis,limitPrefix),secret:'chat-integration-session-secret-at-least-32-characters',secureCookies:false,sameSite:'lax',ttlSeconds:3600,origin,onSessionRevoked:id=>io.revokeSession(id)};
  accounts.sessionMiddleware=createSessionMiddleware(accounts);
  app=createApp({origin,trustProxyHops:0,checks:{database:async()=>{},redis:async()=>{}},accounts,chat,games,engine});const http=createServer(app);io=createRealtimeServer(http,origin,{accounts,chat});
  await new Promise<void>(resolve=>{http.listen(0,'127.0.0.1',resolve);});const address=http.address();if(!address||typeof address==='string')throw new Error('No port');url=`http://127.0.0.1:${address.port}`;
  for(const user of users){const agent=request.agent(app);const csrf=(await agent.get('/api/csrf')).body.csrfToken;const logged=await agent.post('/api/sessions').set('Origin',origin).set('X-CSRF-Token',csrf).send({email:user.email,password:'chat-integration-password'});expect(logged.status).toBe(201);clients.set(user.id,{agent,csrf:logged.body.csrfToken,cookie:(logged.headers['set-cookie'] as unknown as string[])[0]!.split(';')[0]!});}
});
afterEach(()=>{for(const socket of sockets.splice(0))socket.disconnect();});
afterAll(async()=>{
  for(const socket of sockets)socket.disconnect();if(io)await new Promise<void>(resolve=>{io.close(()=>resolve());});
  try{const ids=(await prisma.game.findMany({where:{lobbyId:{in:lobbyIds}},select:{id:true}})).map(g=>g.id);
    await prisma.chatMessage.deleteMany({where:{gameId:{in:ids}}});await prisma.nightAction.deleteMany({where:{gameId:{in:ids}}});await prisma.villageVote.deleteMany({where:{gameId:{in:ids}}});await prisma.gamePhase.deleteMany({where:{gameId:{in:ids}}});await prisma.gameParticipant.deleteMany({where:{gameId:{in:ids}}});await prisma.game.deleteMany({where:{id:{in:ids}}});await prisma.lobbyMembership.deleteMany({where:{lobbyId:{in:lobbyIds}}});await prisma.lobby.deleteMany({where:{id:{in:lobbyIds}}});await prisma.user.deleteMany({where:{id:{in:users.map(u=>u.id)}}});
    if(redis.isReady)for(const p of [prefix,limitPrefix])for await(const keys of redis.scanIterator({MATCH:`${p}*`}))if(keys.length)await redis.del(keys);
  }finally{await prisma.$disconnect();await pool.end();if(redis.isOpen)await redis.close();}
});
async function fixture(){time=new Date('2030-01-01');const {lobby}=await lobbies.create(users[0]!.id,{name:'Chat integration',visibility:'PRIVATE',capacity:6,discussionDurationSeconds:30,voteDurationSeconds:30,nightDurationSeconds:30});lobbyIds.push(lobby.id);
  // Direct repository invitation is handled through the creation result below only in synthetic fixtures.
  const stored=await prisma.lobby.findUniqueOrThrow({where:{id:lobby.id}});expect(stored.visibility).toBe('PRIVATE');
  // Membership rows avoid duplicating private-code behavior covered in lobby tests.
  for(const user of users.slice(1,6))await prisma.lobbyMembership.create({data:{lobbyId:lobby.id,userId:user.id}});
  return games.start(lobby.id,users[0]!.id);
}
const phase=(g:Game)=>g.phases.find(p=>p.resolvedAt===null)!;
const player=(g:Game,role:string)=>g.participants.find(p=>p.role===role)!;
async function socket(userId:string,gameId:string,transport='websocket'){
  const auth=clients.get(userId)!;const s=connect(url,{reconnection:false,transports:[transport],extraHeaders:{Cookie:auth.cookie,Origin:origin},auth:{csrfToken:auth.csrf}});sockets.push(s);
  await new Promise<void>((resolve,reject)=>{s.once('connect',resolve);s.once('connect_error',reject);});expect((await command(s,'game:subscribe',{gameId})).ok).toBe(true);return s;
}
const send=(gameId:string,channel='PUBLIC',text='Bonjour')=>({gameId,channel,text,clientMessageId:randomUUID()});

it('persists messages across service recreation and enforces private history on real sessions',async()=>{
  const game=await fixture();const wolf=player(game,'WEREWOLF');const seer=player(game,'SEER');const s=await socket(wolf.userId,game.id,'polling');
  const result=await command(s,'chat:send',send(game.id,'WOLVES','Secret'));expect(result.ok).toBe(true);
  expect((await new ChatService(prismaChat(prisma)).history(game.id,wolf.userId,'WOLVES',1,25)).messages[0]!.text).toBe('Secret');
  const endpoint=`/api/games/${game.id}/channels/WOLVES/messages`;
  expect((await clients.get(seer.userId)!.agent.get(endpoint)).status).toBe(403);expect((await clients.get(users[7]!.id)!.agent.get(endpoint)).status).toBe(404);
  const response=await clients.get(wolf.userId)!.agent.get(endpoint);expect(response.status).toBe(200);expect(response.text).not.toMatch(/"(role|roleCode|passwordHash|email|sessionId)":/);
});
it('deduplicates concurrent deliveries from two tabs through the PostgreSQL parent lock',async()=>{
  const game=await fixture();const wolf=player(game,'WEREWOLF');const a=await socket(wolf.userId,game.id);const b=await socket(wolf.userId,game.id);const payload=send(game.id,'WOLVES');
  const results=await Promise.all([command(a,'chat:send',payload),command(b,'chat:send',payload)]);expect(results.every(r=>r.ok)).toBe(true);expect(results.filter(r=>r.data.created)).toHaveLength(1);
  expect(new Set(results.map(r=>r.data.message.id)).size).toBe(1);expect(await prisma.chatMessage.count({where:{gameId:game.id}})).toBe(1);
});
it('uses actual engine elimination to revoke all tabs and deny future public delivery/history',async()=>{
  let game=await fixture();const wolf=player(game,'WEREWOLF');const seer=player(game,'SEER');const w=await socket(wolf.userId,game.id);const a=await socket(seer.userId,game.id);const b=await socket(seer.userId,game.id);
  const changes=[event(a,'chat:access'),event(b,'chat:access')];const received:unknown[]=[];a.on('chat:message',m=>received.push(m));b.on('chat:message',m=>received.push(m));
  await engine.submit(game.id,phase(game).id,wolf.userId,seer.userId,'night');await engine.submit(game.id,phase(game).id,seer.userId,null,'night');await Promise.all(changes);
  expect((await command(a,'chat:send',send(game.id))).code).toBe('CHANNEL_FORBIDDEN');
  await command(w,'chat:send',send(game.id));expect(received).toHaveLength(0);
  const dead=event(b,'chat:message');expect((await command(a,'chat:send',send(game.id,'DEAD'))).ok).toBe(true);await dead;
  expect((await clients.get(seer.userId)!.agent.get(`/api/games/${game.id}/channels/PUBLIC/messages`)).status).toBe(403);
  game=await games.get(game.id,wolf.userId);expect(game.participants.find(p=>p.id===seer.id)!.status).toBe('DEAD');
  const restored=await socket(seer.userId,game.id);expect((await command(restored,'chat:send',send(game.id,'WOLVES'))).code).toBe('CHANNEL_FORBIDDEN');
});
it('opens only POST_GAME for writing after real victory and keeps dead wolves out of live histories',async()=>{
  let game=await fixture();const wolf=player(game,'WEREWOLF');const seer=player(game,'SEER');const w=await socket(wolf.userId,game.id);const s=await socket(seer.userId,game.id);
  await command(w,'chat:send',send(game.id,'WOLVES'));
  await engine.submit(game.id,phase(game).id,wolf.userId,null,'night');await engine.submit(game.id,phase(game).id,seer.userId,null,'night');game=await games.get(game.id,wolf.userId);time=phase(game).deadline;await engine.advance(game.id);game=await games.get(game.id,wolf.userId);
  for(const p of game.participants)await engine.submit(game.id,phase(game).id,p.userId,p.id===wolf.id?null:wolf.userId,'vote');
  expect((await command(w,'chat:send',send(game.id,'PUBLIC'))).code).toBe('CHANNEL_FORBIDDEN');expect((await command(s,'chat:send',send(game.id,'PUBLIC'))).code).toBe('CHANNEL_READ_ONLY');
  const common=event(s,'chat:message');expect((await command(w,'chat:send',send(game.id,'POST_GAME'))).ok).toBe(true);await common;
  expect((await clients.get(wolf.userId)!.agent.get(`/api/games/${game.id}/channels/WOLVES/messages`)).status).toBe(403);
});
it('enforces author/game foreign keys, nonempty text and database deduplication',async()=>{
  const a=await fixture();const b=await fixture();const author=player(a,'WEREWOLF');const data={gameId:a.id,authorId:author.id,channel:'PUBLIC' as const,clientMessageId:randomUUID(),text:'SQL test'};
  await prisma.chatMessage.create({data});await expect(prisma.chatMessage.create({data})).rejects.toMatchObject({code:'P2002'});
  await expect(prisma.chatMessage.create({data:{...data,clientMessageId:randomUUID(),authorId:b.participants[0]!.id}})).rejects.toMatchObject({code:'P2003'});
  await expect(prisma.chatMessage.create({data:{...data,clientMessageId:randomUUID(),text:' '}})).rejects.toThrow();
});
it('paginates persisted history in stable reverse chronology',async()=>{
  const game=await fixture();const author=player(game,'SEER');
  for(let i=0;i<3;i++)await prisma.chatMessage.create({data:{gameId:game.id,authorId:author.id,channel:'PUBLIC',clientMessageId:randomUUID(),text:String(i),createdAt:new Date(2030000000000+i)}});
  const response=await clients.get(author.userId)!.agent.get(`/api/games/${game.id}/channels/PUBLIC/messages?pageSize=2`);expect(response.body.total).toBe(3);expect(response.body._embedded.messages.map((m:{text:string})=>m.text)).toEqual(['2','1']);
  expect((await clients.get(author.userId)!.agent.get(response.body._links.next.href)).body._embedded.messages[0].text).toBe('0');
});

it('serializes a message against a concurrent elimination without granting stale live access',async()=>{
  const game=await fixture();const wolf=player(game,'WEREWOLF');const seer=player(game,'SEER');const w=await socket(wolf.userId,game.id);const s=await socket(seer.userId,game.id);
  await engine.submit(game.id,phase(game).id,wolf.userId,seer.userId,'night');
  const [,attempt]=await Promise.all([engine.submit(game.id,phase(game).id,seer.userId,null,'night'),command(s,'chat:send',send(game.id,'PUBLIC','racing elimination'))]);
  expect(attempt.ok||attempt.code==='CHANNEL_FORBIDDEN').toBe(true);
  const observed:unknown[]=[];s.on('chat:message',m=>observed.push(m));await command(w,'chat:send',send(game.id,'PUBLIC','after elimination'));
  expect(observed).toHaveLength(0);expect((await command(s,'chat:send',send(game.id))).code).toBe('CHANNEL_FORBIDDEN');
});
it('disconnects idle sockets when the shared Redis session is revoked',async()=>{
  const game=await fixture();const id=users[0]!.id;const s=await socket(id,game.id);const saved=clients.get(id)!;
  const disconnected=event(s,'disconnect');expect((await saved.agent.delete('/api/sessions/current').set('Origin',origin).set('X-CSRF-Token',saved.csrf)).status).toBe(204);await disconnected;
  expect(s.connected).toBe(false);expect((await saved.agent.get(`/api/games/${game.id}/channels/PUBLIC/messages`)).status).toBe(401);
});
