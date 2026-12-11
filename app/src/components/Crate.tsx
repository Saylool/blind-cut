import type { DragEvent } from "react";

export type CrateState =
  | { kind: "open"; grade: number } // decrypted privately for me
  | { kind: "mine-sealed" } // mine, not inspected yet
  | { kind: "locked" } // sealed for me
  | { kind: "shown"; grade: number }; // practice only: opened at the end of a round

export const shortHandle = (h: string, n = 6) => (h && h.length > 2 * n + 2 ? `${h.slice(0, n + 2)}…${h.slice(-n)}` : h || "—");
// FHEVM handles end with chain id / type / version bytes that are identical for every
// crate, so for ciphertext handles we show the distinctive hash prefix instead.
export const handlePrefix = (h: string, n = 10) => (h && h.length > n + 2 ? `${h.slice(0, n + 2)}…` : h || "—");

type Props = {
  index: number;
  handle?: string;
  state: CrateState;
  zone: "cutter" | "chooser";
  compact?: boolean;
  selected?: boolean;
  draggable?: boolean;
  onClick?: () => void;
  testId?: string;
  caption?: string;
};

const CAPTION: Record<CrateState["kind"], string> = {
  open: "only you see this",
  "mine-sealed": "yours · lid on",
  locked: "not yours",
  shown: "shown after round",
};

export function Crate({ index, handle, state, zone, compact, selected, draggable, onClick, testId, caption }: Props) {
  const onDragStart = (e: DragEvent) => {
    e.dataTransfer.setData("text/crate", String(index));
    e.dataTransfer.effectAllowed = "move";
  };
  const open = state.kind === "open" || state.kind === "shown";
  const cls = ["crate", `zone-${zone}`, state.kind, compact ? "compact" : "", selected ? "selected" : "", onClick ? "clickable" : ""].join(" ");
  return (
    <div className={cls} data-testid={testId ?? `crate-${index}`} data-crate={index} draggable={draggable} onDragStart={draggable ? onDragStart : undefined} onClick={onClick}>
      <CrateArt index={index} open={open} seal={state.kind === "locked" ? "locked" : state.kind === "mine-sealed" ? "mine" : null} />
      <div className="tag">
        {state.kind === "open" ? (
          <div className="tag-grade">
            <b className="grade" data-testid={`grade-${index}`}>{state.grade}</b>
            <span>/15</span>
          </div>
        ) : state.kind === "shown" ? (
          <div className="tag-grade shown">
            <b className="grade">{state.grade}</b>
            <span>/15</span>
          </div>
        ) : (
          <div className="tag-grade sealed">
            <b>?</b>
          </div>
        )}
        <div className="tag-cap">{caption ?? CAPTION[state.kind]}</div>
        {handle && !compact && (
          <div className="tag-handle" title={handle}>
            {handlePrefix(handle, 10)}
          </div>
        )}
      </div>
    </div>
  );
}

/** Hand-drawn front view of a stamped wooden crate. The lid lifts when the crate is opened. */
export function CrateArt({ index, open, seal }: { index: number; open: boolean; seal: "locked" | "mine" | null }) {
  return (
    <svg className={`crate-art ${open ? "is-open" : ""}`} viewBox="0 0 140 122" aria-hidden>
      <ellipse cx="70" cy="114" rx="62" ry="6" className="c-shadow" />
      {/* inside of the crate, visible once the lid is up */}
      <rect x="12" y="22" width="116" height="13" className="c-inside" />
      <path className="c-straw" d="M20 34 q7 -12 14 -2 M38 34 q6 -14 16 -2 M60 34 q4 -11 12 -1 M82 34 q8 -13 15 -2 M102 34 q7 -10 14 0" />
      {/* body */}
      <rect x="8" y="34" width="124" height="76" className="c-body" />
      <path className="c-grain" d="M24 44 q30 3 60 -1 t44 2 M24 70 q26 -3 52 1 t52 -2 M24 96 q34 2 64 -2 t40 1" />
      <path className="c-plank" d="M8 60 H132 M8 86 H132" />
      <rect x="8" y="34" width="15" height="76" className="c-batten" />
      <rect x="117" y="34" width="15" height="76" className="c-batten" />
      <path className="c-plank" d="M23 34 V110 M117 34 V110" />
      {[
        [15.5, 40],
        [15.5, 104],
        [124.5, 40],
        [124.5, 104],
        [15.5, 73],
        [124.5, 73],
      ].map(([x, y], i) => (
        <circle key={i} cx={x} cy={y} r="1.7" className="c-nail" />
      ))}
      <text x="70" y="57" className="c-lot">
        LOT
      </text>
      <text x="70" y="101" className="c-no">
        {index}
      </text>
      {/* lid */}
      <g className="c-lid">
        <rect x="4" y="22" width="132" height="14" rx="1.5" className="c-lid-board" />
        <path className="c-grain" d="M14 29 q40 -3 70 1 t42 -1" />
        <circle cx="12" cy="29" r="1.7" className="c-nail" />
        <circle cx="128" cy="29" r="1.7" className="c-nail" />
      </g>
      {seal && (
        <g className={`c-seal ${seal}`}>
          {/* a paper strip glued across the lid seam, clear of the LOT stencil */}
          <rect x="61" y="17" width="18" height="25" className="c-seal-paper" />
          {seal === "locked" ? (
            <>
              <circle cx="70" cy="29" r="6" className="c-seal-ink" />
              <path d="M66.5 25.5 L73.5 32.5 M73.5 25.5 L66.5 32.5" className="c-seal-ink" />
            </>
          ) : (
            <path d="M59 35 H81" className="c-seal-perf" />
          )}
        </g>
      )}
    </svg>
  );
}
