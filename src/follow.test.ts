import { beforeEach, describe, expect, it, vi } from "vitest";

const log: string[] = [];
let emit: (value: unknown) => void = () => {};
let answer: () => unknown = () => null;
vi.mock("./mock", () => ({
  mockOn: (event: string, handler: (value: unknown) => void) => {
    log.push(`ouvir ${event}`);
    emit = handler;
  },
  mockInvoke: (command: string) => {
    log.push(`perguntar ${command}`);
    return answer();
  },
}));
const { follow } = await import("./api");

describe("acompanhar um valor do Rust", () => {
  beforeEach(() => {
    log.length = 0;
    answer = () => null;
  });

  it("ouve antes de perguntar, para não perder uma mudança no meio", async () => {
    const seen: unknown[] = [];
    await follow("controller_battery", "battery", (v) => seen.push(v));
    expect(log).toEqual(["ouvir battery", "perguntar controller_battery"]);
    emit(94);
    expect(seen).toEqual([null, 94]);
  });

  it("uma resposta atrasada não apaga o valor que já chegou", async () => {
    const seen: unknown[] = [];
    answer = () => {
      emit(94);
      return null;
    };
    await follow("controller_battery", "battery", (v) => seen.push(v));
    expect(seen).toEqual([94]);
  });
});
