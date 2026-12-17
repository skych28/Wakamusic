import { execFile, spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { win32 } from 'node:path';
import { promisify } from 'node:util';
import { FRAME_BYTES } from './audio.mjs';

const players = new Map([['qq', 'QQ Music'], ['netease', '网易云音乐']]);
const issues = {
  21: 'Install the selected music app or choose a browser tab.',
  22: 'Start a song in the desktop app, then select it again.',
  23: 'Allow Wakamusic to capture system audio in System Settings → Privacy & Security → Screen & System Audio Recording, then reopen Wakamusic.',
  24: 'Could not start the app audio device. Reopen Wakamusic and try again.',
  25: 'Could not convert the app’s audio. Check your sound output and try again.'
};

export async function windowsPID(key, run = promisify(execFile)) {
  if (!players.has(key)) throw new Error('Unsupported player');
  const names = key === 'qq' ? "'QQMusic'" : "'cloudmusic','NeteaseMusic'";
  const command = 'Get-Process -Name ' + names + ' -ErrorAction SilentlyContinue | ' +
    'Where-Object { $_.SessionId -eq (Get-Process -Id $PID).SessionId } | ' +
    'Sort-Object StartTime | Select-Object -First 1 -ExpandProperty Id';
  const shell = win32.join(process.env.SystemRoot || 'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe');
  const { stdout } = await run(shell,['-NoProfile','-NonInteractive','-Command',command],
    { windowsHide:true, timeout:6500, maxBuffer:4096 });
  const id = Number(stdout.trim());
  return Number.isSafeInteger(id) && id > 0 && id <= 0xffffffff ? id : 0;
}

function openMac(key, events) {
  if (!process.env.WAKAMUSIC_CAPTURE) throw new Error('Run Wakamusic.app');
  const child = spawn(process.env.WAKAMUSIC_CAPTURE,['--capture',key],{stdio:['ignore','pipe','pipe']});
  const log = createInterface({input:child.stderr});
  log.on('line', line => {
    if (line === 'WAKAMUSIC_READY') events.ready();
    const issue = /^WAKAMUSIC_ERROR (\d+)$/.exec(line);
    if (issue) events.end(issues[issue[1]]);
  });
  child.on('error', () => events.end());
  child.stdout.on('error', () => events.end());
  child.stdout.on('data', events.data);
  child.once('close', code => events.end(issues[code] || (code === 0 ? 'The desktop player closed.' : undefined)));
  return () => {
    if (child.exitCode != null || child.signalCode) return;
    child.kill('SIGTERM');
    const timeout = setTimeout(() => {
      if (child.exitCode == null && !child.signalCode) child.kill('SIGKILL');
    }, 2000);
    timeout.unref();
    child.once('close', () => clearTimeout(timeout));
  };
}

async function openWindows(key, events) {
  const id = await windowsPID(key);
  if (!id) { events.end(issues[22]); return; }
  const { default: addon } = await import('loopback-capture');
  if (!events.current()) return;
  const recorder = new addon.LoopbackCapture();
  recorder.start(id, events.data);
  events.ready();
  const poll = setInterval(() => {
    try {
      process.kill(id, 0); // existence check only
      if (recorder.lastError) events.end();
      else events.idle(); // WASAPI omits silent buffers when playback pauses.
    } catch { events.end('The player stopped. Open it and select the app again.'); }
  },1000);
  return () => { clearInterval(poll); try { recorder.stop(); } catch {} };
}

export class DesktopSource {
  constructor(radio, send, open = process.platform === 'win32' ? openWindows : openMac) {
    this.radio = radio;
    this.send = send;
    this.open = open;
  }
  setGain(n) {
    if (this.active && Number.isFinite(n)) this.active.gain = Math.max(0, Math.min(1,n));
  }
  stop() {
    const old = this.active;
    if (!old) return;
    this.active = null;
    clearTimeout(old.timeout);
    old.stop?.();
    if (this.radio.stream) this.radio.leave();
  }
  async start(key, gain) {
    if (this.radio.stream || !players.has(key)) return;
    this.stop();
    const state = this.active = {key, gain:.65, ready:false, pending:Buffer.alloc(0), sent:-Infinity, peak:0};
    this.setGain(gain);
    const current = () => this.active === state;
    const end = text => {
      if (!current()) return;
      this.stop();
      this.send({type:'sourceEnded',key,text:text || 'Could not capture ' + players.get(key) + '. Start playback in the app and select it again.'});
    };
    state.timeout = setTimeout(() => end('Still waiting for the player. Check audio permissions and start a song before trying again.'),35000);
    const ready = () => {
      if (!current() || state.ready) return;
      clearTimeout(state.timeout);
      state.ready = true;
      this.send({type:'sourceReady',key});
    };
    const data = chunk => {
      if (!current() || !state.ready) return;
      const joined = state.pending.length ? Buffer.concat([state.pending,chunk]) : chunk;
      let i = 0;
      for (; i + FRAME_BYTES <= joined.length; i += FRAME_BYTES) {
        const session = this.radio.stream?.audio;
        const pcm = session && session === state.lastStream ? Buffer.allocUnsafe(FRAME_BYTES) : null;
        state.lastStream = session; // skip any frame spanning the off-air boundary
        for (let j=0;j<FRAME_BYTES;j+=2) {
          const sample = Math.round(joined.readInt16LE(i+j) * state.gain);
          state.peak = Math.max(state.peak,Math.abs(sample)/32768);
          if (pcm) pcm.writeInt16LE(sample,j);
        }
        if (pcm) this.radio.frame(pcm);
        const now = performance.now();
        if (now - state.sent >= 50) {
          this.send({type:'peak',key,level:state.peak});
          state.sent = now; state.peak = 0;
        }
      }
      state.pending = Buffer.from(joined.subarray(i));
    };
    const idle = () => { if (current() && this.radio.stream?.audio) this.radio.stream.last = Date.now(); };
    try {
      const stop = await this.open(key,{current,ready,data,idle,end});
      if (current()) state.stop = stop;
      else stop?.();
    } catch { end(); }
  }
}
