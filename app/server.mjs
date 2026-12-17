import http from 'node:http';
import { randomBytes } from 'node:crypto';
import { readFileSync, existsSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { WebSocketServer, WebSocket } from 'ws';
import { Radio, keyring } from './discord.mjs';
import { DesktopSource } from './desktop.mjs';
import { FRAME_BYTES } from './audio.mjs';

const files = new Map();
for (const [name, type] of Object.entries({
  'index.html':'text/html', 'panel.css':'text/css', 'panel.js':'text/javascript',
  'processor.js':'text/javascript', 'mark.svg':'image/svg+xml'
})) files.set(name === 'index.html' ? '/' : '/' + name, {
  type, content:readFileSync(new URL('./public/' + name, import.meta.url))
});

export async function serve({ port = 0, makeRadio = send => new Radio(send), openDesktop, onIdle } = {}) {
  const secret = randomBytes(32).toString('hex');
  const host = '127.0.0.1';
  let authority, idle, current;
  const server = http.createServer((req, res) => {
    const asset = files.get(req.url);
    if (req.headers.host !== authority || req.method !== 'GET' || !asset) {
      res.writeHead(404); res.end(); return;
    }
    res.writeHead(200, {
      'Content-Type':asset.type + '; charset=utf-8', 'Cache-Control':'no-store',
      'Content-Security-Policy':"default-src 'self'; connect-src 'self' ws://" + authority +
        "; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'none'",
      'X-Content-Type-Options':'nosniff', 'Referrer-Policy':'no-referrer',
      'Permissions-Policy':'camera=(), microphone=(), display-capture=(self)',
      'Cross-Origin-Resource-Policy':'same-origin'
    });
    res.end(asset.content);
  });
  const sockets = new WebSocketServer({ noServer:true, maxPayload:8192, perMessageDeflate:false });
  const expire = ms => { clearTimeout(idle); if (onIdle) idle = setTimeout(onIdle, ms); };
  server.on('upgrade', (req, socket, head) => {
    if (req.headers.host !== authority || req.headers.origin !== 'http://' + authority ||
        req.headers['sec-websocket-protocol'] !== secret || req.url !== '/desk' || current) {
      socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n'); return;
    }
    sockets.handleUpgrade(req, socket, head, ws => {
      current = ws;
      clearTimeout(idle);
      let seen = true;
      const send = o => { if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(o)); };
      const radio = makeRadio(send);
      const desktop = new DesktopSource(radio, send, openDesktop);
      const timer = setInterval(() => {
        if (!seen) return ws.terminate();
        seen = false; ws.ping();
      }, 10000);
      ws.on('pong', () => { seen = true; });
      ws.on('error', () => ws.terminate());
      ws.once('close', () => {
        clearInterval(timer);
        if (current === ws) { current = null; expire(60000); }
        desktop.stop();
        radio.close();
      });
      async function handle(data, binary) {
        if (binary) {
          if (!desktop.active && data.length === FRAME_BYTES) radio.frame(data);
          return;
        }
        let msg;
        try { msg = JSON.parse(data.toString()); } catch { return; }
        switch (msg?.type) {
          case 'login': await radio.login(msg); break;
          case 'refresh': radio.showRooms(); break;
          case 'logout': radio.drop(); break;
          case 'desktop': await desktop.start(msg.key,msg.gain); break;
          case 'gain': desktop.setGain(msg.gain); break;
          case 'releaseDesktop': desktop.stop(); break;
          case 'go':
            if (desktop.active ? desktop.active.ready && msg.key === desktop.active.key : !msg.key) await radio.join(msg);
            else radio.leave('Select the music source again.');
            break;
          case 'stop': radio.leave(); break;
          case 'forget': {
            try {
              const removed = await (await keyring()).deletePassword();
              send({type:'notice',text:removed ? 'Saved bot token removed.' : 'No token saved on this computer.'});
            } catch { radio.fail('Could not open your credential store. Check your system settings.'); }
            break;
          }
        }
      }
      ws.on('message', (data, binary) => {
        handle(data,binary).catch(() => radio.drop('Connection interrupted. Connect the bot again.'));
      });
      send({type:'hello'});
    });
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port,host,resolve);
  });
  authority = host + ':' + server.address().port;
  expire(15*60*1000);
  return {
    hasPanel:() => !!current,
    url:'http://' + authority + '/#' + secret,
    stop() {
      current?.terminate();
      server.close();
      server.closeAllConnections();
      sockets.close();
      onIdle = null; clearTimeout(idle);
    }
  };
}

function launch(url, focus = false) {
  let command, args;
  if (process.platform === 'darwin') {
    command = '/usr/bin/open';
    const browser = ['Google Chrome','Microsoft Edge'].find(n => existsSync('/Applications/' + n + '.app'));
    args = browser ? (focus ? ['-a',browser] : ['-a',browser,url]) : [url];
  } else if (process.platform === 'win32') {
    const roots = [process.env.ProgramFiles,process.env['ProgramFiles(x86)'],process.env.LOCALAPPDATA].filter(Boolean);
    command = ['Google/Chrome/Application/chrome.exe','Microsoft/Edge/Application/msedge.exe']
      .flatMap(bin => roots.map(root => join(root, bin))).find(p => existsSync(p));
    if (!command) return;
    args = [url];
  } else return;
  const browser = spawn(command,args,{stdio:'ignore',detached:true});
  browser.on('error', () => console.log('Open the private link above in Chrome or Edge.'));
  browser.unref();
}
if (import.meta.main) {
  const app = await serve({onIdle:shutdown});
  function shutdown() {
    app.stop();
    setTimeout(() => process.exit(0), 500).unref();
  }
  if (process.platform === 'darwin') process.on('SIGUSR2', () => launch(app.url, app.hasPanel()));
  process.once('SIGINT',shutdown);
  process.once('SIGTERM',shutdown);
  console.log('\n  WAKAMUSIC    •    Discord radio\n\n  Keep this window open. Press Ctrl+C to quit.\n  Private control link for Chrome or Edge on this computer only\n\n  ' + app.url + '\n');
  if (!process.argv.includes('--no-open')) launch(app.url);
}
