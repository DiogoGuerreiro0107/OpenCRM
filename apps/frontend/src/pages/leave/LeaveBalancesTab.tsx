import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { LeaveBalanceRow, LeaveScope } from "@opencrm/shared-types";
import { LEAVE_KIND_LABEL, adjustLeave, formatDay, formatLeaveDays, getLeaveBalances, getLeaveLedger, grantLeave } from "@/lib/leave-api";
import { errorMessage } from "@/lib/errors";
import { Button } from "@/components/ui/button";
import { Dialog, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useManagesLeave } from "./leave-ui";

/**
 * Saldos das férias de um ano (Fase 10d1): o direito, os acertos, o gozado, o pendente e o disponível de cada pessoa.
 * A gestão atribui os dias do ano e faz acertos; cada linha abre os movimentos (que não se alteram nem se apagam).
 */
export function LeaveBalancesTab({ year }: { year: number }) {
  const manages = useManagesLeave();
  // Sem escolha, a gestão vê todos e os outros a equipa (as permissões chegam depois do primeiro desenho).
  const [scope, setScope] = useState<LeaveScope | null>(null);
  const effective: LeaveScope = scope === null || (!manages && scope === "all") ? (manages ? "all" : "team") : scope;
  const { data, isLoading } = useQuery({ queryKey: ["leave", "balances", year, effective], queryFn: () => getLeaveBalances(year, effective) });
  const [granting, setGranting] = useState(false);
  const [adjusting, setAdjusting] = useState<LeaveBalanceRow | null>(null);
  const [ledgerOf, setLedgerOf] = useState<LeaveBalanceRow | null>(null);
  const rows = data?.rows ?? [];

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <Select aria-label="De quem" value={effective} onChange={(e) => setScope(e.target.value as LeaveScope)} className="w-52">
          <option value="mine">Eu</option>
          <option value="team">A minha equipa</option>
          {manages && <option value="all">Todos</option>}
        </Select>
        {manages && (
          <Button variant="outline" onClick={() => setGranting(true)}>
            Atribuir os dias de {year}
          </Button>
        )}
      </div>
      <div className="overflow-x-auto rounded-lg border border-border bg-background">
        <table className="w-full text-sm">
          <thead className="border-b border-border bg-muted/40 text-left text-muted-foreground">
            <tr>
              <th className="px-3 py-2 font-medium">Pessoa</th>
              <th className="px-3 py-2 text-right font-medium">Direito</th>
              <th className="px-3 py-2 text-right font-medium">Acertos</th>
              <th className="px-3 py-2 text-right font-medium">Gozados</th>
              <th className="px-3 py-2 text-right font-medium">Saldo</th>
              <th className="px-3 py-2 text-right font-medium">Pendentes</th>
              <th className="px-3 py-2 text-right font-medium">Disponíveis</th>
              <th className="px-3 py-2" />
            </tr>
          </thead>
          <tbody>
            {isLoading && (
              <tr>
                <td colSpan={8} className="px-4 py-6 text-center text-muted-foreground">
                  A carregar...
                </td>
              </tr>
            )}
            {!isLoading && rows.length === 0 && (
              <tr>
                <td colSpan={8} className="px-4 py-6 text-center text-muted-foreground">
                  {effective === "team" ? "Ninguém está abaixo de ti na hierarquia." : "Sem pessoas."}
                </td>
              </tr>
            )}
            {rows.map((r) => (
              <tr key={r.user.id} className="border-b border-border last:border-0">
                <td className="whitespace-nowrap px-3 py-2">
                  <button className="font-medium hover:underline" onClick={() => setLedgerOf(r)}>
                    {r.user.name}
                  </button>
                  {!r.user.active && <span className="text-muted-foreground"> (desativado)</span>}
                </td>
                <td className="px-3 py-2 text-right tabular-nums">{r.granted === null ? <span className="text-muted-foreground">—</span> : formatNum(r.granted)}</td>
                <td className="px-3 py-2 text-right tabular-nums">{r.adjusted ? formatNum(r.adjusted, true) : ""}</td>
                <td className="px-3 py-2 text-right tabular-nums">{formatNum(r.used)}</td>
                <td className="px-3 py-2 text-right font-medium tabular-nums">{formatNum(r.balance)}</td>
                <td className="px-3 py-2 text-right tabular-nums">{r.pending ? formatNum(r.pending) : ""}</td>
                <td className={`px-3 py-2 text-right tabular-nums ${r.available < 0 ? "text-red-700" : ""}`}>{formatNum(r.available)}</td>
                <td className="px-3 py-2 text-right">
                  {manages && (
                    <Button size="sm" variant="outline" onClick={() => setAdjusting(r)}>
                      Acerto
                    </Button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {granting && data && <GrantDialog year={year} annualDays={data.annualDays} onClose={() => setGranting(false)} />}
      {adjusting && <AdjustDialog year={year} row={adjusting} onClose={() => setAdjusting(null)} />}
      {ledgerOf && <LedgerDialog year={year} row={ledgerOf} onClose={() => setLedgerOf(null)} />}
    </div>
  );
}

const formatNum = (n: number, signed = false) => `${signed && n > 0 ? "+" : ""}${n.toLocaleString("pt-PT", { maximumFractionDigits: 1 })}`;

/** Atribuir os dias do ano a quem ainda não os tem (cada um com o seu número; por omissão, o da política). */
function GrantDialog({ year, annualDays, onClose }: { year: number; annualDays: number; onClose: () => void }) {
  const queryClient = useQueryClient();
  const { data } = useQuery({ queryKey: ["leave", "balances", year, "all"], queryFn: () => getLeaveBalances(year, "all") });
  const missing = (data?.rows ?? []).filter((r) => r.granted === null && r.user.active);
  const [days, setDays] = useState<Record<string, string>>({});
  const [skip, setSkip] = useState<Set<string>>(new Set());
  const grant = useMutation({
    mutationFn: () =>
      grantLeave(
        year,
        missing.filter((r) => !skip.has(r.user.id)).map((r) => ({ userId: r.user.id, days: Number((days[r.user.id] ?? String(annualDays)).replace(",", ".")) })),
      ),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["leave"] });
      onClose();
    },
  });
  const chosen = missing.filter((r) => !skip.has(r.user.id)).length;
  return (
    <Dialog open onClose={onClose}>
      <DialogHeader>
        <DialogTitle>Atribuir os dias de {year}</DialogTitle>
      </DialogHeader>
      <form
        className="space-y-3 text-sm"
        onSubmit={(e) => {
          e.preventDefault();
          grant.mutate();
        }}
      >
        <p className="text-muted-foreground">O direito do ano atribui-se uma vez por pessoa; depois, as correções fazem-se com acertos.</p>
        {missing.length === 0 ? (
          <p>Todas as pessoas ativas já têm os dias de {year}.</p>
        ) : (
          <ul className="max-h-80 space-y-1 overflow-y-auto">
            {missing.map((r) => (
              <li key={r.user.id} className="flex items-center gap-2">
                <label className="flex flex-1 items-center gap-2">
                  <input
                    type="checkbox"
                    checked={!skip.has(r.user.id)}
                    onChange={(e) =>
                      setSkip((s) => {
                        const next = new Set(s);
                        if (e.target.checked) next.delete(r.user.id);
                        else next.add(r.user.id);
                        return next;
                      })
                    }
                  />
                  {r.user.name}
                </label>
                <Input
                  aria-label={`Dias de ${r.user.name}`}
                  className="w-24 text-right"
                  inputMode="decimal"
                  value={days[r.user.id] ?? String(annualDays).replace(".", ",")}
                  onChange={(e) => setDays((d) => ({ ...d, [r.user.id]: e.target.value }))}
                  disabled={skip.has(r.user.id)}
                />
              </li>
            ))}
          </ul>
        )}
        {grant.isError && <p className="text-red-700">{errorMessage(grant.error, "Não foi possível atribuir os dias.")}</p>}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose}>
            Cancelar
          </Button>
          <Button type="submit" disabled={grant.isPending || chosen === 0}>
            Atribuir ({chosen})
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

/** Um acerto ao saldo (positivo ou negativo), sempre com nota. */
function AdjustDialog({ year, row, onClose }: { year: number; row: LeaveBalanceRow; onClose: () => void }) {
  const queryClient = useQueryClient();
  const [days, setDays] = useState("");
  const [note, setNote] = useState("");
  const adjust = useMutation({
    mutationFn: () => adjustLeave({ userId: row.user.id, year, days: Number(days.replace(",", ".")), note: note.trim() }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["leave"] });
      onClose();
    },
  });
  return (
    <Dialog open onClose={onClose}>
      <DialogHeader>
        <DialogTitle>
          Acerto às férias de {year} — {row.user.name}
        </DialogTitle>
      </DialogHeader>
      <form
        className="space-y-3 text-sm"
        onSubmit={(e) => {
          e.preventDefault();
          adjust.mutate();
        }}
      >
        <p className="text-muted-foreground">Saldo atual: {formatLeaveDays(row.balance)}. Um número negativo tira dias; os meios dias escrevem-se 0,5.</p>
        <div className="space-y-1">
          <Label htmlFor="leave-adjust-days">Dias</Label>
          <Input id="leave-adjust-days" inputMode="decimal" value={days} onChange={(e) => setDays(e.target.value)} placeholder="ex.: 2 ou -1,5" required className="w-32" />
        </div>
        <div className="space-y-1">
          <Label htmlFor="leave-adjust-note">Motivo</Label>
          <Textarea id="leave-adjust-note" value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} rows={2} required />
        </div>
        {adjust.isError && <p className="text-red-700">{errorMessage(adjust.error, "Não foi possível guardar o acerto.")}</p>}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose}>
            Cancelar
          </Button>
          <Button type="submit" disabled={adjust.isPending}>
            Guardar o acerto
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

/** Os movimentos do ano de uma pessoa: direito, acertos, gozos e devoluções. */
function LedgerDialog({ year, row, onClose }: { year: number; row: LeaveBalanceRow; onClose: () => void }) {
  const { data, isLoading } = useQuery({ queryKey: ["leave", "ledger", row.user.id, year], queryFn: () => getLeaveLedger(row.user.id, year) });
  return (
    <Dialog open onClose={onClose} className="max-w-2xl">
      <DialogHeader>
        <DialogTitle>
          Movimentos de {year} — {row.user.name}
        </DialogTitle>
      </DialogHeader>
      <div className="space-y-3 text-sm">
        <table className="w-full">
          <thead className="border-b border-border text-left text-muted-foreground">
            <tr>
              <th className="py-1 font-medium">Data</th>
              <th className="py-1 font-medium">Movimento</th>
              <th className="py-1 text-right font-medium">Dias</th>
              <th className="py-1 pl-3 font-medium">Detalhe</th>
            </tr>
          </thead>
          <tbody>
            {isLoading && (
              <tr>
                <td colSpan={4} className="py-3 text-center text-muted-foreground">
                  A carregar...
                </td>
              </tr>
            )}
            {!isLoading && (data ?? []).length === 0 && (
              <tr>
                <td colSpan={4} className="py-3 text-center text-muted-foreground">
                  Sem movimentos neste ano.
                </td>
              </tr>
            )}
            {(data ?? []).map((e) => (
              <tr key={e.id} className="border-b border-border last:border-0 align-top">
                <td className="py-1">{new Date(e.createdAt).toLocaleDateString("pt-PT")}</td>
                <td className="py-1">{LEAVE_KIND_LABEL[e.kind]}</td>
                <td className="py-1 text-right tabular-nums">{formatNum(e.days, true)}</td>
                <td className="py-1 pl-3 text-muted-foreground">
                  {[e.request && `Ausência de ${formatDay(e.request.startDate)} a ${formatDay(e.request.endDate)}`, e.note, e.createdBy?.name].filter(Boolean).join(" · ")}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <p>
          Saldo: <strong>{formatLeaveDays(row.balance)}</strong>
        </p>
        <div className="flex justify-end">
          <Button variant="outline" onClick={onClose}>
            Fechar
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
