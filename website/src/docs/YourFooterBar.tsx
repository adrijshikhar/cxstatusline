import { Undo2 } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { Settings } from "../../../src/types/Settings";
import { Button, Go } from "./Button";
import { drawingsOf, FooterRows, isEmpty, PartOfRow, useColumns, visibleRows } from "./Rows";
import { sample } from "./sample";
import { undo, useCanUndo, useChangedRow, useChangedWidget, useYourFooter } from "./use-your-footer";

/** One row. When the widget that changed last is cut off there, it stands at its end, and the row gives up the room. */
function BarRow({ settings, row, drawn, widget }: { settings: Settings; row: number; drawn: number; widget: string | undefined }): ReactNode {
  const cell = useRef<HTMLSpanElement>(null);
  const ruler = useRef<HTMLSpanElement>(null);
  const columns = useColumns(cell, ruler);
  const cut = widget !== undefined && columns ? drawingsOf(settings, sample(), columns, true)[row]!.hidden.find(({ item, parts }) => item.id === widget && parts.length > 0) : undefined;
  return (
    <span className="yf-cell" ref={cell}>
      <span className="fr-ruler" ref={ruler} />
      <FooterRows settings={settings} context={sample()} only={drawn} />
      {cut && <span className="fr-row yf-tail">{cut.parts.map((part, i) => <PartOfRow key={i} part={part} />)}</span>}
    </span>
  );
}

/** The reader's footer at the bottom of every page: the row that changed last, and all of them when pointed at. */
export function YourFooterBar(): ReactNode {
  const settings = useYourFooter();
  const canUndo = useCanUndo();
  const changed = useChangedRow();
  const widget = useChangedWidget();
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    // What closes something else with Escape says so.
    const close = (event: KeyboardEvent): void => { if (event.key === "Escape" && !event.defaultPrevented) setOpen(false); };
    addEventListener("keydown", close);
    return () => removeEventListener("keydown", close);
  }, [open]);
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
                  <BarRow settings={settings} row={row} drawn={drawn} widget={widget} />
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
