import { MAX_TRANSCRIPTION_BYTES } from "@substrate/contracts/files/transcription";

function monoWavSize(samples: number) {
  const bytes = 44 + samples * 2;
  if (bytes > MAX_TRANSCRIPTION_BYTES)
    throw new Error("This audio is too large to transcribe with Hex.");
  return bytes;
}

/** Hex accepts PCM WAV, not the compressed formats produced by MediaRecorder. */
export function encodeMonoWav(samples: Float32Array, sampleRate: number) {
  const buffer = new ArrayBuffer(monoWavSize(samples.length));
  const view = new DataView(buffer);
  const text = (at: number, value: string) => {
    for (let i = 0; i < value.length; i++) view.setUint8(at + i, value.charCodeAt(i));
  };
  text(0, "RIFF");
  view.setUint32(4, buffer.byteLength - 8, true);
  text(8, "WAVE");
  text(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  text(36, "data");
  view.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) {
    const sample = Math.max(-1, Math.min(1, samples[i]!));
    view.setInt16(44 + i * 2, Math.round(sample * (sample < 0 ? 32768 : 32767)), true);
  }
  return new Uint8Array(buffer);
}

export async function audioToWav(bytes: ArrayBuffer) {
  const context = new AudioContext({ sampleRate: 16000 });
  try {
    const decoded = await context.decodeAudioData(bytes);
    const frames = Math.ceil(decoded.duration * 16000);
    monoWavSize(frames);
    const output = new OfflineAudioContext(1, frames, 16000);
    const source = output.createBufferSource();
    source.buffer = decoded;
    source.connect(output.destination);
    source.start();
    const mono = await output.startRendering();
    return encodeMonoWav(mono.getChannelData(0), 16000);
  } finally {
    await context.close();
  }
}
