import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { call, Download, formatPlaytime, GameView, InstallList, on, sourceLabel } from "../api";
import { showError } from "../components/Dialog";
import { Hints } from "../components/Hints";
import { MosaicIcon } from "../components/Icons";
import { blockPlace, Tile, TileArt, u } from "../components/Tile";
import { TopBar } from "../components/TopBar";
import { openKeyboard } from "../components/VirtualKeyboard";
import { afterRender, focusFirst, moveFocus, nav, useActions } from "../nav";
import { playSound } from "../sound";
import { openDownloads } from "./Downloads";
import { fraction } from "./downloadsFormat";
import { GameDetail } from "./GameDetail";
import { openImport } from "./ImportScreen";
import { buildTabs, cycleTab, filterGames, INSTALL_TAB, InstallEntry, installEntries } from "./library";
import { Block, emptyCells, entryBlock, mosaic, SystemId } from "./mosaic";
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

const focusedTile = () => (document.activeElement as HTMLElement | null)?.dataset?.tile ?? null;

function GameTile({ game, block, autofocus, onSelect }: { game: GameView; block?: Block; autofocus?: boolean; onSelect: () => void }) {
  // Nos blocos largos o banner preenche melhor; nos quadrados, a capa.
  const wide = !!block && block.w > block.h;
  return (
    <Tile
      id={game.id}
      label={game.title}
      place={block && blockPlace(block.col, block.row, block.w, block.h)}
      autofocus={autofocus}
      onSelect={onSelect}
      onOpen={(tile) => nav.push(<GameDetail gameId={game.id} initial={game} from={tile.getBoundingClientRect()} />)}
    >
      <span class="tile-art">
        <TileArt images={wide ? [game.hero, game.square, game.art] : [game.square, game.art]} title={game.title} eager={!!block} />
        {block?.chip === "old" && <span class="chip old">Faz um tempo…</span>}
        {block?.chip === "continue" && <span class="chip go"><span class="chip-play"><MosaicIcon name="play" /></span>Continuar</span>}
        {(needsUpdate(game.update) || game.favorite) && (
          <span class="tile-badges">
            {needsUpdate(game.update) && <span title="Atualização pendente"><MosaicIcon name="install" /></span>}
            {game.favorite && <span title="Favorito"><MosaicIcon name="starOn" /></span>}
          </span>
        )}
      </span>
    </Tile>
  );
}

const SYSTEM: Record<SystemId, { name: string; icon: "install" | "bag" | "import"; note: string }> = {
  downloads: { name: "Downloads", icon: "install", note: "Nada baixando agora" },
  install: { name: "Instalar", icon: "bag", note: "Jogos da sua conta" },
  import: { name: "Importar", icon: "import", note: "SSD ou pendrive" },
};

function downloadsNote(list: Download[]): string {
  const active = list.filter((d) => d.status === "active");
  if (active.length === 0) return list.length > 0 ? `${list.length} na fila` : SYSTEM.downloads.note;
  const part = fraction(active[0]);
  return `${active.length} baixando${part !== null ? ` · ${active[0].title} ${Math.floor(part * 100)}%` : ""}`;
}

export function Home() {
  const games = useLibrary();
  const downloads = useDownloads();
  const [tab, setTab] = useState("home");
  const [page, setPage] = useState(0);
  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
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
  const pages = isMosaic ? mosaic(list, Date.now() / 1000) : [];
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
    ? blocks.map((b) => b.game?.id ?? `system:${b.system}`)
    : installing ? entries.map((e) => e.id) : filtered.map((g) => g.id);
  const back = remembered.current[spot];
  const autofocusId = back && ids.includes(back) ? back : ids[0];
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

  useActions({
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
    import: () => void openImport(),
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

  return (
    <div class="stage">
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
              onWheel={(e) => {
                if (Date.now() - lastWheel.current < 350) return;
                lastWheel.current = Date.now();
                goPage(e.deltaY > 0 ? 1 : -1);
              }}
            >
              {games !== null && emptyCells(blocks).map(([col, row]) => {
                const p = blockPlace(col, row);
                return <i key={`${col}-${row}`} class="tile-empty" style={{ left: u(p.left), top: u(p.top), width: u(p.width), height: u(p.height) }} />;
              })}
              {games !== null && blocks.map((b) => b.game ? (
                <GameTile key={b.game.id} game={b.game} block={b} autofocus={b.game.id === autofocusId} onSelect={() => select(b.game!.id)} />
              ) : (
                <Tile
                  key={b.system}
                  id={`system:${b.system}`}
                  label={SYSTEM[b.system!].name}
                  place={blockPlace(b.col, b.row)}
                  system
                  autofocus={`system:${b.system}` === autofocusId}
                  onSelect={() => select(`system:${b.system}`)}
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
                  <GameTile key={g.id} game={g} autofocus={g.id === autofocusId} onSelect={() => select(g.id)} />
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
        {isMosaic && games !== null && !pages[0].some((b) => b.game) && (
          <p class="panel-note">Nenhum jogo ainda. Use Instalar, Importar ou abra o menu para adicionar.</p>
        )}
      </div>

      {pages.length > 1 && (
        <div class="page-dots" aria-hidden="true">{pages.map((_, i) => <i key={i} class={i === pageIndex ? "on" : ""} />)}</div>
      )}
      {caption && <div class="pill caption"><b>{caption.title}</b><span>{caption.note}</span></div>}
      <Hints
        pill
        items={[
          ["confirm", installing ? "Escolher" : "Abrir"],
          ...(searching ? [["back", "Limpar"] as ["back", string]] : []),
          ["y", "Buscar"],
          ["menu", "Menu"],
        ]}
      />
    </div>
  );
}
