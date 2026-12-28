import { Toolbar } from "@base-ui/react/toolbar";
import { useState, type ReactNode } from "react";
import { DEFAULT_SETTINGS } from "../../../src/types/Settings";
import { getWidget } from "../../../src/utils/widgets";
import { Go } from "./Button";
import { describe, pageOf } from "./pages";
import { FooterRows } from "./Rows";
import { sample } from "./sample";
import { widgetsOf } from "./your-footer";

/** The layout of a new installation, with every part explained. */
export function DefaultFooterParts(): ReactNode {
  const rows = DEFAULT_SETTINGS.lines.map(widgetsOf);
  const [chosen, setChosen] = useState(rows[0]![0]!);
  const type = chosen.type as Parameters<typeof pageOf>[0];
  const name = getWidget(type)!.getDisplayName();
  return (
    <div className="ex not-content">
      <div className="df" data-pagefind-ignore>
        {rows.map((row, r) => (
          <div className="df-row" key={r}>
            <b>Row {r + 1}</b>
            <Toolbar.Root className="df-parts" aria-label={`Row ${r + 1}`}>
              {row.map((item) => (
                <Toolbar.Button key={item.id} aria-pressed={item.id === chosen.id} aria-label={getWidget(item.type)!.getDisplayName()} onClick={() => setChosen(item)}>
                  <FooterRows settings={{ ...DEFAULT_SETTINGS, lines: [[item]] }} context={sample()} whole />
                </Toolbar.Button>
              ))}
            </Toolbar.Root>
          </div>
        ))}
      </div>
      <div className="df-tells" aria-live="polite"><strong>{name}</strong><p>{describe(type)}</p><Go href={pageOf(type)}>Options of {name}</Go></div>
    </div>
  );
}
