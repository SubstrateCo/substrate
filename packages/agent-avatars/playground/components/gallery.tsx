import { useState } from "react";

import {
  AgentAvatar,
  generateAvatar,
  type AmbientLevel,
  type AvatarConfig,
} from "../../src/index.ts";

const STARTING_NAMES = [
  "Scout",
  "Ledger",
  "Harbor",
  "Quill",
  "Nova",
  "Bramble",
  "Echo",
  "Tally",
  "Orbit",
  "Sprout",
  "Cobalt",
  "Mosaic",
];

const entry = (name: string) => ({ id: crypto.randomUUID(), name });
const randomEntry = () => entry(`agent-${Math.random().toString(36).slice(2, 8)}`);

const CHARACTERS: readonly { name: string; config: AvatarConfig }[] = [
  {
    name: "Prism",
    config: { body: "prism", color: "slate", fill: "solid", eyes: "tall", eyeColor: "white" },
  },
];

interface GalleryProps {
  onPick: (config: AvatarConfig) => void;
  outline: boolean;
  ambient: AmbientLevel;
}

export function Gallery({ onPick, outline, ambient }: GalleryProps) {
  const [entries, setEntries] = useState(() => STARTING_NAMES.map((name) => ({ id: name, name })));
  const [draft, setDraft] = useState("");

  return (
    <>
      <h2>Meet Prism</h2>
      <div className="board">
        {CHARACTERS.map(({ name, config }) => (
          <button key={name} type="button" className="board-item" onClick={() => onPick(config)}>
            <AgentAvatar {...config} seed={name} size={72} outline={outline} ambient={ambient} />
            <span>{name}</span>
          </button>
        ))}
      </div>
      <div className="gallery-header">
        <h2>Generated from a seed</h2>
        <form
          className="gallery-form"
          onSubmit={(event) => {
            event.preventDefault();
            if (draft.trim()) setEntries([entry(draft.trim()), ...entries]);
            setDraft("");
          }}
        >
          <label htmlFor="gallery-seed">Agent name or ID</label>
          <input
            id="gallery-seed"
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
          />
          <button type="submit" className="gesture">
            Generate
          </button>
          <button
            type="button"
            className="gesture"
            onClick={() => setEntries(Array.from({ length: 12 }, randomEntry))}
          >
            Shuffle
          </button>
        </form>
      </div>
      <p className="hint">The same seed always gives the same avatar. Click one to edit it.</p>
      <div className="board">
        {entries.map(({ id, name }, i) => {
          const config = generateAvatar(name);
          return (
            <button key={id} type="button" className="board-item" onClick={() => onPick(config)}>
              <AgentAvatar
                {...config}
                seed={name}
                size={72}
                outline={outline}
                ambient={ambient}
                followPointer
                sleepAfter={8000 + i * 700}
                drowsyFor={3000}
              />
              <span>{name}</span>
            </button>
          );
        })}
      </div>
    </>
  );
}
