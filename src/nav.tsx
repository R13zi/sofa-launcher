import { ComponentChild, createContext } from "preact";
import { useContext, useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Direction, findNext } from "./focus/spatial";
import { withSound } from "./sound";
import { finishLeaving, LayerState, popLayer, popToBase } from "./layerStack";

export type Action =
  | "up" | "down" | "left" | "right"
  | "confirm" | "back" | "x" | "y" | "lb" | "rb" | "menu" | "view";

export type Handlers = Partial<Record<Action, () => void>>;

export interface Layer {
  id: number;
  view: ComponentChild;
  /** Camada sobreposta: a de baixo continua visível por trás. */
  overlay: boolean;
  handlers: Handlers;
  savedFocus: HTMLElement | null;
  element?: HTMLElement | null;
}

/**
 * Roda depois do Preact atualizar a tela. Não usa requestAnimationFrame porque ele
 * fica parado enquanto a janela está oculta, como acontece durante um jogo.
 */
export function afterRender(fn: () => void): void {
  setTimeout(fn, 30);
}

let stack: Layer[] = [];
/** Camadas que já saíram da pilha e só estão terminando a animação de saída. */
let leaving: Layer[] = [];
let nextId = 1;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());

/** Igual à duração de `layer-out` no CSS. */
const LAYER_EXIT_MS = 180;

const animationsOn = () => !document.documentElement.classList.contains("no-anim");

export function setAnimationsEnabled(enabled: boolean): void {
  document.documentElement.classList.toggle("no-anim", !enabled);
}

function apply(next: LayerState<Layer>): void {
  const added = next.leaving.filter((layer) => !leaving.includes(layer));
  stack = next.stack;
  leaving = next.leaving;
  if (added.length > 0) {
    if (animationsOn()) {
      setTimeout(() => apply(finishLeaving({ stack, leaving }, added)), LAYER_EXIT_MS);
    } else {
      leaving = finishLeaving({ stack, leaving }, added).leaving;
    }
  }
  notify();
}

export const nav = {
  push(view: ComponentChild, overlay = false): void {
    const top = stack[stack.length - 1];
    // Só guarda o foco se ele estiver nesta camada. Logo após fechar um diálogo, ele ainda não
    // voltou para cá, e o que foi guardado antes continua sendo o certo.
    const active = document.activeElement as HTMLElement | null;
    if (top && active && top.element?.contains(active)) top.savedFocus = active;
    stack = [...stack, { id: nextId++, view, overlay, handlers: {}, savedFocus: null }];
    notify();
  },
  pop(): void {
    if (stack.length <= 1) return;
    apply(popLayer({ stack, leaving }));
    const top = stack[stack.length - 1];
    afterRender(() => {
      if (top.savedFocus?.isConnected) top.savedFocus.focus();
      else focusFirst();
    });
  },
  /** Volta para a camada base (tela inicial). */
  reset(): void {
    apply(popToBase({ stack, leaving }));
    afterRender(focusFirst);
  },
  depth: () => stack.length,
};

const LayerContext = createContext<Layer | null>(null);

/** Registra botões específicos da tela atual. */
export function useActions(handlers: Handlers): void {
  const layer = useContext(LayerContext);
  if (layer) layer.handlers = handlers;
}

function activeRoot(): HTMLElement | null {
  const layers = document.querySelectorAll<HTMLElement>("[data-layer]");
  return layers[layers.length - 1] ?? null;
}

function focusables(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>("button:not([disabled])")).filter(
    (el) => el.offsetParent !== null,
  );
}

export function focusFirst(): void {
  const root = activeRoot();
  if (!root) return;
  const preferred = root.querySelector<HTMLElement>("[data-autofocus]:not([disabled])");
  const target = preferred ?? focusables(root)[0];
  target?.focus();
  target?.scrollIntoView({ block: "center", inline: "center" });
}

/** Devolve `false` quando não há nada naquela direção. */
export function moveFocus(direction: Direction, alignedOnly = false): boolean {
  const root = activeRoot();
  if (!root) return false;
  const current = document.activeElement as HTMLElement | null;
  if (!current || !root.contains(current)) {
    focusFirst();
    return true;
  }
  const others = focusables(root).filter((el) => el !== current);
  const index = findNext(current.getBoundingClientRect(), others.map((el) => el.getBoundingClientRect()), direction, alignedOnly);
  if (index >= 0) {
    others[index].focus({ preventScroll: true });
    others[index].scrollIntoView({ block: "center", inline: "center", behavior: animationsOn() ? "smooth" : "auto" });
  }
  return index >= 0;
}

const DIRECTIONS: Action[] = ["up", "down", "left", "right"];

/** Toca o som do que a ação causou: abriu, voltou, andou ou bateu na borda. */
export function withFeedback(action: Action, run: () => void): void {
  const depth = stack.length;
  const focused = document.activeElement;
  withSound(run, () => {
    const now = stack.length;
    if (now > depth) return stack[now - 1].overlay ? "menu" : "open";
    if (now < depth) return "back";
    if (DIRECTIONS.includes(action)) {
      return document.activeElement !== focused || focused?.matches("[data-slider]") ? "move" : "edge";
    }
    return action === "confirm" ? "toggle" : null;
  });
}

/** Ponto único por onde passam controle e teclado. */
export function dispatchAction(action: Action): void {
  withFeedback(action, () => runAction(action));
}

function runAction(action: Action): void {
  const top = stack[stack.length - 1];
  const handler = top?.handlers[action];
  if (handler) {
    handler();
    return;
  }
  switch (action) {
    case "up":
    case "down":
    case "left":
    case "right":
      moveFocus(action);
      break;
    case "confirm": {
      const el = document.activeElement as HTMLElement | null;
      const root = activeRoot();
      if (el && root?.contains(el)) el.click();
      else focusFirst();
      break;
    }
    case "back":
      nav.pop();
      break;
  }
}

function LayerView({ layer, active, hidden, exiting }: { layer: Layer; active: boolean; hidden: boolean; exiting: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    layer.element = ref.current;
    if (active && !ref.current?.contains(document.activeElement)) focusFirst();
  }, []);
  // Telas que carregam dados depois de abrir, ou que perdem o item focado, precisam de novo foco.
  useEffect(() => {
    const element = ref.current;
    if (!active || !element) return;
    const observer = new MutationObserver(() => {
      if (!element.contains(document.activeElement)) focusFirst();
    });
    observer.observe(element, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [active]);
  return (
    <LayerContext.Provider value={layer}>
      <div
        ref={ref}
        class={`layer ${layer.overlay ? "overlay" : ""} ${exiting ? "leaving" : ""}`}
        style={hidden ? { display: "none" } : undefined}
        // Clicar fora de um diálogo ou menu é o mesmo que voltar.
        onClick={(e) => {
          if (active && layer.overlay && e.target === ref.current) dispatchAction("back");
        }}
        {...(active ? { "data-layer": "" } : { inert: true })}
      >
        {layer.view}
      </div>
    </LayerContext.Provider>
  );
}

export function NavRoot({ root }: { root: ComponentChild }) {
  const [, force] = useState(0);
  useEffect(() => {
    const l = () => force((n) => n + 1);
    listeners.add(l);
    return () => void listeners.delete(l);
  }, []);
  if (stack.length === 0) {
    stack = [{ id: nextId++, view: root, overlay: false, handlers: {}, savedFocus: null }];
  }
  // Camadas abaixo da última tela cheia não precisam ser desenhadas.
  let firstVisible = stack.length - 1;
  while (firstVisible > 0 && stack[firstVisible].overlay) firstVisible--;
  // Na mesma lista, para a camada que sai continuar a mesma, sem ser recriada.
  return (
    <>
      {[
        ...stack.map((layer, i) => (
          <LayerView key={layer.id} layer={layer} active={i === stack.length - 1} hidden={i < firstVisible} exiting={false} />
        )),
        ...leaving.map((layer) => (
          <LayerView key={layer.id} layer={layer} active={false} hidden={false} exiting />
        )),
      ]}
    </>
  );
}
