/** Sons curtos da navegação, gerados na hora: nenhum arquivo de áudio. */
type Note = [freq: number, at: number, length: number, volume: number, wave?: OscillatorType];

const TUNES = {
  move: [[587, 0, 0.09, 0.07, "triangle"]],
  edge: [[196, 0, 0.1, 0.08]],
  tab: [[494, 0, 0.12, 0.07, "triangle"], [740, 0.045, 0.16, 0.06, "triangle"]],
  page: [[392, 0, 0.16, 0.07], [523, 0.06, 0.2, 0.06]],
  open: [[523, 0, 0.3, 0.08], [659, 0.07, 0.32, 0.075], [784, 0.14, 0.45, 0.07]],
  back: [[659, 0, 0.14, 0.07], [494, 0.07, 0.22, 0.065]],
  menu: [[440, 0, 0.14, 0.06, "triangle"], [587, 0.05, 0.2, 0.06, "triangle"]],
  toggle: [[698, 0, 0.1, 0.06], [880, 0.06, 0.18, 0.055]],
  play: [[392, 0, 0.7, 0.07], [523, 0.1, 0.7, 0.07], [659, 0.2, 0.8, 0.07], [1047, 0.32, 1.1, 0.055]],
} satisfies Record<string, Note[]>;

export type Tune = keyof typeof TUNES;

const KEY = "sofaSom";
/** Depois do último som, a saída de áudio é liberada para não gastar nada durante os jogos. */
const IDLE_MS = 3000;

let context: AudioContext | null = null;
let idle: ReturnType<typeof setTimeout> | undefined;
let windowEnabled = false;
let played = false;

/** Só a janela principal toca sons. */
export function startSound(): void {
  windowEnabled = true;
}

export function soundOn(): boolean {
  try {
    return localStorage.getItem(KEY) !== "nao";
  } catch {
    return true;
  }
}

export function setSoundOn(value: boolean): void {
  try {
    localStorage.setItem(KEY, value ? "sim" : "nao");
  } catch {
    // Sem armazenamento local, os sons ficam ligados.
  }
}

export function playSound(name: Tune): void {
  played = true;
  if (!windowEnabled || !soundOn()) return;
  try {
    const ac = (context ??= new AudioContext());
    if (ac.state === "suspended") void ac.resume().catch(() => {});
    for (const [freq, at, length, volume, wave] of TUNES[name] as Note[]) {
      const start = ac.currentTime + at;
      const osc = ac.createOscillator();
      const filter = ac.createBiquadFilter();
      const gain = ac.createGain();
      osc.type = wave ?? "sine";
      osc.frequency.value = freq;
      filter.frequency.value = 2600;
      gain.gain.setValueAtTime(0, start);
      gain.gain.linearRampToValueAtTime(volume, start + 0.008);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + length);
      osc.connect(filter).connect(gain).connect(ac.destination);
      osc.start(start);
      osc.stop(start + length + 0.02);
    }
    clearTimeout(idle);
    idle = setTimeout(() => void ac.suspend().catch(() => {}), IDLE_MS);
  } catch {
    // Sem saída de áudio, a navegação segue em silêncio.
  }
}

/** Roda a ação e toca o som que `fallback` escolher, se a própria ação não tocou nenhum. */
export function withSound(run: () => void, fallback: () => Tune | null): void {
  played = false;
  run();
  if (played) return;
  const tune = fallback();
  if (tune) playSound(tune);
}
