import { useSyncExternalStore } from "react";

// Uma escolha só para o painel inteiro: fundos e demais animações.
const CHAVE = "phlegethon:movimento";
const REDUZIDO = "(prefers-reduced-motion: reduce)";

function lerEscolha(): boolean {
  try { return localStorage.getItem(CHAVE) !== "desligado"; } catch { return true; }
}

let ligado = lerEscolha();
const ouvintes = new Set<() => void>();
const avisar = () => {
  document.documentElement.dataset.movimento = ligado && !matchMedia(REDUZIDO).matches ? "ligado" : "desligado";
  ouvintes.forEach((o) => o());
};

function assinar(ouvinte: () => void) {
  if (!ouvintes.size) {
    matchMedia(REDUZIDO).addEventListener("change", avisar);
    window.addEventListener("storage", deOutraAba);
  }
  ouvintes.add(ouvinte);
  return () => {
    ouvintes.delete(ouvinte);
    if (ouvintes.size) return;
    matchMedia(REDUZIDO).removeEventListener("change", avisar);
    window.removeEventListener("storage", deOutraAba);
  };
}

function deOutraAba(e: StorageEvent) {
  if (e.key !== CHAVE && e.key !== null) return;
  ligado = lerEscolha();
  avisar();
}

export function definirMovimento(valor: boolean) {
  ligado = valor;
  try { localStorage.setItem(CHAVE, valor ? "ligado" : "desligado"); } catch { /* vale só até fechar a página */ }
  avisar();
}

const lerLigado = () => ligado;
const lerReduzido = () => matchMedia(REDUZIDO).matches;

/**
 * `ativo`: pode animar agora (escolha da pessoa e preferência do sistema).
 * `ligado`: só a escolha, para o controle. `reduzido`: o sistema pede menos movimento.
 * No CSS, use `:root[data-movimento="desligado"]`.
 */
export function useMovimento() {
  const escolha = useSyncExternalStore(assinar, lerLigado, () => true);
  const reduzido = useSyncExternalStore(assinar, lerReduzido, () => false);
  return { ativo: escolha && !reduzido, ligado: escolha, reduzido, definir: definirMovimento };
}

// O atributo existe desde a primeira pintura, antes de qualquer componente.
if (typeof document !== "undefined") avisar();
