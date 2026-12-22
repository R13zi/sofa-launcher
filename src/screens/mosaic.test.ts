import { describe, expect, it } from "vitest";
import { GameView } from "../api";
import { emptyCells, entryBlock, forgottenGame, mosaic } from "./mosaic";

const DAY = 24 * 3600;
const NOW = 1000 * DAY;

const game = (id: string, extra: Partial<GameView> = {}): GameView => ({
  id, title: id, source: "steam", art: null, square: null, hero: null, custom_hero: null, favorite: false, hidden: false,
  last_played: 0, playtime_secs: 0, launch_file: null, borderless: false, update: null, ...extra,
});
const many = (n: number) => Array.from({ length: n }, (_, i) => game(`g${i}`));
const ids = (page: ReturnType<typeof mosaic>[number]) => page.flatMap((b) => (b.game ? [b.game.id] : []));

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
