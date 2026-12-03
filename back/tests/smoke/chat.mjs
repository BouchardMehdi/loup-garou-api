// Isolated Compose project only. Run from the integration image (socket.io-client is a test dependency).
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {io as connect} from 'socket.io-client';
import argon2 from 'argon2';
import {PrismaPg} from '@prisma/adapter-pg';
import {PrismaClient} from '../../dist/generated/prisma/client.js';
import {databaseUrl} from '../../dist/config/database-url.js';
import {GameService} from '../../dist/modules/game/service.js';
import {prismaGames} from '../../dist/modules/game/infrastructure.js';
import {LobbyService} from '../../dist/modules/lobbies/service.js';
import {prismaLobbies} from '../../dist/modules/lobbies/infrastructure.js';
const base=process.env.SMOKE_API_URL??'http://api:3000';const prisma=new PrismaClient({adapter:new PrismaPg({connectionString:databaseUrl(process.env)})});
const users=[];const sockets=[];let lobbyId;
function browser(){let cookie='';let csrf;return{async call(path,method='GET',body){const response=await fetch(base+path,{method,headers:{Origin:process.env.APP_ORIGIN,...(cookie?{Cookie:cookie}:{}),...(csrf?{'X-CSRF-Token':csrf}:{}),...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined});const set=response.headers.getSetCookie();if(set.length)cookie=set[0].split(';')[0];const data=response.status===204?null:await response.json();if(data?.csrfToken)csrf=data.csrfToken;return{status:response.status,data};},async socket(){const socket=connect(base,{transports:['websocket'],reconnection:false,auth:{csrfToken:csrf},extraHeaders:{Cookie:cookie,Origin:process.env.APP_ORIGIN}});sockets.push(socket);await new Promise((resolve,reject)=>{socket.once('connect',resolve);socket.once('connect_error',reject);});return socket;}};}
try{
  const seed=randomUUID().slice(0,8);const password='chat-smoke-password';const passwordHash=await argon2.hash(password,{type:argon2.argon2id,memoryCost:19456,timeCost:2,parallelism:1});
  for(let i=0;i<6;i++)users.push(await prisma.user.create({data:{username:`ChatSmoke_${seed}_${i}`,usernameKey:`chatsmoke_${seed}_${i}`,email:`chatsmoke_${seed}_${i}@example.test`,passwordHash}}));
  const lobbies=new LobbyService(prismaLobbies(prisma));const {lobby}=await lobbies.create(users[0].id,{name:'Chat smoke',visibility:'PUBLIC',capacity:6,discussionDurationSeconds:30,voteDurationSeconds:30,nightDurationSeconds:30});lobbyId=lobby.id;
  for(const u of users.slice(1))await lobbies.join(lobbyId,u.id);
  const game=await new GameService(prismaGames(prisma),()=>new Date('2030-01-01')).start(lobbyId,users[0].id);const wolf=game.participants.find(p=>p.role==='WEREWOLF');const seer=game.participants.find(p=>p.role==='SEER');
  const clients=[];
  for(const p of [wolf,seer]){const b=browser();assert.equal((await b.call('/api/csrf')).status,200);assert.equal((await b.call('/api/sessions','POST',{email:users.find(u=>u.id===p.userId).email,password})).status,201);const s=await b.socket();assert.equal((await s.timeout(3000).emitWithAck('game:subscribe',{gameId:game.id})).ok,true);clients.push({b,s});}
  const [{b,s},{b:other,s:otherSocket}]=clients;const privateMessages=[];otherSocket.on('chat:message',m=>privateMessages.push(m));
  const payload={gameId:game.id,channel:'WOLVES',clientMessageId:randomUUID(),text:'Message privé'};
  const first=await s.timeout(3000).emitWithAck('chat:send',payload);assert.equal(first.ok,true);assert.equal(first.data.created,true);
  assert.equal((await s.timeout(3000).emitWithAck('chat:send',payload)).data.created,false);
  assert.equal((await other.call(`/api/games/${game.id}/channels/WOLVES/messages`)).status,403);
  assert.equal((await b.call(`/api/games/${game.id}/channels/WOLVES/messages`)).data.total,1);
  const publicMessage=new Promise(resolve=>otherSocket.once('chat:message',resolve));assert.equal((await s.timeout(3000).emitWithAck('chat:send',{...payload,channel:'PUBLIC',clientMessageId:randomUUID()})).ok,true);await publicMessage;assert.equal(privateMessages.length,1);
  const disconnected=new Promise(resolve=>s.once('disconnect',resolve));assert.equal((await b.call('/api/sessions/current','DELETE')).status,204);await disconnected;
  console.log('Chat smoke passed against runtime API: cookie/CSRF sockets, private/public delivery, durable history, deduplication and logout.');
}finally{
  for(const socket of sockets)socket.disconnect();if(lobbyId){const game=await prisma.game.findUnique({where:{lobbyId}});if(game){await prisma.chatMessage.deleteMany({where:{gameId:game.id}});await prisma.gamePhase.deleteMany({where:{gameId:game.id}});await prisma.gameParticipant.deleteMany({where:{gameId:game.id}});await prisma.game.delete({where:{id:game.id}});}await prisma.lobbyMembership.deleteMany({where:{lobbyId}});await prisma.lobby.delete({where:{id:lobbyId}});}await prisma.user.deleteMany({where:{id:{in:users.map(u=>u.id)}}});await prisma.$disconnect();
}
