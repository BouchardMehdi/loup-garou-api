import {randomUUID} from 'node:crypto';
import {createServer} from 'node:http';
import session from 'express-session';
import request from 'supertest';
import {io as connect, type Socket} from 'socket.io-client';
import {engineFixture} from './engine.js';
import {origin} from './lobbies.js';
import {ChatService} from '../../src/modules/chat/service.js';
import {access, type ChatRepository, type Message} from '../../src/modules/chat/domain.js';
import {AccountService} from '../../src/modules/accounts/service.js';
import {createSessionMiddleware, type AccountHttpOptions} from '../../src/modules/accounts/http.js';
import {createApp} from '../../src/app.js';
import {createRealtimeServer} from '../../src/realtime/index.js';

export async function chatFixture(){
  const f=await engineFixture();const messages:Message[]=[];let clock=Date.now();let limited=false;let unavailable=false;
  const repo:ChatRepository={withGame:(id,work)=>f.repository.withLockedGame(id,async tx=>work({game:tx.game,
    find:async(channel,authorId,clientMessageId)=>messages.find(m=>m.gameId===id&&m.channel===channel&&m.author.userId===tx.game.participants.find(p=>p.id===authorId)!.userId&&m.clientMessageId===clientMessageId)??null,
    insert:async input=>{const author=tx.game.participants.find(p=>p.id===input.authorId)!;const m:Message={id:randomUUID(),gameId:id,channel:input.channel,clientMessageId:input.clientMessageId,text:input.text,author:{userId:author.userId,username:author.username},createdAt:new Date(clock++)};messages.push(m);return m;},
    list:async(channel,page,pageSize)=>{const all=messages.filter(m=>m.gameId===id&&m.channel===channel).sort((a,b)=>b.createdAt.getTime()-a.createdAt.getTime()||b.id.localeCompare(a.id));return{messages:all.slice((page-1)*pageSize,page*pageSize),total:all.length};},
  }))};
  const chat=new ChatService(repo);const store=new session.MemoryStore();
  const accounts:AccountHttpOptions={service:await AccountService.create({findById:async id=>f.users.get(id)??null,findByEmail:async email=>[...f.users.values()].find(u=>u.email===email)??null,create:async()=>{throw new Error('Unused');}},
    {hash:async p=>`hash:${p}`,verify:async(h,p)=>h===`hash:${p}`}),sessionStore:store,limiter:{consume:async()=>{if(unavailable)throw new Error('Private Redis address');return{count:limited?10000:1,retryAfterMs:1000};}},secret:'chat-unit-test-session-secret-with-at-least-32-characters',secureCookies:false,sameSite:'lax',ttlSeconds:3600,origin,now:()=>clock};
  accounts.sessionMiddleware=createSessionMiddleware(accounts);
  const app=createApp({origin,trustProxyHops:0,checks:{database:async()=>{},redis:async()=>{}},accounts,chat,games:f.games});
  const http=createServer(app);const io=createRealtimeServer(http,origin,{accounts,chat});accounts.onSessionRevoked=id=>io.revokeSession(id);
  await new Promise<void>(resolve=>{http.listen(0,'127.0.0.1',resolve);});const address=http.address();if(!address||typeof address==='string')throw new Error('No port');const url=`http://127.0.0.1:${address.port}`;
  const sockets:Socket[]=[];
  async function login(username:string){
    const agent=request.agent(app);const csrf=(await agent.get('/api/csrf')).body.csrfToken;
    const response=await agent.post('/api/sessions').set('Origin',origin).set('X-CSRF-Token',csrf).send({email:`${username.toLowerCase()}@example.test`,password:'password'});
    if(response.status!==201)throw new Error('Login failed');
    return{agent,csrf:response.body.csrfToken as string,cookie:(response.headers['set-cookie'] as unknown as string[])[0]!.split(';')[0]!};
  }
  function socket(auth:{cookie:string;csrf:string},transport='websocket',headerOrigin=origin){
    const result=connect(url,{transports:[transport],reconnection:false,auth:{csrfToken:auth.csrf},extraHeaders:{Cookie:auth.cookie,Origin:headerOrigin}});sockets.push(result);return result;
  }
  async function connected(auth:Awaited<ReturnType<typeof login>>,transport='websocket'){
    const result=socket(auth,transport);await new Promise<void>((resolve,reject)=>{result.once('connect',resolve);result.once('connect_error',reject);});return result;
  }
  return{...f,chat,repo,messages,app,io,store,login,socket,connected,access:()=>access(f.state(),[...f.users.values()][0]!.id),
    setSessionTime:(at:number)=>{clock=at;},sessionTime:()=>clock,setLimited:(value:boolean)=>{limited=value;},setUnavailable:(value:boolean)=>{unavailable=value;},
    close:async()=>{for(const socket of sockets)socket.disconnect();await new Promise<void>(resolve=>{io.close(()=>resolve());});},
  };
}
export function command(socket:Socket,event:string,payload:unknown):Promise<{ok:boolean;code?:string;data:{message:Message;created:boolean;gameId:string;channels:Array<{channel:string;canWrite:boolean}>}}> {
  return socket.timeout(2000).emitWithAck(event,payload);
}
export function event(socket:Socket,name:string):Promise<unknown>{return new Promise(resolve=>{socket.once(name,resolve);});}
