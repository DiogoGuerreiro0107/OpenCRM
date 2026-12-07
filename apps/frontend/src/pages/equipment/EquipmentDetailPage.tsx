import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { Equipment } from "@opencrm/shared-types";
import { deleteEquipment, equipmentLabel, formatDay, getEquipment, updateEquipment } from "@/lib/equipment-api";
import { listServiceCases, WARRANTY_LABELS } from "@/lib/service-cases-api";
import { LoadMore, usePagedList } from "@/lib/pagination";
import { useCanWrite } from "@/lib/useCanWrite";
import { useModuleEnabled } from "@/lib/useModules";
import { errorMessage } from "@/lib/errors";
import { CustomFieldsSection } from "@/components/CustomFieldsSection";
import { TimelineSection } from "@/components/TimelineSection";
import { ReadOnlyFieldset } from "@/components/ReadOnly";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { NewServiceCaseDialog } from "@/pages/service-cases/NewServiceCaseDialog";
import { MeterReadingsCard } from "@/pages/contracts/MeterReadingsCard";
import { EquipmentFields, equipmentFormOf, equipmentInputOf, hasCustomer, RetiredBadge, WarrantyBadge, type EquipmentForm } from "./EquipmentListPage";

/** Assistências do equipamento (paginadas, mais recentes primeiro) e «Nova assistência» já com ele. */
function ServiceCasesCard({ equipment }: { equipment: Equipment }) {
  const canCreate = useCanWrite("dailyWork");
  const [creating, setCreating] = useState(false);
  const list = usePagedList(["service-cases", "list", "equipment", equipment.id], (cursor) => listServiceCases({ equipmentId: equipment.id, cursor, limit: 10 }));
  return (
    <Card>
      <CardHeader>
        <CardTitle>Assistências</CardTitle>
      </CardHeader>
      <CardContent className="space-y-2">
        {list.items.length === 0 && !list.isLoading && <p className="text-sm text-muted-foreground">Sem assistências.</p>}
        <ul className="space-y-1">
          {list.items.map((c) => (
            <li key={c.workItemId} className="text-sm">
              <Link to={`/assistencias/${c.workItemId}`} className="hover:underline">
                <span className="mr-1 font-mono text-xs text-muted-foreground">{c.code}</span>
                {c.workItem.title}
              </Link>
              <span className="block text-xs text-muted-foreground">
                {new Date(c.createdAt).toLocaleDateString("pt-PT")} · {c.workItem.step?.name ?? c.workItem.status} · {WARRANTY_LABELS[c.underWarranty]}
              </span>
            </li>
          ))}
        </ul>
        <LoadMore shown={list.items.length} hasMore={list.hasNextPage} loading={list.isFetchingNextPage} onMore={() => list.fetchNextPage()} noun={["assistência", "assistências"]} />
        {canCreate && equipment.active && (
          <Button type="button" variant="outline" size="sm" onClick={() => setCreating(true)}>
            Nova assistência
          </Button>
        )}
        {creating && (
          <NewServiceCaseDialog
            onClose={() => setCreating(false)}
            companyId={equipment.companyId ?? undefined}
            contactId={equipment.contactId ?? undefined}
            equipmentId={equipment.id}
          />
        )}
      </CardContent>
    </Card>
  );
}

/**
 * Ficha do equipamento (Fase 9a): dados editáveis, estado da garantia, assistências ligadas, campos personalizados e
 * atividade. Retirar tira-o dos seletores sem perder o histórico; apagar só sem assistências.
 */
export function EquipmentDetailPage() {
  const { id = "" } = useParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const canEdit = useCanWrite("equipment");
  const servicesOn = useModuleEnabled("assistencias");
  const contractsOn = useModuleEnabled("contratos");
  const { data: equipment, isLoading, isError } = useQuery({ queryKey: ["equipment", "one", id], queryFn: () => getEquipment(id) });
  const [form, setForm] = useState<EquipmentForm>(() => equipmentFormOf(null));
  // O formulário copia a ficha só ao abri-la (ou ao gravar): o tempo real atualiza o resto sem apagar o que se escreve.
  const [loadedId, setLoadedId] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    if (!equipment || equipment.id === loadedId) return;
    setForm(equipmentFormOf(equipment));
    setLoadedId(equipment.id);
  }, [equipment, loadedId]);

  const changed = (e: Equipment) => {
    queryClient.setQueryData(["equipment", "one", id], e);
    setForm(equipmentFormOf(e));
    queryClient.invalidateQueries({ queryKey: ["equipment", "list"] });
    queryClient.invalidateQueries({ queryKey: ["timeline"] });
  };
  const save = useMutation({ mutationFn: () => updateEquipment(id, equipmentInputOf(form, true)), onSuccess: changed });
  const setActive = useMutation({ mutationFn: (active: boolean) => updateEquipment(id, { active }), onSuccess: changed });
  const remove = useMutation({
    mutationFn: () => deleteEquipment(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["equipment"] });
      navigate("/equipamentos");
    },
  });

  if (isLoading) return <p className="text-muted-foreground">A carregar...</p>;
  if (isError || !equipment) {
    return (
      <div className="space-y-2">
        <p className="text-muted-foreground">Equipamento não encontrado.</p>
        <Link to="/equipamentos" className="text-sm text-primary hover:underline">
          Voltar aos equipamentos
        </Link>
      </div>
    );
  }
  const e = equipment;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="space-y-1">
          <Link to="/equipamentos" className="text-xs text-muted-foreground hover:underline">
            ← Equipamentos
          </Link>
          <h1 className="flex flex-wrap items-center gap-2 text-2xl font-semibold">
            <span className="font-mono text-base text-muted-foreground">{e.code}</span>
            {equipmentLabel(e)}
            <WarrantyBadge state={e.warranty} until={e.warrantyUntil} />
            {!e.active && <RetiredBadge />}
          </h1>
          <p className="text-sm">
            {e.company && (
              <Link to={`/empresas/${e.company.id}`} className="hover:underline">
                {e.company.name}
              </Link>
            )}
            {e.company && e.contact && " · "}
            {e.contact && (
              <Link to={`/contactos/${e.contact.id}`} className="hover:underline">
                {e.contact.name}
              </Link>
            )}
            {e.serialNumber && <span className="text-muted-foreground"> · série {e.serialNumber}</span>}
            {e.purchaseDate && <span className="text-muted-foreground"> · comprado a {formatDay(e.purchaseDate)}</span>}
            {e.product && (
              <span className="text-muted-foreground">
                {" "}
                · produto{" "}
                <Link to={`/produtos/${e.product.id}`} className="hover:underline">
                  {e.product.sku}
                </Link>
              </span>
            )}
          </p>
          <p className="text-sm text-muted-foreground">
            Criado a {new Date(e.createdAt).toLocaleDateString("pt-PT")}
            {e.createdBy && ` por ${e.createdBy.name}`}
          </p>
        </div>
        {canEdit && (
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="outline" disabled={setActive.isPending} onClick={() => setActive.mutate(!e.active)}>
              {e.active ? "Retirar" : "Reativar"}
            </Button>
            {e.serviceCaseCount === 0 &&
              (confirmDelete ? (
                <span className="flex items-center gap-1 text-sm">
                  Apagar o equipamento?
                  <Button variant="outline" className="text-red-700" disabled={remove.isPending} onClick={() => remove.mutate()}>
                    Apagar
                  </Button>
                  <Button variant="outline" onClick={() => setConfirmDelete(false)}>
                    Não
                  </Button>
                </span>
              ) : (
                <Button variant="outline" onClick={() => setConfirmDelete(true)}>
                  Apagar
                </Button>
              ))}
          </div>
        )}
      </div>
      {setActive.isError && <p className="text-sm text-red-600">{errorMessage(setActive.error, "Não foi possível mudar o estado.")}</p>}
      {remove.isError && <p className="text-sm text-red-600">{errorMessage(remove.error, "Não foi possível apagar.")}</p>}
      {!e.active && (
        <div role="note" className="rounded-md border border-border bg-muted/40 px-3 py-2 text-sm text-muted-foreground">
          Equipamento retirado: não aparece nos seletores nem se liga a assistências novas. O histórico fica.
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-[3fr_2fr]">
        <div className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle>Dados</CardTitle>
            </CardHeader>
            <CardContent>
              <form
                className="space-y-3"
                onSubmit={(ev) => {
                  ev.preventDefault();
                  if (hasCustomer(form)) save.mutate();
                }}
              >
                <ReadOnlyFieldset disabled={!canEdit}>
                  <EquipmentFields form={form} onChange={setForm} idPrefix="eq" />
                </ReadOnlyFieldset>
                {save.isError && <p className="text-sm text-red-600">{errorMessage(save.error, "Não foi possível guardar.")}</p>}
                {save.isSuccess && !save.isPending && <p className="text-sm text-green-700">Guardado.</p>}
                {canEdit && (
                  <Button type="submit" disabled={save.isPending || !hasCustomer(form)}>
                    {save.isPending ? "A guardar..." : "Guardar"}
                  </Button>
                )}
              </form>
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>Campos personalizados</CardTitle>
            </CardHeader>
            <CardContent>
              <CustomFieldsSection entityType="EQUIPMENT" entityId={e.id} />
            </CardContent>
          </Card>
        </div>
        <div className="space-y-4">
          {servicesOn && <ServiceCasesCard equipment={e} />}
          {contractsOn && <MeterReadingsCard equipmentId={e.id} />}
          <Card>
            <CardHeader>
              <CardTitle>Atividade</CardTitle>
            </CardHeader>
            <CardContent>
              <TimelineSection entityType="EQUIPMENT" entityId={e.id} />
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
