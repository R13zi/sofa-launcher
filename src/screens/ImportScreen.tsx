import { useEffect, useState } from "preact/hooks";
import { call, Emulator, on } from "../api";
import { runBusy } from "../components/Busy";
import { openMenu, showError } from "../components/Dialog";
import { openFileBrowser } from "../components/FileBrowser";
import { MosaicIcon } from "../components/Icons";
import { Check, Screen } from "../components/Screen";
import { Action, nav, useActions } from "../nav";
import {
  DrivePlan, formatBytes, formatEta, ImportItem, ImportProgress, isImportable, isRoms, selectedBytes, statusLabel,
} from "./importFormat";

// Escuta desde antes de iniciar: um jogo pequeno pode terminar antes de a tela de progresso abrir.
let latest: ImportProgress | null = null;
const subscribers = new Set<(progress: ImportProgress) => void>();
let listening = false;

async function ensureListening(): Promise<void> {
  if (listening) return;
  listening = true;
  await on<ImportProgress>("import-progress", (progress) => {
    latest = progress;
    subscribers.forEach((notify) => notify(progress));
  });
}

/** Pergunta qual `.exe` (ou emulador) usar quando há mais de uma opção. Retorna null se a pessoa desistir. */
async function askExe(item: ImportItem): Promise<string | null> {
  const emulators = isRoms(item) ? await call<Emulator[]>("emulators_list") : [];
  const label = (option: string) => emulators.find((e) => e.id === option)?.name ?? option;
  return new Promise((resolve) => {
    openMenu(
      isRoms(item) ? `${item.title}: qual emulador abre?` : `Qual executável abre ${item.title}?`,
      item.exe_options.map((option) => ({ label: label(option), onClick: () => resolve(option) })),
      undefined,
      () => {
        nav.pop();
        resolve(null);
      },
    );
  });
}

async function runImport(plan: DrivePlan, ids: string[]): Promise<void> {
  const choices: Record<string, string> = {};
  for (const item of plan.items.filter((i) => ids.includes(i.id) && i.status === "needs_exe")) {
    const exe = await askExe(item);
    if (exe === null) return;
    choices[item.id] = exe;
  }
  try {
    await ensureListening();
    latest = null;
    await call("import_start", { drive: plan.drive, folder: plan.folder, ids, choices });
    nav.push(<ImportRunning drive={plan.drive} folder={plan.folder} />);
  } catch (e) {
    showError(e);
  }
}

function ImportRunning({ drive, folder }: { drive: string; folder: boolean }) {
  const [progress, setProgress] = useState<ImportProgress | null>(latest);
  const [cancelling, setCancelling] = useState(false);
  const [hasKey, setHasKey] = useState(true);

  useEffect(() => {
    subscribers.add(setProgress);
    setProgress(latest);
    void call<boolean>("art_key_status").then(setHasKey);
    return () => void subscribers.delete(setProgress);
  }, []);

  const finished = progress?.finished ?? false;
  useActions(
    finished
      ? { confirm: () => nav.reset(), back: () => nav.reset() }
      : {
          confirm: () => {},
          back: () => {
            setCancelling(true);
            void call("import_cancel").catch(showError);
          },
        },
  );

  const percent = progress && progress.total_bytes > 0 ? Math.min(100, (progress.done_bytes / progress.total_bytes) * 100) : 0;

  if (progress && finished) {
    const title = folder ? "Jogos adicionados" : progress.cancelled ? "Importação cancelada" : "Importação concluída";
    const count = progress.imported.length;
    return (
      <Screen title={title} note={count > 0 ? `${count} ${count === 1 ? "item" : "itens"}` : undefined} hints={[["confirm", "Concluir"]]}>
        {count > 0 && (
          <div class="result">
            <Check on />
            <div>
              <h2>{progress.imported.join(", ")}</h2>
              <p class="muted">
                {folder
                  ? "Já estão na biblioteca e continuam na mesma pasta. Se ela mudar de lugar, adicione de novo."
                  : "Jogos e capas já estão na biblioteca. ISOs e assets estão em Menu → Arquivos de jogos."}
              </p>
              <p class="muted">
                {hasKey
                  ? "As capas e os banners que faltam estão sendo buscados pelo nome e aparecem sozinhos."
                  : "Para as capas virem sozinhas, configure a chave do SteamGridDB em Configurações."}
              </p>
            </div>
          </div>
        )}
        {progress.cancelled && (
          <p class="rows-note">O que já terminou foi mantido. Conecte o disco de novo para continuar de onde parou.</p>
        )}
        {progress.errors.length > 0 && (
          <section class="rows-group">
            <h2>Não foi possível {folder ? "adicionar" : "importar"}</h2>
            {progress.errors.map((error) => <p class="rows-note error" key={error}>{error}</p>)}
            {!folder && <p class="rows-note">O disco pode ter sido removido. Conecte-o de novo para continuar de onde parou.</p>}
          </section>
        )}
      </Screen>
    );
  }

  return (
    <Screen
      title={folder ? "Adicionando jogos" : "Importando jogos"}
      note={`De ${drive}`}
      hints={[["back", "Cancelar"]]}
      center
    >
      <h2>{progress ? progress.current : "Preparando…"}</h2>
      <div class="progress-track"><div class="progress-fill" style={{ width: `${percent}%` }} /></div>
      {progress && (
        <p class="muted">
          {progress.item_index} de {progress.item_count} · {formatBytes(progress.done_bytes)} de {formatBytes(progress.total_bytes)} · {formatBytes(progress.bytes_per_sec)}/s · falta {formatEta(progress.total_bytes - progress.done_bytes, progress.bytes_per_sec)}
        </p>
      )}
      {cancelling && <p class="muted">Cancelando…</p>}
    </Screen>
  );
}

/** O que cada pasta do dump traz. As demais são de emulador. */
const KIND: Record<string, string> = { pc: "Jogo de PC", iso: "Arquivos de jogo", capas: "Capa e banner", roms: "Jogos de emulador" };

function ImportList({ plan }: { plan: DrivePlan }) {
  const [selected, setSelected] = useState(() => new Set(plan.items.filter(isImportable).map((i) => i.id)));

  const start = () => {
    if (selected.size === 0) return;
    const needed = selectedBytes(plan.items, selected);
    if (plan.free_bytes !== null && needed > plan.free_bytes) {
      showError(`Espaço insuficiente: precisa de ${formatBytes(needed)} e há ${formatBytes(plan.free_bytes)} livres.`);
      return;
    }
    void runImport(plan, Array.from(selected));
  };

  useActions({ menu: start });

  const press = (item: ImportItem) => {
    if (!isImportable(item)) {
      const message = item.status === "done" ? "Este jogo já está na biblioteca." : item.problem ?? "";
      openMenu(item.title, [{ label: "OK", onClick: () => {} }], message);
      return;
    }
    const next = new Set(selected);
    if (next.has(item.id)) next.delete(item.id);
    else next.add(item.id);
    setSelected(next);
  };

  const empty = plan.items.length === 0;
  const hints: [Action, string][] = [["back", "Voltar"]];
  if (selected.size > 0) hints.unshift(["menu", `${plan.folder ? "Adicionar" : "Importar"} ${selected.size}`]);
  if (!empty) hints.unshift(["confirm", "Marcar"]);
  const note = plan.folder
    ? `Nada é copiado · ${plan.drive}`
    : `${formatBytes(selectedBytes(plan.items, selected))} de ${plan.drive} para ${plan.library_dir}`
      + (plan.free_bytes !== null ? ` · ${formatBytes(plan.free_bytes)} livres` : "");

  return (
    <Screen title={plan.folder ? "Adicionar jogos" : "Importar jogos"} note={note} hints={hints} center={empty}>
      {empty && (
        <>
          <span class="system-icon import"><MosaicIcon name="import" /></span>
          <h2>{plan.folder ? "Nenhum jogo encontrado" : "Nada para importar"}</h2>
          <p class="muted">
            {plan.folder
              ? "Escolha a pasta de um jogo ou uma pasta com vários. Jogos de emulador aparecem se o emulador estiver em Menu → Emuladores."
              : "A pasta sofa\\dump está vazia."}
          </p>
        </>
      )}
      {plan.items.map((item) => (
        <button key={item.id} class={`row ${isImportable(item) ? "" : "faded"}`} onClick={() => press(item)}>
          {isImportable(item) ? <Check on={selected.has(item.id)} /> : <span class="check none" />}
          <span class="row-text">
            <span class="row-label">{item.title}</span>
            <span class="row-help">{KIND[item.category] ?? "Jogo de emulador"}</span>
          </span>
          <span class={`row-value ${item.status === "blocked" || item.status === "conflict" ? "error" : ""}`}>{statusLabel(item)}</span>
        </button>
      ))}
    </Screen>
  );
}

function openPlan(plan: DrivePlan): void {
  nav.push(<ImportList plan={plan} />);
}

/** Menu → Importar jogos: de uma pasta deste computador ou de um disco externo. */
export function openImport(): void {
  openMenu("Importar jogos", [
    { label: "De uma pasta deste PC", detail: () => "Sem copiar", onClick: importFolder },
    { label: "De um SSD ou pendrive", detail: () => "Copia para este PC", onClick: () => void importDrive() },
  ], "Na pasta, os jogos são usados de onde já estão. No disco externo, o Sofa lê a pasta sofa\\dump e copia os jogos.");
}

function importFolder(): void {
  openFileBrowser({
    title: "Pasta de um jogo ou de vários",
    pickDir: true,
    onPick: (path) => {
      void runBusy("Procurando jogos…", () => call<DrivePlan>("import_scan_folder", { path })).then(openPlan).catch(showError);
    },
  });
}

async function importDrive(): Promise<void> {
  try {
    const plans = await call<DrivePlan[]>("import_scan");
    if (plans.length === 0) {
      openMenu(
        "Nenhum disco encontrado",
        [{ label: "OK", onClick: () => {} }],
        "Conecte um SSD ou pendrive com a pasta sofa\\dump na raiz. Veja o formato no README.",
      );
    } else if (plans.length === 1) {
      openPlan(plans[0]);
    } else {
      openMenu("Qual disco?", plans.map((plan) => ({
        label: `${plan.drive} (${plan.items.filter(isImportable).length} novos)`,
        onClick: () => openPlan(plan),
      })));
    }
  } catch (e) {
    showError(e);
  }
}

/** Aviso que aparece ao conectar um disco com jogos novos. */
export async function promptImport(found: { drive: string; count: number }): Promise<void> {
  const plans = await call<DrivePlan[]>("import_scan");
  const plan = plans.find((p) => p.drive === found.drive);
  if (!plan) return;
  const importable = plan.items.filter(isImportable);
  const total = importable.reduce((sum, i) => sum + i.pending_bytes, 0);
  openMenu(
    `Encontrei ${found.count} item(ns) novo(s) em ${found.drive}`,
    [
      {
        label: "Importar tudo",
        onClick: () => {
          if (plan.free_bytes !== null && total > plan.free_bytes) {
            showError(`Espaço insuficiente: precisa de ${formatBytes(total)} e há ${formatBytes(plan.free_bytes)} livres.`);
            return;
          }
          void runImport(plan, importable.map((i) => i.id));
        },
      },
      { label: "Escolher", onClick: () => openPlan(plan) },
      { label: "Agora não", onClick: () => {} },
    ],
    `${formatBytes(total)} serão copiados para ${plan.library_dir}. O disco não será alterado.`,
  );
}
