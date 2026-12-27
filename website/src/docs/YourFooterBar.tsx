import { useEffect, useRef, type ReactNode } from "react";
import { Rows } from "./Rows";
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
      <div className="fr"><Rows settings={settings} context={sample()} empty="Your footer is empty. Add a widget from any example." /></div>
      <div className="yf-actions">
        {canUndo && <button type="button" className="ex-link" onClick={undo}>Undo</button>}
        <a href="/docs/your-footer/">Open your footer</a>
        <SoundToggle />
      </div>
    </aside>
  );
}
