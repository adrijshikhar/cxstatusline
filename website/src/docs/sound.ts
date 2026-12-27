/** The sound of the keys. It is loaded at the first key press, and not at all for a reader who has muted it. */
const STORAGE_KEY = "cxstatusline.docs.sound";
type Sounds = typeof import("./key-sounds.json");
type Take = { lead: number; buffer: AudioBuffer };

let audio: AudioContext | undefined;
let takes: Promise<{ gain: number; near: Record<string, string>; press: Record<string, Take>; release: Record<string, Take> }> | undefined;

let on: boolean | undefined;
const listeners = new Set<() => void>();

export function soundIsOn(): boolean {
  if (on === undefined) try { on = localStorage.getItem(STORAGE_KEY) !== "off"; } catch { on = true; }
  return on;
}

export function setSound(next: boolean): void {
  on = next;
  // Without storage the choice lasts until the page is left.
  try { localStorage.setItem(STORAGE_KEY, next ? "on" : "off"); } catch { /* private mode */ }
  listeners.forEach((listener) => listener());
}

export function onSoundChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

async function load(context: AudioContext): Promise<Awaited<NonNullable<typeof takes>>> {
  const { default: sounds } = await import("./key-sounds.json");
  const decode = async (clips: Sounds["press"]): Promise<Record<string, Take>> => Object.fromEntries(await Promise.all(
    Object.entries(clips).map(async ([key, { mp3, lead }]) => {
      const bytes = Uint8Array.from(atob(mp3), (char) => char.charCodeAt(0));
      return [key, { lead, buffer: await context.decodeAudioData(bytes.buffer) }] as const;
    }),
  ));
  return { gain: sounds.gain, near: sounds.near, press: await decode(sounds.press), release: await decode(sounds.release) };
}

export async function playKey(kind: "press" | "release", key: string): Promise<void> {
  if (!soundIsOn()) return;
  audio ??= new AudioContext({ latencyHint: "interactive" });
  if (audio.state === "suspended") void audio.resume();
  const sounds = await (takes ??= load(audio)).catch(() => {
    takes = undefined;
    return undefined;
  });
  // It may have been muted while the sounds were on their way.
  if (!sounds || !soundIsOn()) return;
  const take = sounds[kind][sounds.near[key] ?? "Space"]!;
  const source = new AudioBufferSourceNode(audio, { buffer: take.buffer, playbackRate: 0.985 + Math.random() * 0.03 });
  source.connect(new GainNode(audio, { gain: sounds.gain })).connect(audio.destination);
  source.start(0, take.lead);
}
