import { Globe, Mail, MessageCircle, Phone, Store } from "lucide-react";
import type { ServiceChannel } from "@opencrm/shared-types";
import { CHANNEL_LABELS } from "@/lib/service-requests-api";
import { cn } from "@/lib/utils";

const ICONS: Record<ServiceChannel, typeof Mail> = { EMAIL: Mail, WHATSAPP: MessageCircle, PHONE: Phone, FORM: Globe, COUNTER: Store };

/** O canal por onde o pedido entrou (Fase 10h2), com o nome para os leitores de ecrã. */
export function ChannelIcon({ channel, className }: { channel: ServiceChannel; className?: string }) {
  const Icon = ICONS[channel];
  return (
    <span role="img" aria-label={CHANNEL_LABELS[channel]} title={CHANNEL_LABELS[channel]} className={cn("inline-flex shrink-0 text-muted-foreground", className)}>
      <Icon className="h-3.5 w-3.5" aria-hidden />
    </span>
  );
}
