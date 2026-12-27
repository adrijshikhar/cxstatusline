import { CheckIcon, CopyIcon } from "lucide-react";
import { useCopyToClipboard } from "../hooks/use-copy-to-clipboard";
import { Button } from "./ui/button";

export default function CopyInstallButton({ commands }: { commands: string }) {
  const { copyToClipboard, isCopied, error } = useCopyToClipboard({ timeout: 1500 });
  return (
    <><Button
      id="copy-install"
      className="absolute right-2 top-2 font-mono text-[var(--accent-strong)]"
      aria-live="polite"
      onClick={() => copyToClipboard(commands)}
    >
      {isCopied ? <CheckIcon aria-hidden="true" className="size-4" strokeWidth={1.5} /> : <CopyIcon aria-hidden="true" className="size-4" strokeWidth={1.5} />}
      {isCopied ? "Copied" : "Copy"}
    </Button>
    <div role="status">
      {error && <p className="m-0 px-4 pb-4 text-sm text-[var(--signal-warning)]">{error}</p>}
    </div>
    </>
  );
}
