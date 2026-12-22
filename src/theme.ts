const KEY = "sofaTema";

const read = () => {
  try {
    return localStorage.getItem(KEY) === "claro";
  } catch {
    return false;
  }
};

let light = false;

function apply(value: boolean): void {
  light = value;
  document.documentElement.classList.toggle("light", value);
}

/** Chamado antes de desenhar a tela, para ela já nascer na cor certa. */
export function startTheme(): void {
  apply(read());
  // O teclado do modo desktop é outra janela e acompanha a troca.
  window.addEventListener("storage", (e) => {
    if (e.key === KEY) apply(read());
  });
}

export const isLight = () => light;

export function setLight(value: boolean): void {
  apply(value);
  try {
    localStorage.setItem(KEY, value ? "claro" : "escuro");
  } catch {
    // Sem armazenamento local, a escolha vale só enquanto o Sofa está aberto.
  }
}
