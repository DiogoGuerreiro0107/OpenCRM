import { Body, Controller, Delete, Get, Param, Put, Query, UseGuards } from "@nestjs/common";
import { JwtAuthGuard } from "../auth/guards/jwt-auth.guard";
import { RolesGuard } from "../auth/guards/roles.guard";
import { WriteArea } from "../auth/decorators/roles.decorator";
import { CurrentUser } from "../auth/decorators/current-user.decorator";
import { ModuleGuard } from "../modules/module.guard";
import { RequireModule } from "../modules/require-module.decorator";
import { RecurrencesService } from "./recurrences.service";
import { QueryRecurrencesDto, RecurrenceInputDto } from "./dto/recurrence.dto";

/**
 * Tarefas recorrentes (módulo `recorrentes`, Fase 9d). Ver é para todos; configurar e parar, para quem escreve tarefas
 * (área «Trabalho diário»).
 */
@UseGuards(JwtAuthGuard, RolesGuard, ModuleGuard)
@RequireModule("recorrentes")
@WriteArea("dailyWork")
@Controller()
export class RecurrencesController {
  constructor(private readonly recurrences: RecurrencesService) {}

  @Get("task-recurrences")
  findPage(@Query() query: QueryRecurrencesDto) {
    return this.recurrences.findPage(query);
  }

  @Put("tasks/:id/recurrence")
  configure(@Param("id") id: string, @Body() dto: RecurrenceInputDto, @CurrentUser() user: { userId: string }) {
    return this.recurrences.configure(id, dto, user.userId);
  }

  @Delete("tasks/:id/recurrence")
  stop(@Param("id") id: string, @CurrentUser() user: { userId: string }) {
    return this.recurrences.stop(id, user.userId);
  }
}
