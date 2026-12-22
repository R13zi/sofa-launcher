import { useEffect, useState } from "preact/hooks";
import { dispatchAction } from "../nav";
import { Tab } from "../screens/library";
import { BatteryIndicator } from "./Battery";
import { useGlyphs } from "./Hints";
import { TabIcon } from "./Icons";

interface Tabs {
  tabs: Tab[];
  /** Nulo durante uma busca. */
  active: string | null;
}

// A tela do jogo repete a barra do Início sem precisar receber as abas.
let last: Tabs = { tabs: [], active: null };

const read = () => {
  const now = new Date();
  return {
    time: now.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" }),
    date: now.toLocaleDateString("pt-BR", { weekday: "short", day: "numeric", month: "short" }).replace(/\./g, "").replace(" de ", " "),
  };
};

function Clock() {
  const [now, setNow] = useState(read);
  useEffect(() => {
    const timer = setInterval(() => setNow((prev) => {
      const next = read();
      return next.time === prev.time && next.date === prev.date ? prev : next;
    }), 5000);
    return () => clearInterval(timer);
  }, []);
  return <><span class="clock-date">{now.date}</span><b>{now.time}</b></>;
}

/** Hora e bateria, no canto de todas as telas. */
export const ClockPill = () => <div class="pill clock"><Clock /><BatteryIndicator /></div>;

/** Abas à esquerda; hora e bateria à direita. */
export function TopBar({ bar, search, onTab }: { bar?: Tabs; search?: string; onTab: (id: string) => void }) {
  if (bar) last = bar;
  const { tabs, active } = last;
  const glyphs = useGlyphs();
  return (
    <div class="top">
      {tabs.length > 0 && (
        <>
          <span class="key" onClick={() => dispatchAction("lb")}>{glyphs.lb}</span>
          <div class="pill tabs">
            {tabs.map((t) => (
              <span key={t.id} class={`tab ${t.id === active ? "current" : ""}`} title={t.label} onClick={() => onTab(t.id)}>
                <TabIcon id={t.id} />
                {t.id === active && t.label}
              </span>
            ))}
          </div>
          <span class="key" onClick={() => dispatchAction("rb")}>{glyphs.rb}</span>
        </>
      )}
      {search && <span class="pill search">{search}</span>}
      <ClockPill />
    </div>
  );
}
