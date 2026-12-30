import { Accordion, AccordionItem, AccordionPanel, AccordionTrigger } from "./ui/accordion";

const questions = [
  ["Does the browser change my local Codex?", "No. The playground stays in this browser; installing the CLI is a separate terminal action."],
  ["How does cxstatusline customize the OpenAI Codex CLI footer?", "It uses Codex's own status line feature: your widgets, Powerline glyphs, and themes are drawn in the footer and refreshed about once a second. Codex itself is not changed, and the model never sees cxstatusline. Outside fullscreen, Codex shows only one of your rows."],
  ["Which operating systems and processors does cxstatusline support?", "The package supports macOS and Linux on x64 or ARM64, and Windows on x64."],
  ["Do I need Node.js?", "The installed CLI and footer run without Node.js. npm needs Node.js 22 or later to install and update. Windows also requires npm install scripts. On macOS and Linux you can use curl or Homebrew."],
  ["Can I run custom commands here?", "Custom commands run in the footer in Codex. Neither this playground nor the editor preview runs them."],
  ["Where is my layout saved?", "In browser storage for this site, until you clear it. Download the JSON to keep a transferable copy."],
  ["Which versions are supported?", "Codex 0.178.0 or later. See the supported versions on GitHub."],
  ["Is this an official OpenAI product?", "No. cxstatusline is an independent project."],
] as const;

export default function Faq() {
  return (
    <section id="faq" className="marketing-section content-section grid grid-cols-[minmax(0,40rem)] justify-center" aria-labelledby="faq-title">
      <div className="mb-8 text-center"><h2 id="faq-title" className="text-[clamp(2rem,3vw,3rem)]!">Before you install.</h2></div>
      <Accordion className="w-full">
        {questions.map(([question, answer], index) => (
          <AccordionItem value={`item-${index + 1}`} key={question}>
            <AccordionTrigger className="py-5 text-lg md:text-xl">{question}</AccordionTrigger>
            <AccordionPanel className="text-base md:text-lg">
              {question === "Which versions are supported?" ? <a href="https://github.com/adrijshikhar/cxstatusline#%EF%B8%8F-supported-versions">{answer}</a> : answer}
            </AccordionPanel>
          </AccordionItem>
        ))}
      </Accordion>
    </section>
  );
}
