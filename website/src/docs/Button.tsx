import type { LucideIcon } from "lucide-react";
import type { ComponentProps, ReactNode } from "react";

/** `main` is the one step a page leads to, `quiet` a small step beside others. */
type Look = "main" | "quiet";
const classOf = (look?: Look): string => (look ? `btn ${look}` : "btn");

/** Everything that changes something here. Underlined links are only for the text of a page. */
export function Button({ look, icon: Icon, children, ...rest }: Omit<ComponentProps<"button">, "className"> & { look?: Look; icon?: LucideIcon }): ReactNode {
  return <button type="button" className={classOf(look)} {...rest}>{Icon && <Icon size={16} aria-hidden />}<span>{children}</span></button>;
}

/** The same look for a way to another page, with its icon at the end. */
export function ButtonLink({ look, icon: Icon, children, ...rest }: Omit<ComponentProps<"a">, "className"> & { look?: Look; icon: LucideIcon }): ReactNode {
  return <a className={classOf(look)} {...rest}><span>{children}</span><Icon size={16} aria-hidden /></a>;
}
