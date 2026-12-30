import { scrollToTop } from "@/lib/utils";
import { useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { isAxiosError } from "axios";
import type { ImportConfig, ImportEntity, ImportExistingMode, ImportResult } from "@opencrm/shared-types";
import { runImport } from "@/lib/imports-api";
import { useCanWrite } from "@/lib/useCanWrite";
import { useModuleEnabled } from "@/lib/useModules";
import { errorMessage } from "@/lib/errors";
import { UserPicker } from "@/components/pickers";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";

const ENTITIES: Array<{ entity: ImportEntity; param: string; label: string; list: string; one: string; many: string }> = [
  { entity: "companies", param: "empresas", label: "Empresas", list: "/empresas", one: "empresa", many: "empresas" },
  { entity: "contacts", param: "contactos", label: "Contactos", list: "/contactos", one: "contacto", many: "contactos" },
  { entity: "leads", param: "leads", label: "Leads", list: "/leads", one: "lead", many: "leads" },
];
const QUERY_KEYS: Record<ImportEntity, string[]> = {
  companies: ["companies", "dashboard-summary", "timeline"],
  contacts: ["contacts", "companies", "dashboard-summary", "timeline"],
  leads: ["leads", "dashboard-summary", "timeline"],
};
const plural = (n: number, one: string, many: string) => `${n.toLocaleString("pt-PT")} ${n === 1 ? one : many}`;

/** O resultado de uma importação recusada (400 com o relatório). */
const resultOf = (error: unknown): ImportResult | null => {
  if (!isAxiosError(error)) return null;
  const r = (error.response?.data as { result?: ImportResult } | undefined)?.result;
  return r ?? null;
};

/**
 * Importar de CSV (Fase 9k1): escolher o tipo e o ficheiro → ligar as colunas aos campos (com exemplos) e as opções →
 * pré-visualização (contagens, erros, alterações), refeita a cada mudança → importar (tudo ou nada, só sem erros).
 */
export function ImportPage() {
  const [params, setParams] = useSearchParams();
  const queryClient = useQueryClient();
  const leadsOn = useModuleEnabled("leads");
  const allowed = {
    companies: useCanWrite("companies"),
    contacts: useCanWrite("contacts"),
    leads: useCanWrite("leads") && leadsOn,
  };
  const choices = ENTITIES.filter((e) => allowed[e.entity]);
  const current = choices.find((e) => e.param === params.get("tipo")) ?? choices[0];

  const [file, setFile] = useState<File | null>(null);
  const [config, setConfig] = useState<ImportConfig | null>(null);
  const [result, setResult] = useState<ImportResult | null>(null);
  const [done, setDone] = useState<ImportResult | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const seq = useRef(0);
  /** A configuração que veio do servidor (o mapeamento sugerido) não precisa de outra verificação. */
  const fromServer = useRef(false);

  const reset = () => {
    setFile(null);
    setConfig(null);
    setResult(null);
    setDone(null);
    preview.reset();
    apply.reset();
    if (inputRef.current) inputRef.current.value = "";
  };

  const preview = useMutation({
    mutationFn: async (input: { file: File; config: ImportConfig | null; seq: number }) => ({ seq: input.seq, result: await runImport(current!.entity, input.file, false, input.config ?? undefined) }),
    onSuccess: ({ seq: s, result: r }) => {
      if (s !== seq.current) return; // uma verificação mais recente já foi pedida
      setResult(r);
      setConfig((c) => {
        if (c) return c;
        fromServer.current = true;
        return { mapping: r.mapping, existing: r.options.existing, ownerId: r.options.ownerId, createCompanies: r.options.createCompanies };
      });
    },
  });
  const apply = useMutation({
    mutationFn: () => runImport(current!.entity, file!, true, config ?? undefined),
    onSuccess: (r) => {
      setDone(r);
      scrollToTop();
      for (const key of QUERY_KEYS[current!.entity]) queryClient.invalidateQueries({ queryKey: [key] });
    },
    onError: (err) => {
      const r = resultOf(err);
      if (r) setResult(r);
    },
  });

  // Cada mudança do ficheiro, do mapeamento ou das opções volta a verificar (com uma pequena espera).
  useEffect(() => {
    if (!file || done) return;
    if (fromServer.current) {
      fromServer.current = false;
      return;
    }
    const s = ++seq.current;
    const timer = setTimeout(() => preview.mutate({ file, config, seq: s }), config ? 400 : 0);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [file, config, done]);

  if (!current) return <p className="text-sm text-muted-foreground">Não tens permissão para importar empresas, contactos nem leads.</p>;

  const report = result?.report;
  const total = report ? report.created + report.updated : 0;
  const checking = preview.isPending;
  const update = (patch: Partial<ImportConfig>) => setConfig((c) => ({ ...(c ?? {}), ...patch }));
  const setMapping = (index: number, key: string | null) => {
    const mapping = [...(config?.mapping ?? result?.mapping ?? [])];
    mapping[index] = key;
    update({ mapping });
  };

  return (
    <div className="max-w-5xl space-y-4">
      <div>
        <h1 className="text-2xl font-semibold">Importar de CSV</h1>
        <p className="text-sm text-muted-foreground">
          Empresas, contactos e leads de outro sistema (por exemplo, a exportação do Bitrix24) ou de uma folha de cálculo guardada como CSV. Primeiro vês o que vai acontecer; só
          se importa um ficheiro sem erros, e é tudo ou nada.
        </p>
      </div>

      {done ? (
        <Card>
          <CardHeader>
            <CardTitle>Importação feita</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            <p>
              {plural(done.report.created, `${current.one} criad${current.entity === "contacts" ? "o" : "a"}`, `${current.many} criad${current.entity === "contacts" ? "os" : "as"}`)}
              {done.report.updated > 0 && `, ${done.report.updated.toLocaleString("pt-PT")} atualizad${current.entity === "contacts" ? "os" : "as"}`}
              {done.report.skipped > 0 && `, ${done.report.skipped.toLocaleString("pt-PT")} já existiam (saltad${current.entity === "contacts" ? "os" : "as"})`}
              {done.report.unchanged > 0 && `, ${done.report.unchanged.toLocaleString("pt-PT")} sem alterações`}.
            </p>
            {done.report.newCompanies.length > 0 && <p>Empresas criadas para os contactos: {done.report.newCompanies.join(", ")}.</p>}
            <div className="flex gap-2">
              <Button asChild>
                <Link to={current.list}>Ver {current.label.toLowerCase()}</Link>
              </Button>
              <Button variant="outline" onClick={reset}>
                Importar outro ficheiro
              </Button>
            </div>
          </CardContent>
        </Card>
      ) : (
        <>
          <Card>
            <CardHeader>
              <CardTitle>1. O ficheiro</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="flex flex-wrap items-end gap-3">
                <div className="space-y-1">
                  <Label htmlFor="imp-entity">Importar</Label>
                  <Select
                    id="imp-entity"
                    className="w-44"
                    value={current.param}
                    onChange={(e) => {
                      reset();
                      setParams({ tipo: e.target.value }, { replace: true });
                    }}
                  >
                    {choices.map((c) => (
                      <option key={c.param} value={c.param}>
                        {c.label}
                      </option>
                    ))}
                  </Select>
                </div>
                <div className="space-y-1">
                  <Label htmlFor="imp-file">Ficheiro CSV</Label>
                  <input
                    ref={inputRef}
                    id="imp-file"
                    type="file"
                    accept=".csv,text/csv,text/plain"
                    className="block text-sm file:mr-3 file:rounded-md file:border file:border-border file:bg-background file:px-3 file:py-1.5 file:text-sm"
                    onChange={(e) => {
                      const f = e.target.files?.[0] ?? null;
                      setConfig(null);
                      setResult(null);
                      apply.reset();
                      setFile(f);
                    }}
                  />
                </div>
              </div>
              <p className="text-xs text-muted-foreground">
                Com cabeçalho na primeira linha; separador e codificação detetados sozinhos (UTF-8 ou a do Excel). No máximo 20 000 linhas e 10 MB. No Excel: «Guardar como» → «CSV (separado por
                vírgulas)».
              </p>
              {preview.isError && !result && <p className="text-sm text-red-600">{errorMessage(preview.error, "Não foi possível ler o ficheiro.")}</p>}
              {result && (
                <p className="text-sm text-muted-foreground">
                  {plural(result.file.rowCount, "linha", "linhas")}, {result.file.headers.length} colunas · separador «{result.file.delimiter}» · {result.file.encoding}
                </p>
              )}
            </CardContent>
          </Card>

          {result && config && (
            <Card>
              <CardHeader>
                <CardTitle>2. Colunas e opções</CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                <table className="w-full text-sm">
                  <thead className="text-left text-xs text-muted-foreground">
                    <tr>
                      <th className="pb-1 font-medium">Coluna do ficheiro</th>
                      <th className="pb-1 font-medium">Exemplos</th>
                      <th className="pb-1 font-medium">Campo do CRM</th>
                    </tr>
                  </thead>
                  <tbody>
                    {result.file.headers.map((header, i) => (
                      <tr key={i} className="border-t border-border align-top">
                        <td className="py-1.5 pr-2 font-medium">{header || <span className="text-muted-foreground">(sem nome)</span>}</td>
                        <td className="max-w-xs py-1.5 pr-2 text-xs text-muted-foreground">
                          {result.file.samples[i]?.length ? result.file.samples[i].map((s, j) => <div key={j} className="truncate">{s}</div>) : "—"}
                        </td>
                        <td className="py-1.5">
                          <Select aria-label={`Campo para a coluna ${header || i + 1}`} className="h-9 w-64 py-1" value={config.mapping?.[i] ?? ""} onChange={(e) => setMapping(i, e.target.value || null)}>
                            <option value="">— não importar —</option>
                            {result.fields.map((f) => (
                              <option key={f.key} value={f.key}>
                                {f.label}
                                {f.required ? " (obrigatório)" : ""}
                              </option>
                            ))}
                          </Select>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <p className="text-xs text-muted-foreground">O nome e as observações podem vir de várias colunas (juntam-se por esta ordem). Uma célula vazia nunca apaga o que já está no CRM.</p>

                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-1">
                    <Label htmlFor="imp-existing">Se já existir</Label>
                    <Select id="imp-existing" value={config.existing ?? "skip"} onChange={(e) => update({ existing: e.target.value as ImportExistingMode })}>
                      <option value="skip">Saltar (não mexer)</option>
                      <option value="update">Atualizar com as colunas que têm valor</option>
                    </Select>
                    <p className="text-xs text-muted-foreground">
                      {current.entity === "companies"
                        ? "Mesma empresa: o mesmo NIF; sem NIF, o mesmo nome."
                        : current.entity === "contacts"
                          ? "Mesmo contacto: o mesmo email; sem email, o mesmo nome na mesma empresa."
                          : "Mesma lead: o mesmo email; sem email, o mesmo telefone. As convertidas não se mexem."}
                    </p>
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="imp-owner">Responsável por omissão</Label>
                    <UserPicker id="imp-owner" value={config.ownerId ?? ""} onChange={(id) => update({ ownerId: id || null })} emptyLabel="Nenhum" />
                    <p className="text-xs text-muted-foreground">Para as linhas novas sem responsável no ficheiro.</p>
                  </div>
                </div>
                {current.entity === "contacts" && (
                  <label className="flex items-center gap-2 text-sm">
                    <input type="checkbox" checked={config.createCompanies ?? true} onChange={(e) => update({ createCompanies: e.target.checked })} />
                    Criar as empresas que não existem (pelo nome da coluna da empresa)
                  </label>
                )}
                {current.entity === "leads" && <p className="text-xs text-muted-foreground">As leads importadas não correm as automações de «lead criada» (nem a tarefa de primeiro contacto).</p>}
              </CardContent>
            </Card>
          )}

          {result && report && (
            <Card>
              <CardHeader>
                <CardTitle>3. O que vai acontecer {checking && <span className="text-sm font-normal text-muted-foreground">(a verificar...)</span>}</CardTitle>
              </CardHeader>
              <CardContent className="space-y-4 text-sm">
                <ul className="flex flex-wrap gap-x-6 gap-y-1">
                  <li>
                    <span className="font-semibold tabular-nums">{report.created.toLocaleString("pt-PT")}</span> {report.created === 1 ? "novo" : "novos"}
                  </li>
                  <li>
                    <span className="font-semibold tabular-nums">{report.updated.toLocaleString("pt-PT")}</span> {report.updated === 1 ? "atualizado" : "atualizados"}
                  </li>
                  <li>
                    <span className="font-semibold tabular-nums">{report.skipped.toLocaleString("pt-PT")}</span> {report.skipped === 1 ? "já existe (saltado)" : "já existem (saltados)"}
                  </li>
                  <li>
                    <span className="font-semibold tabular-nums">{report.unchanged.toLocaleString("pt-PT")}</span> sem alterações
                  </li>
                  <li className={report.errorCount > 0 ? "text-red-700" : ""}>
                    <span className="font-semibold tabular-nums">{report.errorCount.toLocaleString("pt-PT")}</span> {report.errorCount === 1 ? "erro" : "erros"}
                  </li>
                </ul>
                {report.newCompanies.length > 0 && (
                  <p>
                    Empresas a criar para os contactos ({report.newCompanies.length}): {report.newCompanies.slice(0, 20).join(", ")}
                    {report.newCompanies.length > 20 ? "..." : ""}
                  </p>
                )}

                {report.errors.length > 0 && (
                  <div className="space-y-1">
                    <p className="font-medium text-red-700">Erros (corrige o ficheiro ou o mapeamento)</p>
                    <table className="w-full">
                      <thead className="text-left text-xs text-muted-foreground">
                        <tr>
                          <th className="w-16 pb-1 font-medium">Linha</th>
                          <th className="w-40 pb-1 font-medium">Coluna</th>
                          <th className="pb-1 font-medium">Erro</th>
                        </tr>
                      </thead>
                      <tbody>
                        {report.errors.map((e, i) => (
                          <tr key={i} className="border-t border-border align-top">
                            <td className="py-1 tabular-nums">{e.row ?? "—"}</td>
                            <td className="py-1 pr-2">{e.column ?? "—"}</td>
                            <td className="py-1">{e.message}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    {report.errorCount > report.errors.length && <p className="text-xs text-muted-foreground">e mais {report.errorCount - report.errors.length} erros.</p>}
                  </div>
                )}

                {report.changes.length > 0 && (
                  <div className="space-y-1">
                    <p className="font-medium">Alterações</p>
                    <table className="w-full">
                      <thead className="text-left text-xs text-muted-foreground">
                        <tr>
                          <th className="w-16 pb-1 font-medium">Linha</th>
                          <th className="pb-1 font-medium">Nome</th>
                          <th className="pb-1 font-medium">O que acontece</th>
                        </tr>
                      </thead>
                      <tbody>
                        {report.changes.map((c) => (
                          <tr key={c.row} className="border-t border-border align-top">
                            <td className="py-1 tabular-nums">{c.row}</td>
                            <td className="py-1 pr-2">{c.name}</td>
                            <td className="py-1">{c.action === "created" ? "novo" : `atualiza: ${c.fields.join(", ")}`}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    {report.changeCount > report.changes.length && <p className="text-xs text-muted-foreground">e mais {report.changeCount - report.changes.length}.</p>}
                  </div>
                )}

                {apply.isError && <p className="text-amber-700">{errorMessage(apply.error, "Não foi possível importar.")}</p>}
                <div className="flex justify-end gap-2">
                  <Button variant="outline" onClick={reset}>
                    Recomeçar
                  </Button>
                  <Button disabled={checking || apply.isPending || report.errorCount > 0 || total === 0} onClick={() => apply.mutate()}>
                    {apply.isPending ? "A importar..." : total > 0 ? `Importar ${plural(total, current.one, current.many)}` : "Nada a importar"}
                  </Button>
                </div>
              </CardContent>
            </Card>
          )}
        </>
      )}
    </div>
  );
}
