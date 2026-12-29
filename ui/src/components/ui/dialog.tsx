// From shadcn/ui (MIT): its dialog and its sheet, which here always comes from the bottom, in the parts the panel uses.
import { Dialog as Primitive } from "@base-ui/react/dialog";

const OVERLAY = "fixed inset-0 z-50 bg-black/10 supports-backdrop-filter:backdrop-blur-xs";
const CONTENT = "fixed z-50 gap-4 bg-popover text-sm text-popover-foreground";
const KINDS = {
  dialog: {
    overlay:
      "isolate duration-100 data-open:animate-in data-open:fade-in-0 data-closed:animate-out data-closed:fade-out-0",
    content:
      "top-1/2 left-1/2 grid w-full max-w-[calc(100%-2rem)] -translate-x-1/2 -translate-y-1/2 rounded-xl p-4 ring-1 ring-foreground/10 duration-100 outline-none sm:max-w-sm data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95",
  },
  sheet: {
    overlay: "transition-opacity duration-150 data-ending-style:opacity-0 data-starting-style:opacity-0",
    content:
      "inset-x-0 bottom-0 flex h-auto flex-col border-t bg-clip-padding shadow-lg transition duration-200 ease-in-out data-ending-style:translate-y-[2.5rem] data-ending-style:opacity-0 data-starting-style:translate-y-[2.5rem] data-starting-style:opacity-0",
  },
};

export const { Root: Dialog, Trigger: DialogTrigger } = Primitive;
export function DialogContent({
  kind = "dialog",
  className = "",
  ...props
}: Primitive.Popup.Props & { kind?: keyof typeof KINDS; className?: string }) {
  return (
    <Primitive.Portal>
      <Primitive.Backdrop className={`${OVERLAY} ${KINDS[kind].overlay}`} />
      <Primitive.Popup className={`${CONTENT} ${KINDS[kind].content} ${className}`} {...props} />
    </Primitive.Portal>
  );
}
export const DialogTitle = (props: Primitive.Title.Props) => (
  <Primitive.Title data-slot="dialog-title" className="text-base font-medium" {...props} />
);
export const DialogDescription = (props: Primitive.Description.Props) => (
  <Primitive.Description
    data-slot="dialog-description"
    className="text-sm text-muted-foreground"
    {...props}
  />
);
