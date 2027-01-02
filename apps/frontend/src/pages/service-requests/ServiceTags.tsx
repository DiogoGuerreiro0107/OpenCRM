import { useMutation, useQueryClient } from "@tanstack/react-query";
import { X } from "lucide-react";
import type { ServiceRequest, ServiceTag } from "@opencrm/shared-types";
import { getServiceTag, listServiceTags, MAX_REQUEST_TAGS, setServiceRequestTags } from "@/lib/service-requests-api";
import { errorMessage } from "@/lib/errors";
import { cn } from "@/lib/utils";
import { RecordPicker } from "@/components/RecordPicker";
import { WORK_ITEM_COLORS } from "@/components/WorkItemTypeBadge";

/** Uma etiqueta (Fase 10h3), com a cor; a desativada fica mais apagada. */
export function TagBadge({ tag, onRemove, className }: { tag: ServiceTag; onRemove?: () => void; className?: string }) {
  const color = WORK_ITEM_COLORS[tag.color] ?? WORK_ITEM_COLORS.slate;
  return (
    <span className={cn("inline-flex max-w-full items-center gap-1 rounded border px-1.5 py-0.5 text-xs", color.badge, !tag.active && "opacity-60", className)} title={tag.active ? tag.name : `${tag.name} (desativada)`}>
      <span className="truncate">{tag.name}</span>
      {onRemove && (
        <button type="button" className="rounded hover:bg-black/10" aria-label={`Tirar a etiqueta ${tag.name}`} onClick={onRemove}>
          <X className="h-3 w-3" aria-hidden />
        </button>
      )}
    </span>
  );
}

/** Seletor de uma etiqueta ativa, com pesquisa no servidor (as etiquetas podem ser muitas). */
export function ServiceTagPicker(props: {
  id?: string;
  value: string;
  onChange: (id: string, tag: ServiceTag | null) => void;
  emptyLabel: string;
  placeholder?: string;
  exclude?: readonly string[];
  disabled?: boolean;
  "aria-label"?: string;
  className?: string;
}) {
  const { exclude = [], placeholder = "Pesquisar etiqueta", ...rest } = props;
  return (
    <RecordPicker<ServiceTag>
      {...rest}
      placeholder={placeholder}
      queryKey={["service-request-tags", "picker", exclude.join(",")]}
      search={(search) => listServiceTags({ search: search || undefined, active: "true", limit: 20 }).then((page) => page.items.filter((t) => !exclude.includes(t.id)))}
      resolve={getServiceTag}
      getId={(t) => t.id}
      getLabel={(t) => t.name}
      pageSize={20}
    />
  );
}

/** As etiquetas do pedido no painel: tirar (×) e acrescentar (seletor com pesquisa), até 10. */
export function RequestTagsEditor({ request, canWrite }: { request: ServiceRequest; canWrite: boolean }) {
  const queryClient = useQueryClient();
  const save = useMutation({
    mutationFn: (tagIds: string[]) => setServiceRequestTags(request.id, tagIds),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["service-requests"] }),
  });
  const ids = request.tags.map((t) => t.id);
  return (
    <div className="space-y-1">
      <p className="text-sm font-medium" id="sr-tags-label">
        Etiquetas
      </p>
      {request.tags.length > 0 ? (
        <div className="flex flex-wrap gap-1" aria-labelledby="sr-tags-label">
          {request.tags.map((t) => (
            <TagBadge key={t.id} tag={t} onRemove={canWrite && !save.isPending ? () => save.mutate(ids.filter((x) => x !== t.id)) : undefined} />
          ))}
        </div>
      ) : (
        <p className="text-xs text-muted-foreground">Sem etiquetas.</p>
      )}
      {canWrite && ids.length < MAX_REQUEST_TAGS && (
        <ServiceTagPicker
          value=""
          emptyLabel="Acrescentar etiqueta"
          placeholder="Acrescentar etiqueta"
          aria-label="Acrescentar etiqueta"
          exclude={ids}
          disabled={save.isPending}
          onChange={(id) => id && save.mutate([...ids, id])}
        />
      )}
      {save.isError && <p className="text-xs text-red-600">{errorMessage(save.error, "Não foi possível mudar as etiquetas.")}</p>}
    </div>
  );
}
