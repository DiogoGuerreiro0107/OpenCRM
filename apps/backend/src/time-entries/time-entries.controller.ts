import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, Patch, Post, Query, UseGuards } from "@nestjs/common";
import { JwtAuthGuard } from "../auth/guards/jwt-auth.guard";
import { RolesGuard } from "../auth/guards/roles.guard";
import { WriteArea } from "../auth/decorators/roles.decorator";
import { CurrentUser } from "../auth/decorators/current-user.decorator";
import { Audit } from "../audit/audit.decorator";
import { Actor, TimeEntriesService } from "./time-entries.service";
import {
  CreateTimeEntryDto,
  DeleteTimeEntryDto,
  QueryTimeEntriesDto,
  StartTimerDto,
  StopTimerDto,
  TimeSummaryQueryDto,
  UpdateTimeEntryDto,
} from "./dto/time-entry.dto";
import { ScopesService } from "../auth/scopes.service";
import { Viewer } from "../auth/read-scopes";

/**
 * Registo de tempo (Fase 4b): as mesmas permissões das tarefas (área «trabalho do dia-a-dia»); ler é para todos. Cada
 * pessoa altera os seus registos; o Administrador, os de todos.
 */
@UseGuards(JwtAuthGuard, RolesGuard)
@WriteArea("dailyWork")
@Controller("time-entries")
export class TimeEntriesController {
  constructor(
    private readonly timeEntries: TimeEntriesService,
    private readonly scopes: ScopesService,
  ) {}

  /** O tempo de uma tarefa fora do âmbito de leitura (Fase 10b2) não existe para quem pede: `404`. */
  private assertTask(user: Viewer, workItemId: string) {
    return this.scopes.assertVisible(user, "TASK", workItemId, "Tarefa não encontrada");
  }

  @Get()
  async findPage(@Query() query: QueryTimeEntriesDto, @CurrentUser() user: Viewer) {
    if (query.workItemId) await this.assertTask(user, query.workItemId);
    return this.timeEntries.findPage(query, user);
  }

  @Get("active")
  active(@CurrentUser() user: Actor) {
    return this.timeEntries.active(user.userId);
  }

  @Get("summary")
  async summary(@Query() query: TimeSummaryQueryDto, @CurrentUser() user: Viewer) {
    await this.assertTask(user, query.workItemId);
    return this.timeEntries.summary(query.workItemId);
  }

  @Post("start")
  async start(@Body() dto: StartTimerDto, @CurrentUser() user: Viewer) {
    await this.assertTask(user, dto.workItemId);
    return this.timeEntries.start(dto, user.userId);
  }

  @Post("stop")
  @HttpCode(HttpStatus.OK)
  stop(@Body() dto: StopTimerDto, @CurrentUser() user: Actor) {
    return this.timeEntries.stop(dto, user.userId);
  }

  @Post()
  async create(@Body() dto: CreateTimeEntryDto, @CurrentUser() user: Viewer) {
    await this.assertTask(user, dto.workItemId);
    return this.timeEntries.create(dto, user.userId);
  }

  @Patch(":id")
  @Audit("time_entry.updated", { target: "time_entry", fields: ["startedAt", "endedAt", "billable", "reason"] })
  update(@Param("id") id: string, @Body() dto: UpdateTimeEntryDto, @CurrentUser() user: Actor) {
    return this.timeEntries.update(id, dto, user);
  }

  @Delete(":id")
  @HttpCode(HttpStatus.NO_CONTENT)
  @Audit("time_entry.deleted", { target: "time_entry", fields: ["reason"] })
  remove(@Param("id") id: string, @Body() dto: DeleteTimeEntryDto, @CurrentUser() user: Actor) {
    return this.timeEntries.remove(id, dto, user);
  }
}
