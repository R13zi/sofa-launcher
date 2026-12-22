import { call, SessionInfo } from "../api";
import { showError } from "../components/Dialog";
import { Hints } from "../components/Hints";
import { TileArt } from "../components/Tile";
import { useActions } from "../nav";
import { useUpdateStatus } from "./GameDetail";
import { openQuickMenu } from "./QuickMenu";
import { describeUpdate, updateProgress } from "./updateFormat";

/**
 * Fica na tela inteira enquanto o jogo abre e, depois, atrás dele. É o que impede o desktop
 * de aparecer. Durante o jogo, por ser estática, praticamente não consome processamento.
 */
export function GameSession({ session }: { session: SessionInfo }) {
  const launching = session.phase === "launching";
  // Enquanto abre, a Steam pode estar atualizando o jogo antes: o progresso real substitui a barra.
  const update = useUpdateStatus(session.game_id, launching ? "steam" : undefined, null);
  const updating = launching && session.game_id.startsWith("steam:") && update?.state === "downloading";
  const progress = updating ? updateProgress(update) : null;

  // Com o jogo em primeiro plano o controle não chega aqui. Estes botões valem
  // quando o usuário volta para cá a partir do menu, como ao sair das Configurações.
  useActions(
    launching
      ? { back: () => void call("session_cancel").catch(showError) }
      : {
          confirm: () => void call("session_resume").catch(showError),
          back: () => void call("session_resume").catch(showError),
          menu: () => void openQuickMenu(),
        },
  );

  return (
    <div class="stage session">
      <div class="session-cover"><TileArt images={[session.art, session.hero]} title={session.title} eager /></div>
      <span class="session-state">{updating ? describeUpdate(update) : launching ? "Abrindo" : "Jogando agora"}</span>
      <h1>{session.title}</h1>
      {launching ? (
        <div class={`session-bar ${progress !== null ? "determinate" : ""}`} aria-hidden="true">
          <span style={progress !== null ? { width: `${progress * 100}%` } : undefined} />
        </div>
      ) : (
        <p class="muted">Segure os dois analógicos pressionados (L3 + R3) para abrir o menu</p>
      )}
      <Hints pill items={launching ? [["back", "Cancelar"]] : [["confirm", "Voltar ao jogo"], ["menu", "Menu"]]} />
    </div>
  );
}
