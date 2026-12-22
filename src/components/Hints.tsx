import { ComponentChild } from "preact";
import { useEffect, useState } from "preact/hooks";
import { currentFamily, Family, onFamilyChange } from "../input";
import { Action, dispatchAction } from "../nav";

const GLYPHS: Record<Family, Partial<Record<Action, string>>> = {
  xbox: { confirm: "A", back: "B", x: "X", y: "Y", lb: "LB", rb: "RB", menu: "≡", view: "⧉" },
  nintendo: { confirm: "A", back: "B", x: "X", y: "Y", lb: "L", rb: "R", menu: "+", view: "−" },
  generic: { confirm: "A", back: "B", x: "X", y: "Y", lb: "LB", rb: "RB", menu: "Start", view: "Select" },
  keyboard: { confirm: "Enter", back: "Esc", x: "X", y: "F", lb: "Q", rb: "E", menu: "M", view: "V" },
};

/** Letras dos botões do controle em uso. */
export function useGlyphs(): Partial<Record<Action, string>> {
  const [family, setFamily] = useState(currentFamily());
  useEffect(() => onFamilyChange(setFamily), []);
  return GLYPHS[family];
}

/** Botão, nome e, se for diferente do botão, o desenho. Sem botão, a dica não é clicável. */
export type Hint = [action: Action | null, label: string, glyph?: ComponentChild];

/** Cada dica também é clicável, o que dá ao mouse as mesmas ações dos botões do controle. */
export function Hints({ items, pill }: { items: Hint[]; pill?: boolean }) {
  const glyphs = useGlyphs();
  return (
    <div class={pill ? "hints pill" : "hints"}>
      {items.map(([action, label, glyph]) => (
        <span class={`hint ${action ? "" : "still"} ${label ? "" : "joined"}`} key={action ?? label} onClick={action ? () => dispatchAction(action) : undefined}>
          <span class="glyph">{glyph ?? (action && glyphs[action])}</span>
          {label}
        </span>
      ))}
    </div>
  );
}
