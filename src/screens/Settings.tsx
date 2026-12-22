import { useEffect, useState } from "preact/hooks";
import { ArtProgress, call, MonitorInfo, on, SunshineStatus } from "../api";
import { runBusy } from "../components/Busy";
import { confirmAction, openMenu, showError } from "../components/Dialog";
import { openFileBrowser } from "../components/FileBrowser";
import { MosaicIcon, MosaicIconName } from "../components/Icons";
import { Row, Screen } from "../components/Screen";
import { openKeyboard } from "../components/VirtualKeyboard";
import { afterRender, focusFirst, nav, setAnimationsEnabled, useActions } from "../nav";
import { playSound, setSoundOn, soundOn } from "../sound";
import { isLight, setLight } from "../theme";
import { Emulators } from "./Emulators";
import { openStorage } from "./Storage";
import { steamKeyPrompt } from "./storeActions";
import { checkForUpdates } from "./Updates";

/** Põe ou tira o Sofa da lista do Moonlight. O Windows pede permissão de administrador. */
function changeSunshine(register: boolean, onDone: (s: SunshineStatus) => void): void {
  const title = register ? "Adicionar o Sofa ao Moonlight" : "Remover o Sofa do Moonlight";
  confirmAction(title, register ? "Adicionar" : "Remover", () => {
    void runBusy(
      "Aguardando a permissão do Windows…",
      () => call<SunshineStatus>("sunshine_register", { register }),
      "Aceite o aviso do Windows na tela do PC. Depois o Sunshine reinicia, o que leva alguns segundos.",
    ).then((status) => {
      onDone(status);
      openMenu(register ? "O Sofa está no Moonlight" : "O Sofa saiu do Moonlight", [{ label: "OK", onClick: () => {} }],
        register ? "No Moonlight, escolha este PC e abra o item \"Sofa\"." : undefined);
    }).catch(showError);
  }, "O Windows vai pedir permissão de administrador e o Sunshine vai reiniciar: uma transmissão aberta agora cai.");
}

/** Faz o Sunshine ligar e desligar com o Sofa, ou voltar a iniciar com o Windows. */
function changeSunshineFollow(follow: boolean, onDone: (s: SunshineStatus) => void): void {
  confirmAction(
    follow ? "Ligar o Sunshine só com o Sofa" : "Deixar o Sunshine sempre ligado",
    follow ? "Ligar só com o Sofa" : "Deixar sempre ligado",
    () => {
      void runBusy(
        "Aguardando a permissão do Windows…",
        () => call<SunshineStatus>("sunshine_follow", { follow }),
        "Aceite o aviso do Windows na tela do PC.",
      ).then(onDone).catch(showError);
    },
    follow
      ? "O Sunshine deixa de iniciar com o Windows: liga quando o Sofa abre e desliga quando ele fecha. Com o Sofa fechado, o Moonlight não encontra este PC. O Windows pede permissão de administrador só agora."
      : "O Sunshine volta a iniciar com o Windows e fica ligado com o Sofa fechado. O Windows vai pedir permissão de administrador.",
  );
}

/** Texto do monitor escolhido; nulo é o principal do Windows. */
function monitorText(monitors: MonitorInfo[], chosen: string | null): string {
  if (!chosen) return "Automático (principal)";
  return monitors.find((m) => m.name === chosen)?.label ?? "Desconectado (usando o principal)";
}

function chooseMonitor(monitors: MonitorInfo[], chosen: string | null, onDone: (name: string | null) => void): void {
  const pick = (name: string | null) => call("monitor_set", { name }).then(() => onDone(name)).catch(showError);
  openMenu(
    "Monitor do Sofa",
    [
      { label: `${chosen === null ? "● " : ""}Automático (o principal do Windows)`, onClick: () => void pick(null) },
      ...monitors.map((m) => ({
        label: `${chosen === m.name ? "● " : ""}${m.label}${m.primary ? " (principal)" : ""}`,
        onClick: () => void pick(m.name),
      })),
    ],
    "O Sofa, o modo desktop e os avisos aparecem neste monitor. Os jogos costumam abrir no monitor principal do Windows; com \"Tela cheia sem borda\" ligada, o Sofa leva o jogo para cá.",
  );
}

/** Pede a chave do SteamGridDB e já busca as imagens que faltam. */
export function askArtKey(onSaved?: () => void): void {
  openKeyboard({
    title: "Chave da API do SteamGridDB",
    secret: true,
    onDone: (key) => {
      if (!key.trim()) return;
      call("art_key_save", { key }).then(() => {
        onSaved?.();
        return call("art_fetch");
      }).catch(showError);
    },
  });
}

type Section = "general" | "look" | "games" | "accounts" | "moonlight";

const SECTIONS: { id: Section; label: string; icon: MosaicIconName }[] = [
  { id: "general", label: "Geral", icon: "sliders" },
  { id: "look", label: "Aparência e sons", icon: "palette" },
  { id: "games", label: "Jogos", icon: "manual" },
  { id: "accounts", label: "Imagens e contas", icon: "key" },
  { id: "moonlight", label: "Moonlight", icon: "cast" },
];

const FIRST_ROW = ".rows button:not([disabled])";
const focusedIn = (selector: string) => document.activeElement?.closest<HTMLElement>(selector) ?? null;
const focusOn = (selector: string) => document.querySelector<HTMLElement>(`[data-layer] ${selector}`)?.focus({ preventScroll: true });

export function Settings() {
  const [section, setSection] = useState<Section>("general");
  const [autostart, setAutostart] = useState(false);
  const [swap, setSwap] = useState(false);
  const [hasKey, setHasKey] = useState(false);
  const [hasSteamKey, setHasSteamKey] = useState(false);
  const [libraryDir, setLibraryDir] = useState("");
  const [reduceAnimations, setReduceAnimations] = useState(false);
  const [progress, setProgress] = useState<ArtProgress | null>(null);
  const [sunshine, setSunshine] = useState<SunshineStatus | null>(null);
  const [monitors, setMonitors] = useState<MonitorInfo[]>([]);
  const [light, setLightState] = useState(isLight());
  const [sound, setSoundState] = useState(soundOn());
  const [monitor, setMonitor] = useState<string | null>(null);

  useEffect(() => {
    void call<boolean>("autostart_get").then(setAutostart);
    void call<boolean>("swap_confirm_get").then(setSwap);
    void call<boolean>("art_key_status").then(setHasKey);
    void call<boolean>("steam_key_status").then(setHasSteamKey);
    void call<string>("library_dir_get").then(setLibraryDir);
    void call<boolean>("reduce_animations_get").then(setReduceAnimations);
    void on<ArtProgress>("art-progress", setProgress);
    void call<SunshineStatus>("sunshine_status").then(setSunshine);
    void call<MonitorInfo[]>("monitors_list").then(setMonitors);
    void call<string | null>("monitor_get").then(setMonitor);
  }, []);

  /** Cima e baixo ficam na coluna atual: sair da lista por cima cairia numa seção qualquer. */
  const step = (delta: 1 | -1) => () => {
    const column = focusedIn(".side") ?? focusedIn(".rows");
    if (!column) {
      focusFirst();
      return;
    }
    const buttons = Array.from(column.querySelectorAll<HTMLElement>("button:not([disabled])"));
    const next = buttons[buttons.indexOf(document.activeElement as HTMLElement) + delta];
    if (!next) return;
    next.focus({ preventScroll: true });
    next.scrollIntoView({ block: "center", behavior: document.documentElement.classList.contains("no-anim") ? "auto" : "smooth" });
    // O evento de foco não dispara com a janela em segundo plano.
    if (next.dataset.section) setSection(next.dataset.section as Section);
  };
  const stepSection = (delta: number) => () => {
    const index = SECTIONS.findIndex((s) => s.id === section);
    const next = SECTIONS[(index + delta + SECTIONS.length) % SECTIONS.length].id;
    playSound("tab");
    setSection(next);
    focusOn(`[data-section="${next}"]`);
  };
  useActions({
    up: step(-1),
    down: step(1),
    left: () => {
      if (focusedIn(".rows")) focusOn(".side .current");
    },
    right: () => {
      if (focusedIn(".side")) focusOn(FIRST_ROW);
    },
    lb: stepSection(-1),
    rb: stepSection(1),
  });

  const imagesNote = progress
    ? `${progress.finished ? "Concluído" : "Baixando"}: ${progress.done} de ${progress.total}, ${progress.found} encontrada(s)${progress.error ? `. ${progress.error}` : ""}`
    : "Se vier o jogo errado, use Capa e banner → Procurar imagens na tela dele.";

  return (
    <Screen
      title="Configurações"
      hints={[["confirm", "Alterar"], ["rb", "Próxima seção"], ["back", "Voltar"]]}
      side={(
        <nav class="side" aria-label="Seções">
          {SECTIONS.map((s) => (
            <button
              key={s.id}
              data-section={s.id}
              class={s.id === section ? "current" : ""}
              data-autofocus={s.id === section ? "" : undefined}
              onFocus={() => setSection(s.id)}
              onClick={() => {
                setSection(s.id);
                afterRender(() => focusOn(FIRST_ROW));
              }}
            >
              <MosaicIcon name={s.icon} />{s.label}
            </button>
          ))}
        </nav>
      )}
    >
      <div class="section" key={section}>
        {section === "general" && (
          <>
            <Row
              label="Iniciar com o Windows"
              help="O Sofa abre sozinho quando o PC liga"
              on={autostart}
              onClick={() => call("autostart_set", { enabled: !autostart }).then(() => setAutostart(!autostart)).catch(showError)}
            />
            <Row
              label="Inverter confirmar e voltar"
              help="Troca as funções de A e B no controle"
              on={swap}
              onClick={() => call("swap_confirm_set", { value: !swap }).then(() => setSwap(!swap)).catch(showError)}
            />
            <Row
              label="Monitor do Sofa"
              help="Onde aparecem o Sofa, o modo desktop e os avisos"
              value={monitorText(monitors, monitor)}
              onClick={() => chooseMonitor(monitors, monitor, setMonitor)}
            />
            <Row label="Procurar atualizações do Sofa" onClick={() => void checkForUpdates()} />
          </>
        )}
        {section === "look" && (
          <>
            <Row
              label="Aparência clara"
              help="Desligada, o Sofa fica no azul-noite"
              on={light}
              onClick={() => {
                setLight(!light);
                setLightState(!light);
              }}
            />
            <Row
              label="Animações"
              help="Transições entre as telas"
              on={!reduceAnimations}
              onClick={() => call("reduce_animations_set", { value: !reduceAnimations }).then(() => {
                setAnimationsEnabled(reduceAnimations);
                setReduceAnimations(!reduceAnimations);
              }).catch(showError)}
            />
            <Row
              label="Sons da navegação"
              help="Toques suaves ao andar, abrir e voltar"
              on={sound}
              onClick={() => {
                setSoundOn(!sound);
                setSoundState(!sound);
              }}
            />
          </>
        )}
        {section === "games" && (
          <>
            <Row
              label="Pasta dos jogos importados"
              help={libraryDir}
              onClick={() => openFileBrowser({
                title: "Pasta para jogos importados",
                pickDir: true,
                onPick: (path) => call("library_dir_set", { path }).then(() => setLibraryDir(path)).catch(showError),
              })}
            />
            <Row label="Emuladores" help="Cadastrar e escolher as pastas de jogos" onClick={() => nav.push(<Emulators />)} />
            <Row label="Armazenamento" help="Espaço dos discos e desinstalação" onClick={openStorage} />
          </>
        )}
        {section === "accounts" && (
          <>
            <Row
              label="Chave do SteamGridDB"
              help="Busca sozinha a capa e o banner de cada jogo novo. Gratuita em steamgriddb.com, em Preferences → API."
              value={hasKey ? "Configurada" : "Não configurada"}
              onClick={() => askArtKey(() => setHasKey(true))}
            />
            <Row
              label="Baixar imagens que faltam"
              help={imagesNote}
              disabled={!hasKey}
              onClick={() => call("art_fetch").catch(showError)}
            />
            <Row
              label="Chave da API Steam"
              help="Lista na aba Instalar os jogos da sua conta. Gratuita em steamcommunity.com/dev/apikey (qualquer domínio serve). Os detalhes de jogos do perfil precisam estar públicos na Steam."
              value={hasSteamKey ? "Configurada" : "Não configurada"}
              onClick={() => steamKeyPrompt(() => setHasSteamKey(true))}
            />
            <p class="rows-note">As chaves ficam guardadas no Gerenciador de Credenciais do Windows.</p>
          </>
        )}
        {section === "moonlight" && sunshine && (sunshine.installed ? (
          <>
            <Row
              label="Sofa na lista do Moonlight"
              help="Aparece na TV, no Xbox ou no celular e abre em tela cheia neste PC"
              on={sunshine.registered}
              onClick={() => changeSunshine(!sunshine.registered, setSunshine)}
            />
            <Row
              label="Sunshine só com o Sofa aberto"
              help="Liga quando o Sofa abre e desliga quando ele fecha"
              on={sunshine.follows}
              onClick={() => changeSunshineFollow(!sunshine.follows, setSunshine)}
            />
          </>
        ) : (
          <p class="rows-note">Para jogar em outro aparelho com o Moonlight, instale o Sunshine neste PC (app.lizardbyte.dev) e volte aqui.</p>
        ))}
      </div>
    </Screen>
  );
}
