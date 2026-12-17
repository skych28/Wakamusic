const el = id => document.getElementById(id);
let ws, online = false, busy = false, bot = null, capture = null, selecting = false;
const names = {qq:'QQ Music', netease:'网易云音乐'};
let mode = 'apps', loginTimer;
let stage = 'idle', liveInfo = null, meterLevel = 0, lastLoud = 0;

function notify(text, issue = true) {
  el('notice').hidden = !text;
  el('notice').classList.toggle('issue', issue);
  el('message').textContent = text || '';
  if (text && issue && el('notice').getBoundingClientRect().top < 0) el('notice').scrollIntoView({block:'start'});
}
function send(msg) {
  if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
}

function refresh() {
  const active = stage !== 'idle', live = stage === 'live';
  const status = el('status');
  document.body.className = stage;
  status.className = 'label' + (live ? ' onair' : online ? ' online' : '');
  status.textContent = live ? 'On air' : !online ? 'Offline' : bot ? 'Bot connected' : 'Local session';
  el('login').hidden = !!bot;
  el('logout').hidden = !bot;
  el('connected').hidden = !bot;
  for (const id of ['connect','saved','forget','token','save']) el(id).disabled = !online || busy;
  el('connect').textContent = busy ? 'Connecting…' : 'Connect bot';
  el('cancelLogin').hidden = !busy;
  if (!busy) clearTimeout(loginTimer);
  const pending = capture?.pending;
  for (const id of ['apps','tabs']) {
    el(id).disabled = active || selecting;
    el(id).setAttribute('aria-pressed',String(mode === id));
  }
  for (const id of Object.keys(names)) {
    el(id).disabled = !online || active || selecting || pending;
    el(id).setAttribute('aria-pressed',String(capture?.desktop === id));
  }
  el('appMode').hidden = mode !== 'apps';
  el('tabMode').hidden = mode !== 'tabs';
  el('appHint').hidden = !!capture;
  el('selection').textContent = pending ? 'Opening ' + names[capture.desktop] + '… Check for a permission prompt.' :
    capture?.desktop ? names[capture.desktop] + ' · App audio' : 'Tab audio only';
  el('release').textContent = pending ? 'Cancel' : 'Release';
  el('server').disabled = active || !bot?.servers.length;
  el('channel').disabled = active || !server()?.rooms.some(r => r.eligible);
  el('refresh').disabled = active;
  el('choose').disabled = !online || selecting || active;
  el('chooseText').textContent = selecting ? 'Waiting for tab…' : capture ? 'Change tab' : 'Choose music tab';
  el('captureHelp').hidden = !!capture;
  el('selected').hidden = !capture;
  el('release').hidden = active;
  el('go').disabled = !online || selecting || !!pending || (!active && !(capture && room()?.eligible && bot));
  el('goText').textContent = live ? 'Stop' : active ? 'Cancel' : 'Go live';
  el('session').textContent = live ? liveInfo.room : active ? 'Joining voice…' : 'Off air';
  const message = live ? liveInfo.server + ' · ' + Math.round(liveInfo.bitrate/1000) + ' kbps' :
    active ? 'Waiting for Discord.' : !online ? 'Open the private link in the launcher.' :
    !bot && !capture ? 'Connect a bot and choose a music source.' :
    !bot ? 'Only you can hear this. Connect a bot next.' :
    !room()?.eligible ? 'Choose a voice channel.' :
    pending ? 'Waiting for the music app.' : !capture ? 'Select the player you want to share.' : 'Ready for ' + room().name + ' · ' + server().name;
  el('instruction').textContent = message;
  if (!capture) { lastLoud = 0; meterLevel = 0; }
}

function server() { return bot?.servers.find(x => x.id === el('server').value); }
function room() { return server()?.rooms.find(x => x.id === el('channel').value); }
function options(id, items, prompt, auto) {
  const node = el(id), previous = node.value;
  node.replaceChildren(new Option(prompt,''));
  for (const {id,name,category,eligible} of items) {
    const option = new Option((category ? category + ' / ' : '') + name + (eligible === false ? ' (unavailable)' : ''), id);
    option.disabled = eligible === false;
    node.add(option);
  }
  const valid = items.filter(x => x.eligible !== false);
  node.value = valid.some(x => x.id === previous) ? previous : auto && valid.length === 1 ? valid[0].id : '';
}
function showChannels() {
  const guild = server();
  options('channel', guild?.rooms || [], 'Select a voice channel',false);
  el('roomHint').textContent = !guild ? 'Add your bot or select a server above.' :
    guild.rooms.some(r => r.eligible) ? 'Everyone in this channel will hear the music.' :
    'No available channels. Check View Channel, Connect and Speak, and make sure the channel has space.';
  refresh();
}
function applyBot(msg) {
  bot = msg;
  el('botName').textContent = msg.name;
  el('invite').href = msg.invite;
  el('inviteHint').textContent = msg.servers.length ?
    'Already added the bot? Select your destination below.' :
    'Allow View Channel, Connect and Speak. Then return here to choose a voice channel.';
  options('server',bot.servers,'Select a server',true);
  showChannels();
}

function link() {
  const key = location.hash.slice(1) || sessionStorage.getItem('control');
  if (!key || !/^[a-f0-9]{64}$/.test(key)) {
    notify('Open the private link from the Wakamusic launcher in Chrome or Edge.'); refresh(); return;
  }
  history.replaceState(null,'','/');
  sessionStorage.setItem('control', key);
  ws = new WebSocket('ws://' + location.host + '/desk',key);
  ws.onclose = () => {
    online = false; bot = null; busy = false; stage = 'idle';
    release(); refresh();
    notify('Session closed. Use a single control tab. Reopen Wakamusic if needed.');
  };
  ws.onmessage = ({data}) => {
    const msg = JSON.parse(data);
    switch(msg.type) {
      case 'hello': online = true; break;
      case 'peak':
        if (capture?.desktop === msg.key) {
          meterLevel = Math.max(meterLevel,msg.level);
          if (msg.level > .001) lastLoud = performance.now();
        }
        return;
      case 'sourceReady':
        if (capture?.desktop === msg.key) capture.pending = false;
        break;
      case 'sourceEnded':
        if (capture?.desktop === msg.key) {
          capture = null; stage = 'idle'; liveInfo = null; notify(msg.text);
        }
        break;
      case 'error': busy = false; notify(msg.text); break;
      case 'notice': notify(msg.text,false); break;
      case 'bot': busy = false; applyBot(msg); break;
      case 'live':
        if (stage !== 'joining' || !capture) { send({type:'stop'}); break; }
        stage = 'live'; liveInfo = msg; break;
      case 'loggedOut':
        stage = 'idle'; bot = null; busy = false; liveInfo = null;
        el('server').replaceChildren(); el('channel').replaceChildren();
        if (msg.error) notify(msg.error);
        break;
      case 'stopped':
        stage = 'idle'; liveInfo = null;
        if (msg.error) notify(msg.error);
        break;
    }
    refresh();
  };
}
function login(saved) {
  notify('');
  const token = el('token').value.trim();
  el('token').value = '';
  busy = true; refresh();
  loginTimer = setTimeout(() => {
    if (busy) cancelLogin('Connection timed out. Check your network, then retry or reopen Wakamusic.');
  },saved ? 32000 : 21000);
  send({type:'login', token: saved ? undefined : token, saved, remember:el('save').checked});
}
function cancelLogin(text) {
  if (!busy) return;
  busy = false; send({type:'logout'}); notify(text); refresh();
}
el('cancelLogin').onclick = () => cancelLogin('');
el('auth').onsubmit = event => { event.preventDefault(); login(false); };
el('saved').onclick = () => login(true);
el('forget').onclick = () => {
  if (confirm('Delete the Wakamusic bot token saved on this computer?')) send({type:'forget'});
};
el('logout').onclick = () => { notify(''); stop(); send({type:'logout'}); };
el('server').onchange = showChannels;
el('channel').onchange = refresh;
el('refresh').onclick = () => { notify(''); send({type:'refresh'}); };
el('dismiss').onclick = () => notify('');
el('help').onclick = () => el('tips').showModal();
el('close').onclick = () => el('tips').close();

function stop() {
  if (stage !== 'idle') send({type:'stop'});
  stage = 'idle'; liveInfo = null; refresh();
}
function release() {
  stop();
  const old = capture;
  capture = null;
  if (old?.desktop) send({type:'releaseDesktop'});
  else if (old) {
    old.work.port.onmessage = null;
    old.track.stop();
    old.source.disconnect(); old.work.disconnect();
    void old.ctx.close();
  }
  refresh();
}
function volume() {
  const v = Number(el('volume').value);
  el('level').value = v + '%';
  if (capture?.desktop) send({type:'gain',gain:v/100});
  else capture?.work.port.postMessage(v/100);
}
for (const id of ['apps','tabs']) el(id).onclick = () => {
  if (mode !== id) { release(); mode = id; refresh(); }
};
for (const key of Object.keys(names)) el(key).onclick = () => {
  release(); notify('');
  capture = {desktop:key,pending:true};
  send({type:'desktop',key,gain:Number(el('volume').value)/100});
  refresh();
};
el('volume').oninput = volume;
el('release').onclick = release;
el('choose').onclick = async () => {
  if (!navigator.mediaDevices?.getDisplayMedia || !window.AudioWorkletNode) {
    notify('Open the private launcher link in desktop Chrome or Edge to share tab audio.'); return;
  }
  let media, ctx;
  selecting = true; notify(''); refresh();
  try {
    media = await navigator.mediaDevices.getDisplayMedia({
      video:{ displaySurface:'browser', frameRate:1 },
      audio:{ echoCancellation:false, noiseSuppression:false, autoGainControl:false, suppressLocalAudioPlayback:false },
      selfBrowserSurface:'exclude', surfaceSwitching:'exclude', systemAudio:'exclude', monitorTypeSurfaces:'exclude'
    });
    const tab = media.getVideoTracks()[0]?.getSettings().displaySurface === 'browser';
    for (const v of media.getVideoTracks()) v.stop();
    if (!tab) { notify('Select a browser tab. Windows and entire screens are blocked.'); return; }
    const track = media.getAudioTracks()[0];
    if (!track) { notify('Choose the music tab again and turn on Share tab audio in the picker.'); return; }
    ctx = new AudioContext({sampleRate:48000,latencyHint:'interactive'});
    await ctx.resume();
    await ctx.audioWorklet.addModule('/processor.js');
    if (!online || track.readyState !== 'live') { notify('Tab sharing ended. Choose the tab again.'); return; }
    const source = ctx.createMediaStreamSource(new MediaStream([track]));
    const work = new AudioWorkletNode(ctx,'tab-frames',{numberOfInputs:1, numberOfOutputs:1, outputChannelCount:[1]});
    release();
    const current = capture = {ctx,source,work,track};
    work.port.onmessage = ({data:{data,peak,time}}) => {
      if (current !== capture || current.ctx.currentTime - time > .25) return;
      meterLevel = Math.max(meterLevel, peak);
      if (peak > .001) lastLoud = performance.now();
      if (stage === 'live' && ws.readyState === WebSocket.OPEN && ws.bufferedAmount < 38400) ws.send(data);
    };
    const ended = () => {
      if (current !== capture) return;
      release(); notify('Tab sharing ended. The bot is off air.',false);
    };
    track.onended = ended; work.onprocessorerror = ended;
    volume(); source.connect(work); work.connect(ctx.destination);
    media = null; ctx = null;
  } catch (err) {
    notify(err.name === 'NotAllowedError' ? 'Sharing cancelled or blocked. Choose a browser tab and allow tab audio.' :
      'Could not open tab audio. Try again using desktop Chrome or Edge.');
  } finally {
    media?.getTracks().forEach(t=>t.stop());
    if (ctx) void ctx.close();
    selecting = false; refresh();
  }
};
el('go').onclick = () => {
  notify('');
  if (stage !== 'idle') { release(); return; }
  if (!room()?.eligible || !capture || capture.pending || (!capture.desktop && capture.track.readyState !== 'live')) return;
  stage = 'joining'; refresh();
  send({type:'go', key:capture.desktop, server:server().id, channel:room().id});
};
window.addEventListener('pagehide', () => {release(); ws?.close();});

const meter = el('meter').getContext('2d');
const historyBars = Array(64).fill(0);
let lastDraw = -100;
function paint(t) {
  if (t - lastDraw >= 46) {
    lastDraw = t;
    historyBars.shift();
    historyBars.push(capture ? Math.min(1,Math.pow(meterLevel,.58)) : 0);
    meterLevel = 0;
    meter.clearRect(0,0,640,70);
    historyBars.forEach((level,i) => {
      const h = 6 + level * 60;
      meter.fillStyle = level < .02 ? '#777971' : level > .94 ? '#ff693f' : '#ffefbd';
      meter.fillRect(i*10+2,35-h/2,6,h);
    });
    const active = capture && lastLoud && t-lastLoud < 1250;
    const text = !capture ? 'No source' : capture.pending ? 'Opening…' : active ? 'Audio detected' : 'Waiting for audio';
    if (el('signal').textContent !== text) {
      el('signal').textContent = text;
      el('signal').classList.toggle('sound',!!active);
    }
  }
  requestAnimationFrame(paint);
}
link(); volume(); requestAnimationFrame(paint);
