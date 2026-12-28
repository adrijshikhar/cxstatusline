import { ChevronRight, Undo2 } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Button, ButtonLink } from "./Button";
import { FooterNote, FooterRows, isEmpty } from "./Rows";
import { sample } from "./sample";
import { SoundToggle } from "./SoundToggle";
import { undo, useCanUndo, useYourFooter } from "./use-your-footer";

/** The reader's footer at the bottom of every page. It only shows; its own page changes it and gives it away. */
export function YourFooterBar(): ReactNode {
  const settings = useYourFooter();
  const canUndo = useCanUndo();
  const bar = useRef<HTMLElement>(null);
  const actions = useRef<HTMLDivElement>(null);
  const [covered, setCovered] = useState(0);
  useEffect(() => {
    const element = bar.current!;
    const observer = new ResizeObserver(() => {
      document.documentElement.style.setProperty("--bar-height", `${element.offsetHeight}px`);
      // On wide screens the links lie over the end of the last row.
      setCovered(getComputedStyle(actions.current!).position === "absolute" ? actions.current!.offsetWidth : 0);
    });
    observer.observe(element);
    observer.observe(actions.current!);
    return () => {
      observer.disconnect();
      document.documentElement.style.removeProperty("--bar-height");
    };
  }, []);
  return (
    <aside className="yf-bar not-content" ref={bar} aria-label="Your footer">
      {isEmpty(settings) ? <FooterNote>Your footer is empty. Add a widget from any example.</FooterNote> : <FooterRows settings={settings} context={sample()} keepFree={covered} />}
      <div className="yf-actions" ref={actions}>
        {canUndo && <Button look="quiet" icon={Undo2} aria-label="Undo" onClick={undo}>Undo</Button>}
        <ButtonLink look="quiet" icon={ChevronRight} href="/docs/your-footer/" aria-label="Open your footer">Open your footer</ButtonLink>
        <SoundToggle />
      </div>
    </aside>
  );
}
