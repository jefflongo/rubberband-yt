(() => {
  'use strict';

  const ext = globalThis.browser || globalThis.chrome;
  if (!ext?.runtime?.getURL) return;

  const WORKLET_URL = ext.runtime.getURL('audio-worklet.js');
  const READY_TIMEOUT_MS = 5000;
  const WATCHDOG_MS = 3000;

  // createMediaElementSource() works once per element, so keep the node.
  const sources = new WeakMap();
  // Elements that threw on capture. Never retried, so errors are logged once.
  const rejected = new WeakSet();
  const abort = new AbortController();

  let ctx = null;
  let node = null;
  let source = null; // source node currently routed
  let video = null; // element that `source` belongs to
  let target = null; // most recent element worth attending to
  let destination = null; // what `source` is connected to
  let attaching = false;
  let watchdog = 0;
  // Route everything through the browser's own pitch correction instead of
  // Rubber Band. Set when the worklet fails or crashes, or when the extension
  // goes away (Chrome keeps an orphaned content script running with the
  // extension APIs revoked; Firefox destroys it, so only a reload recovers).
  let bypass = false;

  const shouldProcess = (element) => Math.abs((element.playbackRate || 1) - 1) > 0.001;

  function extensionAlive() {
    try {
      return !!ext.runtime?.id;
    } catch {
      return false;
    }
  }

  function teardown() {
    bypass = true;
    clearInterval(watchdog);
    abort.abort();
    route();
  }

  async function createNode() {
    await ctx.audioWorklet.addModule(WORKLET_URL);
    const created = new AudioWorkletNode(ctx, 'rubberband', {
      channelCount: 2,
      channelCountMode: 'explicit',
    });

    // Wait for the wasm module to load, because a captured element is silent
    // until the processor produces output.
    const message = await new Promise((resolve) => {
      const timeout = setTimeout(() => resolve({ error: 'timed out loading Rubber Band' }), READY_TIMEOUT_MS);
      created.port.onmessage = ({ data }) => {
        if (!data?.ready && !data?.error) return;
        clearTimeout(timeout);
        resolve(data);
      };
    });
    if (!message.ready) throw new Error(message.error);

    created.onprocessorerror = () => {
      console.error('[rb-yt] processor crashed, using native pitch correction');
      bypass = true;
      route();
    };
    created.connect(ctx.destination);
    return created;
  }

  // Resolves true once the context is running and the node is ready. An
  // element is never captured while the context is suspended.
  async function ensurePipeline() {
    if (!ctx) {
      ctx = new AudioContext({ latencyHint: 'interactive' });
      ctx.addEventListener('statechange', () => sync());
    }
    if (ctx.state !== 'running') {
      // Under the autoplay policy this settles only after a user gesture, which
      // also runs sync() through the event listeners below.
      ctx.resume().catch(() => { });
      return false;
    }
    if (!node) {
      try {
        node = await createNode();
      } catch (error) {
        bypass = true;
        console.error('[rb-yt]', error);
        return false;
      }
    }
    return true;
  }

  async function capture(element) {
    if (!(await ensurePipeline())) return;

    let next = sources.get(element);
    if (!next) {
      next = ctx.createMediaElementSource(element);
      sources.set(element, next);
    }

    // Release the previous element. It stays captured, so reconnect it to the
    // output or it would be silent.
    if (source && source !== next) {
      source.disconnect();
      source.connect(ctx.destination);
    }
    if (video && video !== element) video.preservesPitch = true;

    source = next;
    video = element;
    destination = null;
  }

  // Bring the audio graph in line with the current state of `target`. Safe to
  // call at any time and as often as you like. `reset` marks a discontinuity
  // in the audio (a seek or a new source).
  async function sync(reset = false) {
    const element = target;
    if (
      element &&
      element !== video &&
      !attaching &&
      !bypass &&
      !rejected.has(element) &&
      shouldProcess(element)
    ) {
      attaching = true;
      try {
        await capture(element);
      } catch (error) {
        rejected.add(element);
        console.error('[rb-yt]', error);
      } finally {
        attaching = false;
      }
    }
    route(reset);
  }

  function route(reset = false) {
    if (!source || !video) return;

    const useNode = !bypass && shouldProcess(video);

    // Some players reset this after a rate change, so enforce it every pass.
    video.preservesPitch = !useNode;

    const next = useNode ? node : ctx.destination;
    const switched = destination !== next;
    if (switched) {
      source.disconnect();
      source.connect(next);
      destination = next;
    }

    // The worklet ignores a rate it already has, so this is safe to repeat.
    // Its stretcher holds stale audio after re-entry or a discontinuity, so
    // those ask it to reset and start over.
    if (useNode) node.port.postMessage({ rate: video.playbackRate, reset: reset || switched });
  }

  // Media events don't bubble but do pass through the capture phase, so one
  // set of listeners on the document sees every <video>, in the top frame and
  // in embedded player iframes alike. Gestures are included because they are
  // what allows a suspended AudioContext to resume.
  const onEvent = (event) => {
    const element = event.target;
    if (element instanceof HTMLVideoElement && (element === video || shouldProcess(element))) {
      target = element;
    }
    // A seek or a new source breaks the continuity of the audio.
    sync(element === video && (event.type === 'seeking' || event.type === 'emptied'));
  };

  for (const type of ['ratechange', 'playing', 'seeking', 'emptied', 'pointerdown', 'keydown']) {
    document.addEventListener(type, onEvent, { capture: true, passive: true, signal: abort.signal });
  }

  // Pick up a video that was already slowed before this script ran.
  target = [...document.querySelectorAll('video')].find(shouldProcess) ?? null;
  sync();

  // Slow safety net: detect an orphaned script and re-enforce routing.
  watchdog = setInterval(() => (extensionAlive() ? sync() : teardown()), WATCHDOG_MS);
})();
