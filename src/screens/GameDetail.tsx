import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { ArtMatch, artUrl, call, formatPlaytime, GameSize, GameView, on, sourceLabel, UpdateState } from "../api";
import { uninstallGame } from "./storeActions";
import { describeUpdate, isInstalling, needsUpdate, updateProgress } from "./updateFormat";
import { runBusy } from "../components/Busy";
import { confirmAction, MenuItem, openMenu, showError } from "../components/Dialog";
import { openFileBrowser } from "../components/FileBrowser";
import { HeroArt } from "../components/HeroArt";
import { Hints } from "../components/Hints";
import { MosaicIcon } from "../components/Icons";
import { TileArt } from "../components/Tile";
import { TopBar } from "../components/TopBar";
import { openKeyboard } from "../components/VirtualKeyboard";
import { nav, useActions } from "../nav";
import { playSound } from "../sound";
import { fileName, openGameFilesEntry } from "./GameFiles";
import { leaveToTab } from "./Home";
import { filesForGame, GameFilesEntry } from "./importFormat";
import { openQuickMenu } from "./QuickMenu";

const hasStore = (source: string) => source === "steam" || source === "epic";

/** Relê o estado de atualização a cada segundo enquanto a tela está aberta (só lê um arquivo local). */
export function useUpdateStatus(gameId: string, source: string | undefined, initial: UpdateState | null): UpdateState | null {
  const [update, setUpdate] = useState(initial);
  useEffect(() => setUpdate(initial), [initial?.state]);
  useEffect(() => {
    if (!source || !hasStore(source)) return;
    const timer = setInterval(() => {
      call<UpdateState | null>("game_update_status", { id: gameId }).then(setUpdate).catch(() => {});
    }, 1000);
    return () => clearInterval(timer);
  }, [gameId, source]);
  return update;
}

const GROW_MS = 380;
/** Menor que a saída da camada em `nav.tsx`, para o bloco chegar antes de ela sumir. */
const SHRINK_MS = 170;

const still = () => document.documentElement.classList.contains("no-anim");

const frame = (r: DOMRect, radius: string) => ({
  left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px`, borderRadius: radius,
});

/**
 * Tela do jogo. Vinda de um bloco do Início (`from`), a imagem cresce a partir dele
 * e volta para ele ao fechar.
 */
export function GameDetail({ gameId, initial, from }: { gameId: string; initial?: GameView; from?: DOMRect }) {
  const [game, setGame] = useState<GameView | null>(initial ?? null);
  const [gameFiles, setGameFiles] = useState<GameFilesEntry | null>(null);
  const [checkNote, setCheckNote] = useState<string | null>(null);
  const [checkedVersion, setCheckedVersion] = useState<string | null>(null);
  const update = useUpdateStatus(gameId, game?.source, game?.update ?? null);
  const [removable, setRemovable] = useState(false);
  const [settled, setSettled] = useState(!from || still());
  const screen = useRef<HTMLDivElement>(null);
  const hero = useRef<HTMLDivElement>(null);

  const load = async () => {
    const games = await call<GameView[]>("library_list");
    const found = games.find((g) => g.id === gameId) ?? null;
    setGame(found);
    if (found) setGameFiles(filesForGame(found.title, await call<GameFilesEntry[]>("game_files_list")));
  };

  useEffect(() => {
    void load();
    void on("library-changed", load);
    void call<GameSize | null>("game_size", { id: gameId }).then((s) => setRemovable(!!s?.removable)).catch(() => {});
  }, []);

  /** Anima a imagem entre o bloco e o tamanho cheio. `false` quando não há de onde animar. */
  const animate = (closing: boolean): boolean => {
    const el = hero.current;
    if (!el || !from || still()) return false;
    const small = frame(from, getComputedStyle(document.documentElement).getPropertyValue("--tile-radius"));
    const large = frame(el.getBoundingClientRect(), getComputedStyle(el).borderRadius);
    el.animate(closing ? [large, small] : [small, large], {
      duration: closing ? SHRINK_MS : GROW_MS, easing: "cubic-bezier(.3,.9,.3,1)", fill: closing ? "forwards" : "none",
    });
    return true;
  };

  useLayoutEffect(() => {
    if (!animate(false)) return;
    const timer = setTimeout(() => setSettled(true), GROW_MS);
    return () => clearTimeout(timer);
  }, []);

  useActions({
    back: () => {
      if (animate(true)) screen.current?.classList.add("shrinking");
      nav.pop();
    },
    menu: () => void openQuickMenu(),
    lb: () => leaveToTab(-1),
    rb: () => leaveToTab(1),
  });

  if (!game) return <p class="muted">Carregando…</p>;

  const change = async (command: string, args: Record<string, unknown>) => {
    try {
      await call(command, { id: game.id, ...args });
      await load();
      // O Início fica montado atrás desta tela e mostra a mesma capa e o mesmo favorito.
      window.dispatchEvent(new Event("sofa-library-changed"));
    } catch (e) {
      showError(e);
    }
  };

  const installing = isInstalling(update);
  const updateFirst = game.source === "steam" && needsUpdate(update);
  const newVersion = checkedVersion && update?.state === "version" && update.version !== checkedVersion ? update.version : null;
  const note = newVersion ? `Atualizado para a versão ${newVersion}.` : checkNote;

  const checkUpdates = async () => {
    try {
      const startedSteam = await call<boolean>("game_update_check", { id: game.id });
      if (game.source === "epic") {
        setCheckedVersion(update?.state === "version" ? update.version : null);
        setCheckNote("A Epic está procurando atualizações. Se achar uma, ela baixa, e a versão nova aparece aqui.");
      } else {
        setCheckNote(startedSteam
          ? "Abrindo a Steam em segundo plano. Ela confere as atualizações em alguns segundos."
          : "A Steam já está aberta e confere as atualizações sozinha. O estado acima é o mais recente.");
      }
    } catch (e) {
      showError(e);
    }
  };

  const pickImage = (title: string, command: string) => openFileBrowser({
    title,
    exts: ["jpg", "jpeg", "png", "webp"],
    onPick: (path) => change(command, { path }),
  });

  /** Para quando a busca automática não achou ou trouxe as imagens de outro jogo. */
  const searchImages = (initial: string) => openKeyboard({
    title: "Nome do jogo no SteamGridDB",
    initial,
    onDone: async (text) => {
      const term = text.trim();
      if (!term) return;
      try {
        const found = await runBusy("Procurando…", () => call<ArtMatch[]>("art_search", { term }));
        if (found.length === 0) {
          openMenu("Nada encontrado", [
            { label: "Tentar outro nome", onClick: () => searchImages(term) },
            { label: "Voltar", onClick: () => {} },
          ], `O SteamGridDB não tem um jogo chamado "${term}". O nome em inglês costuma funcionar melhor.`);
          return;
        }
        openMenu("Qual é o jogo?", found.slice(0, 7).map((match) => ({
          label: match.year ? `${match.name} (${match.year})` : match.name,
          onClick: () => void change("art_use", { sgdb: match.id }),
        })), "A capa e o banner passam a ser os deste jogo e chegam em alguns segundos.");
      } catch (e) {
        showError(e);
      }
    },
  });

  const imageMenu = () => openMenu(
    "Capa e banner",
    [
      { label: "Procurar imagens", detail: () => "SteamGridDB", onClick: () => searchImages(game.title) },
      { label: "Escolher capa", onClick: () => pickImage("Escolher capa", "set_art") },
      { label: "Escolher banner", onClick: () => pickImage("Escolher banner", "set_hero") },
      ...(game.custom_hero
        ? [{ label: "Remover o banner escolhido", danger: true, onClick: () => void change("set_hero", { path: null }) }]
        : []),
    ],
    `Banner: ${game.custom_hero ? fileName(game.custom_hero) : "automático"}\n\nAs imagens escolhidas aqui valem mais do que as importadas, as baixadas e as da Steam.`,
  );

  const launchFileMenu = () => openMenu(
    "Arquivo ao iniciar",
    [
      {
        label: "Escolher arquivo",
        onClick: () => openFileBrowser({
          title: "Arquivo para passar ao jogo",
          onPick: (path) => change("set_launch_file", { path }),
        }),
      },
      ...(game.launch_file
        ? [{ label: "Remover", danger: true, onClick: () => void change("set_launch_file", { path: null }) }]
        : []),
    ],
    `${game.launch_file ?? "Nenhum arquivo definido."}\n\nO Sofa passa este caminho ao jogo sempre que ele iniciar. Serve para jogos que aceitam a ISO por comando, como o Dusklight.`,
  );

  const borderlessMenu = () => openMenu(
    "Tela cheia sem borda",
    [
      { label: game.borderless ? "Desligar" : "Ligar", onClick: () => void change("set_borderless", { value: !game.borderless }) },
      { label: "Cancelar", onClick: () => {} },
    ],
    "Para jogos que ficam com a tela preta no Moonlight em tela cheia. Deixe o jogo em modo janela nas opções dele: durante o jogo, o Sofa tira a borda da janela e estica até a tela.",
  );

  const removeManual = () => confirmAction(
    `Remover ${game.title}?`,
    "Remover",
    async () => {
      try {
        await call("manual_remove", { gameId: game.id });
        await call("library_refresh");
        window.dispatchEvent(new Event("sofa-library-changed"));
        nav.pop();
      } catch (e) {
        showError(e);
      }
    },
    "Só tira o jogo da biblioteca. Os arquivos continuam no disco.",
  );

  const moreMenu = () => {
    const items: MenuItem[] = [];
    if (hasStore(game.source)) items.push({ label: "Procurar atualizações", onClick: () => void checkUpdates() });
    if (gameFiles) {
      items.push({ label: "Arquivos deste jogo (ISO e assets)", onClick: () => openGameFilesEntry(gameFiles, game, () => void load()) });
    }
    if (game.source === "manual") {
      items.push({
        label: "Arquivo ao iniciar", detail: () => (game.launch_file ? fileName(game.launch_file) : "Nenhum"), onClick: launchFileMenu,
      });
    }
    items.push(
      { label: "Tela cheia sem borda", detail: () => (game.borderless ? "Ligada" : "Desligada"), onClick: borderlessMenu },
      {
        label: game.hidden ? "Mostrar na biblioteca" : "Ocultar da biblioteca",
        onClick: () => void change("set_hidden", { value: !game.hidden }),
      },
    );
    if (removable) {
      items.push({
        label: installing ? "Cancelar instalação" : "Desinstalar", danger: true,
        onClick: () => void uninstallGame(game.id, () => nav.pop()),
      });
    } else if (game.source === "manual") {
      items.push({ label: "Remover da biblioteca", danger: true, onClick: removeManual });
    }
    openMenu(game.title, items, undefined, undefined, { side: true });
  };

  const cover = artUrl(game.square ?? game.art);
  const meta = [sourceLabel(game.source), formatPlaytime(game.playtime_secs), describeUpdate(update)].filter(Boolean).join(" · ");
  const progress = updateProgress(update);

  return (
    <div class={`stage game-screen ${settled ? "settled" : ""}`} ref={screen}>
      {!settled && <div class="panel ghost" />}
      <TopBar onTab={leaveToTab} />
      <div class="game-hero" ref={hero}>
        <TileArt images={[game.square, game.art, game.hero]} title={game.title} eager />
        {settled && (game.hero || cover) && <HeroArt hero={game.hero} art={game.square ?? game.art} />}
        {settled && !game.hero && cover && <div class="game-cover"><img src={cover} alt="" /></div>}
      </div>

      <div class="game-info">
        <h1>{game.title}</h1>
        <p class={needsUpdate(update) ? "pending" : ""}>{meta}</p>
        {progress !== null && <div class="update-bar"><span style={{ width: `${progress * 100}%` }} /></div>}
        <div class="game-actions">
          <button
            class="play"
            data-autofocus
            disabled={installing}
            onClick={() => {
              playSound("play");
              call("launch_game", { id: game.id }).catch(showError);
            }}
          >
            <MosaicIcon name={installing ? "install" : "play"} />
            {installing ? "Instalando…" : updateFirst ? "Atualizar e jogar" : "Jogar"}
          </button>
          <button onClick={() => void change("set_favorite", { value: !game.favorite })}>
            <MosaicIcon name={game.favorite ? "starOn" : "star"} />{game.favorite ? "Favorito" : "Favoritar"}
          </button>
          <button onClick={imageMenu}><MosaicIcon name="image" />Capa e banner</button>
          <button onClick={moreMenu}><MosaicIcon name="more" />Mais opções</button>
        </div>
        {note && <p class="game-note">{note}</p>}
      </div>
      <Hints pill items={[["confirm", "Escolher"], ["back", "Voltar"], ["menu", "Menu"]]} />
    </div>
  );
}
