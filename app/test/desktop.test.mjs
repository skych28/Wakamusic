import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DesktopSource, windowsPID } from '../desktop.mjs';
import { Radio } from '../discord.mjs';
import { FRAME_BYTES } from '../audio.mjs';

test('App capture is scoped, meters locally, reframes stereo, respects gain and drops stale audio', async()=>{
  const frames=[], messages=[], inputs=[];
  const radio = {frame: b=>frames.push(b),leave(){this.stream=null;}};
  const desk = new DesktopSource(radio,m=>messages.push(m),(key,input)=>{
    inputs.push(input); input.ready(); return ()=>{input.stopped=true;};
  });
  await desk.start('system');
  assert.equal(inputs.length,0);
  await desk.start('qq',.5);
  const pcm = Buffer.alloc(FRAME_BYTES*4);
  for (let j=0;j<pcm.length;j+=4) {pcm.writeInt16LE(-20000,j);pcm.writeInt16LE(14000,j+2);}
  const first = inputs[0];
  first.data(pcm);
  assert.equal(frames.length,0);
  assert.equal(messages[1].level,10000/32768);
  radio.stream={audio:{}};
  first.data(pcm.subarray(0,1003));first.data(pcm.subarray(1003));
  assert.equal(frames.length,3);
  assert.equal(frames[1].length,FRAME_BYTES);
  assert.equal(frames[1].readInt16LE(0),-10000);
  assert.equal(frames[1].readInt16LE(2),7000);
  await desk.start('netease',1);
  assert.equal(inputs.length,1);
  desk.setGain(-1);first.data(pcm);
  assert(frames.at(-1).equals(Buffer.alloc(FRAME_BYTES)));
  desk.stop();
  assert(first.stopped && !radio.stream);
  await desk.start('netease',1);
  first.end('stale');first.data(pcm);
  assert.equal(desk.active.key,'netease');
  inputs[1].end('finished');
  assert.equal(desk.active,null);
  assert.equal(messages.at(-1).text,'finished');
});

test('Cancelling an in-progress capture ignores late initialization',async()=>{
  let complete,stopped=false;
  const desk = new DesktopSource({},()=>assert.fail(),(key,events)=>new Promise(resolve=>{
    complete=()=>{events.ready(); resolve(()=>{stopped=true;});};
  }));
  const wait = desk.start('netease',.8);
  desk.stop();complete();await wait;
  assert(stopped);
});

test('Windows only looks up named player processes',async()=>{
  const commands=[];
  const run=async (shell,args,options)=>{
    assert.match(shell,/powershell.exe$/);assert(options.windowsHide);
    commands.push(args.at(-1));return {stdout:'3456\r\n'};
  };
  assert.equal(await windowsPID('qq',run),3456);
  assert.equal(await windowsPID('netease',run),3456);
  await assert.rejects(windowsPID('anything',run));
  assert.equal(commands.length,2);
  assert.match(commands[0],/'QQMusic'/);assert.match(commands[1],/'cloudmusic','NeteaseMusic'/);
  assert.equal(await windowsPID('qq',async()=>({stdout:'23\r\n24'})),0);
});

test('Cancelled credential lookup cannot reconnect or cancel a newer login',async()=>{
  const messages=[],pending=[];
  const radio = new Radio(e=>messages.push(e.type));
  radio.readSaved=()=>new Promise(resolve=>pending.push(resolve));
  const a=radio.login({saved:true});
  radio.drop();
  const b=radio.login({saved:true});
  pending[0]('obsolete');await a;
  assert(radio.loading);
  assert.deepEqual(messages,['loggedOut']);
  pending[1](null);await b;
  assert(!radio.loading && !radio.client);
  assert.deepEqual(messages,['loggedOut','error']);
});
