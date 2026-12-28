import { ServiceWarranty, WorkItemPriority } from "@prisma/client";
import { IsDateString, IsEnum, IsIn, IsOptional, IsString, Matches, MaxLength, ValidateIf } from "class-validator";
import { PageQueryDto } from "../../common/pagination";
import { ASSIGNED_TO, AssignedTo } from "../../auth/read-scopes";

/** Nova assistência (Fase 4a): a tarefa (cliente, responsável, prazo) e os dados próprios, numa só operação. */
export class CreateServiceCaseDto {
  /** Título da tarefa; sem ele, o início do problema reportado. */
  @IsOptional()
  @IsString()
  @MaxLength(200)
  title?: string;

  @IsString()
  @Matches(/\S/, { message: "Descreve o problema reportado" })
  @MaxLength(5000)
  reportedProblem!: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  brand?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  model?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  serialNumber?: string;

  /** Sem ela e com equipamento com data de garantia, calcula-se pela data (Fase 9a). */
  @IsOptional()
  @IsEnum(ServiceWarranty)
  underWarranty?: ServiceWarranty;

  /**
   * Equipamento do cliente (Fase 9a): copia a marca, o modelo e a série; sem cliente no pedido, a assistência fica com o
   * do equipamento.
   */
  @IsOptional()
  @IsString()
  equipmentId?: string;

  @IsOptional()
  @IsString()
  companyId?: string;

  @IsOptional()
  @IsString()
  contactId?: string;

  @IsOptional()
  @IsString()
  assigneeId?: string;

  @IsOptional()
  @IsDateString()
  dueDate?: string;

  @IsOptional()
  @IsEnum(WorkItemPriority)
  priority?: WorkItemPriority;
}

/** Dados próprios de uma assistência; a tarefa (passo, estado, responsável, prazo) edita-se em /tasks/:id. `null` limpa. */
export class UpdateServiceCaseDto {
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(120)
  brand?: string | null;

  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(120)
  model?: string | null;

  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(120)
  serialNumber?: string | null;

  @IsOptional()
  @IsEnum(ServiceWarranty)
  underWarranty?: ServiceWarranty;

  /** Ligar a um equipamento (Fase 9a; as mesmas regras da criação) ou, com `null`, desligar. */
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  equipmentId?: string | null;

  @IsOptional()
  @IsString()
  @Matches(/\S/, { message: "O problema reportado não pode ficar vazio" })
  @MaxLength(5000)
  reportedProblem?: string;

  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(5000)
  diagnosis?: string | null;

  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(5000)
  resolution?: string | null;
}

/** Lista paginada de assistências. */
export class QueryServiceCasesDto extends PageQueryDto {
  /** Número (AS-0012 ou 12), título, cliente, marca, modelo, série ou problema. */
  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;

  /** «open» = em aberto (pendente ou em progresso); «closed» = concluídas ou canceladas. */
  @IsOptional()
  @IsIn(["open", "closed"])
  state?: "open" | "closed";

  @IsOptional()
  @IsString()
  stepId?: string;

  @IsOptional()
  @IsString()
  assigneeId?: string;

  /** «As minhas» ou «Da minha equipa» (Fase 10b2): um filtro, que se junta ao âmbito de leitura. */
  @IsOptional()
  @IsIn(ASSIGNED_TO)
  assignedTo?: AssignedTo;

  @IsOptional()
  @IsString()
  companyId?: string;

  @IsOptional()
  @IsString()
  contactId?: string;

  /** Assistências de um equipamento (Fase 9a). */
  @IsOptional()
  @IsString()
  equipmentId?: string;

  /** SLA (Fase 9c): em aberto com algum prazo falhado, ou em risco (sem nenhum falhado). */
  @IsOptional()
  @IsIn(["AT_RISK", "BREACHED"])
  sla?: "AT_RISK" | "BREACHED";
}
