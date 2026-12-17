# Wakamusic

Play **QQ Music (QQ音乐)** or **NetEase Cloud Music (网易云音乐)** in a Discord voice channel while you talk. Wakamusic runs on your computer. Choose a desktop player or a Chrome or Edge tab and control the music in that player.

**[Download for Windows 11 x64](https://github.com/skych28/Wakamusic/releases/latest/download/Wakamusic-Windows-11-x64.zip)** · **[Download for Apple Silicon Macs](https://github.com/skych28/Wakamusic/releases/latest/download/Wakamusic-macOS-arm64.zip)** · [中文使用说明](#中文使用说明)

![Wakamusic local control panel with desktop app and browser tab options](docs/player.png)

## Get started

1. **Install the app.** On Windows, extract the entire ZIP to a local folder and open `Start Wakamusic.cmd`. Keep the terminal open. On Apple Silicon Macs with macOS 14.4 or later, unzip and move `Wakamusic.app` to Applications. Keep the app outside cloud-synced folders. The builds include Node.js. Windows is unsigned and the Mac build is locally signed without Apple notarization. You can also build from source below.
2. **Connect your own Discord bot.** Create a dedicated application in the [Discord Developer Portal](https://discord.com/developers/applications). Get your bot token on the Bot page. Paste it only into the local Wakamusic panel opened by the app. Click **Connect bot**, then **Add bot to server**. Ask a server admin to approve the invitation if necessary. The bot needs View Channel, Connect and Speak.
3. **Play a song.** Sign in directly to your music player. Start playback, then choose the matching **Desktop app** in Wakamusic. On Mac, allow system audio capture when prompted. For a web player choose **Browser tab** and share the tab playing music with **Share tab audio** enabled.
4. **Check the meter.** When it says **Audio detected**, select a server and voice channel. Click **Go live**. Everyone there can hear the selected player, including any sounds between songs. Keep the player and panel open. **Stop** disconnects voice and releases capture.

Your music login stays in the music player. Wakamusic connects directly to Discord using your bot. The control panel listens on 127.0.0.1. Keep the private launch link and bot token to yourself. **Remember** uses the operating system credential store. Never post credentials in GitHub issues. Only share audio you have permission to broadcast.

### Troubleshooting

- No audio? Start playback before selecting the app. Release and reselect it. Check the player volume and macOS audio capture permission. Try browser mode if the app is silent.
- Hearing music twice? Mute the bot for yourself in Discord.
- No voice channels? Check the channel permissions and capacity. Use a regular voice channel.
- Keep one instance per bot running. Closing the panel ends the session. No hosting subscription is required.

## 中文使用说明

1. 下载上方对应系统的压缩包。Windows 11 x64 用户请完整解压，双击 `Start Wakamusic.cmd`。Apple 芯片 Mac 用户请将 `Wakamusic.app` 移到「应用程序」。
2. 在 [Discord 开发者平台](https://discord.com/developers/applications) 创建自己的机器人，在 Bot 页面获取令牌。仅将令牌粘贴到本机打开的 Wakamusic 面板，点击 **Connect bot**，再点击 **Add bot to server** 邀请机器人加入服务器。请勿分享令牌。
3. 在 QQ 音乐或网易云音乐里登录并播放歌曲，在 **Desktop app** 下选择对应的播放器。Mac 首次使用时需允许捕获系统音频。也可选 **Browser tab**，共享正在播放的网页标签及其音频。
4. 看到 **Audio detected** 后，选择服务器和语音频道，点击 **Go live** 开始播放。保持电脑唤醒并打开播放器和控制面板。点击 **Stop** 停止分享。

## Run from source

Use Node.js 24.24.0 and npm. From the repository root run the following commands.

```sh
cd app
npm ci --ignore-scripts
npm test
npm start
```

This starts the local panel for browser capture and Windows process capture. For Mac desktop capture, build the native launcher on an Apple Silicon Mac with Xcode command line tools and the macOS 26 SDK. Run `bash native/prepare.sh` and then `bash native/package.sh` from the repository root in a clean checkout. The ZIPs appear in `work/build.nosync`. The packaging scripts also require Python 3.

Wakamusic uses discord.js, @discordjs/voice, opusscript, @napi-rs/keyring and loopback-capture. This is an independent project. Music availability depends on your account and player.
