import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { ManagedUser } from "@opencrm/shared-types";
import { getOffboarding, offboardUser } from "@/lib/users-api";
import { errorMessage } from "@/lib/errors";
import { Dialog, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { UserPicker } from "@/components/pickers";

/**
 * Saída de um colaborador (Fase 10c1): o trabalho em curso passa para outra pessoa e a conta fica desativada. Quem
 * estava abaixo passa para o responsável direto de quem sai.
 */
export function OffboardDialog({ user, onClose }: { user: ManagedUser; onClose: () => void }) {
  const queryClient = useQueryClient();
  const [reassignToId, setReassignToId] = useState("");
  const { data: preview, isLoading, error } = useQuery({ queryKey: ["users", user.id, "offboarding"], queryFn: () => getOffboarding(user.id) });

  const mutation = useMutation({
    mutationFn: () => offboardUser(user.id, reassignToId),
    onSuccess: () => {
      // Muda o responsável de registos de muitos tipos: as listas abertas voltam a pedir os dados.
      queryClient.invalidateQueries();
      onClose();
    },
  });

  const items = preview?.items.filter((i) => i.count > 0) ?? [];
  const rules = preview?.warnings.automationRules ?? [];
  const modules = preview?.warnings.modules ?? [];

  return (
    <Dialog open onClose={onClose} className="max-w-lg">
      <DialogHeader>
        <DialogTitle>Saída de {user.name}</DialogTitle>
      </DialogHeader>
      <div className="space-y-4 text-sm">
        {isLoading && <p className="text-muted-foreground">A carregar...</p>}
        {error && <p className="text-red-600">{errorMessage(error, "Não foi possível ver o trabalho desta pessoa.")}</p>}
        {preview && (
          <>
            {items.length ? (
              <div>
                <p className="mb-1">Passa para outra pessoa (só o que está em curso; o que já fechou fica em nome de quem o tratou):</p>
                <ul className="list-disc space-y-0.5 pl-5" aria-label="Trabalho em curso">
                  {items.map((i) => (
                    <li key={i.key}>
                      {i.label}: <strong>{i.count}</strong>
                    </li>
                  ))}
                </ul>
                {items.some((i) => i.key === "User.managerId") && (
                  <p className="mt-1 text-muted-foreground">
                    Quem estava abaixo passa para {preview.reportsMoveTo ? <strong>{preview.reportsMoveTo.name}</strong> : "ninguém (fica sem responsável direto)"}.
                  </p>
                )}
              </div>
            ) : (
              <p className="text-muted-foreground">Não há trabalho em curso em nome desta pessoa.</p>
            )}
            {preview.leaveToCancel > 0 && (
              <p>
                {preview.leaveToCancel === 1 ? "Fica cancelado " : "Ficam cancelados "}
                <strong>{preview.leaveToCancel}</strong> {preview.leaveToCancel === 1 ? "pedido de ausência" : "pedidos de ausência"} (pendentes ou aprovados que ainda não começaram); os dias
                voltam ao saldo.
              </p>
            )}

            {(rules.length > 0 || modules.length > 0) && (
              <div className="rounded-md border border-amber-200 bg-amber-50 p-3 text-amber-900" role="note">
                <p className="font-medium">Reveja à mão: referem esta pessoa e não mudam sozinhas.</p>
                <ul className="mt-1 list-disc pl-5">
                  {rules.map((r) => (
                    <li key={r.id}>Automação «{r.name}»</li>
                  ))}
                  {modules.map((m) => (
                    <li key={m.id}>Definições do módulo «{m.label}»</li>
                  ))}
                </ul>
              </div>
            )}

            <div className="space-y-1">
              <Label htmlFor="offboard-to">Quem fica com o trabalho</Label>
              <UserPicker
                id="offboard-to"
                aria-label="Quem fica com o trabalho"
                value={reassignToId}
                onChange={(id) => setReassignToId(id)}
                excludeId={user.id}
                emptyLabel="Escolher..."
              />
            </div>
            <p className="text-muted-foreground">
              {user.active
                ? "A conta fica desativada e a sessão termina. O histórico mantém-se."
                : "A conta já está desativada: só passa o que ainda estava em seu nome."}
            </p>
          </>
        )}

        {mutation.isError && <p className="text-red-600">{errorMessage(mutation.error, "Não foi possível concluir a saída.")}</p>}

        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="outline" onClick={onClose}>
            Cancelar
          </Button>
          <Button type="button" disabled={!preview || !reassignToId || mutation.isPending} onClick={() => mutation.mutate()}>
            {mutation.isPending ? "A tratar..." : user.active ? "Passar o trabalho e desativar" : "Passar o trabalho"}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
