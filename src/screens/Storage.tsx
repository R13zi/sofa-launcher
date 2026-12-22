import { useEffect, useState } from "preact/hooks";
import { call, DriveView, GameView, sourceLabel } from "../api";
import { Screen, Thumb } from "../components/Screen";
import { Action, nav } from "../nav";
import { uninstallGame } from "./storeActions";
import { formatSize } from "./updateFormat";

/** Discos e o que cada jogo ocupa. */
export function Storage() {
  const [drives, setDrives] = useState<DriveView[] | null>(null);
  const [games, setGames] = useState<GameView[]>([]);

  useEffect(() => {
    const load = () => {
      void call<DriveView[]>("storage_overview").then(setDrives);
      void call<GameView[]>("library_list").then(setGames);
    };
    load();
    window.addEventListener("sofa-library-changed", load);
    return () => window.removeEventListener("sofa-library-changed", load);
  }, []);

  const free = drives?.reduce((sum, d) => sum + d.free, 0) ?? 0;
  const firstId = drives?.flatMap((d) => d.games)[0]?.id;
  const hints: [Action, string][] = firstId ? [["confirm", "Desinstalar"], ["back", "Voltar"]] : [["back", "Voltar"]];

  return (
    <Screen title="Armazenamento" note={drives?.length ? `${formatSize(free)} livres ao todo` : undefined} hints={hints}>
      {drives === null && <p class="rows-note">Medindo os discos…</p>}
      {drives?.map((drive) => {
        const used = drive.total - drive.free;
        const inGames = drive.games.reduce((sum, g) => sum + g.size, 0);
        const others = Math.max(0, used - inGames);
        const biggest = Math.max(1, ...drive.games.map((g) => g.size));
        return (
          <section class="rows-group" key={drive.root}>
            <div class="drive">
              <div class="drive-head">
                <h2>Disco {drive.root.replace("\\", "")}</h2>
                <span><b>{formatSize(drive.free)}</b> livres de {formatSize(drive.total)}</span>
              </div>
              <div class="drive-bar" role="img" aria-label={`${Math.round((used / drive.total) * 100)}% usado`}>
                <span class="in-games" style={{ width: `${(inGames / drive.total) * 100}%` }} />
                <span class="in-others" style={{ width: `${(others / drive.total) * 100}%` }} />
              </div>
              <div class="drive-legend">
                <span><i class="in-games" />Jogos · {formatSize(inGames)}</span>
                <span><i class="in-others" />Outros arquivos · {formatSize(others)}</span>
              </div>
            </div>
            {drive.games.map((game) => {
              const view = games.find((g) => g.id === game.id);
              return (
                <button
                  key={game.id}
                  class="row with-thumb"
                  data-autofocus={game.id === firstId ? "" : undefined}
                  onClick={() => void uninstallGame(game.id, () => {})}
                >
                  <Thumb images={[view?.square, view?.art]} title={game.title} />
                  <span class="row-text">
                    <span class="row-label">{game.title}</span>
                    <span class="row-help">{sourceLabel(game.source)}</span>
                  </span>
                  {game.size > 0 && <span class="size-bar"><i style={{ width: `${(game.size / biggest) * 100}%` }} /></span>}
                  <span class="row-value size">{game.size > 0 ? formatSize(game.size) : "Desconhecido"}</span>
                </button>
              );
            })}
            {drive.games.length === 0 && <p class="rows-note">Nenhum jogo neste disco.</p>}
          </section>
        );
      })}
    </Screen>
  );
}

export const openStorage = () => nav.push(<Storage />);
