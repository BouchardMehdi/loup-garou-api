import {randomUUID} from 'node:crypto';
import {afterEach,expect,it} from 'vitest';
import {access,channels} from '../src/modules/chat/domain.js';
import {messageSchema} from '../src/modules/chat/validation.js';
import {chatFixture,command,event} from './helpers/chat.js';
import {origin} from './helpers/lobbies.js';
let f:Awaited<ReturnType<typeof chatFixture>>|undefined;
afterEach(async()=>{await f?.close();f=undefined;});
const input=(gameId:string,channel='PUBLIC',text='Bonjour')=>({gameId,channel,clientMessageId:randomUUID(),text});

it('enforces the complete role/state channel matrix during and after a game',async()=>{
  f=await chatFixture();const game=f.state();
  for(const p of game.participants){
    expect(access(game,p.userId).map(a=>a.channel)).toEqual(p.role==='WEREWOLF'?['PUBLIC','WOLVES']:['PUBLIC']);
    p.status='DEAD';expect(access(game,p.userId)).toEqual([{channel:'DEAD',canWrite:true}]);p.status='ALIVE';
  }
  game.status='FINISHED';
  for(const p of game.participants){const rules=access(game,p.userId);expect(rules.find(a=>a.channel==='POST_GAME')!.canWrite).toBe(true);expect(rules.filter(a=>a.channel!=='POST_GAME').every(a=>!a.canWrite)).toBe(true);}
  game.participants[0]!.status='DEAD';expect(access(game,game.participants[0]!.userId)).toEqual([{channel:'DEAD',canWrite:false},{channel:'POST_GAME',canWrite:true}]);
  expect(()=>access(game,randomUUID())).toThrow('GAME_NOT_FOUND');
});
it('validates message length, IDs, extra fields and control characters',()=>{
  const base=input(randomUUID());expect(messageSchema.parse({...base,text:'  Salut  '}).text).toBe('Salut');
  for(const bad of [{...base,text:' '},{...base,text:'a'.repeat(1001)},{...base,text:'a'+String.fromCharCode(0)},{...base,role:'WEREWOLF'},{...base,channel:'SECRET'},{...base,gameId:'bad'}])expect(messageSchema.safeParse(bad).success).toBe(false);
});
it('authenticates WebSocket and polling with HTTP cookie and CSRF; rejects forged sessions',async()=>{
  f=await chatFixture();const auth=await f.login('Owner');
  await f.connected(auth);await f.connected(auth,'polling');
  for(const bad of [{...auth,cookie:''},{...auth,csrf:'x'.repeat(64)},{...auth,cookie:'loup.sid=forged'}]){
    const socket=f.socket(bad);const error=await new Promise<Error>(resolve=>{socket.once('connect_error',resolve);});expect(error.message).toBe('Connection refused');socket.disconnect();
  }
});
it('delivers public and wolf messages only to authorized participants and deduplicates retries',async()=>{
  f=await chatFixture();const wolf=await f.connected(await f.login('Owner'));const seer=await f.connected(await f.login('Guest'));const outsider=await f.connected(await f.login('Seventh'));
  expect((await command(outsider,'game:subscribe',{gameId:f.gameId})).code).toBe('GAME_NOT_FOUND');
  for(const s of [wolf,seer])expect((await command(s,'game:subscribe',{gameId:f.gameId})).ok).toBe(true);
  const seen:unknown[]=[];seer.on('chat:message',m=>seen.push(m));const payload=input(f.gameId,'WOLVES');const received=event(wolf,'chat:message');
  const first=await command(wolf,'chat:send',payload);expect(first.ok).toBe(true);expect(first.data.created).toBe(true);await received;
  const retry=await command(wolf,'chat:send',payload);expect(retry.data.created).toBe(false);expect(retry.data.message.id).toBe(first.data.message.id);
  expect((await command(wolf,'chat:send',{...payload,text:'Different'})).code).toBe('MESSAGE_ID_CONFLICT');
  expect((await command(seer,'chat:send',input(f.gameId,'WOLVES'))).code).toBe('CHANNEL_FORBIDDEN');
  const publicEvent=event(seer,'chat:message');expect((await command(wolf,'chat:send',input(f.gameId))).ok).toBe(true);await publicEvent;
  expect(seen).toHaveLength(1);expect(f.messages).toHaveLength(2);expect(JSON.stringify(seen)).not.toMatch(/"(role|team|email|sessionId)":/);
});
it('revokes live access on every tab after elimination and permits only dead chat, including reconnection',async()=>{
  f=await chatFixture();const auth=await f.login('Owner');const tabs=[await f.connected(auth),await f.connected(auth)];const seer=await f.connected(await f.login('Guest'));
  for(const s of [...tabs,seer])await command(s,'game:subscribe',{gameId:f.gameId});
  const updates=tabs.map(s=>event(s,'chat:access'));f.state().participants.find(p=>p.role==='WEREWOLF')!.status='DEAD';await f.io.refreshGame(f.gameId);await Promise.all(updates);
  const seen:unknown[]=[];for(const s of tabs)s.on('chat:message',m=>seen.push(m));
  await command(seer,'chat:send',input(f.gameId));
  for(const s of tabs){expect((await command(s,'chat:send',input(f.gameId))).code).toBe('CHANNEL_FORBIDDEN');expect((await command(s,'chat:send',input(f.gameId,'WOLVES'))).code).toBe('CHANNEL_FORBIDDEN');}
  expect(seen).toHaveLength(0);const deadEvent=event(tabs[1]!,'chat:message');expect((await command(tabs[0]!,'chat:send',input(f.gameId,'DEAD'))).ok).toBe(true);await deadEvent;
  const restored=await f.connected(auth);const subscription=await command(restored,'game:subscribe',{gameId:f.gameId});expect(subscription.data.channels).toEqual([{channel:'DEAD',canWrite:true}]);
  expect((await auth.agent.get(`/api/games/${f.gameId}/channels/PUBLIC/messages`)).status).toBe(403);
});
it('offers POST_GAME to all final participants and preserves old histories as read-only by final rights',async()=>{
  f=await chatFixture();const auth=await f.login('Owner');const wolf=await f.connected(auth);await command(wolf,'game:subscribe',{gameId:f.gameId});await command(wolf,'chat:send',input(f.gameId,'WOLVES'));
  expect((await command(wolf,'chat:send',input(f.gameId,'POST_GAME'))).code).toBe('CHANNEL_FORBIDDEN');
  f.state().status='FINISHED';await f.io.refreshGame(f.gameId);
  for(const channel of ['PUBLIC','WOLVES'])expect((await command(wolf,'chat:send',input(f.gameId,channel))).code).toBe('CHANNEL_READ_ONLY');
  expect((await command(wolf,'chat:send',input(f.gameId,'POST_GAME'))).ok).toBe(true);
  expect((await auth.agent.get(`/api/games/${f.gameId}/channels/WOLVES/messages`)).body.total).toBe(1);
  f.state().participants.find(p=>p.role==='WEREWOLF')!.status='DEAD';expect((await auth.agent.get(`/api/games/${f.gameId}/channels/WOLVES/messages`)).status).toBe(403);
});
it('protects and paginates history, exposing stable links and only message fields',async()=>{
  f=await chatFixture();const auth=await f.login('Guest');const socket=await f.connected(auth);await command(socket,'game:subscribe',{gameId:f.gameId});
  for(const text of ['one','two','three'])await command(socket,'chat:send',input(f.gameId,'PUBLIC',text));
  const url=`/api/games/${f.gameId}/channels/PUBLIC/messages`;
  const page=await auth.agent.get(url+'?pageSize=2');expect(page.status).toBe(200);expect(page.body.total).toBe(3);expect(page.body._embedded.messages.map((m:{text:string})=>m.text)).toEqual(['three','two']);
  expect((await auth.agent.get(page.body._links.next.href)).body._embedded.messages[0].text).toBe('one');expect(page.headers['cache-control']).toBe('no-store');
  expect((await auth.agent.get(url+'?page=99')).body._embedded.messages).toEqual([]);
  for(const suffix of ['?page=0','?pageSize=101','?other=1','?page=2147483647&pageSize=100'])expect((await auth.agent.get(url+suffix)).status).toBe(400);
  const outsider=await f.login('Seventh');expect((await outsider.agent.get(url)).status).toBe(404);
});
it('disconnects every socket of a logged-out session and refuses its stale cookie on reconnect',async()=>{
  f=await chatFixture();const auth=await f.login('Owner');const sockets=[await f.connected(auth),await f.connected(auth)];const disconnected=sockets.map(s=>event(s,'disconnect'));
  expect((await auth.agent.delete('/api/sessions/current').set('Origin',origin).set('X-CSRF-Token',auth.csrf)).status).toBe(204);await Promise.all(disconnected);
  expect(sockets.every(s=>!s.connected)).toBe(true);const stale=f.socket(auth);await event(stale,'connect_error');
});
it('refuses expired or revoked sessions and enforces shared message limits with fail-closed Redis errors',async()=>{
  f=await chatFixture();const auth=await f.login('Owner');const socket=await f.connected(auth);await command(socket,'game:subscribe',{gameId:f.gameId});
  f.setLimited(true);expect((await command(socket,'chat:send',input(f.gameId))).code).toBe('RATE_LIMITED');f.setLimited(false);
  f.setUnavailable(true);expect((await command(socket,'chat:send',input(f.gameId))).code).toBe('SERVICE_UNAVAILABLE');f.setUnavailable(false);
  f.setSessionTime(f.sessionTime()+3600000);const expired=event(socket,'disconnect');await command(socket,'chat:send',input(f.gameId));await expired;expect(f.messages).toHaveLength(0);
});
it('does not trust client-selected rooms, game IDs or author identity',async()=>{
  f=await chatFixture();const socket=await f.connected(await f.login('Owner'));
  expect((await command(socket,'chat:send',input(f.gameId))).code).toBe('GAME_NOT_SUBSCRIBED');
  expect((await command(socket,'game:subscribe',{gameId:f.gameId,rooms:['wolves']})).code).toBe('VALIDATION_ERROR');
  await command(socket,'game:subscribe',{gameId:f.gameId});expect((await command(socket,'chat:send',{...input(f.gameId),userId:randomUUID()})).code).toBe('VALIDATION_ERROR');
  expect((await command(socket,'chat:send',input(randomUUID()))).code).toBe('GAME_NOT_SUBSCRIBED');
  for(const c of channels.filter(c=>c!=='PUBLIC'&&c!=='WOLVES'))expect((await command(socket,'chat:send',input(f.gameId,c))).code).toBe('CHANNEL_FORBIDDEN');
});

it('rejects hostile or missing browser origins before connection',async()=>{
  f=await chatFixture();const auth=await f.login('Owner');
  for(const origin of ['https://hostile.example','']){const socket=f.socket(auth,'websocket',origin);const error=await event(socket,'connect_error');expect(error).toBeInstanceOf(Error);expect(socket.connected).toBe(false);socket.disconnect();}
});
it('disconnects an idle connection after external session revocation',async()=>{
  f=await chatFixture();const auth=await f.login('Owner');const socket=await f.connected(auth);const disconnected=event(socket,'disconnect');
  const saved=await new Promise<Record<string,{userId?:string}>>((resolve,reject)=>{f!.store.all((error,data)=>error?reject(error):resolve(data as Record<string,{userId?:string}>));});
  const id=Object.keys(saved).find(id=>saved[id]!.userId)!;
  await new Promise<void>((resolve,reject)=>{f!.store.destroy(id,error=>error?reject(error):resolve());});await disconnected;expect(socket.connected).toBe(false);
});
