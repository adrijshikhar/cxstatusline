import { Undo2 } from "lucide-react";
import { useRef, useState, type ReactNode } from "react";
import { Button, Go } from "./Button";
import { FooterRows, isEmpty, visibleRows } from "./Rows";
import { sample } from "./sample";
import { undo, useCanUndo, useChangedRow, useYourFooter } from "./use-your-footer";

/** The reader's footer at the bottom of every page: the row that changed last, and all of them when pointed at. */
export function YourFooterBar(): ReactNode {
  const settings = useYourFooter();
  const canUndo = useCanUndo();
  const changed = useChangedRow();
  const [open, setOpen] = useState(false);
  const bar = useRef<HTMLElement>(null);
  // With every widget hidden, the footer still has one row, which says "codex".
  const visible = visibleRows(settings, sample());
  const rows = visible.length > 0 ? visible : [0];
  const last = rows.includes(changed) ? changed : rows[0];
  return (
    <aside className="yf-bar not-content" ref={bar} aria-label="Your footer" data-pagefind-ignore>
      <div className="yf-in">
        {isEmpty(settings)
          ? <p className="yf-none">Your footer is empty. Add a widget from any example.</p>
          : (
            <button type="button" className="yf-rows" aria-expanded={open} aria-label={`Your footer: show ${open ? "one row" : "all rows"}`} onClick={() => setOpen(!open)}>
              {rows.map((row, drawn) => (
                <span key={row} data-last={row === last || undefined}>
                  <b>Row {row + 1}</b>
                  <FooterRows settings={settings} context={sample()} only={drawn} />
                </span>
              ))}
            </button>
          )}
        <div className="yf-actions">
          {canUndo && <Button look="quiet" icon={Undo2} aria-label="Undo" onClick={() => {
            undo();
            // With nothing left to undo the button goes, and its focus with it.
            setTimeout(() => { if (document.activeElement === document.body) bar.current?.querySelector<HTMLElement>("button, a")?.focus(); });
          }}>Undo</Button>}
          <Go href="/docs/your-footer/" aria-label="Open your footer">Open<span className="rest"> your footer</span></Go>
        </div>
      </div>
    </aside>
  );
}
