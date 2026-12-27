import type { CSSProperties, ReactNode } from "react";
import type { Settings } from "../../../src/types/Settings";
import type { RenderContext } from "../../../src/types/RenderContext";
import { renderStatusLines } from "../../../src/utils/renderer";
import { runsOf, type Run } from "./ansi";

/** Powerline's symbols are drawn, because a reader may not have a font with them. */
const SHAPES: Record<string, string> = {
  "\uE0B0": "polygon(0 0,100% 50%,0 100%)", "\uE0B2": "polygon(100% 0,0 50%,100% 100%)",
  "\uE0B4": "ellipse(100% 50% at 0 50%)", "\uE0B6": "ellipse(100% 50% at 100% 50%)",
  "\uE0B8": "polygon(0 0,100% 100%,0 100%)", "\uE0BA": "polygon(100% 0,100% 100%,0 100%)",
  "\uE0BC": "polygon(0 0,100% 0,0 100%)", "\uE0BE": "polygon(0 0,100% 0,100% 100%)",
};

function styleOf({ color, background, bold, dim }: Run): CSSProperties {
  return { color, background, fontWeight: bold ? 700 : undefined, opacity: dim ? 0.6 : undefined };
}

function Piece({ run }: { run: Run }): ReactNode {
  return run.text.split(/([\uE0B0-\uE0BF])/).filter(Boolean).map((text, i) => (
    SHAPES[text]
      ? <span key={i} className="fr-shape" style={styleOf(run)}><i style={{ clipPath: SHAPES[text] }} /></span>
      : <span key={i} className={run.background ? "fr-filled" : undefined} style={styleOf(run)}>{text}</span>
  ));
}

/** The footer as in a terminal. A long row makes the text smaller first, and can be scrolled once that is not enough. */
export function FooterRows({ settings, context, note }: { settings: Settings; context: RenderContext; note?: ReactNode }): ReactNode {
  if (note) return <div className="fr"><span className="fr-note">{note}</span></div>;
  const rows = renderStatusLines(settings, context).map(runsOf);
  const columns = Math.max(...rows.map((runs) => runs.reduce((sum, { text }) => sum + [...text].length, 0)));
  return (
    <div className="fr">
      <div className="fr-rows" style={{ "--columns": columns } as CSSProperties}>
        {rows.map((runs, i) => <span className="fr-row" key={i}>{runs.map((run, j) => <Piece key={j} run={run} />)}</span>)}
      </div>
    </div>
  );
}

export const isEmpty = ({ lines }: Settings): boolean => lines.every((row) => row.length === 0);
