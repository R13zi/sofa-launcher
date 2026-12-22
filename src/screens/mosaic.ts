import { GameView } from "../api";
import { favoriteGames, recentGames } from "./library";

export const COLUMNS = 8;
export const ROWS = 3;

/** Atalhos do próprio Sofa, no canto da primeira página. */
export type SystemId = "downloads" | "install" | "import";

export interface Block {
  col: number;
  row: number;
  w: number;
  h: number;
  game?: GameView;
  system?: SystemId;
  /** Selo sobre a imagem. */
  chip?: "continue" | "old";
}

type Slot = [col: number, row: number, w: number, h: number];

/** Vagas de cada página, da mais para a menos importante. */
const FIRST: Slot[] = [
  [6, 1, 3, 2], [3, 2, 2, 2], [1, 1, 2, 1], [1, 3, 2, 1],
  [5, 1, 1, 1], [5, 2, 1, 1], [5, 3, 1, 1], [4, 1, 1, 1], [3, 1, 1, 1], [2, 2, 1, 1], [1, 2, 1, 1],
];
const SYSTEM: [SystemId, Slot][] = [
  ["downloads", [6, 3, 1, 1]], ["install", [7, 3, 1, 1]], ["import", [8, 3, 1, 1]],
];
const NEXT: Slot[] = [
  [1, 1, 2, 2], [3, 1, 1, 1], [4, 1, 1, 1], [3, 2, 2, 1], [5, 1, 1, 1], [1, 3, 2, 1], [5, 2, 2, 2],
  [6, 1, 2, 1], [8, 1, 1, 1], [7, 2, 1, 1], [8, 2, 1, 1], [3, 3, 1, 1], [4, 3, 1, 1], [7, 3, 2, 1],
];

const OLD_SECS = 30 * 24 * 3600;
const MAX_PAGES = 4;

/** Jogo que já rendeu tempo e está parado há um mês ou mais. */
export function forgottenGame(games: GameView[], now: number): GameView | null {
  return recentGames(games, games.length)
    .slice(1)
    .find((g) => g.playtime_secs >= 3600 && now - g.last_played >= OLD_SECS) ?? null;
}

/**
 * Páginas do Início: o último jogo no bloco maior, depois recentes e favoritos. Os demais só
 * completam as duas primeiras páginas, porque a aba Todos já mostra a biblioteca inteira.
 */
export function mosaic(games: GameView[], now: number): Block[][] {
  const recent = recentGames(games);
  const old = forgottenGame(games, now);
  const priority = [...new Set([...recent.slice(0, 1), ...(old ? [old] : []), ...recent, ...favoriteGames(games)])];
  const others = games.filter((g) => !g.hidden && !priority.includes(g));
  const limit = Math.max(FIRST.length + NEXT.length, priority.length);
  const queue = [...priority, ...others].slice(0, limit);

  const place = ([col, row, w, h]: Slot, game: GameView): Block => ({
    col, row, w, h, game,
    chip: game === recent[0] ? "continue" : game === old && w > 1 ? "old" : undefined,
  });
  const pages: Block[][] = [[
    ...FIRST.slice(0, queue.length).map((slot, i) => place(slot, queue[i])),
    ...SYSTEM.map(([system, [col, row, w, h]]) => ({ col, row, w, h, system })),
  ]];
  let rest = queue.slice(FIRST.length);
  while (rest.length > 0 && pages.length < MAX_PAGES) {
    pages.push(NEXT.slice(0, rest.length).map((slot, i) => place(slot, rest[i])));
    rest = rest.slice(NEXT.length);
  }
  return pages;
}

/** Quadrados livres da página, desenhados apagados. */
export function emptyCells(page: Block[]): [col: number, row: number][] {
  const cells: [number, number][] = [];
  for (let row = 1; row <= ROWS; row++) {
    for (let col = 1; col <= COLUMNS; col++) {
      if (!page.some((b) => col >= b.col && col < b.col + b.w && row >= b.row && row < b.row + b.h)) cells.push([col, row]);
    }
  }
  return cells;
}

export interface Box {
  id: string;
  left: number;
  top: number;
}

/** Bloco que recebe o foco ao virar a página: o da borda de entrada, na altura mais próxima. */
export function entryBlock(boxes: Box[], top: number, delta: 1 | -1): string | null {
  const score = (b: Box) => delta * b.left + Math.abs(b.top - top) * 0.5;
  return [...boxes].sort((a, b) => score(a) - score(b))[0]?.id ?? null;
}
