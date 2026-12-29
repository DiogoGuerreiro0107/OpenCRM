import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { LeaveBalanceRow, LeavePolicy, LeaveScope } from "@opencrm/shared-types";
import { LEAVE_KIND_LABEL, adjustLeave, closeYear, formatDay, formatLeaveDays, getLeaveBalances, getLeaveLedger, getLeavePolicy, getYearClose, grantLeave } from "@/lib/leave-api";
import { errorMessage } from "@/lib/errors";
import { Button } from "@/components/ui/button";
import { Dialog, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { currentYear, useManagesLeave } from "./leave-ui";

/**
 * Saldos das férias de um ano (Fase 10d1): o direito, os acertos, o gozado, o pendente e o disponível de cada pessoa.
 * A gestão atribui os dias do ano e faz acertos; cada linha abre os movimentos (que não se alteram nem se apagam).
 * Fase 10d3: o transporte de um ano para o seguinte, o que caducou e o fecho do ano.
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
  const [closing, setClosing] = useState(false);
  const rows = data?.rows ?? [];
  const ended = year < currentYear();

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
        {manages && ended && (
          <Button variant="outline" onClick={() => setClosing(true)}>
            Fechar o ano {year}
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
              <th className="px-3 py-2 text-right font-medium" title="Do ano anterior (+) ou para o ano seguinte (−)">
                Transporte
              </th>
              <th className="px-3 py-2 text-right font-medium">Caducados</th>
              <th className="px-3 py-2 text-right font-medium">Saldo</th>
              <th className="px-3 py-2 text-right font-medium">Pendentes</th>
              <th className="px-3 py-2 text-right font-medium">Disponíveis</th>
              <th className="px-3 py-2" />
            </tr>
          </thead>
          <tbody>
            {isLoading && (
              <tr>
                <td colSpan={10} className="px-4 py-6 text-center text-muted-foreground">
                  A carregar...
                </td>
              </tr>
            )}
            {!isLoading && rows.length === 0 && (
              <tr>
                <td colSpan={10} className="px-4 py-6 text-center text-muted-foreground">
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
                <td className="px-3 py-2 text-right tabular-nums">{r.carriedIn - r.carriedOut ? formatNum(r.carriedIn - r.carriedOut, true) : ""}</td>
                <td className="px-3 py-2 text-right tabular-nums">{r.expired ? formatNum(r.expired) : ""}</td>
                <td className="px-3 py-2 text-right font-medium tabular-nums">
                  {formatNum(r.balance)}
                  {r.expiring && (
                    <div className="whitespace-nowrap text-xs font-normal text-amber-800">
                      {formatNum(r.expiring.days)} caducam a {formatDay(r.expiring.on)}
                    </div>
                  )}
                </td>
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
      {granting && <GrantDialog year={year} onClose={() => setGranting(false)} />}
      {closing && <CloseYearDialog year={year} onClose={() => setClosing(false)} />}
      {adjusting && <AdjustDialog year={year} row={adjusting} onClose={() => setAdjusting(null)} />}
      {ledgerOf && <LedgerDialog year={year} row={ledgerOf} onClose={() => setLedgerOf(null)} />}
    </div>
  );
}

const formatNum = (n: number, signed = false) => `${signed && n > 0 ? "+" : ""}${n.toLocaleString("pt-PT", { maximumFractionDigits: 1 })}`;

/**
 * Os dias do primeiro ano (Fase 10d3), como no servidor: os dias por mês completo desde a admissão até ao fim do ano,
 * até ao máximo; `null` = entrou antes desse ano (os dias da política); 0 = entrou depois.
 */
export function firstYearDays(hiredOn: string, year: number, policy: Pick<LeavePolicy, "firstYearDaysPerMonth" | "firstYearMaxDays">) {
  const [y, m, d] = hiredOn.split("-").map(Number);
  if (y < year) return null;
  if (y > year) return 0;
  const months = (d === 1 ? 13 : 12) - m;
  return Math.min(policy.firstYearMaxDays, Math.floor(policy.firstYearDaysPerMonth * months * 2) / 2);
}

/**
 * Atribuir os dias do ano a quem ainda não os tem. Cada pessoa com o seu número: por omissão, o da política, ou o do
 * primeiro ano pela data de admissão (que se guarda na pessoa).
 */
function GrantDialog({ year, onClose }: { year: number; onClose: () => void }) {
  const queryClient = useQueryClient();
  const { data } = useQuery({ queryKey: ["leave", "balances", year, "all"], queryFn: () => getLeaveBalances(year, "all") });
  const { data: policy } = useQuery({ queryKey: ["leave", "policy"], queryFn: getLeavePolicy });
  const missing = (data?.rows ?? []).filter((r) => r.granted === null && r.user.active);
  const [days, setDays] = useState<Record<string, string>>({});
  const [hired, setHired] = useState<Record<string, string>>({});
  const [skip, setSkip] = useState<Set<string>>(new Set());
  const hiredOf = (r: LeaveBalanceRow) => hired[r.user.id] ?? r.hiredOn ?? "";
  const proposal = (r: LeaveBalanceRow) => {
    const h = hiredOf(r);
    if (!policy || !/^\d{4}-\d{2}-\d{2}$/.test(h)) return policy?.annualDays ?? r.proposedGrant;
    return firstYearDays(h, year, policy) ?? policy.annualDays;
  };
  const daysOf = (r: LeaveBalanceRow) => days[r.user.id] ?? String(proposal(r)).replace(".", ",");
  const grant = useMutation({
    mutationFn: () =>
      grantLeave(
        year,
        missing
          .filter((r) => !skip.has(r.user.id))
          .map((r) => ({
            userId: r.user.id,
            days: Number(daysOf(r).replace(",", ".")),
            ...(r.user.id in hired ? { hiredOn: hired[r.user.id] || null } : {}),
          })),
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
        <p className="text-muted-foreground">
          O direito do ano atribui-se uma vez por pessoa; depois, as correções fazem-se com acertos. Com a data de admissão, propõe os dias do primeiro ano
          {policy && ` (${formatNum(policy.firstYearDaysPerMonth)} por mês completo, até ${formatNum(policy.firstYearMaxDays)})`}.
        </p>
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
                  type="date"
                  aria-label={`Admissão de ${r.user.name}`}
                  title="Data de admissão"
                  className="w-40"
                  value={hiredOf(r)}
                  onChange={(e) => {
                    setHired((h) => ({ ...h, [r.user.id]: e.target.value }));
                    // Mudar a admissão volta a propor os dias.
                    setDays((d) => {
                      const next = { ...d };
                      delete next[r.user.id];
                      return next;
                    });
                  }}
                  disabled={skip.has(r.user.id)}
                />
                <Input
                  aria-label={`Dias de ${r.user.name}`}
                  className="w-24 text-right"
                  inputMode="decimal"
                  value={daysOf(r)}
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

/**
 * Fechar um ano acabado (Fase 10d3): o saldo positivo de cada pessoa passa para o ano seguinte, até ao máximo da
 * política, e o resto caduca. Quem tem pedidos pendentes nesse ano fica por fechar. Fechar outra vez não duplica.
 */
function CloseYearDialog({ year, onClose }: { year: number; onClose: () => void }) {
  const queryClient = useQueryClient();
  const { data, isLoading, error } = useQuery({ queryKey: ["leave", "year-close", year], queryFn: () => getYearClose(year) });
  const close = useMutation({
    mutationFn: () => closeYear(year),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["leave"] }),
  });
  const rows = (data?.rows ?? []).filter((r) => r.carry || r.lapse || r.pending);
  const carry = rows.reduce((t, r) => t + r.carry, 0);
  const lapse = rows.reduce((t, r) => t + r.lapse, 0);
  const done = close.data;
  return (
    <Dialog open onClose={onClose} className="max-w-2xl">
      <DialogHeader>
        <DialogTitle>Fechar o ano {year}</DialogTitle>
      </DialogHeader>
      <div className="space-y-3 text-sm">
        {data && (
          <p className="text-muted-foreground">
            O saldo de cada pessoa passa para {year + 1}
            {data.carryOverMaxDays === null ? "" : data.carryOverMaxDays === 0 ? " — a política não transporta dias: caducam todos" : `, até ${formatLeaveDays(data.carryOverMaxDays)}; o resto caduca`}
            {data.carryOverMaxDays !== 0 && (data.carryOverUntil ? `. Os transportados gozam-se até ${formatDay(data.carryOverUntil)}; os que sobrarem caducam.` : ". Os transportados não caducam.")}{" "}
            Os movimentos ficam nos dois anos; fechar outra vez só trata o que mudou entretanto.
          </p>
        )}
        {isLoading && <p className="text-muted-foreground">A carregar...</p>}
        {error && <p className="text-red-700">{errorMessage(error, "Não foi possível ver o fecho do ano.")}</p>}
        {data && !done && (
          <>
            {rows.length === 0 ? (
              <p>Não há saldos por fechar em {year}.</p>
            ) : (
              <div className="max-h-80 overflow-y-auto">
                <table className="w-full">
                  <thead className="border-b border-border text-left text-muted-foreground">
                    <tr>
                      <th className="py-1 font-medium">Pessoa</th>
                      <th className="py-1 text-right font-medium">Saldo</th>
                      <th className="py-1 text-right font-medium">Passa para {year + 1}</th>
                      <th className="py-1 text-right font-medium">Caduca</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((r) => (
                      <tr key={r.user.id} className="border-b border-border last:border-0">
                        <td className="py-1">
                          {r.user.name}
                          {!r.user.active && <span className="text-muted-foreground"> (desativado)</span>}
                        </td>
                        <td className="py-1 text-right tabular-nums">{formatNum(r.balance)}</td>
                        {r.pending ? (
                          <td colSpan={2} className="py-1 text-right text-amber-800">
                            Fica por fechar: {r.pending} {r.pending === 1 ? "pedido pendente" : "pedidos pendentes"}
                          </td>
                        ) : (
                          <>
                            <td className="py-1 text-right tabular-nums">{r.carry ? formatNum(r.carry) : ""}</td>
                            <td className="py-1 text-right tabular-nums">{r.lapse ? formatNum(r.lapse) : ""}</td>
                          </>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {(carry > 0 || lapse > 0) && (
              <p>
                Total: <strong>{formatLeaveDays(carry)}</strong> passam para {year + 1}
                {lapse > 0 && (
                  <>
                    , <strong>{formatLeaveDays(lapse)}</strong> caducam
                  </>
                )}
                .
              </p>
            )}
          </>
        )}
        {done && (
          <p role="status">
            Ano {year} fechado: {done.closed} {done.closed === 1 ? "pessoa" : "pessoas"}, {formatLeaveDays(done.carried)} transportados
            {done.expired > 0 && `, ${formatLeaveDays(done.expired)} caducados`}.
            {done.skipped.length > 0 && ` Ficaram por fechar (com pedidos pendentes): ${done.skipped.map((s) => s.name).join(", ")}.`}
          </p>
        )}
        {close.isError && <p className="text-red-700">{errorMessage(close.error, "Não foi possível fechar o ano.")}</p>}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose}>
            {done ? "Fechar" : "Cancelar"}
          </Button>
          {!done && (
            <Button onClick={() => close.mutate()} disabled={close.isPending || !data || carry + lapse === 0}>
              Fechar o ano {year}
            </Button>
          )}
        </div>
      </div>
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
              <th className="py-1 pr-3 font-medium">Data</th>
              <th className="py-1 pr-3 font-medium">Movimento</th>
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
                <td className="whitespace-nowrap py-1 pr-3">{new Date(e.createdAt).toLocaleDateString("pt-PT")}</td>
                <td className="py-1 pr-3">{LEAVE_KIND_LABEL[e.kind]}</td>
                <td className="py-1 text-right tabular-nums">{formatNum(e.days, true)}</td>
                <td className="py-1 pl-3 text-muted-foreground">
                  {[
                    e.request && `Ausência de ${formatDay(e.request.startDate)} a ${formatDay(e.request.endDate)}`,
                    e.note,
                    e.expiresOn && `gozam-se até ${formatDay(e.expiresOn)}`,
                    e.createdBy?.name ?? (e.kind === "EXPIRE" ? "automático" : null),
                  ]
                    .filter(Boolean)
                    .join(" · ")}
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
