// The context resamples to 48 kHz. Pack one 20 ms stereo frame per transfer.
// Zero remains zero, including for a suspended source. There is no mic input.
class TabFrames extends AudioWorkletProcessor {
  constructor() {
    super();
    this.buffer = new Int16Array(1920);
    this.pos = 0;
    this.gain = 0.65;
    this.peak = 0;
    this.port.onmessage = ({ data }) => { this.gain = Math.max(0,Math.min(1,Number(data) || 0)); };
  }
  process(inputs, outputs) {
    const [l, r = l] = inputs[0];
    for (let i=0; i<outputs[0][0].length; i++) {
      const a = Math.min(1,Math.max(-1,l?.[i] || 0));
      const b = Math.min(1,Math.max(-1,r?.[i] || 0));
      this.peak = Math.max(this.peak,Math.abs(a),Math.abs(b));
      this.buffer[this.pos++] = Math.round(32767*this.gain*a);
      this.buffer[this.pos++] = Math.round(32767*this.gain*b);
      if (this.pos === 1920) {
        const data = this.buffer.buffer;
        this.port.postMessage({data,peak:this.peak,time:currentTime},[data]);
        this.buffer = new Int16Array(1920);
        this.peak = 0;
        this.pos = 0;
      }
    }
    return true; // The output is intentionally silent to prevent monitoring twice.
  }
}
registerProcessor('tab-frames',TabFrames);
