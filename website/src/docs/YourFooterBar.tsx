import { ChevronRight } from "lucide-react";
import { useEffect, useRef, type ReactNode } from "react";
import { FooterNote, FooterRows, isEmpty } from "./Rows";
import { sample } from "./sample";
import { SoundToggle } from "./SoundToggle";
import { undo, useCanUndo, useYourFooter } from "./use-your-footer";

/** The reader's footer at the bottom of every page. It only shows; its own page changes it and gives it away. */
export function YourFooterBar(): ReactNode {
  const settings = useYourFooter();
  const canUndo = useCanUndo();
  const bar = useRef<HTMLElement>(null);
  useEffect(() => {
    const element = bar.current!;
    const observer = new ResizeObserver(() => document.documentElement.style.setProperty("--bar-height", `${element.offsetHeight}px`));
    observer.observe(element);
    return () => {
      observer.disconnect();
      document.documentElement.style.removeProperty("--bar-height");
    };
  }, []);
  return (
    <aside className="yf-bar not-content" ref={bar} aria-label="Your footer">
      {isEmpty(settings) ? <FooterNote>Your footer is empty. Add a widget from any example.</FooterNote> : <FooterRows settings={settings} context={sample()} />}
      <div className="yf-actions">
        {canUndo && <button type="button" className="ex-link" onClick={undo}>Undo</button>}
        <a href="/docs/your-footer/" aria-label="Open your footer"><span>Open your footer</span><ChevronRight size={20} aria-hidden /></a>
        <SoundToggle />
      </div>
    </aside>
  );
}
