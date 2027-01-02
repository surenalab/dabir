// The audio thread's half of src/lib/microphone.ts: passes each block of samples on.
/* global registerProcessor, AudioWorkletProcessor */
registerProcessor("microphone", class extends AudioWorkletProcessor {
  process([input]) { if (input[0]) this.port.postMessage(input[0].slice()); return true; }
});
