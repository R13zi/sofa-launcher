import { useEffect, useState } from "preact/hooks";
import { call, Emulator } from "../api";
import { confirmAction, openMenu, showError } from "../components/Dialog";
import { openFileBrowser } from "../components/FileBrowser";
import { LoadingScreen, Row, Screen } from "../components/Screen";
import { openKeyboard } from "../components/VirtualKeyboard";
import { nav } from "../nav";
import { refreshLibrary } from "./QuickMenu";

const PRESETS = [
  ["cemu", "Cemu (Wii U)"],
  ["dolphin", "Dolphin (GameCube/Wii)"],
  ["rpcs3", "RPCS3 (PS3)"],
  ["generic", "Outro emulador"],
] as const;

/** Atributos separados por espaço; `{rom}` indica onde entra o caminho do jogo. */
export const parseArgs = (text: string) => text.split(" ").filter(Boolean);
export const parseExts = (text: string) =>
  text.split(/[\s,]+/).map((e) => e.replace(/^\./, "").toLowerCase()).filter(Boolean);

function EmulatorEdit({ id, reload }: { id: string; reload: () => void }) {
  const [emu, setEmu] = useState<Emulator | null>(null);

  const load = async () => {
    const list = await call<Emulator[]>("emulators_list");
    setEmu(list.find((e) => e.id === id) ?? null);
  };
  useEffect(() => void load(), []);

  if (!emu) return <LoadingScreen title="Emulador" />;

  const save = async (patch: Partial<Emulator>) => {
    try {
      await call("emulator_update", { emulator: { ...emu, ...patch } });
      await load();
      await refreshLibrary();
      reload();
    } catch (e) {
      showError(e);
    }
  };

  return (
    <Screen title={emu.name} note="Emulador" hints={[["confirm", "Alterar"], ["back", "Voltar"]]}>
      <Row
        autofocus
        label="Executável"
        help={emu.exe}
        onClick={() => openFileBrowser({ title: "Executável do emulador", exts: ["exe"], onPick: (exe) => save({ exe }) })}
      />
      <Row
        label="Argumentos"
        help="Passados ao emulador; {rom} é o jogo"
        value={emu.args.join(" ")}
        onClick={() => openKeyboard({
          title: "Argumentos ({rom} é o jogo)",
          initial: emu.args.join(" "),
          onDone: (text) => save({ args: parseArgs(text) }),
        })}
      />
      {emu.kind !== "rpcs3" && (
        <Row
          label="Extensões"
          help="Arquivos que contam como jogo"
          value={emu.exts.join(", ") || "Nenhuma"}
          onClick={() => openKeyboard({
            title: "Extensões separadas por vírgula",
            initial: emu.exts.join(", "),
            onDone: (text) => save({ exts: parseExts(text) }),
          })}
        />
      )}
      <section class="rows-group">
        <h2>Pastas de jogos</h2>
        {emu.rom_dirs.map((dir) => (
          <Row
            key={dir}
            icon="folder"
            label={dir}
            onClick={() => confirmAction("Remover esta pasta da varredura?", "Remover", () => save({ rom_dirs: emu.rom_dirs.filter((d) => d !== dir) }), dir)}
          />
        ))}
        <Row
          icon="plus"
          label="Adicionar pasta de jogos"
          onClick={() => openFileBrowser({
            title: "Pasta de jogos",
            pickDir: true,
            onPick: (dir) => save({ rom_dirs: [...emu.rom_dirs.filter((d) => d !== dir), dir] }),
          })}
        />
      </section>
      <Row
        danger
        label="Remover emulador"
        help="Só tira do Sofa. Nenhum arquivo é apagado."
        onClick={() => confirmAction(`Remover ${emu.name}?`, "Remover", async () => {
          try {
            await call("emulator_remove", { id: emu.id });
            await refreshLibrary();
            reload();
            nav.pop();
          } catch (e) {
            showError(e);
          }
        }, "Só tira o emulador do Sofa. Nenhum arquivo é apagado.")}
      />
    </Screen>
  );
}

export function Emulators() {
  const [list, setList] = useState<Emulator[] | null>(null);
  const load = () => call<Emulator[]>("emulators_list").then(setList).catch(showError);
  useEffect(() => void load(), []);

  if (!list) return <LoadingScreen title="Emuladores" />;

  const add = () => openMenu("Qual emulador?", PRESETS.map(([kind, label]) => ({
    label,
    onClick: () => openFileBrowser({
      title: `Executável: ${label}`,
      exts: ["exe"],
      onPick: async (exe) => {
        try {
          const emu = await call<Emulator>("emulator_add", { kind, exe });
          await load();
          nav.push(<EmulatorEdit id={emu.id} reload={load} />);
        } catch (e) {
          showError(e);
        }
      },
    }),
  })));

  return (
    <Screen title="Emuladores" hints={[["confirm", "Selecionar"], ["back", "Voltar"]]}>
      {list.map((emu) => (
        <Row
          key={emu.id}
          icon={emu.kind === "cemu" || emu.kind === "dolphin" || emu.kind === "rpcs3" ? emu.kind : "manual"}
          label={emu.name}
          help={emu.exe}
          value={emu.rom_dirs.length === 1 ? "1 pasta" : `${emu.rom_dirs.length} pastas`}
          onClick={() => nav.push(<EmulatorEdit id={emu.id} reload={load} />)}
        />
      ))}
      <Row icon="plus" label="Adicionar emulador" autofocus={list.length === 0} onClick={add} />
    </Screen>
  );
}
