import { Client, ChannelType, Events, GatewayIntentBits, PermissionFlagsBits } from 'discord.js';
import {
  createAudioPlayer, createAudioResource, entersState, joinVoiceChannel,
  NoSubscriberBehavior, StreamType, VoiceConnectionStatus as Status
} from '@discordjs/voice';
import { LiveOpus } from './audio.mjs';

const { ViewChannel, Connect, Speak } = PermissionFlagsBits;
const invitePermissions = ViewChannel | Connect | Speak;
export function inviteFor(id) {
  const params = new URLSearchParams({
    client_id: id, scope: 'bot', permissions: String(invitePermissions), integration_type: '0'
  });
  return 'https://discord.com/oauth2/authorize?' + params;
}

export function destinations(client) {
  if (!client?.isReady()) return [];
  return [...client.guilds.cache.values()].filter(g => g.available).map(guild => ({
    id: guild.id, name: guild.name,
    rooms: [...guild.channels.cache.values()]
      .filter(c => c.type === ChannelType.GuildVoice && c.viewable)
      .sort((a,b) => a.rawPosition - b.rawPosition)
      .map(c => ({ id: c.id, name: c.name, category: c.parent?.name ?? '',
        eligible: c.joinable && c.speakable, bitrate: c.bitrate }))
  }));
}

export async function keyring() {
  const { AsyncEntry } = await import('@napi-rs/keyring');
  // Keep the existing credential namespace so upgrades retain saved logins.
  return new AsyncEntry('Side B Discord radio', 'bot-token');
}

export class Radio {
  constructor(send) { this.send = send; }
  fail(text) { this.send({ type:'error', text }); }
  showRooms() {
    if (!this.client?.isReady()) return;
    this.send({ type:'bot', name: this.client.user.username,
      invite: inviteFor(this.client.user.id), servers: destinations(this.client) });
  }
  async readSaved() { return (await keyring()).getPassword(); }
  async login({ token, saved, remember }) {
    if (this.client || this.loading || this.closed) return;
    const attempt = this.loading = Symbol('login');
    if (saved) {
      let timer;
      try {
        token = await Promise.race([this.readSaved(), new Promise((_,reject) => {
          timer = setTimeout(() => reject(new Error('timeout')),12000);
        })]);
      } catch {
        if (this.loading !== attempt) return;
        this.loading = false;
        return this.fail('Could not read the saved token. Unlock your credential store or paste the token.');
      } finally { clearTimeout(timer); }
      if (this.closed || this.loading !== attempt) return;
      if (!token) { this.loading = false; return this.fail('No saved token here yet. Enter your Discord bot token first.'); }
    }
    token = typeof token === 'string' ? token.trim().replace(/^Bot\s+/i,'') : '';
    if (!/^[\w.-]{40,256}$/.test(token)) {
      this.loading = false;
      return this.fail('Use the token on the Bot page of your Discord application. Check that you copied the whole value.');
    }
    const client = this.client = new Client({ intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildVoiceStates],
      rest: { timeout: 12000, retries: 1 }, allowedMentions: { parse: [] } });
    client.on(Events.Error, () => {
      if (this.client === client && !this.loading) this.drop('Discord reported a connection problem. Connect again.');
    });
    client.on(Events.Invalidated, () => {
      if (this.client === client) this.drop('Discord ended this session. Connect again.');
    });
    const refresh = () => {
      if (this.client !== client || this.loading) return;
      this.showRooms();
    };
    for (const e of [Events.GuildCreate, Events.GuildDelete, Events.ChannelCreate,
      Events.ChannelDelete, Events.ChannelUpdate, Events.ShardResume]) client.on(e, refresh);
    client.on(Events.VoiceStateUpdate, (_, state) => {
      if (this.client !== client || !this.stream || state.id !== client.user.id || state.guild.id !== this.stream.guild) return;
      if (state.channelId !== this.stream.channel || state.serverMute) {
        this.leave('The bot was moved, disconnected or muted. Check the channel before going live again.');
      }
    });
    const timer = setTimeout(() => {
      if (this.client === client && this.loading) this.drop('Discord took too long to connect. Check your internet and try again.');
    }, 18000);
    try {
      // Wait for the gateway's ready event, including the initial guild list.
      const ready = new Promise(resolve => client.once(Events.ClientReady, resolve));
      await client.login(token);
      if (!client.isReady()) await ready;
      if (this.client !== client) return;
      this.loading = false;
      this.showRooms();
      if (remember && !saved) {
        try {
          await (await keyring()).setPassword(token);
          if (this.client === client) this.send({type:'notice', text:'Bot token saved on this computer.'});
        } catch { this.fail('Connected for this session. Could not save the token on this computer.'); }
      }
    } catch (e) {
      if (this.client === client) this.drop(e?.code === 'TokenInvalid' || e?.status === 401 ?
        'Discord rejected the token. Copy the current token from your application’s Bot page.' :
        'Could not log in to Discord. Check the bot token and network, then try again.');
    } finally { clearTimeout(timer); }
  }
  async join({server, channel}) {
    if (this.stream || this.closed) return;
    const guild = this.client?.guilds.cache.get(server);
    const room = guild?.channels.cache.get(channel);
    if (!this.client?.isReady() || room?.type !== ChannelType.GuildVoice ||
        !room.viewable || !room.joinable || !room.speakable) {
      this.leave('Check the voice channel has space and the bot can View Channel, Connect and Speak.');
      this.showRooms(); return;
    }
    const session = this.stream = {guild:server, channel};
    const end = message => { if (this.stream === session) this.leave(message); };
    try {
      const conn = session.conn = joinVoiceChannel({
        guildId:server, channelId:channel, adapterCreator:guild.voiceAdapterCreator,
        selfDeaf:true, selfMute:false, daveEncryption:true
      });
      conn.on('error', () => end('Voice connection failed. Check your network and rejoin.'));
      conn.on(Status.Disconnected, () => end('The bot disconnected from voice. Start again when ready.'));
      conn.on(Status.Destroyed, () => end('Discord closed the voice connection.'));
      await entersState(conn, Status.Ready, 20000);
      if (this.stream !== session) return;
      const audio = session.audio = new LiveOpus(room.bitrate);
      const player = session.player = createAudioPlayer({ behaviors: {noSubscriber:NoSubscriberBehavior.Pause} });
      player.on('error', () => end('The audio encoder stopped. Select your music source again.'));
      conn.subscribe(player);
      player.play(createAudioResource(audio, { inputType:StreamType.Opus }));
      session.last = Date.now();
      session.guard = setInterval(() => {
        if (Date.now() - session.last > 10000) end('Audio stopped arriving. Choose the player again.');
        else if (conn.state.status !== Status.Ready) end('Discord voice was interrupted. Start again to reconnect.');
      }, 2500);
      this.send({ type:'live', room: room.name, server: guild.name, bitrate:Math.min(128000, room.bitrate) });
    } catch {
      end('Could not join voice. Check bot permissions, channel capacity and UDP network access.');
    }
  }
  frame(buffer) {
    if (!this.stream?.audio) return;
    this.stream.last = Date.now();
    this.stream.audio.add(buffer);
  }
  leave(error) {
    const session = this.stream;
    this.stream = null;
    if (session) {
      clearInterval(session.guard);
      session.player?.stop(true);
      session.audio?.destroy();
      if (session.conn && session.conn.state.status !== Status.Destroyed) session.conn.destroy();
    }
    this.send({type:'stopped', error});
  }
  drop(error) {
    if (this.stream) this.leave();
    const c = this.client;
    this.client = null;
    this.loading = false;
    if (c) void c.destroy().catch(() => {});
    this.send({type:'loggedOut', error});
  }
  close() {
    this.closed = true;
    this.drop();
  }
}
