import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { call, Download, formatPlaytime, GameView, InstallList, on, sourceLabel } from "../api";
import { confirmAction, MenuItem, openMenu, showError } from "../components/Dialog";
import { Hint, Hints } from "../components/Hints";
import { MosaicIcon } from "../components/Icons";
import { blockPlace, cellAt, Tile, TileArt, u } from "../components/Tile";
import { showNotice } from "../components/Toast";
import { TopBar } from "../components/TopBar";
import { openKeyboard } from "../components/VirtualKeyboard";
import { Direction } from "../focus/spatial";
import { afterRender, focusFirst, Handlers, moveFocus, nav, useActions } from "../nav";
import { playSound } from "../sound";
import { openDownloads } from "./Downloads";
import { fraction } from "./downloadsFormat";
import { GameDetail } from "./GameDetail";
import { openImport } from "./ImportScreen";
import { buildTabs, cycleTab, filterGames, INSTALL_TAB, InstallEntry, installEntries } from "./library";
import {
  arrange, Block, BlockSize, closeGaps, COLUMNS, covers, emptyCells, entryBlock, freeSpots, homeOrder, lastPageFor, MAX_PAGES,
  nearestSpot, Pin, pinsToSave, SIZES, sizeOf, Spot, stepSpot, SystemId, turnSpot,
} from "./mosaic";
import { openQuickMenu } from "./QuickMenu";
import { installGame, steamKeyPrompt } from "./storeActions";
import { isInstalling, needsUpdate } from "./updateFormat";

/** A tela do jogo troca de aba por aqui: fecha e avisa o Início. */
const TAB_EVENT = "sofa-tab";
export function leaveToTab(target: string | 1 | -1): void {
  nav.reset();
  window.dispatchEvent(new CustomEvent(TAB_EVENT, { detail: target }));
}

const DOWNLOADS_POLL_MS = 10_000;

export function useLibrary(): GameView[] | null {
  const [games, setGames] = useState<GameView[] | null>(null);
  useEffect(() => {
    const load = () => call<GameView[]>("library_list").then(setGames);
    void load();
    void on("library-changed", load);
    window.addEventListener("sofa-library-changed", load);
    return () => window.removeEventListener("sofa-library-changed", load);
  }, []);
  return games;
}

function useDownloads(): Download[] {
  const [list, setList] = useState<Download[]>([]);
  useEffect(() => {
    const load = () => void call<Download[]>("downloads").then(setList).catch(() => {});
    load();
    const timer = setInterval(load, DOWNLOADS_POLL_MS);
    return () => clearInterval(timer);
  }, []);
  return list;
}

/** Jogos fixados no Início; nulo até chegarem, para os blocos não pularem na abertura. */
function useSavedPins(): [Pin[] | null, (pins: Pin[]) => void] {
  const [pins, setPins] = useState<Pin[] | null>(null);
  useEffect(() => {
    void call<Pin[]>("home_pins_get").then(setPins).catch(() => setPins([]));
  }, []);
  return [pins, (next) => {
    setPins(next);
    void call("home_pins_set", { pins: next }).catch(showError);
  }];
}

/** Um bloco sendo movido ou mudando de tamanho. Nada é gravado até confirmar. */
interface Arranging {
  mode: "move" | "size";
  pin: Pin;
  start: Pin;
  /** Para onde voltar ao cancelar, quando o jogo veio de outra aba ou da busca. */
  origin?: { tab: string; query: string; page: number };
}

const toPin = ({ id, page, col, row, w, h }: Pin): Pin => ({ id, page, col, row, w, h });

/** Desenho do tamanho em uma grade de 3 por 2. */
const SizeIcon = ({ size }: { size: BlockSize }) => (
  <svg viewBox="0 0 45 30" aria-hidden="true">
    {Array.from({ length: 6 }, (_, i) => {
      const [x, y] = [i % 3, Math.floor(i / 3)];
      return <rect key={i} x={x * 15 + 1} y={y * 15 + 1} width="13" height="13" rx="3.5" class={x < size.w && y < size.h ? "in" : ""} />;
    })}
  </svg>
);

const focusedTile = () => (document.activeElement as HTMLElement | null)?.dataset?.tile ?? null;

function GameTile({ game, block, pinned, state, autofocus, onSelect }: {
  game: GameView;
  block?: Block;
  pinned?: boolean;
  state?: string;
  autofocus?: boolean;
  onSelect: () => void;
}) {
  // Nos blocos largos o banner preenche melhor; nos quadrados, a capa.
  const wide = !!block && block.w > block.h;
  return (
    <Tile
      id={game.id}
      label={pinned ? `${game.title}, fixado` : game.title}
      state={state}
      place={block && blockPlace(block.col, block.row, block.w, block.h)}
      autofocus={autofocus}
      onSelect={onSelect}
      onOpen={(tile) => nav.push(<GameDetail gameId={game.id} initial={game} from={tile.getBoundingClientRect()} />)}
    >
      <span class="tile-art">
        <TileArt images={wide ? [game.hero, game.square, game.art] : [game.square, game.art]} title={game.title} eager={!!block} />
        {block?.chip === "old" && <span class="chip old">Faz um tempo…</span>}
        {block?.chip === "continue" && (
          <span class={`chip go ${block.w === 1 ? "mini" : ""}`}><span class="chip-play"><MosaicIcon name="play" /></span>{block.w > 1 && "Continuar"}</span>
        )}
        {(needsUpdate(game.update) || game.favorite || pinned) && (
          <span class="tile-badges">
            {needsUpdate(game.update) && <span title="Atualização pendente"><MosaicIcon name="install" /></span>}
            {game.favorite && <span title="Favorito"><MosaicIcon name="starOn" /></span>}
            {pinned && <span title="Fixado"><MosaicIcon name="pin" /></span>}
          </span>
        )}
      </span>
    </Tile>
  );
}

const SYSTEM: Record<SystemId, { name: string; icon: "install" | "bag" | "import"; note: string }> = {
  downloads: { name: "Downloads", icon: "install", note: "Nada baixando agora" },
  install: { name: "Instalar", icon: "bag", note: "Jogos da sua conta" },
  import: { name: "Importar", icon: "import", note: "Pasta, SSD ou pendrive" },
};

function downloadsNote(list: Download[]): string {
  const active = list.filter((d) => d.status === "active");
  if (active.length === 0) return list.length > 0 ? `${list.length} na fila` : SYSTEM.downloads.note;
  const part = fraction(active[0]);
  return `${active.length} baixando${part !== null ? ` · ${active[0].title} ${Math.floor(part * 100)}%` : ""}`;
}

export function Home() {
  const library = useLibrary();
  const [savedPins, storePins] = useSavedPins();
  const games = savedPins && library;
  const downloads = useDownloads();
  const [tab, setTab] = useState("home");
  const [page, setPage] = useState(0);
  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [arranging, setArranging] = useState<Arranging | null>(null);
  /** Bloco com as opções abertas, que fica aceso por trás do menu. */
  const [picked, setPicked] = useState<string | null>(null);
  /** De onde a tela entra ao trocar de aba ou página. */
  const [side, setSide] = useState(0);
  const remembered = useRef<Record<string, string>>({});
  const entering = useRef<{ top: number; delta: 1 | -1 } | null>(null);
  const view = useRef<HTMLDivElement>(null);

  const list = games ?? [];
  const tabs = buildTabs(list);
  const activeTab = tabs.some((t) => t.id === tab) ? tab : "home";
  const searching = query.trim().length > 0;
  const installing = activeTab === INSTALL_TAB && !searching;
  const isMosaic = activeTab === "home" && !searching;
  const filtered = filterGames(list, activeTab, query);
  const order = homeOrder(list, Date.now() / 1000);
  const pins = closeGaps(order, savedPins ?? []);
  // Se o jogo some da biblioteca com o bloco na mão, a arrumação acaba ali.
  const edit = isMosaic && arranging && list.some((g) => g.id === arranging.pin.id && !g.hidden) ? arranging : null;
  // O bloco na mão vem primeiro: ninguém toma o lugar dele, nem um jogo fixado que volte agora.
  const livePins = edit ? [edit.pin, ...pins.filter((p) => p.id !== edit.pin.id)] : pins;
  const pages = isMosaic ? arrange(order, livePins) : [];
  const pageIndex = Math.min(page, Math.max(0, pages.length - 1));
  const blocks = pages[pageIndex] ?? [];
  const spot = searching ? "search" : isMosaic ? `home${pageIndex}` : activeTab;

  // Aba Instalar: a lista vem das lojas e só é buscada quando a aba é aberta.
  const [installList, setInstallList] = useState<InstallList | null>(null);
  const loadInstallable = () => {
    setInstallList(null);
    call<InstallList>("store_installable")
      .then(setInstallList)
      .catch((e) => setInstallList({ steam: [], steam_error: String(e), steam_needs_key: false, epic: [] }));
  };
  useEffect(() => {
    if (activeTab === INSTALL_TAB) loadInstallable();
  }, [activeTab]);
  const entries = installing && installList ? installEntries(installList) : [];
  const runEntry = (e: InstallEntry) => {
    switch (e.action) {
      case "install": return e.game && installGame(e.game, loadInstallable);
      case "steam-key": return steamKeyPrompt(loadInstallable);
      case "steam-retry": return loadInstallable();
      case "epic-library": return void call("epic_open_library").catch(showError);
    }
  };

  const ids = isMosaic
    ? blocks.map((b) => b.id)
    : installing ? entries.map((e) => e.id) : filtered.map((g) => g.id);
  const back = edit?.pin.id ?? remembered.current[spot];
  const autofocusId = back && ids.includes(back) ? back : blocks.find((b) => b.chip === "continue")?.id ?? ids[0];
  const currentId = selectedId && ids.includes(selectedId) ? selectedId : autofocusId;

  const select = (id: string) => {
    remembered.current[spot] = id;
    setSelectedId(id);
  };
  // Lê o foco diretamente: o evento de foco não dispara com a janela em segundo plano,
  // e o controle funciona mesmo assim (logo depois do boot, por exemplo).
  const syncSelection = () => {
    const id = focusedTile();
    if (id) select(id);
  };

  const goTab = (id: string, delta: number) => {
    if (id === activeTab && !searching) return;
    playSound("tab");
    setArranging(null);
    setQuery("");
    setSide(delta);
    setTab(id);
  };
  const stepTab = (delta: number) => goTab(cycleTab(tabs, activeTab, delta), delta);
  const clickTab = (id: string) => goTab(id, tabs.findIndex((t) => t.id === id) >= tabs.findIndex((t) => t.id === activeTab) ? 1 : -1);

  const goPage = (delta: 1 | -1): boolean => {
    if (!isMosaic || !pages[pageIndex + delta]) return false;
    playSound("page");
    entering.current = { top: (document.activeElement as HTMLElement | null)?.offsetTop ?? 0, delta };
    setSide(delta);
    setPage(pageIndex + delta);
    return true;
  };

  // Antes de a tela aparecer, para o foco não piscar em outro bloco.
  useLayoutEffect(() => {
    const entry = entering.current;
    entering.current = null;
    if (!entry || !view.current) return;
    const tiles = Array.from(view.current.querySelectorAll<HTMLElement>(".tile"));
    const id = entryBlock(tiles.map((t) => ({ id: t.dataset.tile!, left: t.offsetLeft, top: t.offsetTop })), entry.top, entry.delta);
    tiles.find((t) => t.dataset.tile === id)?.focus({ preventScroll: true });
    syncSelection();
  }, [pageIndex]);

  // Só ao trocar de aba ou quando a lista chega. Com um menu ou teclado por cima, o foco é dele.
  useEffect(() => {
    if (nav.depth() > 1) return;
    afterRender(() => {
      if (nav.depth() > 1) return;
      focusFirst();
      syncSelection();
    });
  }, [activeTab, games === null, installing && installList === null]);

  useEffect(() => {
    if (arranging && !edit) setArranging(null);
  }, [arranging, edit]);

  const handleTab = useRef<(target: string | 1 | -1) => void>(() => {});
  handleTab.current = (target) => (typeof target === "string" ? clickTab(target) : stepTab(target));
  useEffect(() => {
    const listener = (e: Event) => handleTab.current((e as CustomEvent<string | 1 | -1>).detail);
    window.addEventListener(TAB_EVENT, listener);
    return () => window.removeEventListener(TAB_EVENT, listener);
  }, []);

  const move = (direction: "up" | "down" | "left" | "right") => () => {
    const moved = moveFocus(direction, isMosaic);
    if (moved) syncSelection();
    else if (direction === "left" || direction === "right") goPage(direction === "right" ? 1 : -1);
  };

  /** Mostra um bloco do Início e deixa o foco nele, mesmo se ele mudar de página. */
  const showBlock = (block: Block, delta = 0) => {
    remembered.current[`home${block.page}`] = block.id;
    setSelectedId(block.id);
    setSide(delta);
    setPage(block.page);
  };

  /** Grava os fixados. O foco fica no jogo ou, se ele saiu do Início, no bloco mais perto. */
  const savePins = (next: Pin[], id: string, spot: Spot, saved = savedPins ?? []) => {
    storePins(pinsToSave(order, next, saved));
    const after = arrange(order, closeGaps(order, next));
    const near = after[Math.min(spot.page, after.length - 1)];
    const target = after.flat().find((b) => b.id === id)
      ?? near.find((b) => b.page === spot.page && covers(b, spot.col, spot.row))
      ?? nearestSpot(near, spot)!;
    if (isMosaic) showBlock(target);
  };

  const startArranging = (mode: Arranging["mode"], pin: Pin, origin?: Arranging["origin"]) => {
    playSound("open");
    setArranging({ mode, pin, start: pin, origin });
    setSide(0);
    setPage(pin.page);
    setSelectedId(pin.id);
  };

  /** Traz um jogo de outra aba: começa no lugar automático dele ou no primeiro livre. */
  const bringHome = (id: string) => {
    const automatic = arrange(order, pins).flat().find((b) => b.id === id);
    const place = automatic ?? Array.from({ length: MAX_PAGES }, (_, p) => freeSpots(pins, id, p, 1, 1)[0]).find(Boolean);
    if (!place) {
      playSound("edge");
      showNotice("Não há lugar livre: solte ou diminua um fixado");
      return;
    }
    setTab("home");
    setQuery("");
    startArranging("move", toPin({ ...place, id }), { tab: activeTab, query, page });
  };

  const release = (target: GameView) => {
    const next = pins.filter((p) => p.id !== target.id);
    const stays = arrange(order, closeGaps(order, next)).flat().some((b) => b.id === target.id);
    playSound("back");
    savePins(next, target.id, pins.find((p) => p.id === target.id)!);
    showNotice(stays ? `${target.title} voltou ao automático` : `${target.title} saiu do Início e continua em Todos`);
  };

  const releaseAll = (target: GameView) => {
    const one = pins.length === 1;
    confirmAction(
      one ? "Soltar o jogo fixado?" : `Soltar os ${pins.length} jogos fixados?`,
      one ? "Soltar" : "Soltar todos",
      () => {
        playSound("back");
        // Todos mesmo, inclusive os de jogos ocultos ou desinstalados.
        savePins([], target.id, arrange(order, pins).flat().find((b) => b.id === target.id) ?? pins[0], []);
        showNotice("O Início voltou ao automático");
      },
      "O Início volta a ser arrumado só pelo Sofa. Os jogos continuam na biblioteca.",
    );
  };

  /** Opções do X para um jogo, no Início ou em outra aba. */
  const openOptions = (target: GameView) => {
    const pinned = pins.find((p) => p.id === target.id);
    const inHome = arrange(order, pins).flat().find((b) => b.id === target.id);
    const block = isMosaic ? inHome : undefined;
    const stays = !!pinned && arrange(order, pins.filter((p) => p !== pinned)).flat().some((b) => b.id === target.id);
    const items: MenuItem[] = [];
    if (block) {
      if (!pinned) {
        items.push({
          label: "Fixar aqui",
          onClick: () => {
            playSound("toggle");
            savePins([...pins, toPin(block)], target.id, block);
            showNotice(`${target.title} fica fixado aqui`);
          },
        });
      }
      items.push(
        { label: "Mover", onClick: () => startArranging("move", toPin(block)) },
        { label: "Tamanho", detail: () => sizeOf(block)?.name ?? "", onClick: () => startArranging("size", toPin(block)) },
      );
    } else if (pinned && inHome) {
      items.push({
        label: "Mostrar no Início",
        onClick: () => {
          playSound("tab");
          setTab("home");
          setQuery("");
          showBlock(inHome, -1);
        },
      });
    } else {
      items.push({ label: "Fixar no Início", onClick: () => bringHome(target.id) });
    }
    if (pinned) items.push({ label: "Soltar", detail: () => (stays ? "Volta ao automático" : "Sai do Início"), onClick: () => release(target) });
    if (pins.length > 0) {
      items.push({
        label: "Soltar todos", apart: true, detail: () => (pins.length === 1 ? "1 fixado" : `${pins.length} fixados`), onClick: () => releaseAll(target),
      });
    }
    const tile = document.activeElement?.getBoundingClientRect();
    const onRight = !!tile && tile.left + tile.width / 2 > innerWidth / 2;
    setPicked(target.id);
    openMenu(
      target.title,
      items,
      pinned ? "Fixado: fica neste lugar mesmo sem jogar."
        : inHome ? "Automático: muda de lugar conforme você joga."
          : "Ainda não aparece no Início.",
      undefined,
      { beside: onRight ? "left" : "right" },
    );
  };

  // ---- Mover e mudar o tamanho, com a prévia na hora ----

  const lift = (spot: Spot, delta = 0) => {
    if (!edit) return;
    setArranging({ ...edit, pin: { ...spot, id: edit.pin.id } });
    setSide(delta);
    setPage(spot.page);
  };
  const refuse = (text?: string) => {
    playSound("edge");
    if (text) showNotice(text);
  };

  const turnBlock = (delta: 1 | -1, col?: number) => {
    if (!edit) return;
    const next = edit.pin.page + delta;
    if (next < 0 || next > lastPageFor(order, pins, edit.pin.id)) return refuse();
    const spot = turnSpot(order, pins, edit.pin, delta, col);
    if (!spot) return refuse(`Não cabe na página ${next + 1}: solte ou diminua um fixado`);
    playSound("page");
    lift(spot, delta);
    if (spot.page !== next) showNotice(`Não cabe na página ${next + 1}: foi para a ${spot.page + 1}`);
  };
  const moveBlock = (direction: Direction) => () => {
    if (!edit) return;
    const spot = stepSpot(pins, edit.pin, direction);
    if (spot) {
      playSound("move");
      lift(spot);
    } else if (direction === "left") turnBlock(-1, COLUMNS);
    else if (direction === "right") turnBlock(1, 1);
    else refuse();
  };
  /** Mouse: leva o bloco para o quadrado clicado, com o menor movimento. */
  const dropAt = (col: number, row: number) => {
    if (edit?.mode !== "move" || covers(edit.pin, col, row)) return;
    const { id, page: at, w, h } = edit.pin;
    const spot = nearestSpot(freeSpots(pins, id, at, w, h).filter((s) => covers(s, col, row)), edit.pin);
    if (!spot) return refuse();
    playSound("move");
    lift(spot);
  };

  const spotFor = (size: BlockSize) =>
    edit ? nearestSpot(freeSpots(pins, edit.pin.id, edit.start.page, size.w, size.h), edit.start) : undefined;
  const pickSize = (size: BlockSize) => {
    const spot = spotFor(size);
    if (!spot) return refuse("Não cabe nesta página: solte ou mova outro fixado");
    playSound("move");
    lift(spot);
  };
  const stepSize = (delta: 1 | -1) => () => {
    if (!edit) return;
    const index = SIZES.indexOf(sizeOf(edit.pin)!);
    const ahead = delta > 0 ? SIZES.slice(index + 1) : SIZES.slice(0, index).reverse();
    const size = ahead.find(spotFor) ?? ahead[0];
    if (size) pickSize(size);
    else refuse();
  };

  const confirmArranging = () => {
    if (!edit) return;
    const known = pins.some((p) => p.id === edit.pin.id);
    playSound("toggle");
    setArranging(null);
    savePins(livePins, edit.pin.id, edit.pin);
    showNotice(known ? "Pronto" : `${list.find((g) => g.id === edit.pin.id)?.title} fica fixado aqui`);
  };
  const cancelArranging = () => {
    if (!edit) return;
    const { origin, start } = edit;
    playSound("back");
    setArranging(null);
    setSelectedId(start.id);
    if (origin) {
      setSide(1);
      setPage(origin.page);
      setTab(origin.tab);
      setQuery(origin.query);
      remembered.current[origin.query.trim() ? "search" : origin.tab] = start.id;
    } else {
      setSide(Math.sign(start.page - edit.pin.page));
      setPage(start.page);
      remembered.current[`home${start.page}`] = start.id;
    }
  };

  const blocked = () => playSound("edge");
  const arrangeActions: Handlers = {
    confirm: confirmArranging,
    back: cancelArranging,
    ...(edit?.mode === "size"
      ? { left: stepSize(-1), right: stepSize(1), up: blocked, down: blocked, lb: blocked, rb: blocked }
      : { left: moveBlock("left"), right: moveBlock("right"), up: moveBlock("up"), down: moveBlock("down"), lb: () => turnBlock(-1), rb: () => turnBlock(1) }),
    x: blocked,
    y: blocked,
    menu: blocked,
  };

  const optionsGame = !installing ? list.find((g) => g.id === currentId && !g.hidden) : undefined;
  const openFocusedOptions = () => {
    // O foco é lido na hora: com a janela em segundo plano, o evento de foco não chega.
    const id = focusedTile() ?? currentId;
    const target = installing ? undefined : list.find((g) => g.id === id && !g.hidden);
    if (target) {
      select(target.id);
      openOptions(target);
    } else if (id?.startsWith("system:")) refuse("Este atalho fica sempre neste canto");
    else if (installing) refuse("Instale o jogo para fixá-lo no Início");
    else refuse("Jogo oculto não aparece no Início");
  };

  useActions(edit ? arrangeActions : {
    x: openFocusedOptions,
    lb: () => stepTab(-1),
    rb: () => stepTab(1),
    y: () => openKeyboard({ title: "Buscar jogo", initial: query, onChange: setQuery, onDone: setQuery }),
    menu: () => void openQuickMenu(),
    back: searching ? () => {
      playSound("back");
      setQuery("");
    } : activeTab !== "home" ? () => goTab("home", -1) : undefined,
    up: move("up"),
    down: move("down"),
    left: move("left"),
    right: move("right"),
  });

  const openSystem: Record<SystemId, () => void> = {
    downloads: openDownloads,
    install: () => goTab(INSTALL_TAB, 1),
    import: openImport,
  };

  const game = list.find((g) => g.id === currentId);
  const entry = entries.find((e) => e.id === currentId);
  const system = currentId?.startsWith("system:") ? (currentId.slice(7) as SystemId) : null;
  const caption = system
    ? { title: SYSTEM[system].name, note: system === "downloads" ? downloadsNote(downloads) : SYSTEM[system].note }
    : installing
      ? entry && { title: entry.title, note: entry.note }
      : game && {
          title: game.title,
          note: `${sourceLabel(game.source)}${isInstalling(game.update) ? " · Instalando" : game.playtime_secs >= 60 ? ` · ${formatPlaytime(game.playtime_secs)}` : ""}`,
        };

  const activeDownload = downloads.find((d) => d.status === "active");
  const downloadPart = activeDownload ? fraction(activeDownload) : null;
  const lastWheel = useRef(0);

  const hints: Hint[] = edit
    ? [
        ...(edit.mode === "move"
          ? [[null, "Mover", <MosaicIcon name="arrows" />], ["lb", ""], ["rb", "Página"], ["confirm", "Fixar aqui"]] as Hint[]
          : [[null, "Escolher", <MosaicIcon name="sideways" />], ["confirm", "Confirmar"]] as Hint[]),
        ["back", "Cancelar"],
      ]
    : [
        ["confirm", installing ? "Escolher" : "Abrir"],
        ...(optionsGame ? [["x", isMosaic ? "Arrumar" : pins.some((p) => p.id === optionsGame.id) ? "Opções" : "Fixar no Início"]] as Hint[] : []),
        ...(searching ? [["back", "Limpar"]] as Hint[] : []),
        ["y", "Buscar"],
        ["menu", "Menu"],
      ];
  const stateOf = (b: Block) => (edit
    ? b.id === edit.pin.id ? "lifted" : b.pinned || b.system ? "still" : ""
    : b.id === picked ? "picked" : "");

  return (
    <div class={`stage ${edit ? "arranging" : ""}`}>
      <TopBar
        bar={{ tabs, active: searching ? null : activeTab }}
        search={searching ? `“${query}” · ${filtered.length} ${filtered.length === 1 ? "resultado" : "resultados"}` : undefined}
        onTab={clickTab}
      />

      <div class="panel">
        <div class={`view ${side > 0 ? "from-right" : side < 0 ? "from-left" : ""}`} key={spot} ref={view}>
          {isMosaic ? (
            <div
              class="mosaic"
              onClick={edit ? (e) => {
                const cell = cellAt(e.currentTarget, e.clientX, e.clientY);
                dropAt(cell.col, cell.row);
              } : undefined}
              onWheel={(e) => {
                if (Date.now() - lastWheel.current < 350) return;
                lastWheel.current = Date.now();
                const delta = e.deltaY > 0 ? 1 : -1;
                if (!edit) goPage(delta);
                else if (edit.mode === "move") turnBlock(delta);
                else stepSize(delta)();
              }}
            >
              {games !== null && emptyCells(blocks).map(([col, row]) => {
                const p = blockPlace(col, row);
                return <i key={`${col}-${row}`} class="tile-empty" style={{ left: u(p.left), top: u(p.top), width: u(p.width), height: u(p.height) }} />;
              })}
              {/* Em ordem fixa no documento: trocar de lugar não recria o bloco, que mantém o foco e desliza. */}
              {games !== null && [...blocks].sort((a, b) => (a.id < b.id ? -1 : 1)).map((b) => b.game ? (
                <GameTile
                  key={b.id}
                  game={b.game}
                  block={b}
                  pinned={b.pinned && b.id !== edit?.pin.id}
                  state={stateOf(b)}
                  autofocus={b.id === autofocusId}
                  onSelect={() => select(b.id)}
                />
              ) : (
                <Tile
                  key={b.id}
                  id={b.id}
                  state={stateOf(b)}
                  label={SYSTEM[b.system!].name}
                  place={blockPlace(b.col, b.row)}
                  system
                  autofocus={b.id === autofocusId}
                  onSelect={() => select(b.id)}
                  onOpen={openSystem[b.system!]}
                >
                  <span class={`system-icon ${b.system}`}><MosaicIcon name={SYSTEM[b.system!].icon} /></span>
                  {SYSTEM[b.system!].name}
                  {b.system === "downloads" && activeDownload && (
                    <span class="mini-bar"><i style={{ width: `${(downloadPart ?? 0.05) * 100}%` }} /></span>
                  )}
                </Tile>
              ))}
            </div>
          ) : (
            <div class="grid-scroll">
              <div class="grid">
                {!installing && filtered.map((g) => (
                  <GameTile
                    key={g.id}
                    game={g}
                    pinned={pins.some((p) => p.id === g.id)}
                    state={g.id === picked ? "picked" : ""}
                    autofocus={g.id === autofocusId}
                    onSelect={() => select(g.id)}
                  />
                ))}
                {entries.map((e) => (
                  <Tile
                    key={e.id}
                    id={e.id}
                    label={e.title}
                    system={e.action !== "install"}
                    autofocus={e.id === autofocusId}
                    onSelect={() => select(e.id)}
                    onOpen={() => runEntry(e)}
                  >
                    {e.action === "install" ? (
                      <span class="tile-art">
                        <TileArt images={[e.art]} title={e.title} />
                        <span class="tile-badges"><span title="Não instalado"><MosaicIcon name="install" /></span></span>
                      </span>
                    ) : (
                      <>
                        <span class="system-icon install">
                          <MosaicIcon name={e.action === "steam-key" ? "key" : e.action === "steam-retry" ? "retry" : "epic"} />
                        </span>
                        {e.title}
                      </>
                    )}
                  </Tile>
                ))}
              </div>
            </div>
          )}
        </div>
        {installing && installList === null && <p class="panel-note">Buscando os jogos da sua conta…</p>}
        {games === null && <p class="panel-note">Carregando biblioteca…</p>}
        {!installing && !isMosaic && games !== null && filtered.length === 0 && (
          <p class="panel-note">{searching ? "Nenhum jogo encontrado nesta busca." : "Nenhum jogo nesta aba."}</p>
        )}
        {isMosaic && games !== null && list.every((g) => g.hidden) && (
          <p class="panel-note">Nenhum jogo ainda. Use Instalar, Importar ou abra o menu para adicionar.</p>
        )}
      </div>

      {pages.length > 1 && (
        <div class="page-dots" aria-hidden="true">{pages.map((_, i) => <i key={i} class={i === pageIndex ? "on" : ""} />)}</div>
      )}
      <div class="foot">
        {edit?.mode === "size" ? (
          <div class="pill caption sizes">
            <b>Tamanho</b>
            {SIZES.map((size) => (
              <span
                key={size.name}
                class={`size ${sizeOf(edit.pin) === size ? "on" : ""} ${spotFor(size) ? "" : "unfit"}`}
                onClick={() => pickSize(size)}
              >
                <SizeIcon size={size} />{size.name}
              </span>
            ))}
          </div>
        ) : edit ? (
          <div class="pill caption">
            <b>Movendo {list.find((g) => g.id === edit.pin.id)?.title}</b>
            <span class="page-number">Página {pageIndex + 1} de {Math.max(pages.length, lastPageFor(order, pins, edit.pin.id) + 1)}</span>
          </div>
        ) : caption && <div class="pill caption"><b>{caption.title}</b><span>{caption.note}</span></div>}
        <Hints pill items={hints} />
      </div>
    </div>
  );
}
