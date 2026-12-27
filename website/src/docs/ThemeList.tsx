import type { ReactNode } from "react";
import { SettingsSchema } from "../../../src/types/Settings";
import { getPowerlineThemes } from "../../../src/utils/colors";
import { FooterRows } from "./Rows";
import { sample } from "./sample";
import { themeName } from "./theme-name";
import { changeFooter, useYourFooter } from "./use-your-footer";
import { withTheme } from "./your-footer";

const SAMPLE = SettingsSchema.parse({
  lines: [["model", "context-percentage", "git-branch", "git-changes", "session-clock"].map((type, i) => ({ id: String(i), type }))],
});

/** Every theme with the same widgets. Choosing one puts it on the reader's footer; choosing it again takes it off. */
export function ThemeList(): ReactNode {
  const { powerline } = useYourFooter();
  return (
    <div className="tl not-content">
      {getPowerlineThemes().filter((theme) => theme !== "custom").map((theme) => {
        const on = powerline.enabled && powerline.theme === theme;
        return (
          <button key={theme} type="button" aria-pressed={on} onClick={() => changeFooter((settings) => withTheme(settings, on ? "" : theme))}>
            <span className="tl-name">{themeName(theme)}{on && <small>On your footer</small>}</span>
            <FooterRows settings={withTheme(SAMPLE, theme)} context={sample()} />
          </button>
        );
      })}
    </div>
  );
}
