import type { DragEvent } from "react";

export type CrateState =
  | { kind: "open"; grade: number } // decrypted privately for me
  | { kind: "mine-sealed" } // mine, not inspected yet
  | { kind: "locked" }; // ACL-locked for me

export const shortHandle = (h: string, n = 6) => (h && h.length > 2 * n + 2 ? `${h.slice(0, n + 2)}…${h.slice(-n)}` : h || "—");
// FHEVM handles end with chain id / type / version bytes that are identical for every
// crate, so for ciphertext handles we show the distinctive hash prefix instead.
export const handlePrefix = (h: string, n = 10) => (h && h.length > n + 2 ? `${h.slice(0, n + 2)}…` : h || "—");

type Props = {
  index: number;
  handle: string;
  state: CrateState;
  zone: "cutter" | "chooser";
  compact?: boolean;
  selected?: boolean;
  draggable?: boolean;
  onClick?: () => void;
  testId?: string;
};

export function Crate({ index, handle, state, zone, compact, selected, draggable, onClick, testId }: Props) {
  const onDragStart = (e: DragEvent) => {
    e.dataTransfer.setData("text/crate", String(index));
    e.dataTransfer.effectAllowed = "move";
  };
  const cls = ["crate", `zone-${zone}`, state.kind, compact ? "compact" : "", selected ? "selected" : "", onClick ? "clickable" : ""].join(" ");
  return (
    <div className={cls} data-testid={testId ?? `crate-${index}`} data-crate={index} draggable={draggable} onDragStart={draggable ? onDragStart : undefined} onClick={onClick}>
      <div className="crate-top">
        <span className="crate-no">#{index}</span>
        <span className={`crate-eyes eyes-${zone}`}>{zone === "cutter" ? "Cutter's eyes" : "Chooser's eyes"}</span>
      </div>
      <div className="crate-body">
        {state.kind === "open" ? (
          <>
            <div className="grade" data-testid={`grade-${index}`}>{state.grade}</div>
            <div className="meter">
              <div className="meter-fill" style={{ width: `${(state.grade / 15) * 100}%` }} />
            </div>
            <div className="crate-tag ok">visible to you only</div>
          </>
        ) : state.kind === "mine-sealed" ? (
          <>
            <LockIcon open />
            <div className="crate-tag mine">yours · sealed</div>
          </>
        ) : (
          <>
            <LockIcon />
            <div className="crate-tag locked">ACL LOCKED</div>
          </>
        )}
      </div>
      <div className="crate-handle mono" title={handle}>
        {handlePrefix(handle, compact ? 8 : 12)}
      </div>
    </div>
  );
}

export function LockIcon({ open }: { open?: boolean }) {
  return (
    <svg className="lock" viewBox="0 0 24 24" width="34" height="34" aria-hidden>
      <rect x="4.5" y="10.5" width="15" height="10" rx="2" fill="none" stroke="currentColor" strokeWidth="1.8" />
      <path d={open ? "M8 10.5V7a4 4 0 0 1 7.6-1.7" : "M8 10.5V7a4 4 0 0 1 8 0v3.5"} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
      <circle cx="12" cy="15.5" r="1.4" fill="currentColor" />
    </svg>
  );
}
