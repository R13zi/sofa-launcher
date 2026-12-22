import { ComponentChildren } from "preact";
import { useState } from "preact/hooks";
import { artUrl } from "../api";
import { isCursorVisible } from "../input";

/** Medida do desenho em 1920 x 1080, ajustada à tela. */
export const u = (n: number) => `calc(${n} * var(--u))`;

const CELL = 197;
const GAP = 20;
const span = (n: number) => n * CELL + (n - 1) * GAP;

export interface Place { left: number; top: number; width: number; height: number }

/** Posição de um bloco na grade de 8 por 3 do Início. */
export const blockPlace = (col: number, row: number, w = 1, h = 1): Place => ({
  left: 38 + (col - 1) * (CELL + GAP), top: 36 + (row - 1) * (CELL + GAP), width: span(w), height: span(h),
});

/** Quadrado da grade sob um ponto da tela. */
export function cellAt(mosaic: HTMLElement, x: number, y: number): { col: number; row: number } {
  const box = mosaic.getBoundingClientRect();
  const scale = 1792 / box.width;
  return {
    col: Math.floor(((x - box.left) * scale - 38) / (CELL + GAP)) + 1,
    row: Math.floor(((y - box.top) * scale - 36) / (CELL + GAP)) + 1,
  };
}

const TONES = ["#2467c9,#3a2a8c", "#2c7f4e,#174f6b", "#a35f16,#6b2a1c", "#b3264d,#4a1a5c", "#0f7f8c,#23357a"];
const tone = (title: string) => TONES[[...title].reduce((sum, c) => sum + c.charCodeAt(0), 0) % TONES.length];

/** Capa do jogo; se nenhuma das imagens abrir, o nome sobre um fundo colorido. */
export function TileArt({ images, title, eager }: { images: (string | null)[]; title: string; eager?: boolean }) {
  const [broken, setBroken] = useState<string[]>([]);
  const src = images.map(artUrl).find((url) => url && !broken.includes(url));
  if (src) {
    return <img src={src} alt="" loading={eager ? "eager" : "lazy"} decoding="async" onError={() => setBroken((list) => [...list, src])} />;
  }
  return <span class="tile-name" style={{ background: `linear-gradient(135deg,${tone(title)})` }}>{title}</span>;
}

export function Tile({ id, label, place, system, autofocus, state, onSelect, onOpen, children }: {
  id: string;
  label: string;
  /** Sem posição, o bloco segue a grade regular das abas. */
  place?: Place;
  system?: boolean;
  autofocus?: boolean;
  /** Marcas do modo de arrumar o Início. */
  state?: string;
  onSelect: () => void;
  onOpen: (tile: HTMLElement) => void;
  children: ComponentChildren;
}) {
  return (
    <button
      class={`tile ${system ? "system" : ""} ${state ?? ""}`}
      style={place && { left: u(place.left), top: u(place.top), width: u(place.width), height: u(place.height) }}
      aria-label={label}
      data-tile={id}
      data-autofocus={autofocus ? "" : undefined}
      onFocus={onSelect}
      onMouseEnter={() => {
        if (isCursorVisible()) onSelect();
      }}
      onClick={(e) => onOpen(e.currentTarget)}
    >
      {children}
    </button>
  );
}
