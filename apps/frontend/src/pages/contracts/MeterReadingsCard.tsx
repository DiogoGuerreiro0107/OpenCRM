import { useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { MeterReading } from "@opencrm/shared-types";
import { createReading, deleteReading, formatCount, formatDay, listContracts, listReadings, updateReading } from "@/lib/contracts-api";
import { LoadMore, usePagedList } from "@/lib/pagination";
import { useCanWrite } from "@/lib/useCanWrite";
import { errorMessage } from "@/lib/errors";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ContractStateBadge } from "./ContractsListPage";

/** Hoje no fuso do browser (AAAA-MM-DD). */
const todayLocal = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

interface ReadingForm {
  readingDate: string;
  mono: string;
  color: string;
  notes: string;
}

const formOf = (r?: MeterReading): ReadingForm => ({
  readingDate: r?.readingDate ?? todayLocal(),
  mono: r ? String(r.mono) : "",
  color: r?.color != null ? String(r.color) : "",
  notes: r?.notes ?? "",
});
const counter = (text: string) => Number(text.replace(/\s|\./g, ""));
const validCounter = (text: string) => /^\d[\d\s.]*$/.test(text.trim()) && Number.isSafeInteger(counter(text));

/** Os campos de uma leitura (registar e corrigir). */
function ReadingFields({ form, onChange, idPrefix, countersLocked }: { form: ReadingForm; onChange: (f: ReadingForm) => void; idPrefix: string; countersLocked?: boolean }) {
  const text = (name: keyof ReadingForm) => (e: React.ChangeEvent<HTMLInputElement>) => onChange({ ...form, [name]: e.target.value });
  return (
    <div className="grid gap-2 sm:grid-cols-[9rem_1fr_1fr]">
      <div className="space-y-1">
        <Label htmlFor={`${idPrefix}-day`} className="text-xs">Dia</Label>
        <Input id={`${idPrefix}-day`} type="date" value={form.readingDate} onChange={text("readingDate")} disabled={countersLocked} />
      </div>
      <div className="space-y-1">
        <Label htmlFor={`${idPrefix}-mono`} className="text-xs">Contador a preto</Label>
        <Input id={`${idPrefix}-mono`} inputMode="numeric" value={form.mono} onChange={text("mono")} disabled={countersLocked} />
      </div>
      <div className="space-y-1">
        <Label htmlFor={`${idPrefix}-color`} className="text-xs">Contador a cores</Label>
        <Input id={`${idPrefix}-color`} inputMode="numeric" value={form.color} onChange={text("color")} placeholder="Só nas de cores" disabled={countersLocked} />
      </div>
      <div className="space-y-1 sm:col-span-3">
        <Label htmlFor={`${idPrefix}-notes`} className="text-xs">Notas</Label>
        <Input id={`${idPrefix}-notes`} value={form.notes} maxLength={1000} onChange={text("notes")} placeholder="Ex.: estimada, lida por telefone" />
      </div>
    </div>
  );
}

function ReadingRow({ reading, canWrite }: { reading: MeterReading; canWrite: boolean }) {
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState<ReadingForm>(() => formOf(reading));
  const changed = () => {
    queryClient.invalidateQueries({ queryKey: ["meter-readings"] });
    queryClient.invalidateQueries({ queryKey: ["contracts"] });
  };
  const save = useMutation({
    mutationFn: () =>
      updateReading(
        reading.id,
        reading.locked
          ? { notes: form.notes.trim() || null }
          : { readingDate: form.readingDate, mono: counter(form.mono), color: form.color.trim() ? counter(form.color) : null, notes: form.notes.trim() || null },
      ),
    onSuccess: () => {
      setEditing(false);
      changed();
    },
  });
  const remove = useMutation({ mutationFn: () => deleteReading(reading.id), onSuccess: changed });
  const valid = reading.locked || (!!form.readingDate && validCounter(form.mono) && (!form.color.trim() || validCounter(form.color)));
  if (editing) {
    return (
      <li className="space-y-2 rounded-md border border-border p-2">
        <ReadingFields form={form} onChange={setForm} idPrefix={`r-${reading.id}`} countersLocked={reading.locked} />
        {reading.locked && <p className="text-xs text-muted-foreground">Usada num período fechado: só as notas mudam (reabre o período para corrigir os contadores).</p>}
        {save.isError && <p className="text-sm text-red-600">{errorMessage(save.error, "Não foi possível corrigir a leitura.")}</p>}
        <div className="flex gap-2">
          <Button type="button" size="sm" disabled={!valid || save.isPending} onClick={() => save.mutate()}>
            Guardar
          </Button>
          <Button type="button" variant="outline" size="sm" onClick={() => { setEditing(false); setForm(formOf(reading)); }}>
            Cancelar
          </Button>
        </div>
      </li>
    );
  }
  return (
    <li className="flex items-start justify-between gap-2 text-sm">
      <div>
        <span className="font-medium tabular-nums">{formatDay(reading.readingDate)}</span>
        <span className="ml-2 tabular-nums">
          preto {formatCount(reading.mono)}
          {reading.color !== null && ` · cores ${formatCount(reading.color)}`}
        </span>
        {reading.locked && <Badge className="ml-2 border-violet-200 bg-violet-50 text-violet-800">Num período fechado</Badge>}
        <span className="block text-xs text-muted-foreground">
          {reading.notes && `${reading.notes} · `}
          {reading.createdBy?.name ?? "—"}
        </span>
        {remove.isError && <span className="block text-sm text-red-600">{errorMessage(remove.error, "Não foi possível apagar.")}</span>}
      </div>
      {canWrite && (
        <span className="flex shrink-0 gap-1">
          <Button type="button" variant="outline" size="sm" onClick={() => setEditing(true)} aria-label={`Corrigir a leitura de ${formatDay(reading.readingDate)}`}>
            Corrigir
          </Button>
          {!reading.locked && (
            <Button type="button" variant="outline" size="sm" disabled={remove.isPending} onClick={() => remove.mutate()} aria-label={`Apagar a leitura de ${formatDay(reading.readingDate)}`}>
              Apagar
            </Button>
          )}
        </span>
      )}
    </li>
  );
}

/**
 * Leituras do contador na ficha do equipamento (Fase 9b): registar (área «Equipamentos»), a lista paginada (mais
 * recentes primeiro) e os contratos do equipamento. Os contadores nunca descem; as usadas num período fechado ficam presas.
 */
export function MeterReadingsCard({ equipmentId }: { equipmentId: string }) {
  const queryClient = useQueryClient();
  const canWrite = useCanWrite("equipment");
  const [form, setForm] = useState<ReadingForm>(() => formOf());
  const readings = usePagedList(["meter-readings", equipmentId], (cursor) => listReadings(equipmentId, { cursor, limit: 10 }));
  const contracts = usePagedList(["contracts", "list", "equipment", equipmentId], (cursor) => listContracts({ equipmentId, cursor, limit: 5 }));
  const add = useMutation({
    mutationFn: () => createReading(equipmentId, { readingDate: form.readingDate, mono: counter(form.mono), color: form.color.trim() ? counter(form.color) : null, notes: form.notes.trim() || null }),
    onSuccess: () => {
      setForm(formOf());
      queryClient.invalidateQueries({ queryKey: ["meter-readings"] });
      queryClient.invalidateQueries({ queryKey: ["contracts"] });
    },
  });
  const valid = !!form.readingDate && validCounter(form.mono) && (!form.color.trim() || validCounter(form.color));
  return (
    <Card>
      <CardHeader>
        <CardTitle>Contratos e leituras</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="space-y-1">
          {contracts.items.length === 0 && !contracts.isLoading && <p className="text-sm text-muted-foreground">Não está em nenhum contrato.</p>}
          <ul className="space-y-1">
            {contracts.items.map((c) => (
              <li key={c.id} className="flex flex-wrap items-center gap-2 text-sm">
                <Link to={`/contratos/${c.id}`} className="hover:underline">
                  <span className="mr-1 font-mono text-xs text-muted-foreground">{c.code}</span>
                  {c.title}
                </Link>
                <ContractStateBadge state={c.state} />
              </li>
            ))}
          </ul>
          <LoadMore shown={contracts.items.length} hasMore={contracts.hasNextPage} loading={contracts.isFetchingNextPage} onMore={() => contracts.fetchNextPage()} noun={["contrato", "contratos"]} />
        </div>
        {canWrite && (
          <form
            className="space-y-2 rounded-md border border-border p-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (valid) add.mutate();
            }}
          >
            <ReadingFields form={form} onChange={setForm} idPrefix="nr" />
            {add.isError && <p className="text-sm text-red-600">{errorMessage(add.error, "Não foi possível registar a leitura.")}</p>}
            <Button type="submit" size="sm" disabled={!valid || add.isPending}>
              {add.isPending ? "A registar..." : "Registar leitura"}
            </Button>
          </form>
        )}
        {readings.items.length === 0 && !readings.isLoading && <p className="text-sm text-muted-foreground">Sem leituras.</p>}
        <ul className="space-y-2">
          {readings.items.map((r) => (
            <ReadingRow key={`${r.id}-${r.locked}`} reading={r} canWrite={canWrite} />
          ))}
        </ul>
        <LoadMore shown={readings.items.length} hasMore={readings.hasNextPage} loading={readings.isFetchingNextPage} onMore={() => readings.fetchNextPage()} noun={["leitura", "leituras"]} />
      </CardContent>
    </Card>
  );
}
