import { useEffect, useRef, useState, type ReactNode } from "react";
import { Check, Copy, Download } from "lucide-react";
import { SettingsSchema, type Settings } from "../../../src/types/Settings";
import { exportShort } from "../../../src/utils/presets";
import { Button, Go } from "./Button";
import { FooterRows, isEmpty } from "./Rows";
import { sample } from "./sample";

const FILE = "cxstatusline.json";
/** The first version with `cxstatusline import`. */
const SINCE = "0.28";
/** How long a button says what it has done. */
const SAID_MS = 2000;

export const commandOf = (settings: Settings): string => `cxstatusline import '${exportShort(settings)}'`;

/** What the editor's Import takes: without empty rows at the end, but with at least one. */
export function fileOf(settings: Settings): string {
  const last = settings.lines.findLastIndex((row) => row.length > 0);
  return `${JSON.stringify(SettingsSchema.parse({ ...settings, lines: settings.lines.slice(0, Math.max(1, last + 1)) }), null, 2)}\n`;
}

/** What a button says for a moment after it was used. */
export function useSaid<Name extends string>(): readonly [Partial<Record<Name, string>>, (name: Name, text: string) => void] {
  const [said, setSaid] = useState<Partial<Record<Name, string>>>({});
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  return [said, (name, text) => {
    clearTimeout(timer.current);
    setSaid({ [name]: text } as Partial<Record<Name, string>>);
    timer.current = setTimeout(() => setSaid({}), SAID_MS);
  }];
}

export async function copy(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

export function CopyCommand({ settings, said, onCopy, look }: { settings: Settings; said: string | undefined; onCopy(): void; look?: "main" }): ReactNode {
  return <Button {...(look && { look })} icon={said === "Copied" ? Check : Copy} disabled={isEmpty(settings)} onClick={onCopy}>{said ?? "Copy command"}</Button>;
}

/** What to do with the command that was just copied, or that could not be. */
export function Copied({ ok }: { ok: boolean }): ReactNode {
  return (
    <p className="st-copied">
      {ok ? <>Paste it into your terminal. It needs cxstatusline {SINCE} or later. <a href="#take-it-to-codex">What happens then</a></>
        : <>Your browser did not allow copying. <a href="#take-it-to-codex">Select the command below</a> and copy it yourself.</>}
    </p>
  );
}

/** The one place that gives the footer away: a command, and a file for those who want one. */
export function TakeToCodex({ settings, said: copied, onCopy, onCopySettings }: { settings: Settings; said: string | undefined; onCopy(): void; /** The clipboard no longer has the command. */ onCopySettings(): void }): ReactNode {
  const [said, say] = useSaid<"download" | "copy">();
  const empty = isEmpty(settings);
  function download(): void {
    const url = URL.createObjectURL(new Blob([fileOf(settings)], { type: "application/json" }));
    Object.assign(document.createElement("a"), { href: url, download: FILE }).click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    say("download", `Downloaded ${FILE}`);
  }
  return (
    <div className="st-take not-content">
      <div className="st-command">
        <code tabIndex={0} role="textbox" aria-readonly aria-label="Command">{empty ? "Add a widget first." : commandOf(settings)}</code>
        <CopyCommand settings={settings} said={copied} onCopy={onCopy} />
      </div>
      {!empty && <><p>Paste it into your terminal. It needs cxstatusline {SINCE} or later: <a href="/docs/install/">install or update</a>. It shows the footer and asks before it changes anything:</p>
      <div className="st-term" data-pagefind-ignore>
        <div><i>$ </i>cxstatusline import '…'</div>
        <div className="st-out"><FooterRows settings={settings} context={sample()} /></div>
        <div>Use this footer? Your current one is saved first. <b>[y/N]</b> y</div>
        <div className="good">Done. A running Codex shows it within a second or two.</div>
        <div className="dim">To go back: cxstatusline import --undo</div>
      </div></>}
      <div className="st-other">
        <span>Or as a file:</span>
        <Button look="quiet" icon={said.download ? Check : Download} disabled={empty} onClick={download}>{said.download ?? "Download settings"}</Button>
        <Button look="quiet" icon={said.copy === "Copied" ? Check : Copy} disabled={empty} onClick={() => void copy(fileOf(settings)).then((ok) => { say("copy", ok ? "Copied" : "Not copied, please download"); if (ok) onCopySettings(); })}>{said.copy ?? "Copy settings"}</Button>
        <span className="yf-full"><Go href="/?edit#playground">Open in the full editor</Go></span>
        <span className="sr-only" role="status">{said.download ?? said.copy}</span>
      </div>
    </div>
  );
}
