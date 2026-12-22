import { describe, expect, it } from "vitest";
import { GameView } from "../api";
import {
  arrange, Block, closeGaps, emptyCells, entryBlock, forgottenGame, freeSpots, homeOrder, HomeOrder, lastPageFor, nearestSpot, Pin, pinsToSave, SIZES,
  sizeOf, Spot, stepSpot, turnSpot, validPins,
} from "./mosaic";

const DAY = 24 * 3600;
const NOW = 1000 * DAY;

const game = (id: string, extra: Partial<GameView> = {}): GameView => ({
  id, title: id, source: "steam", art: null, square: null, hero: null, custom_hero: null, favorite: false, hidden: false,
  last_played: 0, playtime_secs: 0, launch_file: null, borderless: false, update: null, ...extra,
});
const many = (n: number) => Array.from({ length: n }, (_, i) => game(`g${i}`));
const mosaic = (games: GameView[], now: number, pins: Pin[] = []) => arrange(homeOrder(games, now), pins);
const ids = (page: Block[]) => page.flatMap((b) => (b.game ? [b.game.id] : []));

describe("mosaico do Início", () => {
  it("o último jogo ocupa o bloco maior", () => {
    const pages = mosaic([...many(3), game("antes", { last_played: NOW - 2 * DAY }), game("agora", { last_played: NOW - DAY })], NOW);
    expect(pages[0][0]).toMatchObject({ w: 3, h: 2, chip: "continue", game: { id: "agora" } });
    expect(ids(pages[0]).slice(0, 2)).toEqual(["agora", "antes"]);
  });

  it("um jogo parado há um mês ganha destaque, mas nunca o próprio último jogo", () => {
    const old = game("velho", { last_played: NOW - 40 * DAY, playtime_secs: 7200 });
    const pages = mosaic([old, game("a", { last_played: NOW }), game("b", { last_played: NOW - DAY })], NOW);
    expect(pages[0][1]).toMatchObject({ chip: "old", game: { id: "velho" } });
    expect(forgottenGame([old], NOW)).toBeNull();
  });

  it("nenhum bloco se sobrepõe, sai da grade ou repete jogo", () => {
    for (const total of [0, 1, 5, 11, 12, 25, 60]) {
      const pages = mosaic(many(total).map((g) => ({ ...g, favorite: true })), NOW);
      for (const page of pages) {
        const used = new Set<string>();
        for (const b of page) {
          for (let c = b.col; c < b.col + b.w; c++) {
            for (let r = b.row; r < b.row + b.h; r++) {
              expect(c >= 1 && c <= 8 && r >= 1 && r <= 3).toBe(true);
              expect(used.has(`${c},${r}`)).toBe(false);
              used.add(`${c},${r}`);
            }
          }
        }
        expect(used.size + emptyCells(page).length).toBe(24);
      }
      const all = pages.flatMap(ids);
      expect(new Set(all).size).toBe(all.length);
      if (total <= 53) expect(all.length).toBe(total);
    }
  });

  it("sem favoritos, os outros jogos completam só duas páginas", () => {
    expect(mosaic(many(80), NOW).length).toBe(2);
    expect(mosaic(many(11), NOW).length).toBe(1);
  });

  it("ocultos não aparecem e os atalhos do Sofa ficam sempre na primeira página", () => {
    const pages = mosaic([game("x", { hidden: true, favorite: true, last_played: NOW })], NOW);
    expect(ids(pages[0])).toEqual([]);
    expect(pages[0].map((b) => b.system)).toEqual(["downloads", "install", "import"]);
  });

  it("virar a página entra pela borda, na mesma altura", () => {
    const boxes = [{ id: "a", left: 0, top: 0 }, { id: "b", left: 0, top: 400 }, { id: "c", left: 900, top: 0 }];
    expect(entryBlock(boxes, 390, 1)).toBe("b");
    expect(entryBlock(boxes, 0, -1)).toBe("c");
    expect(entryBlock([], 0, 1)).toBeNull();
  });
});

const pin = (id: string, page: number, col: number, row: number, w = 1, h = 1): Pin => ({ id, page, col, row, w, h });
/** `priority` jogos recentes ou favoritos (o de índice 0 é o último) e o resto nunca aberto. */
const library = (total: number, priority: number) =>
  many(total).map((g, i) => (i < priority ? { ...g, favorite: true, last_played: i < 8 ? NOW - i * 60 : 0 } : g));
const at = (blocks: Block[], id: string) => blocks.find((b) => b.id === id);
const area = (b: Spot) => b.w * b.h;
const overlap = (a: Spot, b: Spot) =>
  a.page === b.page && a.col < b.col + b.w && b.col < a.col + a.w && a.row < b.row + b.h && b.row < a.row + a.h;

describe("blocos fixados", () => {
  it("o fixado fica no lugar mesmo quando outro jogo passa a ser o último", () => {
    const pins = [pin("g3", 0, 1, 1, 2, 1)];
    const before = mosaic(library(20, 8), NOW, pins).flat();
    const after = mosaic(library(20, 8).map((g) => (g.id === "g5" ? { ...g, last_played: NOW + 60 } : g)), NOW, pins).flat();
    expect(at(before, "g3")).toMatchObject({ page: 0, col: 1, row: 1, w: 2, h: 1, pinned: true });
    expect(at(after, "g3")).toMatchObject({ page: 0, col: 1, row: 1, w: 2, h: 1, pinned: true });
    expect(at(after, "g5")).toMatchObject({ w: 3, h: 2, chip: "continue" });
  });

  it("jogo oculto ou desinstalado devolve o lugar, e o recupera quando volta", () => {
    const pins = [pin("g3", 0, 1, 1, 2, 1), pin("sumiu", 0, 3, 1)];
    const hidden = library(20, 8).map((g) => (g.id === "g3" ? { ...g, hidden: true } : g));
    expect(validPins(pins, homeOrder(hidden, NOW))).toEqual([]);
    expect(mosaic(hidden, NOW, pins)).toEqual(mosaic(hidden, NOW));
    const saved = pinsToSave(homeOrder(hidden, NOW), [pin("g1", 0, 3, 1)], pins);
    expect(saved.map((p) => p.id)).toEqual(["g1", "g3"]);
    expect(validPins(saved, homeOrder(library(20, 8), NOW)).map((p) => p.id)).toEqual(["g1", "g3"]);
  });

  it("ignora fixados fora da página, em cima dos atalhos, sobrepostos ou de tamanho desconhecido", () => {
    const order = homeOrder(library(20, 8), NOW);
    const bad = [pin("g1", 0, 8, 1, 2, 1), pin("g2", 0, 6, 3), pin("g3", 4, 1, 1), pin("g4", 1, 1, 1, 1, 3), pin("g5", 1, 1, 1, 2, 2), pin("g6", 1, 2, 2)];
    expect(validPins(bad, order).map((p) => p.id)).toEqual(["g5"]);
  });

  it("para baixo, o bloco maior não escorrega para o lado", () => {
    const from = pin("g0", 0, 6, 1, 3, 2);
    expect(stepSpot([], from, "down")).toBeUndefined();
    expect(stepSpot([], pin("g0", 0, 5, 1, 2, 2), "down")).toMatchObject({ col: 4, row: 2 });
    expect(stepSpot([], pin("g0", 0, 8, 2), "down")).toBeUndefined();
    expect(stepSpot([pin("x", 0, 4, 1)], pin("g0", 0, 3, 1), "right")).toMatchObject({ col: 5, row: 1 });
  });

  it("pula a página em que o bloco não cabe", () => {
    const order = homeOrder(library(40, 8), NOW);
    const pins = [pin("g1", 1, 3, 2), pin("g2", 1, 6, 2)];
    expect(turnSpot(order, pins, pin("g0", 0, 6, 1, 3, 2), 1)).toMatchObject({ page: 2, col: 6, row: 1 });
    expect(turnSpot(order, pins, pin("g0", 0, 1, 1), -1)).toBeUndefined();
  });

  it("resiste a milhares de combinações", () => {
    let seed = 20261221;
    const random = (n: number) => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return Math.floor((seed / 0x80000000) * n);
    };
    const check = (ok: boolean, what: string, detail: unknown) => {
      if (!ok) throw new Error(`${what}: ${JSON.stringify(detail)}`);
    };
    for (let run = 0; run < 600; run++) {
      const total = 1 + random(60);
      const games = library(total, random(total + 1));
      const order: HomeOrder = homeOrder(games, NOW);
      const rank = [...order.priority, ...order.others].map((g) => g.id);
      const important = new Set(order.priority.map((g) => g.id));
      let pins: Pin[] = [];
      for (let i = random(9); i > 0; i--) {
        const id = games[random(total)].id;
        const size = SIZES[random(4)];
        const spots = freeSpots(pins, id, random(Math.min(4, arrange(order, pins).length + 1)), size.w, size.h);
        if (spots.length) pins = closeGaps(order, [...pins.filter((p) => p.id !== id), { id, ...spots[random(spots.length)] }]);
      }
      const pages = arrange(order, pins);
      const all = pages.flat();
      const loose = all.filter((b) => b.game && !b.pinned);
      const detail = { total, important: important.size, pins };

      check(validPins(pins, order).length === pins.length, "fixado perdido", detail);
      check(pins.every((p) => { const b = at(all, p.id); return !!b?.pinned && area(b) === area(p) && b.page === p.page && b.col === p.col && b.row === p.row; }), "fixado fora do lugar", detail);
      check(new Set(all.map((b) => b.id)).size === all.length, "jogo repetido", detail);
      check(all.every((a, i) => !!sizeOf(a) && a.col + a.w <= 9 && a.row + a.h <= 4 && all.slice(i + 1).every((b) => !overlap(a, b))), "sobreposição", detail);
      check(pages.every((page) => page.length > 0), "página vazia", detail);
      check(pages.every((page, i) => emptyCells(page).length === 0 || loose.every((b) => b.page <= i)), "buraco antes do fim", detail);
      check(loose.every((a) => loose.every((b) => important.has(a.id) || !important.has(b.id) || b.page <= a.page)), "recente atrás de jogo comum", detail);
      check(loose.every((a) => a.page < 2 || important.has(a.id)), "jogo comum na terceira página", detail);
      const first = loose.filter((b) => b.page === 0).sort((a, b) => rank.indexOf(a.id) - rank.indexOf(b.id));
      check(first.every((b, i) => i === 0 || area(b) <= area(first[i - 1])), "bloco maior para o menos importante", detail);

      // Todo lugar livre tem de ser alcançável com o direcional e LB/RB.
      if (run % 10 === 0 && pins.length > 0) {
        const me = pins[random(pins.length)];
        const key = (s: Spot) => `${s.page}:${s.col}:${s.row}`;
        const seen = new Set([key(me)]);
        const open: Pin[] = [me];
        while (open.length) {
          const from = open.pop()!;
          const steps = (["left", "right", "up", "down"] as const).map((d) => stepSpot(pins, from, d));
          for (const spot of [...steps, turnSpot(order, pins, from, 1), turnSpot(order, pins, from, -1), turnSpot(order, pins, from, 1, 1), turnSpot(order, pins, from, -1, 8)]) {
            if (!spot || seen.has(key(spot))) continue;
            seen.add(key(spot));
            open.push({ ...spot, id: me.id });
          }
        }
        const others = pins.filter((p) => p.id !== me.id);
        for (let page = 0; page <= lastPageFor(order, pins, me.id); page++) {
          for (const spot of freeSpots(pins, me.id, page, me.w, me.h)) {
            check(seen.has(key(spot)), "lugar inalcançável", { ...detail, me, spot });
            const kept = at(arrange(order, closeGaps(order, [...others, { ...spot, id: me.id }])).flat(), me.id);
            // Se ele era o único na página que deixou, ela some, e as seguintes andam uma para trás.
            const left = me.page < spot.page ? key({ ...spot, page: spot.page - 1 }) : null;
            check(!!kept && (key(kept) === key(spot) || key(kept) === left), "confirmou num lugar e ficou em outro", { ...detail, me, spot });
          }
        }
      }
    }
  });

  it("disco desligado e religado: fixar outro jogo no meio não tira ninguém do lugar", () => {
    const all = library(20, 0);
    const few = homeOrder(all.filter((_, i) => i < 2 || i > 13), NOW);
    const saved = [pin("g5", 1, 1, 1, 2, 2), pin("g1", 2, 1, 1, 2, 2)];
    expect(closeGaps(few, saved)).toEqual([pin("g1", 1, 1, 1, 2, 2)]);
    const next = pinsToSave(few, [...closeGaps(few, saved), pin("g0", 0, 1, 1)], saved);
    expect(closeGaps(few, next)).toEqual([pin("g1", 1, 1, 1, 2, 2), pin("g0", 0, 1, 1)]);
    expect([...next].sort((a, b) => (a.id < b.id ? -1 : 1))).toEqual([pin("g0", 0, 1, 1), pin("g1", 2, 1, 1, 2, 2), pin("g5", 1, 1, 1, 2, 2)]);
  });

  it("não oferece uma página que o bloco não conseguiria manter", () => {
    const order = homeOrder(library(12, 0), NOW);
    expect(lastPageFor(order, [], "g3")).toBe(1);
    expect(lastPageFor(homeOrder(library(13, 0), NOW), [], "g3")).toBe(2);
  });

  it("sem fixados, os lugares são os de sempre", () => {
    const place = (b: Block) => `${b.page}:${b.col},${b.row} ${b.w}x${b.h}`;
    const order = mosaic(library(27, 0), NOW).flat().filter((b) => b.game).map(place);
    expect(order.slice(0, 14)).toEqual([
      "0:6,1 3x2", "0:3,2 2x2", "0:1,1 2x1", "0:1,3 2x1", "0:5,1 1x1", "0:5,2 1x1", "0:5,3 1x1", "0:4,1 1x1", "0:3,1 1x1", "0:2,2 1x1", "0:1,2 1x1",
      "1:1,1 2x2", "1:3,1 1x1", "1:4,1 1x1",
    ]);
    expect(order.length).toBe(25);
  });

  it("fechar uma página vazia traz os fixados das seguintes", () => {
    const order = homeOrder(library(5, 5), NOW);
    expect(closeGaps(order, [pin("g1", 3, 2, 2)])).toEqual([pin("g1", 1, 2, 2)]);
    expect(nearestSpot([pin("a", 0, 1, 1), pin("b", 0, 5, 3)], { col: 4, row: 3 })?.id).toBe("b");
  });
});
