// React Bits GlideSelect: a menu whose highlight glides from row to row and whose value swaps with a short blur. Changed:
// the menu itself is Base UI's Select (groups, portal, scrolling, typeahead and screen reader support), so what comes
// from React Bits is the pill, its timing and the swap. The pill follows Base UI's own `data-highlighted` row.

import { useLayoutEffect, useRef, type ReactNode } from "react";
import { Select } from "@base-ui/react/select";
import { Check, ChevronDown, type LucideIcon } from "lucide-react";

export type Option = { value: string; name: string; icon?: LucideIcon; extra?: string };
export type Group = { title?: string; items: Option[] };

interface GlideSelectProps {
  value: string;
  onChange: (value: string) => void;
  groups: Group[];
  ariaLabel: string;
  icon?: LucideIcon;
  /** Small text before the value. */
  prefix: ReactNode;
  /** The value as shown on the trigger. */
  text: string;
}

/** The gliding highlight. Goes first inside a `gs-list` whose rows get `data-highlighted` from Base UI. */
export function Pill() {
  const ref = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const pill = ref.current;
    const list = pill?.parentElement;
    if (!pill || !list) return undefined;
    const follow = () => {
      const row = list.querySelector<HTMLElement>("[data-highlighted]");
      if (!row) {
        pill.style.opacity = "0";
        return;
      }
      const jump = pill.style.opacity !== "1";
      if (jump) pill.style.transition = "none";
      pill.style.transform = `translateY(${row.offsetTop}px)`;
      pill.style.height = `${row.offsetHeight}px`;
      if (jump) void pill.offsetHeight;
      pill.style.transition = "";
      pill.style.opacity = "1";
    };
    follow();
    const watch = new MutationObserver(follow);
    watch.observe(list, { subtree: true, attributes: true, attributeFilter: ["data-highlighted"] });
    return () => watch.disconnect();
  }, []);
  return <span ref={ref} className="gs-pill" aria-hidden="true" />;
}

const EMPTY = "_";

export default function GlideSelect({
  value,
  onChange,
  groups,
  ariaLabel,
  icon: Icon,
  prefix,
  text,
}: GlideSelectProps) {
  const shown = groups.filter(group => group.items.length);
  return (
    <Select.Root
      value={value || EMPTY}
      onValueChange={next => next != null && onChange(next === EMPTY ? "" : String(next))}
    >
      <Select.Trigger data-slot="select-trigger" className="gs-trigger" aria-label={ariaLabel}>
        {Icon && <Icon aria-hidden="true" />}
        <span className="r">{prefix}</span>
        <span className="t" key={text}>
          {text}
        </span>
        <Select.Icon className="gs-chevron" render={<ChevronDown aria-hidden="true" />} />
      </Select.Trigger>
      <Select.Portal>
        <Select.Positioner
          side="bottom"
          align="start"
          sideOffset={6}
          alignItemWithTrigger={false}
          className="isolate z-50"
        >
          <Select.Popup data-slot="select-content" className="gs-popup pn pn-pop">
            <Select.List className="gs-list">
              <Pill />
              {shown.map((group, i) => (
                <Select.Group key={group.title ?? i} className="gs-group">
                  {i > 0 && <Select.Separator className="gs-separator" />}
                  {group.title && (
                    <Select.GroupLabel data-slot="select-label" className="gs-label">
                      {group.title}
                    </Select.GroupLabel>
                  )}
                  {group.items.map(({ value: v, name, icon: ItemIcon, extra }) => (
                    <Select.Item
                      key={v || EMPTY}
                      value={v || EMPTY}
                      data-slot="select-item"
                      className="gs-item"
                    >
                      {ItemIcon && <ItemIcon aria-hidden="true" />}
                      <Select.ItemText className="gs-text">{name}</Select.ItemText>
                      {extra && <span className="x">{extra}</span>}
                      <span className="gs-check">
                        <Select.ItemIndicator>
                          <Check aria-hidden="true" />
                        </Select.ItemIndicator>
                      </span>
                    </Select.Item>
                  ))}
                </Select.Group>
              ))}
            </Select.List>
          </Select.Popup>
        </Select.Positioner>
      </Select.Portal>
    </Select.Root>
  );
}
