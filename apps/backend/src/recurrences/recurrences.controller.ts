import { Body, Controller, Delete, Get, Param, Put, Query, UseGuards } from "@nestjs/common";
import { JwtAuthGuard } from "../auth/guards/jwt-auth.guard";
import { RolesGuard } from "../auth/guards/roles.guard";
import { WriteArea } from "../auth/decorators/roles.decorator";
import { CurrentUser } from "../auth/decorators/current-user.decorator";
import { ModuleGuard } from "../modules/module.guard";
import { RequireModule } from "../modules/require-module.decorator";
import { RecurrencesService } from "./recurrences.service";
import { QueryRecurrencesDto, RecurrenceInputDto } from "./dto/recurrence.dto";
import { ScopesService } from "../auth/scopes.service";
import { Viewer } from "../auth/read-scopes";

/**
 * Tarefas recorrentes (módulo `recorrentes`, Fase 9d). Ver é para todos; configurar e parar, para quem escreve tarefas
 * (área «Trabalho diário»).
 */
@UseGuards(JwtAuthGuard, RolesGuard, ModuleGuard)
@RequireModule("recorrentes")
@WriteArea("dailyWork")
@Controller()
export class RecurrencesController {
  constructor(
    private readonly recurrences: RecurrencesService,
    private readonly scopes: ScopesService,
  ) {}

  /** A repetição de uma tarefa fora do âmbito de leitura (Fase 10b2) não existe para quem pede: `404`. */
  private assertTask(user: Viewer, id: string) {
    return this.scopes.assertVisible(user, "TASK", id, "Tarefa não encontrada");
  }

  @Get("task-recurrences")
  findPage(@Query() query: QueryRecurrencesDto, @CurrentUser() user: Viewer) {
    return this.recurrences.findPage(query, user);
  }

  @Put("tasks/:id/recurrence")
  async configure(@Param("id") id: string, @Body() dto: RecurrenceInputDto, @CurrentUser() user: Viewer) {
    await this.assertTask(user, id);
    return this.recurrences.configure(id, dto, user.userId);
  }

  @Delete("tasks/:id/recurrence")
  async stop(@Param("id") id: string, @CurrentUser() user: Viewer) {
    await this.assertTask(user, id);
    return this.recurrences.stop(id, user.userId);
  }
}
