import { BadRequestException, Body, Controller, Get, HttpCode, HttpStatus, Param, Post, Put, Query, UseGuards } from "@nestjs/common";
import { ApprovalEntity, Role } from "@prisma/client";
import { JwtAuthGuard } from "../auth/guards/jwt-auth.guard";
import { RolesGuard } from "../auth/guards/roles.guard";
import { WriteArea, WriteRoles } from "../auth/decorators/roles.decorator";
import { CurrentUser } from "../auth/decorators/current-user.decorator";
import { Audit } from "../audit/audit.decorator";
import { ModuleGuard } from "../modules/module.guard";
import { RequireModule } from "../modules/require-module.decorator";
import { APPROVALS_MODULE, ApprovalsService } from "./approvals.service";
import { CreateApprovalRequestDto, DecideApprovalDto, QueryApprovalsDto, UpdateApprovalPolicyDto } from "./dto/approval.dto";

/** Pedir e cancelar: quem escreve nas propostas ou nas encomendas (a área do registo, verificada no serviço). */
const REQUESTERS: Role[] = [Role.ADMINISTRADOR, Role.COMERCIAL, Role.TECNICO, Role.BACKOFFICE, Role.FINANCEIRO];

type Actor = { userId: string; role: Role };

const entityOf = (v: string): ApprovalEntity => {
  if (v !== "PROPOSAL" && v !== "ORDER") throw new BadRequestException("Tipo inválido (PROPOSAL ou ORDER)");
  return v;
};

/**
 * Aprovações (módulo `aprovacoes`, Fase 9h). Ver é para todos; aprovar, recusar e mudar as regras usa a área
 * «Aprovações». Pedir é de quem escreve na área do registo (propostas ou encomendas); cancelar, de quem pediu ou aprova.
 */
@UseGuards(JwtAuthGuard, RolesGuard, ModuleGuard)
@RequireModule(APPROVALS_MODULE)
@WriteArea("approvals")
@Controller("approvals")
export class ApprovalsController {
  constructor(private readonly approvals: ApprovalsService) {}

  @Get()
  list(@Query() query: QueryApprovalsDto, @CurrentUser() user: Actor) {
    return this.approvals.list(query, user.userId, user.role);
  }

  @Get("count")
  async count() {
    return { pending: await this.approvals.pendingCount() };
  }

  @Get("policies")
  policies() {
    return this.approvals.policies();
  }

  @Put("policies/:entityType")
  @Audit("approvals.policy_updated", { target: "approval_policy", param: "entityType", fields: ["amountAbove", "marginBelow", "flagFieldId", "selfApproval"] })
  updatePolicy(@Param("entityType") entityType: string, @Body() dto: UpdateApprovalPolicyDto) {
    return this.approvals.updatePolicy(entityOf(entityType), dto);
  }

  @Get("check/:entityType/:id")
  check(@Param("entityType") entityType: string, @Param("id") id: string, @CurrentUser() user: Actor) {
    return this.approvals.check(entityOf(entityType), id, user.userId, user.role);
  }

  @Post()
  @WriteRoles(...REQUESTERS)
  request(@Body() dto: CreateApprovalRequestDto, @CurrentUser() user: Actor) {
    return this.approvals.request(dto.entityType, dto.entityId, dto.note || null, user.userId, user.role);
  }

  @Get(":id")
  findOne(@Param("id") id: string, @CurrentUser() user: Actor) {
    return this.approvals.findOne(id, user.userId, user.role);
  }

  @Post(":id/approve")
  @HttpCode(HttpStatus.OK)
  @Audit("approvals.approved", { target: "approval_request" })
  approve(@Param("id") id: string, @Body() dto: DecideApprovalDto, @CurrentUser() user: Actor) {
    return this.approvals.decide(id, "APPROVED", dto.note || null, user.userId, user.role);
  }

  @Post(":id/reject")
  @HttpCode(HttpStatus.OK)
  @Audit("approvals.rejected", { target: "approval_request" })
  reject(@Param("id") id: string, @Body() dto: DecideApprovalDto, @CurrentUser() user: Actor) {
    return this.approvals.decide(id, "REJECTED", dto.note || null, user.userId, user.role);
  }

  @Post(":id/cancel")
  @HttpCode(HttpStatus.OK)
  @WriteRoles(...REQUESTERS)
  @Audit("approvals.cancelled", { target: "approval_request" })
  cancel(@Param("id") id: string, @CurrentUser() user: Actor) {
    return this.approvals.cancel(id, user.userId, user.role);
  }
}
