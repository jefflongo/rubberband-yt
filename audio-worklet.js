const RENDER_QUANTUM = 128;
const CHANNELS = 2;

class RubberBandProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.lib = null;
    this.handle = 0;
    this.inputIndex = 0;
    this.outputIndex = 0;
    this.rate = 1;
    this.skip = 0;

    this.port.onmessage = ({ data }) => this.onMessage(data);

    createRubberBand({})
      .then((lib) => {
        const handle = lib._rb_create(sampleRate, CHANNELS, RENDER_QUANTUM);
        if (!handle) {
          throw new Error('[rb-yt] rb_create failed');
        }

        this.lib = lib;
        this.handle = handle;
        this.inputIndex = lib._rb_input(handle) >>> 2;
        this.outputIndex = lib._rb_output(handle) >>> 2;

        this.port.postMessage({ ready: true });
      })
      .catch((error) => this.port.postMessage({ error: String(error?.message || error) }));
  }

  onMessage({ rate, reset }) {
    const { lib, handle } = this;
    if (!lib) return;

    if (rate > 0 && rate !== this.rate) {
      lib._rb_set_rate(this.handle, rate);
      this.rate = rate;
    }

    if (reset) {
      lib._rb_reset(handle);
      this.skip = lib._rb_start_delay(handle);

      // run pad samples through the processor
      lib.HEAPF32.fill(0, this.inputIndex, this.inputIndex + CHANNELS * RENDER_QUANTUM);
      for (let remaining = lib._rb_preferred_start_pad(handle); remaining > 0; remaining -= RENDER_QUANTUM) {
        lib._rb_process(handle, Math.min(remaining, RENDER_QUANTUM));

        // discard skip samples
        while (this.skip > 0) {
          const requested = Math.max(Math.min(this.skip, lib._rb_available(handle), RENDER_QUANTUM), 0);
          const retrieved = lib._rb_retrieve(handle, requested);
          if (retrieved > 0) {
            this.skip -= retrieved;
          } else {
            break;
          }
        }
      }
    }
  }

  process(inputs, outputs) {
    const { lib, handle } = this;
    if (!lib) return true;

    // load input into rubber band input buffer
    const input = inputs[0];
    if (input?.[0]?.length === RENDER_QUANTUM) {
      for (let c = 0; c < CHANNELS; c++) {
        lib.HEAPF32.set(input[c], this.inputIndex + c * RENDER_QUANTUM);
      }
      lib._rb_process(handle, RENDER_QUANTUM);
    }

    // discard skip samples
    while (this.skip > 0) {
      const requested = Math.max(Math.min(this.skip, lib._rb_available(handle), RENDER_QUANTUM), 0);
      const retrieved = lib._rb_retrieve(handle, requested);
      if (retrieved > 0) {
        this.skip -= retrieved;
      } else {
        return true;
      }
    }

    // load rubber band output buffer into output
    const requested = Math.max(Math.min(lib._rb_available(handle), RENDER_QUANTUM), 0);
    const retrieved = lib._rb_retrieve(handle, requested);
    const output = outputs[0];
    for (let c = 0; c < output.length; c++) {
      const processed = this.outputIndex + Math.min(c, CHANNELS - 1) * RENDER_QUANTUM;
      for (let i = 0; i < retrieved; i++) {
        output[c][i] = lib.HEAPF32[processed + i];
      }
    }

    return true;
  }
}

registerProcessor('rubberband', RubberBandProcessor);
