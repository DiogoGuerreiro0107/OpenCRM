import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, Patch, Post, Query, UseGuards } from "@nestjs/common";
import { JwtAuthGuard } from "../auth/guards/jwt-auth.guard";
import { RolesGuard } from "../auth/guards/roles.guard";
import { Roles } from "../auth/decorators/roles.decorator";
import { ADMIN_ONLY } from "../auth/permissions";
import { Audit } from "../audit/audit.decorator";
import { ModuleGuard } from "../modules/module.guard";
import { RequireModule } from "../modules/require-module.decorator";
import { EmailIntakeService } from "./email-intake.service";
import {
  EmailIntakeRuleDto,
  MoveEmailIntakeRuleDto,
  QueryEmailIntakeLogDto,
  QueryEmailIntakeMessagesDto,
  UpdateEmailIntakeRuleDto,
} from "./dto/email-intake.dto";
import { Viewer } from "../auth/read-scopes";
import { CurrentUser } from "../auth/decorators/current-user.decorator";

const AUDITED = ["name", "active", "accountId", "recipient", "subjectContains", "knownSendersOnly", "target", "taskTypeId", "assigneeId"];

/**
 * Entrada por email (módulo `entrada-email`, Fase 9f). As regras e o registo das entradas são configuração: só o
 * Administrador. Os emails de uma ficha veem-se como a ficha (todos).
 */
@UseGuards(JwtAuthGuard, RolesGuard, ModuleGuard)
@RequireModule("entrada-email")
@Controller("email-intake")
export class EmailIntakeController {
  constructor(private readonly intake: EmailIntakeService) {}

  /** As caixas de email (só o endereço), para escolher a caixa de uma regra. */
  @Get("accounts")
  @Roles(...ADMIN_ONLY)
  accounts() {
    return this.intake.accounts();
  }

  @Get("rules")
  @Roles(...ADMIN_ONLY)
  listRules() {
    return this.intake.listRules();
  }

  @Post("rules")
  @Roles(...ADMIN_ONLY)
  @Audit("email_intake_rule.created", { target: "email_intake_rule", fields: AUDITED })
  createRule(@Body() dto: EmailIntakeRuleDto) {
    return this.intake.createRule(dto);
  }

  @Patch("rules/:id")
  @Roles(...ADMIN_ONLY)
  @Audit("email_intake_rule.updated", { target: "email_intake_rule", fields: AUDITED })
  updateRule(@Param("id") id: string, @Body() dto: UpdateEmailIntakeRuleDto) {
    return this.intake.updateRule(id, dto);
  }

  @Delete("rules/:id")
  @Roles(...ADMIN_ONLY)
  @Audit("email_intake_rule.deleted", { target: "email_intake_rule" })
  removeRule(@Param("id") id: string) {
    return this.intake.removeRule(id);
  }

  @Post("rules/:id/move")
  @HttpCode(HttpStatus.OK)
  @Roles(...ADMIN_ONLY)
  @Audit("email_intake_rule.moved", { target: "email_intake_rule", fields: ["direction"] })
  moveRule(@Param("id") id: string, @Body() dto: MoveEmailIntakeRuleDto) {
    return this.intake.moveRule(id, dto.direction);
  }

  @Get("log")
  @Roles(...ADMIN_ONLY)
  findLog(@Query() query: QueryEmailIntakeLogDto) {
    return this.intake.findLog(query);
  }

  @Post("log/:id/retry")
  @HttpCode(HttpStatus.OK)
  @Roles(...ADMIN_ONLY)
  @Audit("email_intake.retried", { target: "email_intake" })
  retry(@Param("id") id: string) {
    return this.intake.retry(id);
  }

  @Get("messages")
  messages(@Query() query: QueryEmailIntakeMessagesDto, @CurrentUser() user: Viewer) {
    return this.intake.messagesFor(query, user);
  }
}
