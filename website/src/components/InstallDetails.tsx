import { Accordion, AccordionItem, AccordionPanel, AccordionTrigger } from "./ui/accordion";

export default function InstallDetails() {
  return (
    <Accordion className="mt-4">
      <AccordionItem value="restore">
        <AccordionTrigger>Remove the footer</AccordionTrigger>
        <AccordionPanel>
          Run <code>cxstatusline revert</code>. If cxstatusline is still selected, this restores your previous footer. Your settings and versioned executables stay available to other Codex homes.
        </AccordionPanel>
      </AccordionItem>
      <AccordionItem value="from-0x">
        <AccordionTrigger>Coming from 0.26 or earlier</AccordionTrigger>
        <AccordionPanel>
          <p>Before 0.10.0, run <code>npm install -g cxstatusline@latest</code>. For 0.10 through 0.26, run <code>cxstatusline update</code>.</p>
          <p>Then run <code>cxstatusline install</code> and stay connected to npm until it finishes. Your settings are kept. If interrupted, run the install command again.</p>
        </AccordionPanel>
      </AccordionItem>
      <AccordionItem value="import">
        <AccordionTrigger>Optional: import a layout from the playground</AccordionTrigger>
        <AccordionPanel>
          <p className="mb-2 text-xs text-[var(--muted)]">
            Browser save affects only this browser. Downloading <code>cxstatusline-settings.json</code> does not modify the local CLI.
          </p>
          <p>
            In the native editor, choose <strong>Export</strong> to save a backup if you want to keep the current layout. Choose <strong>Import</strong>, enter the downloaded JSON path in <strong>Import Config</strong>, and press Enter. Inspect <strong>Import Preview</strong>, then choose <strong>Yes</strong> at “Apply this preset?”. Confirmation immediately saves and replaces native settings. Choose No or Escape to cancel without applying it.
          </p>
        </AccordionPanel>
      </AccordionItem>
    </Accordion>
  );
}
