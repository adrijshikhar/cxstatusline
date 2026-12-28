import { Radio } from "@base-ui/react/radio";
import { RadioGroup } from "@base-ui/react/radio-group";
import type { ReactNode } from "react";
import { SettingsSchema } from "../../../src/types/Settings";
import type { WidgetItem } from "../../../src/types/Widget";
import { getPowerlineThemes } from "../../../src/utils/colors";
import { FooterRows } from "./Rows";
import { sample } from "./sample";
import { themeName } from "./theme-name";
import { changeFooter, useYourFooter } from "./use-your-footer";
import { withTheme } from "./your-footer";

const sampleOf = (items: readonly Partial<WidgetItem>[]) => SettingsSchema.parse({
  lines: [items.flatMap((item, i) => [...(i > 0 ? [{ id: `s${i}`, type: "separator" }] : []), { id: String(i), ...item }])],
});
const SAMPLE = sampleOf(["model", "context-percentage", "git-branch", "git-changes", "session-clock"].map((type) => ({ type } as Partial<WidgetItem>)));
/** As many colors, but short enough for a phone. */
const SHORT = sampleOf((["thinking-effort", "context-percentage", "git-changes", "session-clock"] as const).map((type) => ({ type, rawValue: true })));

/** Every theme with the same widgets. The chosen one is on the reader's footer. */
export function ThemeList(): ReactNode {
  const { powerline } = useYourFooter();
  const chosen = powerline.enabled ? powerline.theme || "custom" : "";
  return (
    <RadioGroup className="tl not-content" aria-label="Theme of your footer" value={chosen} onValueChange={(theme) => changeFooter((settings) => withTheme(settings, theme as string))}>
      {["", ...getPowerlineThemes().filter((theme) => theme !== "custom" || chosen === "custom")].map((theme) => (
        <Radio.Root key={theme} value={theme} className="tl-card" aria-label={theme ? themeName(theme) : "Without Powerline"}>
          <span className="tl-name"><i className="tl-dot" />{theme ? themeName(theme) : "Without Powerline"}{theme === chosen && <small>On your footer</small>}</span>
          <span className="tl-wide" data-pagefind-ignore><FooterRows settings={theme ? withTheme(SAMPLE, theme) : SAMPLE} context={sample()} /></span>
          <span className="tl-short" data-pagefind-ignore><FooterRows settings={theme ? withTheme(SHORT, theme) : SHORT} context={sample()} /></span>
        </Radio.Root>
      ))}
    </RadioGroup>
  );
}
