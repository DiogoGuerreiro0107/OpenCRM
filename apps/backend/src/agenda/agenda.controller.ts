import { Controller, Get, Query, UseGuards } from "@nestjs/common";
import { JwtAuthGuard } from "../auth/guards/jwt-auth.guard";
import { RolesGuard } from "../auth/guards/roles.guard";
import { WriteRoles } from "../auth/decorators/roles.decorator";
import { ADMIN_ONLY } from "../auth/permissions";
import { AgendaService } from "./agenda.service";
import { QueryAgendaDto } from "./agenda.dto";
import { CurrentUser } from "../auth/decorators/current-user.decorator";
import { Viewer } from "../auth/read-scopes";

/**
 * Agenda (Fase 2d): só leitura, para todos os utilizadores com sessão; as leads só as que cada um vê (Fase 10b1).
 * Não tem escrita; o `@WriteRoles` fica para uma rota de escrita futura não nascer aberta.
 */
@UseGuards(JwtAuthGuard, RolesGuard)
@WriteRoles(...ADMIN_ONLY)
@Controller("agenda")
export class AgendaController {
  constructor(private readonly agenda: AgendaService) {}

  @Get()
  find(@Query() query: QueryAgendaDto, @CurrentUser() user: Viewer) {
    return this.agenda.find(query, user);
  }
}
