import type { ReactNode } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/lib/AuthContext";
import { errorMessage } from "@/lib/errors";
import { anonymizeClient, downloadClientData, type ClientKind } from "@/lib/personal-data-api";
import { Button } from "@/components/ui/button";

const CONFIRM: Record<ClientKind, (name: string) => string> = {
  contact: (name) =>
    `Anonimizar «${name}»? É irreversível.\n\n` +
    "Apagam-se: o nome (passa a «Contacto anonimizado N»), o email, os telefones, o cargo, o departamento, as notas, os campos personalizados, a atividade, o conteúdo dos emails (e os anexos) e os números e gravações das chamadas. As leads deste contacto são anonimizadas também.\n\n" +
    "Ficam: a empresa e os registos ligados (negócios, tarefas, encomendas, propostas, contratos, cobranças, equipamentos) — os textos livres desses registos não mudam — e os dados fiscais das cobranças.\n\n" +
    "Exporta primeiro os dados, se precisares deles.",
  lead: (name) =>
    `Anonimizar «${name}»? É irreversível.\n\n` +
    "Apagam-se: o nome (passa a «Lead anonimizada N»), o email, o telefone, o cargo, as observações, o NIF (lead de pessoa), os campos personalizados, a atividade e o conteúdo dos emails recebidos (e os anexos).\n\n" +
    "Ficam: o nome e o NIF da empresa, o estado, a origem e as tarefas ligadas — os textos livres das tarefas não mudam.\n\n" +
    "Exporta primeiro os dados, se precisares deles.",
};

interface ClientDataSectionProps {
  kind: ClientKind;
  record: { id: string; name: string; anonymizedAt: string | null };
  /** Porque não se pode anonimizar daqui (ex.: lead convertida: vai com o contacto). */
  blocked?: ReactNode;
  onAnonymized?: () => void;
}

/** Dados pessoais de um contacto ou de uma lead (Fase 10c2): exportar e anonimizar. Só o Administrador vê. */
export function ClientDataSection({ kind, record, blocked, onAnonymized }: ClientDataSectionProps) {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const exportMutation = useMutation({ mutationFn: () => downloadClientData(kind, record) });
  const anonymizeMutation = useMutation({
    mutationFn: () => anonymizeClient(kind, record.id),
    onSuccess: () => {
      // Muda o registo, as leads do contacto, os emails, a atividade e as notificações.
      queryClient.invalidateQueries();
      onAnonymized?.();
    },
  });
  if (user?.role !== "ADMINISTRADOR") return null;
  const anonymized = !!record.anonymizedAt;

  return (
    <div className="space-y-2">
      <h3 className="text-sm font-medium">Dados pessoais</h3>
      {anonymized ? (
        <p className="text-sm text-muted-foreground">Anonimizado a {new Date(record.anonymizedAt!).toLocaleDateString("pt-PT")}. A exportação mostra o que ficou.</p>
      ) : (
        <p className="text-sm text-muted-foreground">
          A pedido do titular: exportar tudo o que o CRM guarda sobre {kind === "contact" ? "este contacto" : "esta lead"}, ou anonimizar (irreversível).
        </p>
      )}
      {blocked && !anonymized && <p className="text-sm text-amber-700">{blocked}</p>}
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" size="sm" disabled={exportMutation.isPending} onClick={() => exportMutation.mutate()}>
          {exportMutation.isPending ? "A exportar..." : "Exportar dados pessoais"}
        </Button>
        {!anonymized && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="border-red-200 text-red-700 hover:bg-red-50"
            disabled={!!blocked || anonymizeMutation.isPending}
            onClick={() => {
              if (confirm(CONFIRM[kind](record.name))) anonymizeMutation.mutate();
            }}
          >
            {anonymizeMutation.isPending ? "A anonimizar..." : "Anonimizar"}
          </Button>
        )}
      </div>
      {exportMutation.isError && <p className="text-sm text-red-600">{errorMessage(exportMutation.error, "Não foi possível exportar.")}</p>}
      {anonymizeMutation.isError && <p className="text-sm text-red-600">{errorMessage(anonymizeMutation.error, "Não foi possível anonimizar.")}</p>}
    </div>
  );
}
