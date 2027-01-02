import { useEffect, useRef, useState } from "react";
import { Loader2, Mic } from "lucide-react";
import { speechListen } from "../lib/backend";
import { listenFor, paperWords, repair } from "../lib/heard";
import { record } from "../lib/microphone";
import { loadSpeller } from "../lib/spell";

const TAP_MS = 350, LONGEST_MS = 60_000;

/** Which of these words either English dictionary has. */
async function inDictionary(words: string[]): Promise<(w: string) => boolean> {
  const each = await Promise.all((["en-GB", "en-US"] as const).map(async (l) => (await loadSpeller(l)).check(words)));
  const have = new Set(words.filter((_, i) => each.some((ok) => ok[i])));
  return (w) => have.has(w);
}

/** Hold to talk, or tap to start and tap to stop. The sound goes to this machine's recogniser and nowhere else. */
export function TalkButton({ paper, onHeard, onNote, disabled }: {
  /** The paper's text and the author's own dictionary: the words to listen for. */
  paper: () => Promise<{ source: string; dictionary: string[] }>;
  /** What was said, and everything the recogniser made of it. */
  onHeard: (text: string, listens: string[]) => void;
  onNote: (text: string) => void;
  disabled: boolean;
}) {
  const [state, setState] = useState<"idle" | "on" | "busy">("idle");
  const stop = useRef<Promise<() => Float32Array> | null>(null);
  const timer = useRef(0), since = useRef(0), started = useRef(false);

  const begin = () => {
    started.current = state === "idle";
    if (!started.current) return;
    since.current = Date.now();
    setState("on");
    const mic = record();
    stop.current = mic;
    timer.current = window.setTimeout(() => void end(), LONGEST_MS);
    mic.catch((e) => {
      clearTimeout(timer.current); stop.current = null; setState("idle");
      onNote(e instanceof DOMException && e.name === "NotAllowedError" ? "Dabir may not use the microphone. Allow it in the system's privacy settings, then try again." : `The microphone did not start: ${e}`);
    });
  };

  const end = async () => {
    const mic = stop.current; if (!mic) return;
    stop.current = null; clearTimeout(timer.current); setState("busy");
    try {
      const sound = (await mic)();
      const { source, dictionary } = await paper();
      const words = paperWords(source), known = await inDictionary(words);
      const listens = await speechListen(sound, listenFor(words, dictionary, known));
      if (!listens.length) { onNote("Nothing heard. Hold the button while you speak, or tap it and tap again when done."); return; }
      const heard = [...new Set(listens[0].split(/[^\p{L}\p{N}']+/u).filter(Boolean))];
      const both = await inDictionary([...words, ...heard]);
      onHeard(repair(listens[0], [...dictionary, ...words], both), listens);
    } catch (e) { onNote(String(e)); } finally { setState("idle"); }
  };
  // A tap leaves the microphone on until the next one: the way in for a keyboard, a switch, or a first press that met the permission question.
  const release = () => { if (!started.current || Date.now() - since.current >= TAP_MS) void end(); };

  useEffect(() => () => { clearTimeout(timer.current); void stop.current?.then((s) => s(), () => {}); }, []);

  const label = state === "on" ? "Stop and write it down" : state === "busy" ? "Writing it down" : "Talk to the agent";
  const key = (e: React.KeyboardEvent) => e.key === " " || e.key === "Enter";
  return (
    <button className={`talk ${state}`} aria-label={label} aria-pressed={state === "on"} disabled={disabled || state === "busy"}
      title={state === "idle" ? "Hold to talk, or tap to start and stop" : label}
      onPointerDown={(e) => { if (e.button === 0) { e.currentTarget.setPointerCapture(e.pointerId); begin(); } }} onPointerUp={(e) => { if (e.button === 0) release(); }} onPointerCancel={() => void end()}
      onKeyDown={(e) => { if (key(e)) { e.preventDefault(); if (!e.repeat) begin(); } }} onKeyUp={(e) => { if (key(e)) { e.preventDefault(); release(); } }}>
      {state === "busy" ? <Loader2 aria-hidden className="spin" /> : <Mic aria-hidden />}
    </button>
  );
}
