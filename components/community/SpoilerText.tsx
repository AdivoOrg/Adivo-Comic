"use client";

import { useId, useState } from "react";
import { Eye, EyeOff } from "lucide-react";

interface SpoilerTextProps {
  text: string;
  spoiler: boolean;
  clamped?: boolean;
  label?: string;
}

export function SpoilerText({ text, spoiler, clamped, label }: SpoilerTextProps) {
  const [revealed, setRevealed] = useState(false);
  const panelId = useId();

  if (!spoiler) {
    return (
      <p className={clamped ? "community-body community-clamp" : "community-body"}>{text}</p>
    );
  }

  return (
    <div className="spoiler-box">
      <button
        type="button"
        className="spoiler-toggle"
        aria-expanded={revealed}
        aria-controls={panelId}
        onClick={() => setRevealed((current) => !current)}
      >
        {revealed ? <EyeOff size={14} /> : <Eye size={14} />}
        {revealed ? "Hide spoiler" : label ?? "This is marked as a spoiler"}
      </button>
      {revealed ? (
        <p className="community-body" id={panelId}>
          {text}
        </p>
      ) : (
        <p className="community-body spoiler-hidden" id={panelId} aria-hidden="true">
          {label ?? "Spoiler"}
        </p>
      )}
    </div>
  );
}
