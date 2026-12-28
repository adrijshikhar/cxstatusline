import type { ReactNode } from "react";
import { SettingsSchema } from "../../../src/types/Settings";
import { getPowerlineThemes } from "../../../src/utils/colors";
import { FooterRows } from "./Rows";
import { sample } from "./sample";
import { themeName } from "./theme-name";
import { changeFooter, useYourFooter } from "./use-your-footer";
import { withTheme } from "./your-footer";

const SAMPLE = SettingsSchema.parse({
  lines: [["model", "context-percentage", "git-branch", "git-changes", "session-clock"].flatMap((type, i) => [...(i > 0 ? [{ id: `s${i}`, type: "separator" }] : []), { id: String(i), type }])],
});

/** Every theme with the same widgets. Choosing one puts it on the reader's footer; choosing it again takes it off. */
export function ThemeList(): ReactNode {
  const { powerline } = useYourFooter();
  return (
    <div className="tl not-content">
      {["", ...getPowerlineThemes().filter((theme) => theme !== "custom")].map((theme) => {
        const on = theme ? powerline.enabled && powerline.theme === theme : !powerline.enabled;
        return (
          <button key={theme} type="button" aria-pressed={on} onClick={() => changeFooter((settings) => withTheme(settings, on ? "" : theme))}>
            <span className="tl-name">{theme ? themeName(theme) : "Without Powerline"}<small>{on ? "On your footer" : theme ? "Use this theme" : "Take it off"}</small></span>
            <FooterRows settings={theme ? withTheme(SAMPLE, theme) : SAMPLE} context={sample()} />
          </button>
        );
      })}
    </div>
  );
}
