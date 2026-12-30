import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { getClockPolicy, updateClockPolicy } from "@/lib/timeclock-api";
import { errorMessage } from "@/lib/errors";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SchedulePeopleCard, SchedulesCard } from "./TimeClockSchedulesSettings";
import { KiosksCard, PinsCard } from "./TimeClockKioskSettings";

/**
 * Configurações › Ponto (área restrita «Ponto: gestão»): a política (10e1), os horários e os horários das pessoas (10e2),
 * os quiosques e os PIN (10e3).
 */
export function TimeClockSettingsPage() {
  const queryClient = useQueryClient();
  const { data } = useQuery({ queryKey: ["timeclock", "policy"], queryFn: getClockPolicy });
  const [maxShift, setMaxShift] = useState("");
  const [maxDays, setMaxDays] = useState("");
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    if (!data) return;
    setMaxShift(String(data.maxShiftHours));
    setMaxDays(data.correctionMaxDays === null ? "" : String(data.correctionMaxDays));
  }, [data]);
  const save = useMutation({
    mutationFn: () => updateClockPolicy({ maxShiftHours: Number(maxShift.trim()), correctionMaxDays: maxDays.trim() ? Number(maxDays.trim()) : null }),
    onSuccess: () => {
      setSaved(true);
      queryClient.invalidateQueries({ queryKey: ["timeclock"] });
    },
  });

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Ponto</h1>
        <p className="text-sm text-muted-foreground">
          As regras do registo do ponto. Os valores por omissão são uma proposta: confirma-os com quem trata dos assuntos laborais da empresa.
        </p>
      </div>
      <Card>
        <CardHeader>
          <CardTitle>Política</CardTitle>
        </CardHeader>
        <CardContent>
          <form
            className="space-y-3 text-sm"
            onSubmit={(e) => {
              e.preventDefault();
              setSaved(false);
              save.mutate();
            }}
          >
            <div className="flex flex-wrap items-center gap-3">
              <Label htmlFor="clock-max-shift" className="w-60 shrink-0">
                Duração máxima de um turno (horas)
              </Label>
              <Input id="clock-max-shift" inputMode="numeric" value={maxShift} onChange={(e) => setMaxShift(e.target.value)} className="w-20 text-right" required />
              <span className="text-muted-foreground">um turno aberto há mais tempo foi esquecido: fica com a saída por registar (de 4 a 24)</span>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <Label htmlFor="clock-max-days" className="w-60 shrink-0">
                Correções até quantos dias para trás
              </Label>
              <Input id="clock-max-days" inputMode="numeric" value={maxDays} onChange={(e) => setMaxDays(e.target.value)} className="w-20 text-right" placeholder="sem limite" />
              <span className="text-muted-foreground">o limite para os pedidos da própria pessoa; quem decide corrige qualquer dia (vazio = sem limite)</span>
            </div>
            {save.isError && <p className="text-red-700">{errorMessage(save.error, "Não foi possível guardar a política.")}</p>}
            {saved && !save.isPending && <p className="text-green-800">Guardado.</p>}
            <Button type="submit" disabled={save.isPending}>
              Guardar
            </Button>
          </form>
        </CardContent>
      </Card>
      <SchedulesCard />
      <SchedulePeopleCard />
      <KiosksCard />
      <PinsCard />
    </div>
  );
}
