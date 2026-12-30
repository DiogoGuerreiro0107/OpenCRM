import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { PIN_STATE_LABEL, clockTime, getMyClockPin, removeMyClockPin, setMyClockPin } from "@/lib/timeclock-api";
import { errorMessage } from "@/lib/errors";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogHeader, DialogTitle } from "@/components/ui/dialog";

const dayTime = (iso: string) => `${new Date(iso).toLocaleDateString("pt-PT", { timeZone: "Europe/Lisbon" })} ${clockTime(iso)}`;

/**
 * O meu PIN do quiosque (Fase 10e3): só aparece a quem está num quiosque ativo ou já tem PIN. Só a própria pessoa o
 * define, com a password da conta; a gestão do ponto só o pode desbloquear ou tirar.
 */
export function ClockPinCard({ openOnStart = false }: { openOnStart?: boolean }) {
  const queryClient = useQueryClient();
  const mine = useQuery({ queryKey: ["timeclock", "pin"], queryFn: getMyClockPin });
  const [editing, setEditing] = useState(openOnStart);
  const remove = useMutation({ mutationFn: removeMyClockPin, onSuccess: () => queryClient.invalidateQueries({ queryKey: ["timeclock", "pin"] }) });
  const data = mine.data;
  if (!data || (!data.pin && data.kiosks.length === 0)) return null;
  const pin = data.pin;

  return (
    <section className="flex flex-wrap items-center gap-3 rounded-lg border border-border p-4 text-sm" aria-label="PIN do quiosque">
      <div className="min-w-60 flex-1 space-y-1">
        <p className="font-semibold">PIN do quiosque</p>
        <p className="text-muted-foreground">
          {data.kiosks.length > 0 ? `Para registar o ponto no quiosque ${data.kiosks.map((k) => `«${k.name}»`).join(", ")}.` : "Não estás em nenhum quiosque ativo."}{" "}
          {pin ? `Definido em ${dayTime(pin.setAt)}.` : "Ainda não tens PIN."}
        </p>
        {pin && pin.state !== "OK" && (
          <p className="text-amber-900" role="alert">
            {PIN_STATE_LABEL[pin.state]}
            {pin.state === "LOCKED" && pin.lockedUntil ? ` (até às ${clockTime(pin.lockedUntil)})` : ""}, depois de {pin.failedAttempts} tentativas erradas. Se não foste tu, define
            outro PIN.
          </p>
        )}
        {remove.isError && <p className="text-red-700">{errorMessage(remove.error, "Não foi possível tirar o PIN.")}</p>}
      </div>
      <div className="flex gap-2">
        <Button
          size="sm"
          onClick={() => {
            remove.reset();
            setEditing(true);
          }}
        >
          {pin ? "Mudar o PIN" : "Definir o PIN"}
        </Button>
        {pin && (
          <Button
            size="sm"
            variant="outline"
            disabled={remove.isPending}
            onClick={() => {
              if (window.confirm("Tirar o teu PIN? Deixas de poder registar o ponto no quiosque até definires outro.")) remove.mutate();
            }}
          >
            Tirar o PIN
          </Button>
        )}
      </div>
      {editing && <PinDialog hasPin={!!pin} onClose={() => setEditing(false)} />}
    </section>
  );
}

function PinDialog({ hasPin, onClose }: { hasPin: boolean; onClose: () => void }) {
  const queryClient = useQueryClient();
  const [password, setPassword] = useState("");
  const [pin, setPin] = useState("");
  const [repeat, setRepeat] = useState("");
  const [local, setLocal] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: () => setMyClockPin({ password, pin }),
    onSuccess: (data) => {
      queryClient.setQueryData(["timeclock", "pin"], data);
      onClose();
    },
  });

  return (
    <Dialog open onClose={onClose} className="max-w-md">
      <DialogHeader>
        <DialogTitle>{hasPin ? "Mudar o PIN do quiosque" : "Definir o PIN do quiosque"}</DialogTitle>
      </DialogHeader>
      <form
        className="space-y-3 text-sm"
        onSubmit={(e) => {
          e.preventDefault();
          setLocal(null);
          if (pin !== repeat) return setLocal("Os dois PIN não são iguais");
          save.mutate();
        }}
      >
        <p className="text-muted-foreground">
          De 4 a 8 algarismos, sem serem todos iguais nem uma sequência (como 1234). Não o digas a ninguém: quem o souber pode registar o ponto por ti. Ao fim de 5 tentativas erradas
          seguidas, o PIN fica bloqueado 15 minutos; ao fim de 10, até o mudares.
        </p>
        <div className="space-y-1">
          <Label htmlFor="pin-password">A tua password</Label>
          <Input id="pin-password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
        </div>
        <div className="space-y-1">
          <Label htmlFor="pin-new">PIN novo</Label>
          <Input id="pin-new" type="password" inputMode="numeric" autoComplete="off" maxLength={8} value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ""))} required />
        </div>
        <div className="space-y-1">
          <Label htmlFor="pin-repeat">Repete o PIN</Label>
          <Input id="pin-repeat" type="password" inputMode="numeric" autoComplete="off" maxLength={8} value={repeat} onChange={(e) => setRepeat(e.target.value.replace(/\D/g, ""))} required />
        </div>
        {(local || save.isError) && <p className="text-red-700">{local ?? errorMessage(save.error, "Não foi possível guardar o PIN.")}</p>}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose}>
            Cancelar
          </Button>
          <Button type="submit" disabled={save.isPending}>
            Guardar
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
