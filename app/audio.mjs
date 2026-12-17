import { Readable } from 'node:stream';
import Opus from 'opusscript';

// One stereo, signed 16-bit little-endian frame for every 20 ms of the Discord clock.
export const SAMPLES = 960;
export const FRAME_BYTES = SAMPLES * 2 * 2;
const SILENCE = Buffer.from([0xf8, 0xff, 0xfe]);

// Drive the encoder from Discord's player clock. Keep a small jitter buffer and
// skip stale chunks instead of playing a backlog after the browser or PC sleeps.
export class LiveOpus extends Readable {
  constructor(bitrate) {
    super({ objectMode: true, highWaterMark: 1 });
    this.codec = new Opus(48000, 2, Opus.Application.AUDIO);
    this.codec.encoderCTL(4002, Math.min(128000, Math.max(8000, bitrate || 64000)));
    this.queue = [];
    this.primed = false;
    this.last = 0;
  }
  add(frame) {
    if (this.destroyed || frame.length !== FRAME_BYTES) return;
    const now = performance.now();
    if (now - this.last > 250) this.flushFrames();
    this.last = now;
    if (this.queue.length >= 10) this.queue.splice(0, this.queue.length - 3);
    this.queue.push(frame);
  }
  flushFrames() {
    this.primed = false;
    this.queue.length = 0;
  }
  packet() {
    if (performance.now() - this.last > 250) this.flushFrames();
    if (!this.queue.length) this.primed = false;
    if (!this.primed && this.queue.length < 3) return SILENCE;
    this.primed = true;
    return this.codec.encode(this.queue.shift(), SAMPLES);
  }
  _read() {
    try { this.push(this.packet()); } catch (err) { this.destroy(err); }
  }
  _destroy(error, done) {
    this.flushFrames();
    this.codec.delete();
    done(error);
  }
}
