import { Accordion, AccordionItem, AccordionPanel, AccordionTrigger } from "./ui/accordion";

export default function InstallDetails() {
  return (
    <Accordion className="mt-4">
      <AccordionItem value="restore">
        <AccordionTrigger>Remove the footer</AccordionTrigger>
        <AccordionPanel>
          Run <code>cxstatusline revert</code>. It removes the footer and puts back what was selected before. Your settings are kept.
        </AccordionPanel>
      </AccordionItem>
      <AccordionItem value="from-0x">
        <AccordionTrigger>Coming from 0.26 or earlier</AccordionTrigger>
        <AccordionPanel>
          Run <code>cxstatusline update</code>, then <code>cxstatusline install</code>. That puts your own Codex back and turns the footer on. Your settings are kept. On a version before 0.10.0, run <code>npm install -g cxstatusline@latest</code> instead of <code>update</code>.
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
