/** Bunyi dua nada, dibuat langsung oleh browser tanpa berkas suara. */
export function playChime(context: AudioContext) {
  [660, 880].forEach((frequency, index) => {
    const start = context.currentTime + index * 0.28;
    const gain = context.createGain();
    gain.gain.setValueAtTime(0, start);
    gain.gain.linearRampToValueAtTime(0.35, start + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.001, start + 0.7);
    const tone = context.createOscillator();
    tone.frequency.value = frequency;
    tone.connect(gain).connect(context.destination);
    tone.start(start);
    tone.stop(start + 0.75);
  });
}
