import * as React from "react";
import { cn } from "@/lib/utils";

interface DialogProps {
  open: boolean;
  onClose: () => void;
  children: React.ReactNode;
  className?: string;
}

export function Dialog({ open, onClose, children, className }: DialogProps) {
  if (!open) return null;

  // Uma janela mais alta do que o ecrã (ex.: o negócio com a atividade e os cartões dos módulos) desliza com o fundo,
  // em vez de ficar cortada; o conteúdo não tem barra própria, para não cortar as listas dos seletores.
  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-black/40">
      <div className="fixed inset-0" onClick={onClose} role="presentation" />
      <div className="flex min-h-full items-center justify-center p-4">
        <div
          className={cn(
            "relative z-10 w-full max-w-lg rounded-lg border border-border bg-background p-6 shadow-lg",
            className,
          )}
        >
          {children}
        </div>
      </div>
    </div>
  );
}

export function DialogHeader({ children }: { children: React.ReactNode }) {
  return <div className="mb-4 space-y-1">{children}</div>;
}

export function DialogTitle({ children }: { children: React.ReactNode }) {
  return <h2 className="text-lg font-semibold">{children}</h2>;
}
