// From shadcn/ui (MIT), with only the variants the panel uses.
import { Button as ButtonPrimitive } from "@base-ui/react/button";

const BASE =
  "inline-flex shrink-0 items-center justify-center border bg-clip-padding font-medium whitespace-nowrap transition-all outline-none select-none active:not-aria-[haspopup]:translate-y-px disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0";
const VARIANTS = {
  default: "border-transparent bg-primary text-primary-foreground hover:bg-primary/80",
  outline:
    "border-border bg-background hover:bg-muted hover:text-foreground aria-expanded:bg-muted aria-expanded:text-foreground",
  ghost:
    "border-transparent hover:bg-muted hover:text-foreground aria-expanded:bg-muted aria-expanded:text-foreground",
};
const SIZES = {
  default: "h-8 gap-1.5 rounded-lg px-2.5 text-sm [&_svg]:size-4",
  sm: "h-7 gap-1 rounded-[min(var(--radius-md),12px)] px-2.5 text-[0.8rem] [&_svg]:size-3.5",
  icon: "size-8 rounded-lg text-sm [&_svg]:size-4",
  "icon-sm": "size-7 rounded-[min(var(--radius-md),12px)] text-sm [&_svg]:size-4",
};

export function Button({
  variant = "default",
  size = "default",
  className = "",
  ...props
}: ButtonPrimitive.Props & {
  variant?: keyof typeof VARIANTS;
  size?: keyof typeof SIZES;
  className?: string;
}) {
  return (
    <ButtonPrimitive
      data-slot="button"
      className={`${BASE} ${VARIANTS[variant]} ${SIZES[size]} ${className}`}
      {...props}
    />
  );
}
