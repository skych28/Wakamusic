import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { setTimeout as wait } from 'node:timers/promises';
import { LiveOpus, FRAME_BYTES } from '../audio.mjs';
import { Radio, destinations, inviteFor } from '../discord.mjs';
import { createAudioPlayer, createAudioResource, StreamType } from '@discordjs/voice';
import { ChannelType, PermissionFlagsBits } from 'discord.js';
import Opus from 'opusscript';
import dave from '@snazzah/davey';
import WebSocket from 'ws';
import { serve } from '../server.mjs';

const tone = Buffer.alloc(FRAME_BYTES);
for (let i=0; i<960; i++) tone.writeInt16LE(Math.round(20000*Math.sin(i*Math.PI/48)),i*4);

test('Stereo from 20 ms PCM stays isolated after encoding and decoding', () => {
  const encoder = new LiveOpus(96000), decoder = new Opus(48000,2,Opus.Application.AUDIO);
  try {
    assert.equal(encoder.packet().length,3);
    for (let i=0; i<4; i++) encoder.add(tone);
    encoder.add(Buffer.alloc(123));
    assert.equal(encoder.queue.length,4);
    for(let i=0;i<4;i++) {
      const out = decoder.decode(encoder.packet());
      assert.equal(out.length,3840);
      const samples = new Int16Array(out.buffer,out.byteOffset,1920);
      assert(Math.max(...samples.filter((_,j)=>j%2===0))>14000);
      assert(Math.max(...samples.filter((_,j)=>j%2===1))<1200);
    }
    for(let i=0;i<500;i++) encoder.add(tone);
    assert(encoder.queue.length<=10);
    encoder.last -= 500;
    assert.equal(encoder.packet().length,3);
    assert.equal(encoder.queue.length,0);
  } finally { encoder.destroy(); decoder.delete(); }
});

test('Discord voice player pulls Opus on its own clock and cleans up', async () => {
  const player = createAudioPlayer();
  const audio = new LiveOpus(64000);
  const out = [];
  player.subscribe({state:{status:'ready'},prepareAudioPacket:p=>out.push(p),dispatchAudio(){},setSpeaking(){}});
  try {
    for(let i=0;i<8;i++) audio.add(tone);
    player.play(createAudioResource(audio,{inputType:StreamType.Opus}));
    await wait(240);
    assert(out.filter(b => b.length>4).length>=4);
    assert(out.length<32);
  } finally {player.stop(true);}
  assert(audio.destroyed);
});

test('Voice encryption module loads with a real session', () => {
  assert(dave.DAVE_PROTOCOL_VERSION>=1);
  const session = new dave.DAVESession(1,'123456789012345678','223456789012345678');
  assert(session.getSerializedKeyPackage().length>0);
  session.reset();
});

test('Invite requests voice permissions only and no privileged intent', () => {
  const url = new URL(inviteFor('123'));
  const {ViewChannel,Connect,Speak} = PermissionFlagsBits;
  assert.equal(url.hostname,'discord.com');
  assert.equal(url.searchParams.get('scope'),'bot');
  assert.equal(BigInt(url.searchParams.get('permissions')),ViewChannel|Connect|Speak);
});

test('Only regular visible voice rooms are offered and no joining restricted rooms', async()=>{
  const common = {viewable:true,joinable:true,speakable:true,type:ChannelType.GuildVoice};
  const channels = new Map([['1',{...common,id:'1'}],['2',{...common,id:'2',joinable:false}],
    ['3',{...common,id:'3',viewable:false}],['4',{...common,id:'4',type:ChannelType.GuildStageVoice}]]);
  const client = {isReady:()=>true,user:{id:'123'},guilds:{cache:new Map([['s',{id:'s',available:true,channels:{cache:channels}}]])}};
  const [g] = destinations(client);
  assert.deepEqual(g.rooms.map(r=>[r.id,r.eligible]),[['1',true],['2',false]]);
  const events = [];
  const bot = new Radio(e=>events.push(e));
  bot.client = client;
  await bot.join({server:'s', channel:'2'});
  assert.match(events[0].error,/Connect/);
  assert(!bot.stream);
});

test('No secret appears in validation events and login rejects an invalid token locally', async()=>{
  const events=[];
  const r = new Radio(e=>events.push(e));
  await r.login({token:'short-test-string'});
  assert.equal(events[0].type,'error');
  assert(!JSON.stringify(events).includes('short-test-string'));
  r.close();
});

test('Control server checks host, origin and separate launch secret. Closing it shuts down the radio', async t=>{
  let closed=false, count=0;
  const app=await serve({makeRadio:send=>({ close(){closed=true;}, frame(){count++}, showRooms(){send({type:'done'});} })});
  t.after(app.stop);
  const url = new URL(app.url), key = url.hash.slice(1);
  const sock = 'ws://' + url.host + '/desk';
  const resp=await fetch(app.url);
  assert.equal(resp.status,200);
  assert(!(await resp.text()).includes(key));
  assert.match(resp.headers.get('permissions-policy'),/microphone=\(\)/);
  assert.equal((await fetch(url.origin+'/server.mjs')).status,404);
  for(const [origin,protocol] of [[url.origin,'bad'],['https://example.com',key]]) {
    const ws=new WebSocket(sock,protocol,{origin});
    await assert.rejects(once(ws,'open'),/403/);
  }
  const conn = new WebSocket(sock,key,{origin:url.origin});
  assert.equal(JSON.parse((await once(conn,'message'))[0]).type,'hello');
  conn.send(tone); conn.send(Buffer.alloc(5)); conn.send(JSON.stringify({type:'refresh'}));
  await once(conn,'message');
  assert.equal(count,1);
  const dup=new WebSocket(sock,key,{origin:url.origin});
  await assert.rejects(once(dup,'open'),/403/);
  conn.close(); await once(conn,'close'); await wait(50);
  assert(closed);
});
