/**
 * The sound of the notices. It is made here, without files, so it is the same in the three systems and does not depend on
 * their notifications: macOS gives them none with the app in front, and none at all if they were not allowed.
 */
export type Tone = "bell" | "wood" | "drop" | "pulse";
export const TONES: Tone[] = ["bell", "wood", "drop", "pulse"];
/** Something ended, or something is waiting for an answer. */
export type Says = "ends" | "asks";

/** Of each one: its partials (how many times the note, how strong) and how long it takes to fade, in seconds. */
const MADE: Record<Tone, { wave: OscillatorType; partials: [number, number][]; fade: number; slide?: number }> = {
  bell: { wave: "sine", partials: [[1, 1], [2.76, 0.35], [5.4, 0.12]], fade: 0.9 },
  wood: { wave: "sine", partials: [[1, 1], [3.9, 0.25]], fade: 0.28 },
  drop: { wave: "sine", partials: [[1, 1]], fade: 0.22, slide: 1.7 },
  pulse: { wave: "triangle", partials: [[1, 1], [2, 0.2]], fade: 0.16 },
};
/** The one that asks goes up and insists; the one that ends rests. */
const NOTES: Record<Says, [note: number, at: number][]> = {
  ends: [[659.3, 0], [523.3, 0.16]],
  asks: [[523.3, 0], [784, 0.14], [523.3, 0.42], [784, 0.56]],
};

let last = 0;
/** Whether it can be heard. Several at once are one. `volume`, from 0 to 100. */
export async function chime(says: Says, tone: Tone, volume: number, now = false): Promise<boolean> {
  if (!now && Date.now() - last < 1200) return true;
  last = Date.now();
  const audio = new AudioContext();
  // Kept only while it sounds: an open one uses the processor in silence.
  const close = () => void audio.close().catch(() => {});
  try {
    if (audio.state !== "running") await Promise.race([audio.resume(), new Promise((done) => setTimeout(done, 500))]);
    if (audio.state !== "running") return close(), false;
    const { wave, partials, fade, slide = 1 } = MADE[tone];
    const out = audio.createGain();
    out.gain.value = (volume / 100) ** 1.5 * 0.5;
    out.connect(audio.destination);
    const start = audio.currentTime + 0.04;
    let end = start;
    for (const [note, at] of NOTES[says])
      for (const [times, strength] of partials) {
        const [from, long] = [start + at, fade / Math.sqrt(times)];
        const voice = audio.createOscillator();
        const level = audio.createGain();
        voice.type = wave;
        voice.frequency.setValueAtTime(note * times, from);
        if (slide !== 1) voice.frequency.exponentialRampToValueAtTime(note * times * slide, from + long);
        level.gain.setValueAtTime(0, from);
        level.gain.linearRampToValueAtTime(strength, from + 0.006);
        level.gain.exponentialRampToValueAtTime(0.0001, from + long);
        voice.connect(level).connect(out);
        voice.start(from);
        voice.stop(from + long);
        end = Math.max(end, from + long);
      }
    setTimeout(close, (end - audio.currentTime) * 1000 + 200);
    return true;
  } catch {
    close();
    return false;
  }
}
