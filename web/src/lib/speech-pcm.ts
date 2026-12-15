// Decode and downmix the same clip the user previewed. Web Audio resamples to 16 kHz.
export async function speechPcm(recording: Blob) {
  const context = new OfflineAudioContext(1, 1, 16000);
  const audio = await context.decodeAudioData(await recording.arrayBuffer());
  const channels = Array.from({ length: audio.numberOfChannels }, (_, i) => audio.getChannelData(i));
  const pcm = new DataView(new ArrayBuffer(audio.length * 2));
  for (let i = 0; i < audio.length; i++) {
    let sample = 0;
    for (const channel of channels) sample += channel[i];
    pcm.setInt16(i * 2, Math.round(Math.max(-1, Math.min(1, sample / channels.length)) * 32767), true);
  }
  return new Blob([pcm.buffer]);
}
