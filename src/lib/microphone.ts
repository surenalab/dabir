// The microphone as 16 kHz mono samples, held in memory only.

/** Linux's web view has no microphone, so the talk button and its setting stay away there. */
export const hasMicrophone = () => !!navigator.mediaDevices?.getUserMedia;

/** Start recording; the function it returns stops the microphone and gives what was heard. */
export async function record(): Promise<() => Float32Array> {
  // The recogniser was measured on untouched sound: the browser's call clean-up eats the first word.
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
  const ctx = new AudioContext({ sampleRate: 16_000 });   // resamples to the recogniser's rate
  const close = () => { stream.getTracks().forEach((t) => t.stop()); void ctx.close(); };
  try {
    await ctx.audioWorklet.addModule("/microphone.js");
    const blocks: Float32Array[] = [], node = new AudioWorkletNode(ctx, "microphone");
    node.port.onmessage = (e: MessageEvent<Float32Array>) => { blocks.push(e.data); };
    ctx.createMediaStreamSource(stream).connect(node).connect(ctx.destination);   // silent; WebKit runs only what reaches an output
    await ctx.resume();
    return () => {
      close();
      const sound = new Float32Array(blocks.reduce((n, b) => n + b.length, 0));
      let at = 0;
      for (const b of blocks) { sound.set(b, at); at += b.length; }
      return sound;
    };
  } catch (e) { close(); throw e; }
}
