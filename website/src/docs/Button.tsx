import type { LucideIcon } from "lucide-react";
import type { ComponentProps, ReactNode } from "react";

/** Everything that changes something here. `main` is the one step a page leads to, `quiet` a small step beside others. */
export function Button({ look, icon: Icon, children, ...rest }: Omit<ComponentProps<"button">, "className"> & { look?: "main" | "quiet"; icon?: LucideIcon }): ReactNode {
  return <button type="button" className={look ? `btn ${look}` : "btn"} {...rest}>{Icon && <Icon size={16} aria-hidden />}<span>{children}</span></button>;
}

/** A way to another page, in the brackets of the landing page. Underlined links are for the text. */
export const Go = (props: Omit<ComponentProps<"a">, "className">): ReactNode => <a className="go" {...props} />;
