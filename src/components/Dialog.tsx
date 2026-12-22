import { ComponentChild } from "preact";
import { useState } from "preact/hooks";
import { moveFocus, nav, useActions } from "../nav";
import { Hints } from "./Hints";
import { stepFocusedSlider } from "./VolumeBar";

export interface MenuItem {
  label: string;
  danger?: boolean;
  /** Valor à direita, relido a cada clique nos itens que mantêm o menu aberto. */
  detail?: () => string;
  /** Separa este item dos anteriores. */
  apart?: boolean;
  /** Mantém o menu aberto depois do clique. */
  keepOpen?: boolean;
  onClick: () => void;
}

interface MenuStyle {
  /** Painel lateral em vez de diálogo centralizado. */
  side?: boolean;
  /** Painel pequeno na borda oposta ao bloco, que continua à vista. */
  beside?: "left" | "right";
  /** Texto pequeno acima do título. */
  eyebrow?: string;
  /** Controle acima dos itens, como a barra de volume. Recebe esquerda e direita quando em foco. */
  top?: ComponentChild;
}

function MenuDialog({ title, message, items, onBack, style }: {
  title: string;
  message?: string;
  items: MenuItem[];
  onBack?: () => void;
  style?: MenuStyle;
}) {
  const [, refresh] = useState(0);
  useActions({
    ...(onBack ? { back: onBack } : {}),
    ...(style?.top
      ? {
          left: () => stepFocusedSlider(-1) || moveFocus("left"),
          right: () => stepFocusedSlider(1) || moveFocus("right"),
        }
      : {}),
  });
  return (
    <div class={style?.side ? "dialog side" : style?.beside ? `dialog beside ${style.beside}` : "dialog"}>
      {style?.eyebrow && <span class="dialog-eyebrow">{style.eyebrow}</span>}
      <h1>{title}</h1>
      {message && <p class="muted">{message}</p>}
      {style?.top}
      <div class="actions">
        {items.map((item, i) => (
          <button
            key={item.label}
            class={`${item.danger ? "danger" : ""} ${item.apart ? "apart" : ""}`}
            data-autofocus={i === 0 ? "" : undefined}
            onClick={() => {
              if (!item.keepOpen) nav.pop();
              item.onClick();
              if (item.keepOpen) refresh((n) => n + 1);
            }}
          >
            <span>{item.label}</span>
            {item.detail && <span class="detail">{item.detail()}</span>}
          </button>
        ))}
      </div>
      <Hints items={[["confirm", "Selecionar"], ["back", "Voltar"]]} />
    </div>
  );
}

export function openMenu(title: string, items: MenuItem[], message?: string, onBack?: () => void, style?: MenuStyle): void {
  nav.push(<MenuDialog title={title} items={items} message={message} onBack={onBack} style={style} />, true);
}

export function showError(error: unknown): void {
  openMenu("Algo deu errado", [{ label: "OK", onClick: () => {} }], String(error));
}

export function confirmAction(title: string, confirmLabel: string, onConfirm: () => void, message?: string): void {
  // "Cancelar" vem primeiro para um toque acidental em A não executar a ação.
  openMenu(title, [
    { label: "Cancelar", onClick: () => {} },
    { label: confirmLabel, danger: true, onClick: onConfirm },
  ], message);
}
