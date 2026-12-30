import { type ClassValue, clsx } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

/** Volta ao topo da página: quem se desloca é a área principal da moldura (AppShell), não a janela. */
export function scrollToTop() {
  document.querySelector("main")?.scrollTo({ top: 0 });
}
