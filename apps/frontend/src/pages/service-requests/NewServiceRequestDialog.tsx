import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { ServiceRequest, TaskPriority } from "@opencrm/shared-types";
import { createServiceRequest, REPLY_MAX_LENGTH, TITLE_MAX_LENGTH, type CreateServiceRequestInput } from "@/lib/service-requests-api";
import { PRIORITY_LABELS } from "@/lib/sla-api";
import { useAuth } from "@/lib/AuthContext";
import { errorMessage } from "@/lib/errors";
import { CompanyPicker, ContactPicker, UserPicker } from "@/components/pickers";
import { Button } from "@/components/ui/button";
import { Dialog, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";

/** Sem os vazios: a API recusa um email vazio. */
function clean(input: CreateServiceRequestInput): CreateServiceRequestInput {
  return Object.fromEntries(Object.entries(input).filter(([, v]) => typeof v !== "string" || v.trim() !== "")) as CreateServiceRequestInput;
}

/**
 * Registar um pedido à mão (Fase 10h2): uma chamada ou alguém ao balcão. O que o cliente pediu fica como a primeira
 * mensagem; com o email do cliente, responde-se por email.
 */
export function NewServiceRequestDialog({ onClose, onCreated }: { onClose: () => void; onCreated: (r: ServiceRequest) => void }) {
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const [form, setForm] = useState<CreateServiceRequestInput>({ channel: "PHONE", title: "", body: "", priority: "NORMAL", assigneeId: user?.id });
  const [contactLabel, setContactLabel] = useState<string | undefined>();
  const [companyLabel, setCompanyLabel] = useState<string | undefined>();
  const set = (patch: Partial<CreateServiceRequestInput>) => setForm((f) => ({ ...f, ...patch }));
  const create = useMutation({
    mutationFn: () => createServiceRequest(clean(form)),
    onSuccess: (r) => {
      queryClient.invalidateQueries({ queryKey: ["service-requests"] });
      queryClient.invalidateQueries({ queryKey: ["tasks"] });
      onCreated(r);
    },
  });
  return (
    <Dialog open onClose={onClose}>
      <DialogHeader>
        <DialogTitle>Novo pedido</DialogTitle>
      </DialogHeader>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          create.mutate();
        }}
      >
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1">
            <Label htmlFor="nsr-channel">Canal</Label>
            <Select id="nsr-channel" value={form.channel} onChange={(e) => set({ channel: e.target.value as CreateServiceRequestInput["channel"] })}>
              <option value="PHONE">Telefone</option>
              <option value="COUNTER">Balcão</option>
            </Select>
          </div>
          <div className="space-y-1">
            <Label htmlFor="nsr-priority">Prioridade</Label>
            <Select id="nsr-priority" value={form.priority} onChange={(e) => set({ priority: e.target.value as TaskPriority })}>
              {Object.entries(PRIORITY_LABELS).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </Select>
          </div>
        </div>
        <div className="space-y-1">
          <Label htmlFor="nsr-title">Título *</Label>
          <Input id="nsr-title" required maxLength={TITLE_MAX_LENGTH} value={form.title} onChange={(e) => set({ title: e.target.value })} />
        </div>
        <div className="space-y-1">
          <Label htmlFor="nsr-body">O que o cliente pediu</Label>
          <Textarea id="nsr-body" rows={3} maxLength={REPLY_MAX_LENGTH} value={form.body} onChange={(e) => set({ body: e.target.value })} />
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1">
            <Label htmlFor="nsr-company">Empresa</Label>
            <CompanyPicker
              id="nsr-company"
              value={form.companyId ?? ""}
              selectedLabel={companyLabel}
              onChange={(v, option) => {
                set({ companyId: v || undefined });
                setCompanyLabel(option?.name);
              }}
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="nsr-contact">Contacto</Label>
            <ContactPicker
              id="nsr-contact"
              value={form.contactId ?? ""}
              selectedLabel={contactLabel}
              companyId={form.companyId ?? null}
              onChange={(v, option) => {
                set({ contactId: v || undefined });
                setContactLabel(option?.name);
              }}
            />
          </div>
        </div>
        <p className="text-xs text-muted-foreground">Sem contacto nem empresa, o CRM procura-os pelo email ou pelo telefone do cliente.</p>
        <div className="grid gap-3 sm:grid-cols-3">
          <div className="space-y-1">
            <Label htmlFor="nsr-name">Nome do cliente</Label>
            <Input id="nsr-name" maxLength={200} value={form.customerName ?? ""} onChange={(e) => set({ customerName: e.target.value })} />
          </div>
          <div className="space-y-1">
            <Label htmlFor="nsr-email">Email</Label>
            <Input id="nsr-email" type="email" maxLength={320} value={form.customerEmail ?? ""} onChange={(e) => set({ customerEmail: e.target.value })} />
          </div>
          <div className="space-y-1">
            <Label htmlFor="nsr-phone">Telefone</Label>
            <Input id="nsr-phone" maxLength={50} value={form.customerPhone ?? ""} onChange={(e) => set({ customerPhone: e.target.value })} />
          </div>
        </div>
        <p className="text-xs text-muted-foreground">Com o email, as respostas saem por email; sem ele, o pedido só tem notas.</p>
        <div className="space-y-1">
          <Label htmlFor="nsr-assignee">Responsável</Label>
          <UserPicker id="nsr-assignee" value={form.assigneeId ?? ""} allowEmpty={false} selectedLabel={form.assigneeId === user?.id ? user?.name : undefined} onChange={(v) => v && set({ assigneeId: v })} />
        </div>
        {create.isError && <p className="text-sm text-red-600">{errorMessage(create.error, "Não foi possível registar o pedido.")}</p>}
        <div className="flex gap-2">
          <Button type="submit" disabled={create.isPending || !form.title.trim()}>
            {create.isPending ? "A registar..." : "Registar pedido"}
          </Button>
          <Button type="button" variant="outline" onClick={onClose}>
            Cancelar
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
