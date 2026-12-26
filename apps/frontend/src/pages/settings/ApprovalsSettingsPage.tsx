import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { ApprovalEntity, ApprovalPolicy } from "@opencrm/shared-types";
import { listApprovalPolicies, updateApprovalPolicy } from "@/lib/approvals-api";
import { listCustomFields } from "@/lib/custom-fields-api";
import { useModuleEnabled } from "@/lib/useModules";
import { useCanWrite } from "@/lib/useCanWrite";
import { errorMessage } from "@/lib/errors";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";

const TITLE: Record<ApprovalEntity, string> = { PROPOSAL: "Propostas", ORDER: "Encomendas" };
const MODULE: Record<ApprovalEntity, "propostas" | "encomendas"> = { PROPOSAL: "propostas", ORDER: "encomendas" };

/** Número do campo (vazio = sem condição). */
const parse = (v: string) => (v.trim() === "" ? null : Number(v.replace(",", ".")));

function PolicyCard({ policy, canEdit }: { policy: ApprovalPolicy; canEdit: boolean }) {
  const queryClient = useQueryClient();
  const type = policy.entityType;
  const moduleOn = useModuleEnabled(MODULE[type]);
  const [amount, setAmount] = useState("");
  const [margin, setMargin] = useState("");
  const [flag, setFlag] = useState("");
  const [self, setSelf] = useState(false);
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    setAmount(policy.amountAbove === null ? "" : String(policy.amountAbove));
    setMargin(policy.marginBelow === null ? "" : String(policy.marginBelow));
    setFlag(policy.flagField?.id ?? "");
    setSelf(policy.selfApproval);
  }, [policy]);
  const fields = useQuery({ queryKey: ["custom-fields", type], queryFn: () => listCustomFields(type) });
  const booleans = (fields.data ?? []).filter((f) => f.fieldType === "BOOLEAN");
  const save = useMutation({
    mutationFn: () =>
      updateApprovalPolicy(type, {
        amountAbove: parse(amount),
        ...(type === "PROPOSAL" ? { marginBelow: parse(margin) } : {}),
        flagFieldId: flag || null,
        selfApproval: self,
      }),
    onSuccess: () => {
      setSaved(true);
      queryClient.invalidateQueries({ queryKey: ["approvals"] });
    },
  });
  const invalid = [amount, type === "PROPOSAL" ? margin : ""].some((v) => v.trim() !== "" && !Number.isFinite(parse(v)));
  return (
    <Card>
      <CardHeader>
        <CardTitle>{TITLE[type]}</CardTitle>
      </CardHeader>
      <CardContent>
        {!moduleOn && <p className="mb-3 text-sm text-amber-800">O módulo «{TITLE[type]}» está desligado: esta regra não se aplica.</p>}
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            setSaved(false);
            if (!invalid) save.mutate();
          }}
        >
          <p className="text-sm text-muted-foreground">
            Pede aprovação quando se cumpre <strong>qualquer</strong> das condições preenchidas (vazias não contam).{" "}
            {type === "PROPOSAL" ? "A proposta pede-a ao ser dada como preparada e só se envia aprovada." : "A encomenda só se confirma aprovada; as que chegam pela API com «confirmar» ficam em rascunho com o pedido feito."}
          </p>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <Label htmlFor={`amount-${type}`}>Valor sem IVA acima de (€)</Label>
              <Input id={`amount-${type}`} inputMode="decimal" value={amount} disabled={!canEdit} onChange={(e) => setAmount(e.target.value)} placeholder="Sem limite" />
              {type === "PROPOSAL" && <p className="text-xs text-muted-foreground">O valor do contrato: o pagamento único mais as mensalidades × a duração (sem duração, uma mensalidade).</p>}
            </div>
            {type === "PROPOSAL" && (
              <div className="space-y-1">
                <Label htmlFor={`margin-${type}`}>Margem abaixo de (%)</Label>
                <Input id={`margin-${type}`} inputMode="decimal" value={margin} disabled={!canEdit} onChange={(e) => setMargin(e.target.value)} placeholder="Sem mínimo" />
                <p className="text-xs text-muted-foreground">Sobre o valor do contrato; uma proposta sem custos não conta.</p>
              </div>
            )}
            <div className="space-y-1 sm:col-span-2">
              <Label htmlFor={`flag-${type}`}>Campo sim/não a «sim»</Label>
              <Select id={`flag-${type}`} value={flag} disabled={!canEdit} onChange={(e) => setFlag(e.target.value)} className="max-w-sm">
                <option value="">Nenhum</option>
                {booleans.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.fieldLabel}
                  </option>
                ))}
              </Select>
              <p className="text-xs text-muted-foreground">
                Um campo personalizado sim/não {type === "PROPOSAL" ? "das propostas" : "das encomendas"}. Com uma fórmula (Configurações › Campos personalizados) faz qualquer
                regra: por exemplo, «o cliente tem dívidas» ou «tem um produto da categoria X».
              </p>
            </div>
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={self} disabled={!canEdit} onChange={(e) => setSelf(e.target.checked)} />
            Quem pediu pode aprovar o próprio pedido (se tiver a área «Aprovações»)
          </label>
          {invalid && <p className="text-sm text-red-600">Escreve um número (ou deixa vazio).</p>}
          {save.isError && <p className="text-sm text-red-600">{errorMessage(save.error, "Não foi possível gravar.")}</p>}
          {saved && !save.isPending && <p className="text-sm text-green-700">Gravado.</p>}
          {canEdit && (
            <Button type="submit" disabled={save.isPending || invalid}>
              {save.isPending ? "A gravar..." : "Gravar"}
            </Button>
          )}
        </form>
      </CardContent>
    </Card>
  );
}

/** Configurações › Aprovações (Fase 9h): a regra das propostas e a das encomendas. */
export function ApprovalsSettingsPage() {
  const canEdit = useCanWrite("approvals");
  const { data, isLoading, isError } = useQuery({ queryKey: ["approvals", "policies"], queryFn: listApprovalPolicies });
  return (
    <div className="max-w-3xl space-y-4">
      <h1 className="text-2xl font-semibold">Aprovações</h1>
      <p className="text-sm text-muted-foreground">
        As regras que pedem aprovação antes de enviar uma proposta ou confirmar uma encomenda. Quem aprova é quem tem a área «Aprovações» (Configurações › Permissões).
      </p>
      {isLoading && <p className="text-muted-foreground">A carregar...</p>}
      {isError && <p className="text-sm text-red-600">Não foi possível carregar as regras.</p>}
      {data?.map((p) => <PolicyCard key={p.entityType} policy={p} canEdit={canEdit} />)}
    </div>
  );
}
