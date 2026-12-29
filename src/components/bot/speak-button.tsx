import { useEffect, useState } from "react";
import { useHydrated } from "@tanstack/react-router";
import { Square, Volume2 } from "lucide-react";
import { speakable } from "@/lib/bot/speak";

/** Reads a reply aloud, and stops while it is being read. Hidden where the browser cannot speak. */
export function SpeakButton({ text }: { text: string }) {
  // Known at the first draw, so the chat has scrolled to the end of an answer with its button.
  const can = useHydrated() && "speechSynthesis" in window;
  const [on, setOn] = useState(false);
  useEffect(() => {
    return () => {
      if (typeof window !== "undefined" && "speechSynthesis" in window)
        window.speechSynthesis.cancel();
    };
  }, []);
  const said = speakable(text);
  if (!can || !said) return null;
  return (
    <button
      type="button"
      className="inline-flex min-h-7 items-center gap-1 rounded-md px-1.5 text-xs text-subtle hover:bg-elevated hover:text-fg"
      aria-label={on ? "Stop reading" : "Read aloud"}
      title={on ? "Stop reading" : "Read aloud"}
      onClick={() => {
        const synth = window.speechSynthesis;
        if (on) {
          synth.cancel();
          setOn(false);
          return;
        }
        synth.cancel();
        const utterance = new SpeechSynthesisUtterance(said);
        utterance.lang = navigator.language || "en-US";
        utterance.onend = () => setOn(false);
        utterance.onerror = () => setOn(false);
        setOn(true);
        synth.speak(utterance);
      }}
    >
      {on ? (
        <Square className="size-3.5" aria-hidden />
      ) : (
        <Volume2 className="size-3.5" aria-hidden />
      )}
      {on ? "Stop reading" : "Read aloud"}
    </button>
  );
}
