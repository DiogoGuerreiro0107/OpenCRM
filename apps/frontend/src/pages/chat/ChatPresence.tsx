import { PRESENCE_LABEL, typingText, usePresence, useTyping } from "@/lib/rt";
import { cn } from "@/lib/utils";

/**
 * O ponto da presença (Fase 10f3): cheio e verde ligado, âmbar ausente, só o contorno desligado. O estado também vai
 * em texto (título e leitor de ecrã), nunca só na cor.
 */
export function PresenceDot({ userId, className }: { userId: string | undefined; className?: string }) {
  const status = usePresence(userId);
  return (
    <span
      role="img"
      aria-label={PRESENCE_LABEL[status]}
      title={PRESENCE_LABEL[status]}
      className={cn(
        "inline-block h-2.5 w-2.5 shrink-0 rounded-full border",
        status === "ONLINE" && "border-green-600 bg-green-600",
        status === "AWAY" && "border-amber-500 bg-amber-400",
        status === "OFFLINE" && "border-muted-foreground/60 bg-transparent",
        className,
      )}
    />
  );
}

/** «Ligado», «Ausente» ou «Desligado», com o ponto. */
export function PresenceLabel({ userId }: { userId: string | undefined }) {
  const status = usePresence(userId);
  return (
    <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
      <PresenceDot userId={userId} />
      <span aria-hidden>{PRESENCE_LABEL[status]}</span>
    </span>
  );
}

/** «Tiago está a escrever…» por cima da caixa de escrever (a linha fica sempre lá, para a conversa não saltar). */
export function TypingLine({ room }: { room: string }) {
  const text = typingText(useTyping(room));
  return (
    <p className="h-5 px-3 text-xs italic text-muted-foreground" aria-live="polite">
      {text}
    </p>
  );
}
