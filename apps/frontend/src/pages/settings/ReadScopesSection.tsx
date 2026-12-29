import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { ReadScope, Role } from "@opencrm/shared-types";
import { listReadScopes, resetReadScope, setReadScope, type ReadScopeAreaView } from "@/lib/permissions-api";
import { ROLE_LABELS, ROLES } from "@/lib/roles";
import { errorMessage } from "@/lib/errors";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";

export const SCOPE_LABELS: Record<ReadScope, string> = {
  OWN: "Os seus",
  TEAM: "Da equipa",
  ALL: "Todos",
};

/**
 * O que cada papel vê (Fase 10b1): por área, os registos de que é responsável, também os da equipa (quem está abaixo
 * dele, em Utilizadores › Responsável direto), ou todos. O Administrador vê sempre tudo.
 */
export function ReadScopesSection() {
  const queryClient = useQueryClient();
  const scopes = useQuery({ queryKey: ["permissions", "read-scopes"], queryFn: listReadScopes });
  const onSuccess = () => queryClient.invalidateQueries({ queryKey: ["permissions"] });
  const update = useMutation({
    mutationFn: ({ area, role, scope }: { area: ReadScopeAreaView["area"]; role: Role; scope: ReadScope }) => setReadScope(area, role, scope),
    onSuccess,
  });
  const reset = useMutation({ mutationFn: (area: ReadScopeAreaView["area"]) => resetReadScope(area), onSuccess });
  const error = update.error ?? reset.error;
  const busy = update.isPending || reset.isPending;

  return (
    <section className="space-y-2">
      <div>
        <h2 className="text-lg font-semibold">O que cada papel vê</h2>
        <p className="text-sm text-muted-foreground">
          <strong>Os seus</strong>: os registos de que a pessoa é responsável. <strong>Da equipa</strong>: também os de quem está
          abaixo dela (o responsável direto define-se em Utilizadores). O que não se vê também não se altera. O Administrador vê
          sempre tudo nestas áreas (o ponto, área restrita, é à parte).
        </p>
      </div>
      {error && <p className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{errorMessage(error, "Não foi possível alterar.")}</p>}
      {scopes.isLoading && <p className="text-sm text-muted-foreground">A carregar...</p>}
      {scopes.data && (
        <Card>
          <CardContent className="overflow-x-auto p-0">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-border text-xs uppercase text-muted-foreground">
                <tr>
                  <th className="px-4 py-2">Área</th>
                  {ROLES.map((role) => (
                    <th key={role} className="px-2 py-2 text-center">
                      {ROLE_LABELS[role]}
                    </th>
                  ))}
                  <th className="px-4 py-2" />
                </tr>
              </thead>
              <tbody>
                {scopes.data.map((row) => (
                  <tr key={row.area} className="border-b border-border/60 align-top last:border-0">
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-2 font-medium">
                        {row.label}
                        {!row.isDefault && <Badge className="border-amber-200 bg-amber-100 text-amber-800">Alterada</Badge>}
                      </div>
                      <div className="text-xs text-muted-foreground">{row.description}</div>
                    </td>
                    {ROLES.map((role) => (
                      <td key={role} className="px-2 py-3 text-center">
                        <select
                          aria-label={`${ROLE_LABELS[role]} vê em ${row.label}`}
                          className="rounded-md border border-input bg-background px-1 py-1 text-xs"
                          value={row.scopes[role]}
                          disabled={role === "ADMINISTRADOR" || busy}
                          title={role === "ADMINISTRADOR" ? "O Administrador vê sempre tudo" : undefined}
                          onChange={(e) => update.mutate({ area: row.area, role, scope: e.target.value as ReadScope })}
                        >
                          {(Object.keys(SCOPE_LABELS) as ReadScope[]).map((s) => (
                            <option key={s} value={s}>
                              {SCOPE_LABELS[s]}
                            </option>
                          ))}
                        </select>
                      </td>
                    ))}
                    <td className="px-4 py-3 text-right">
                      {!row.isDefault && (
                        <Button variant="outline" size="sm" disabled={busy} onClick={() => reset.mutate(row.area)}>
                          Repor predefinição
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </CardContent>
        </Card>
      )}
    </section>
  );
}
