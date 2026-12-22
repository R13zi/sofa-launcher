import { GameView } from "../api";
import { Direction } from "../focus/spatial";
import { favoriteGames, recentGames } from "./library";

export const COLUMNS = 8;
export const ROWS = 3;
export const MAX_PAGES = 4;

/** Atalhos do próprio Sofa, no canto da primeira página. */
export type SystemId = "downloads" | "install" | "import";

/** Lugar de um bloco no Início. Coluna e linha começam em 1; a página, em 0. */
export interface Spot {
  page: number;
  col: number;
  row: number;
  w: number;
  h: number;
}

/** Jogo que o usuário prendeu num lugar. */
export interface Pin extends Spot {
  id: string;
}

export interface Block extends Pin {
  game?: GameView;
  system?: SystemId;
  pinned?: boolean;
  /** Selo sobre a imagem. */
  chip?: "continue" | "old";
}

export interface BlockSize {
  name: string;
  w: number;
  h: number;
}

export const SIZES: BlockSize[] = [
  { name: "Pequeno", w: 1, h: 1 },
  { name: "Largo", w: 2, h: 1 },
  { name: "Grande", w: 2, h: 2 },
  { name: "Destaque", w: 3, h: 2 },
];

type Slot = [col: number, row: number, w: number, h: number];

/** Vagas de cada página, da mais para a menos importante. */
const FIRST: Slot[] = [
  [6, 1, 3, 2], [3, 2, 2, 2], [1, 1, 2, 1], [1, 3, 2, 1],
  [5, 1, 1, 1], [5, 2, 1, 1], [5, 3, 1, 1], [4, 1, 1, 1], [3, 1, 1, 1], [2, 2, 1, 1], [1, 2, 1, 1],
];
const NEXT: Slot[] = [
  [1, 1, 2, 2], [3, 1, 1, 1], [4, 1, 1, 1], [3, 2, 2, 1], [5, 1, 1, 1], [1, 3, 2, 1], [5, 2, 2, 2],
  [6, 1, 2, 1], [8, 1, 1, 1], [7, 2, 1, 1], [8, 2, 1, 1], [3, 3, 1, 1], [4, 3, 1, 1], [7, 3, 2, 1],
];
const TEMPLATES = Array.from({ length: MAX_PAGES }, (_, page) =>
  (page === 0 ? FIRST : NEXT).map(([col, row, w, h]): Spot => ({ page, col, row, w, h })));

const SYSTEM: (Spot & { system: SystemId })[] = [
  { system: "downloads", page: 0, col: 6, row: 3, w: 1, h: 1 },
  { system: "install", page: 0, col: 7, row: 3, w: 1, h: 1 },
  { system: "import", page: 0, col: 8, row: 3, w: 1, h: 1 },
];

const OLD_SECS = 30 * 24 * 3600;

const area = (s: { w: number; h: number }) => s.w * s.h;

/** Se um lugar cobre um quadrado da página. */
export const covers = (s: Spot, col: number, row: number) =>
  col >= s.col && col < s.col + s.w && row >= s.row && row < s.row + s.h;

const overlaps = (a: Spot, b: Spot) =>
  a.page === b.page && a.col < b.col + b.w && b.col < a.col + a.w && a.row < b.row + b.h && b.row < a.row + a.h;

const samePlace = (a: Spot, b: Spot) => a.page === b.page && a.col === b.col && a.row === b.row;

const fitsPage = (s: Spot) =>
  s.page >= 0 && s.page < MAX_PAGES && s.col >= 1 && s.row >= 1 && s.col + s.w - 1 <= COLUMNS && s.row + s.h - 1 <= ROWS;

export const sizeOf = (s: { w: number; h: number }) => SIZES.find((size) => size.w === s.w && size.h === s.h);

/** Jogo que já rendeu tempo e está parado há um mês ou mais. */
export function forgottenGame(games: GameView[], now: number): GameView | null {
  return recentGames(games, games.length)
    .slice(1)
    .find((g) => g.playtime_secs >= 3600 && now - g.last_played >= OLD_SECS) ?? null;
}

/** Jogos visíveis, do mais para o menos importante. */
export interface HomeOrder {
  /** O último jogo, o parado há tempo, os recentes e os favoritos. */
  priority: GameView[];
  /** Os demais só completam as duas primeiras páginas, porque a aba Todos já mostra tudo. */
  others: GameView[];
  last?: GameView;
  old: GameView | null;
}

export function homeOrder(games: GameView[], now: number): HomeOrder {
  const recent = recentGames(games);
  const old = forgottenGame(games, now);
  const priority = [...new Set([...recent.slice(0, 1), ...(old ? [old] : []), ...recent, ...favoriteGames(games)])];
  return { priority, others: games.filter((g) => !g.hidden && !priority.includes(g)), last: recent[0], old };
}

/** Fixados que valem: jogo visível, dentro da página, sem cobrir um atalho nem outro fixado. */
export function validPins(pins: Pin[], order: HomeOrder): Pin[] {
  const visible = new Set([...order.priority, ...order.others].map((g) => g.id));
  const valid: Pin[] = [];
  for (const pin of pins) {
    if (!visible.has(pin.id) || !fitsPage(pin) || !sizeOf(pin)) continue;
    if (SYSTEM.some((s) => overlaps(s, pin)) || valid.some((v) => v.id === pin.id || overlaps(v, pin))) continue;
    valid.push(pin);
  }
  return valid;
}

/** O que sobra de uma vaga partida por um fixado, coberto com blocos menores. */
function splitSlot(slot: Spot, pins: Pin[]): Spot[] {
  const free = new Set<string>();
  for (let row = slot.row; row < slot.row + slot.h; row++) {
    for (let col = slot.col; col < slot.col + slot.w; col++) {
      if (!pins.some((p) => p.page === slot.page && covers(p, col, row))) free.add(`${col},${row}`);
    }
  }
  const parts: Spot[] = [];
  for (const [w, h] of [[2, 2], [2, 1], [1, 1]]) {
    for (let row = slot.row; row < slot.row + slot.h; row++) {
      for (let col = slot.col; col < slot.col + slot.w; col++) {
        const cells = Array.from({ length: w * h }, (_, i) => `${col + (i % w)},${row + Math.floor(i / w)}`);
        if (!cells.every((cell) => free.has(cell))) continue;
        cells.forEach((cell) => free.delete(cell));
        parts.push({ page: slot.page, col, row, w, h });
      }
    }
  }
  return parts;
}

/**
 * Páginas do Início. Os fixados ficam onde estão; os outros jogos ocupam o que sobra por ordem de
 * importância, do bloco maior da primeira página em diante. Sem fixados, o último jogo fica no
 * bloco maior e o resto segue as vagas de `FIRST` e `NEXT`.
 */
export function arrange(order: HomeOrder, pinned: Pin[]): Block[][] {
  const { priority, others, last, old } = order;
  const games = [...priority, ...others];
  const pins = validPins(pinned, order);
  const loose = games.filter((g) => !pins.some((p) => p.id === g.id));

  const slots = TEMPLATES.flatMap((template, page) => {
    const list = template.flatMap((slot) => (pins.some((p) => overlaps(p, slot)) ? splitSlot(slot, pins) : [slot]));
    return page === 0 ? list.sort((a, b) => area(b) - area(a)) : list;
  });
  const queue = loose
    .map((game, i) => ({ game, slot: slots[i] as Spot | undefined }))
    .filter((q): q is { game: GameView; slot: Spot } => !!q.slot && (q.slot.page < 2 || priority.includes(q.game)));

  // Na primeira página, tamanho é importância: só trocam entre si blocos do mesmo tamanho. Nas outras,
  // qualquer bloco da página serve. Assim cada jogo fica, se der, no lugar que teria sem os fixados.
  const usual = TEMPLATES.flat();
  const taken = new Map<Spot, GameView>();
  const groupOf = (s: Spot) => (s.page === 0 ? `0:${area(s)}` : String(s.page));
  for (const group of new Set(queue.map((q) => groupOf(q.slot)))) {
    const members = queue.filter((q) => groupOf(q.slot) === group);
    const moved: GameView[] = [];
    for (const { game } of members) {
      const home = usual[games.indexOf(game)];
      const slot = home && members.find((m) => !taken.has(m.slot) && samePlace(m.slot, home))?.slot;
      if (slot) taken.set(slot, game);
      else moved.push(game);
    }
    for (const { slot } of members) if (!taken.has(slot)) taken.set(slot, moved.shift()!);
  }

  const place = (spot: Spot, game: GameView, isPinned = false): Block => ({
    page: spot.page, col: spot.col, row: spot.row, w: spot.w, h: spot.h, id: game.id, game, pinned: isPinned,
    chip: game === last ? "continue" : game === old && spot.w > 1 ? "old" : undefined,
  });
  const blocks: Block[] = [
    ...queue.map(({ slot }) => place(slot, taken.get(slot)!)),
    ...pins.map((p) => place(p, games.find((g) => g.id === p.id)!, true)),
    ...SYSTEM.map((s) => ({ ...s, id: `system:${s.system}` })),
  ];
  const count = Math.max(...blocks.map((b) => b.page)) + 1;
  return Array.from({ length: count }, (_, page) => blocks.filter((b) => b.page === page));
}

/** `pages[n]` diz de que página gravada veio a página `n` da tela. */
function withoutGaps(order: HomeOrder, pinned: Pin[]): { pins: Pin[]; pages: number[] } {
  let pins = validPins(pinned, order);
  const pages = Array.from({ length: MAX_PAGES }, (_, i) => i);
  for (;;) {
    const empty = arrange(order, pins).findIndex((page) => page.length === 0);
    if (empty < 0) return { pins, pages };
    pins = pins.map((p) => (p.page > empty ? { ...p, page: p.page - 1 } : p));
    pages.splice(empty, 1);
  }
}

/** Se uma página do meio fica vazia, os fixados das seguintes andam uma página para a esquerda. */
export const closeGaps = (order: HomeOrder, pinned: Pin[]): Pin[] => withoutGaps(order, pinned).pins;

/**
 * O que gravar. Com um disco desligado, por exemplo, uma página pode sumir só da tela: aí os fixados
 * guardam a página original, para tudo voltar ao lugar com os jogos. Se isso mudasse o que está na
 * tela agora, vale o que o usuário vê.
 */
export function pinsToSave(order: HomeOrder, next: Pin[], saved: Pin[]): Pin[] {
  const shown = closeGaps(order, next);
  const { pages } = withoutGaps(order, saved);
  const original = mergePins(next.map((p) => ({ ...p, page: pages[p.page] ?? p.page })), saved, order);
  const same = JSON.stringify(closeGaps(order, original)) === JSON.stringify(shown);
  return same ? original : mergePins(shown, saved, order);
}

/** Os fixados de agora e, sem conflito com eles, os de jogos ocultos ou desinstalados. */
function mergePins(next: Pin[], saved: Pin[], order: HomeOrder): Pin[] {
  const visible = new Set([...order.priority, ...order.others].map((g) => g.id));
  return [...next, ...saved.filter((p) => !visible.has(p.id) && !next.some((n) => n.id === p.id || overlaps(n, p)))];
}

/** Lugares de uma página onde um bloco deste tamanho cabe sem tocar em outro fixado nem nos atalhos. */
export function freeSpots(pins: Pin[], id: string, page: number, w: number, h: number): Spot[] {
  const fixed: Spot[] = [...SYSTEM, ...pins.filter((p) => p.id !== id)];
  const spots: Spot[] = [];
  for (let row = 1; row + h - 1 <= ROWS; row++) {
    for (let col = 1; col + w - 1 <= COLUMNS; col++) {
      const spot = { page, col, row, w, h };
      if (!fixed.some((f) => overlaps(f, spot))) spots.push(spot);
    }
  }
  return spots;
}

export function nearestSpot<T extends Spot>(spots: T[], to: { col: number; row: number }): T | undefined {
  const distance = (s: Spot) => Math.abs(s.col - to.col) + Math.abs(s.row - to.row);
  return [...spots].sort((a, b) => distance(a) - distance(b))[0];
}

/** Próximo lugar em linha reta: pula por cima de fixados e atalhos, desviando o mínimo. */
export function stepSpot(pins: Pin[], from: Pin, direction: Direction): Spot | undefined {
  const [dx, dy] = { left: [-1, 0], right: [1, 0], up: [0, -1], down: [0, 1] }[direction];
  const ahead = (s: Spot) => (s.col - from.col) * dx + (s.row - from.row) * dy;
  const aside = (s: Spot) => (dx ? Math.abs(s.row - from.row) : Math.abs(s.col - from.col));
  const cost = (s: Spot) => ahead(s) + aside(s) * 3;
  return freeSpots(pins, from.id, from.page, from.w, from.h)
    .filter((s) => ahead(s) > 0 && aside(s) < (dx ? from.h : from.w))
    .sort((a, b) => cost(a) - cost(b))[0];
}

/** Última página aonde este bloco pode ir: uma nova, depois da última que tem algo além dele. */
export function lastPageFor(order: HomeOrder, pins: Pin[], id: string): number {
  const others = (games: GameView[]) => games.filter((g) => g.id !== id);
  return Math.min(MAX_PAGES - 1, arrange({ ...order, priority: others(order.priority), others: others(order.others) }, pins).length);
}

/** Lugar na página seguinte ou anterior; pula as páginas em que o bloco não cabe. */
export function turnSpot(order: HomeOrder, pins: Pin[], from: Pin, delta: 1 | -1, col = from.col): Spot | undefined {
  const last = lastPageFor(order, pins, from.id);
  for (let page = from.page + delta; page >= 0 && page <= last; page += delta) {
    const spot = nearestSpot(freeSpots(pins, from.id, page, from.w, from.h), { col, row: from.row });
    if (spot) return spot;
  }
  return undefined;
}

/** Quadrados livres da página, desenhados apagados. */
export function emptyCells(page: Block[]): [col: number, row: number][] {
  const cells: [number, number][] = [];
  for (let row = 1; row <= ROWS; row++) {
    for (let col = 1; col <= COLUMNS; col++) {
      if (!page.some((b) => covers(b, col, row))) cells.push([col, row]);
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
