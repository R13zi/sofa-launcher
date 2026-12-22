import { useEffect, useState } from "preact/hooks";
import { BatteryIcon } from "./Battery";
import { MosaicIcon } from "./Icons";

type ToastData = { id: number } & ({ kind: "battery"; percent: number } | { kind: "download"; title: string });
type ToastContent = { kind: "battery"; percent: number } | { kind: "download"; title: string };

const TOAST_MS = 6000;
let push: ((toast: ToastContent) => void) | null = null;

/** Aviso de bateria baixa no canto, sem bloquear a tela nem tirar o foco. */
export function showBatteryToast(percent: number): void {
  push?.({ kind: "battery", percent });
}

/** Aviso de download concluído, no mesmo canto. */
export function showDownloadToast(title: string): void {
  push?.({ kind: "download", title });
}

export function BatteryToastCard({ percent }: { percent: number }) {
  return (
    <div class="toast" role="alert">
      <span class="toast-icon"><BatteryIcon battery={{ state: "battery", percent }} /></span>
      <div>
        <strong>Bateria do controle baixa</strong>
        <span>{percent}% restantes. Conecte o cabo ou troque as pilhas.</span>
      </div>
    </div>
  );
}

export function DownloadToastCard({ title }: { title: string }) {
  return (
    <div class="toast ok" role="status">
      <span class="toast-icon"><MosaicIcon name="check" /></span>
      <div>
        <strong>Download concluído</strong>
        <span>{title} está pronto para jogar.</span>
      </div>
    </div>
  );
}

export function ToastHost() {
  const [toast, setToast] = useState<ToastData | null>(null);
  useEffect(() => {
    push = (content) => setToast({ id: Date.now(), ...content });
    return () => {
      push = null;
    };
  }, []);
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), TOAST_MS);
    return () => clearTimeout(timer);
  }, [toast?.id]);
  if (!toast) return null;
  return (
    <div class="toast-host" key={toast.id}>
      {toast.kind === "battery" ? <BatteryToastCard percent={toast.percent} /> : <DownloadToastCard title={toast.title} />}
    </div>
  );
}
