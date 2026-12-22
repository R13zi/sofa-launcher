import { ComponentChild, ComponentChildren } from "preact";
import { Action } from "../nav";
import { Hints } from "./Hints";
import { MosaicIcon, MosaicIconName } from "./Icons";
import { TileArt } from "./Tile";
import { ClockPill } from "./TopBar";

/** Moldura das telas fora do Início: título e hora no topo, painel no meio, dicas na base. */
export function Screen({ title, note, hints, side, center, children }: {
  title: string;
  /** Resumo curto ao lado do título. */
  note?: ComponentChild;
  hints: [Action, string, string?][];
  /** Coluna de seções à esquerda do painel. */
  side?: ComponentChild;
  /** Conteúdo centralizado, sem rolagem, para esperas. */
  center?: boolean;
  children: ComponentChildren;
}) {
  return (
    <div class="stage">
      <div class="top screen-head">
        <h1>{title}</h1>
        {note && <span class="screen-note">{note}</span>}
        <ClockPill />
      </div>
      {side}
      <div class={`panel tall ${side ? "with-side" : ""}`}>
        {center ? <div class="panel-center">{children}</div> : <div class="rows">{children}</div>}
      </div>
      {hints.length > 0 && <Hints pill items={hints} />}
    </div>
  );
}

/** Tela inteira só com um aviso, enquanto os dados chegam. */
export const LoadingScreen = ({ title }: { title: string }) => (
  <Screen title={title} hints={[["back", "Voltar"]]} center><p class="muted">Carregando…</p></Screen>
);

const Switch = ({ on }: { on: boolean }) => <span class={`switch ${on ? "on" : ""}`} aria-hidden="true"><i /></span>;

/** Linha de uma lista: ícone, nome, explicação e valor. `on` desenha uma chave de ligar e desligar. */
export function Row({ label, help, value, icon, on, danger, disabled, autofocus, onClick }: {
  label: ComponentChild;
  help?: ComponentChild;
  value?: ComponentChild;
  icon?: MosaicIconName;
  on?: boolean;
  danger?: boolean;
  disabled?: boolean;
  autofocus?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      class={`row ${danger ? "danger" : ""}`}
      disabled={disabled}
      aria-pressed={on}
      data-autofocus={autofocus ? "" : undefined}
      onClick={onClick}
    >
      {icon && <MosaicIcon name={icon} />}
      <span class="row-text">
        <span class="row-label">{label}</span>
        {help && <span class="row-help">{help}</span>}
      </span>
      {value && <span class="row-value">{value}</span>}
      {on !== undefined && <Switch on={on} />}
    </button>
  );
}

/** Marcação redonda das listas de escolha. */
export const Check = ({ on }: { on: boolean }) => (
  <span class={`check ${on ? "on" : ""}`} role="img" aria-label={on ? "Marcado" : "Desmarcado"}>{on && <MosaicIcon name="check" />}</span>
);

/** Capa pequena e quadrada; sem imagem, fica a cor do jogo. */
export const Thumb = ({ images, title }: { images: (string | null | undefined)[]; title: string }) => (
  <span class="thumb"><TileArt images={images.map((i) => i ?? null)} title={title} /></span>
);
