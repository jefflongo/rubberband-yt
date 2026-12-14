(() => {
  'use strict';

  const ext = globalThis.browser || globalThis.chrome;
  if (!ext?.runtime?.getURL) return;

  const WORKLET_URL = ext.runtime.getURL('audio-worklet.js');
  const STARTUP_MS = 5000;
  const WATCHDOG_MS = 3000;

  const abort = new AbortController();
  const taps = new WeakMap();

  let audio = null;
  let current = null;
  let bypass = false;

  const isSlowed = (video) => (video.playbackRate || 1) < 0.999;

  function extensionAlive() {
    try {
      return !!ext.runtime?.id;
    } catch {
      return false;
    }
  }

  async function createContext() {
    const ctx = new AudioContext();
    const resume = () => {
      if (ctx.state !== 'running') ctx.resume().catch(() => { });
    };

    for (const type of ['pointerdown', 'keydown', 'play']) {
      document.addEventListener(type, resume, { capture: true, passive: true, signal: abort.signal });
    }
    resume();

    await new Promise((resolve) => {
      const check = () => ctx.state === 'running' && resolve();
      ctx.addEventListener('statechange', check, { signal: abort.signal });
      check();
    });

    return ctx;
  }

  async function createProcessor(ctx) {
    await ctx.audioWorklet.addModule(WORKLET_URL);
    const node = new AudioWorkletNode(ctx, 'rubberband', {
      channelCount: 2,
      channelCountMode: 'explicit',
      outputChannelCount: [2],
    });

    const message = await new Promise((resolve) => {
      const done = (result) => {
        clearTimeout(timeout);
        resolve(result);
      };
      const timeout = setTimeout(() => done({ error: 'timed out loading Rubber Band' }), STARTUP_MS);
      node.port.onmessage = ({ data }) => {
        if (data?.ready || data?.error) done(data);
      };
      node.onprocessorerror = () => done({ error: 'processor crashed while loading Rubber Band' });
    });
    if (!message.ready) {
      node.disconnect();
      node.port.close();
      throw new Error(message.error);
    }

    node.onprocessorerror = () => {
      console.error('[rb-yt] processor crashed, using native pitch correction');
      fallback();
    };
    return node;
  }

  function getAudio() {
    audio ??= (async () => {
      const ctx = await createContext();
      const processor = await createProcessor(ctx);
      return { ctx, processor };
    })();
    return audio;
  }

  function fallback() {
    bypass = true;
    routeAudio(current);
  }

  function routeAudio(tap, reset = false) {
    if (!tap) {
      return;
    }

    // check where the audio should be routed to
    const { video, source, preservesPitch, ctx, processor } = tap;
    const disablePitchPreservation = !bypass && isSlowed(video);
    const processAudio = disablePitchPreservation && !video.paused;
    const destination = processAudio ? processor : ctx.destination;
    video.preservesPitch = disablePitchPreservation ? false : preservesPitch;

    // if the destination changed, reconfigure the graph
    const destinationChanged = tap.sink !== destination;
    if (destinationChanged) {
      source.disconnect();
      source.connect(destination);
      tap.sink = destination;

      if (processAudio) {
        processor.connect(ctx.destination);
      } else {
        processor.disconnect();
      }
    }

    if (processAudio) {
      // notify the processor
      processor.port.postMessage({ rate: video.playbackRate, reset: reset || destinationChanged });
    }
  }

  const shouldHijack = (video) => !bypass && video !== current?.video && isSlowed(video);

  async function update(video, reset = false) {
    try {
      if (shouldHijack(video)) {
        const { ctx, processor } = await getAudio();
        if (shouldHijack(video)) {
          // get or create a new audio tap from the video
          let tap = taps.get(video);
          if (!tap) {
            tap = {
              video,
              source: ctx.createMediaElementSource(video),
              sink: null,
              preservesPitch: video.preservesPitch,
              ctx,
              processor
            };
            taps.set(video, tap);
          }

          // release the old tap
          if (current) {
            current.source.disconnect();
            current.source.connect(current.ctx.destination);
            current.sink = current.ctx.destination;
            current.video.preservesPitch = current.preservesPitch;
          }
          current = tap;
        }
      }
      routeAudio(current, reset && video === current?.video);
    } catch (error) {
      console.error('[rb-yt]', error);
      fallback();
    }
  }

  // setup event listeners
  for (const type of ['ratechange', 'play', 'pause', 'playing', 'seeking', 'emptied']) {
    document.addEventListener(
      type,
      (event) => {
        if (event.target instanceof HTMLVideoElement) {
          update(event.target, type === 'seeking' || type === 'emptied');
        }
      },
      { capture: true, passive: true, signal: abort.signal },
    );
  }

  // check if a video is already slowed before the event listeners were installed
  const videos = [...document.querySelectorAll('video')];
  const candidate = videos.find((v) => isSlowed(v) && !v.paused) ?? videos.find(isSlowed);
  if (candidate) {
    update(candidate);
  }

  // setup a watchdog to detect if the extension is disabled
  const watchdog = setInterval(() => {
    if (extensionAlive()) {
      routeAudio(current);
    } else {
      clearInterval(watchdog);
      abort.abort();
      fallback();
    }
  }, WATCHDOG_MS);
})();
