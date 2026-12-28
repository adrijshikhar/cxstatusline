import { Undo2 } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Button, Go } from "./Button";
import { FooterRows, isEmpty } from "./Rows";
import { sample } from "./sample";
import { undo, useCanUndo, useChangedRow, useYourFooter } from "./use-your-footer";

/** The reader's footer at the bottom of every page: the row that changed last, and all of them when pointed at. */
export function YourFooterBar(): ReactNode {
  const settings = useYourFooter();
  const canUndo = useCanUndo();
  const changed = useChangedRow();
  const [open, setOpen] = useState(false);
  const rows = settings.lines.flatMap((row, i) => (row.length > 0 ? [i] : []));
  const last = rows.includes(changed) ? changed : rows[0];
  return (
    <aside className="yf-bar not-content" aria-label="Your footer">
      <div className="yf-in">
        {isEmpty(settings)
          ? <p className="yf-none">Your footer is empty. Add a widget from any example.</p>
          : (
            <button type="button" className="yf-rows" aria-expanded={open} aria-label={open ? "Show one row" : "Show all rows"} onClick={() => setOpen(!open)}>
              {rows.map((row) => (
                <span key={row} data-last={row === last || undefined}>
                  <b>Row {row + 1}</b>
                  <FooterRows settings={{ ...settings, lines: settings.lines.map((items, i) => (i === row ? items : [])) }} context={sample()} />
                </span>
              ))}
            </button>
          )}
        <div className="yf-actions">
          {canUndo && <Button look="quiet" icon={Undo2} aria-label="Undo" onClick={undo}>Undo</Button>}
          <Go href="/docs/your-footer/" aria-label="Open your footer">Open<span className="rest"> your footer</span></Go>
        </div>
      </div>
    </aside>
  );
}
