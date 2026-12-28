import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from "@nestjs/common";
import { JwtAuthGuard } from "../auth/guards/jwt-auth.guard";
import { RolesGuard } from "../auth/guards/roles.guard";
import { WriteArea } from "../auth/decorators/roles.decorator";
import { CurrentUser } from "../auth/decorators/current-user.decorator";
import { TasksService } from "./tasks.service";
import { CreateTaskDto } from "./dto/create-task.dto";
import { UpdateTaskDto } from "./dto/update-task.dto";
import { QueryTaskBoardDto, QueryTaskCalendarDto, QueryTasksDto } from "./dto/query-tasks.dto";
import { ScopesService } from "../auth/scopes.service";
import { Viewer } from "../auth/read-scopes";

@UseGuards(JwtAuthGuard, RolesGuard)
@WriteArea("dailyWork")
@Controller("tasks")
export class TasksController {
  constructor(
    private readonly tasksService: TasksService,
    private readonly scopes: ScopesService,
  ) {}

  /** Não se liga uma tarefa a um negócio que não se vê (Fase 10b1): `404`, como se não existisse. */
  private async assertDeal(user: Viewer, dealId: string | null | undefined) {
    if (dealId) await this.scopes.assertVisible(user, "DEAL", dealId, "Negócio não encontrado");
  }

  /** Uma tarefa fora do âmbito de leitura (Fase 10b2) não existe para quem pede: `404`. */
  private assertTask(user: Viewer, id: string) {
    return this.scopes.assertVisible(user, "TASK", id, "Tarefa não encontrada");
  }

  @Get()
  findAll(@Query() query: QueryTasksDto, @CurrentUser() user: Viewer) {
    return this.tasksService.findAll(query, user);
  }

  @Get("calendar")
  findCalendar(@Query() query: QueryTaskCalendarDto, @CurrentUser() user: Viewer) {
    return this.tasksService.findCalendar(query, user);
  }

  @Get("board")
  board(@Query() query: QueryTaskBoardDto, @CurrentUser() user: Viewer) {
    return this.tasksService.board(query, user);
  }

  @Get(":id")
  async findOne(@Param("id") id: string, @CurrentUser() user: Viewer) {
    await this.assertTask(user, id);
    return this.tasksService.findOne(id);
  }

  @Post()
  async create(@Body() dto: CreateTaskDto, @CurrentUser() user: Viewer) {
    await this.assertDeal(user, dto.dealId);
    return this.tasksService.create(dto, user.userId);
  }

  @Patch(":id")
  async update(@Param("id") id: string, @Body() dto: UpdateTaskDto, @CurrentUser() user: Viewer) {
    await this.assertTask(user, id);
    await this.assertDeal(user, dto.dealId);
    return this.tasksService.update(id, dto, user.userId);
  }

  @Delete(":id")
  @HttpCode(HttpStatus.NO_CONTENT)
  async remove(@Param("id") id: string, @CurrentUser() user: Viewer) {
    await this.assertTask(user, id);
    return this.tasksService.remove(id);
  }
}
