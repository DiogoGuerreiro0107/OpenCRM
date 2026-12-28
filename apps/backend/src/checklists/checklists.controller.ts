import { Body, Controller, Delete, Get, Param, Patch, Post, Put, UseGuards } from "@nestjs/common";
import { JwtAuthGuard } from "../auth/guards/jwt-auth.guard";
import { RolesGuard } from "../auth/guards/roles.guard";
import { WriteArea, WriteRoles } from "../auth/decorators/roles.decorator";
import { CurrentUser } from "../auth/decorators/current-user.decorator";
import { ADMIN_ONLY } from "../auth/permissions";
import { Audit } from "../audit/audit.decorator";
import { ModuleGuard } from "../modules/module.guard";
import { RequireModule } from "../modules/require-module.decorator";
import { ChecklistsService } from "./checklists.service";
import { ChecklistLabelDto, ChecklistTemplateDto, UpdateChecklistItemDto } from "./dto/checklist.dto";
import { ScopesService } from "../auth/scopes.service";
import { Viewer } from "../auth/read-scopes";

/** Modelos das checklists, por tipo de tarefa (Fase 9e): todos leem; só o Administrador configura, como os tipos. */
@UseGuards(JwtAuthGuard, RolesGuard, ModuleGuard)
@RequireModule("checklists")
@WriteRoles(...ADMIN_ONLY)
@Controller("work-item-types/:id/checklist")
export class ChecklistTemplatesController {
  constructor(private readonly checklists: ChecklistsService) {}

  @Get()
  get(@Param("id") id: string) {
    return this.checklists.getTemplate(id);
  }

  @Audit("work_item_type.checklist_updated", { target: "work_item_type", fields: ["required"] })
  @Put()
  set(@Param("id") id: string, @Body() dto: ChecklistTemplateDto) {
    return this.checklists.setTemplate(id, dto);
  }
}

/** Checklist de uma tarefa (Fase 9e): ver é para todos; mexer, para quem escreve tarefas (área «Trabalho diário»). */
@UseGuards(JwtAuthGuard, RolesGuard, ModuleGuard)
@RequireModule("checklists")
@WriteArea("dailyWork")
@Controller("tasks/:id/checklist")
export class TaskChecklistsController {
  constructor(
    private readonly checklists: ChecklistsService,
    private readonly scopes: ScopesService,
  ) {}

  /** A checklist de uma tarefa fora do âmbito de leitura (Fase 10b2) não existe para quem pede: `404`. */
  private assertTask(user: Viewer, id: string) {
    return this.scopes.assertVisible(user, "TASK", id, "Tarefa não encontrada");
  }

  @Get()
  async get(@Param("id") id: string, @CurrentUser() user: Viewer) {
    await this.assertTask(user, id);
    return this.checklists.getForTask(id);
  }

  @Post()
  async add(@Param("id") id: string, @Body() dto: ChecklistLabelDto, @CurrentUser() user: Viewer) {
    await this.assertTask(user, id);
    return this.checklists.addItem(id, dto.label);
  }

  @Patch(":itemId")
  async update(@Param("id") id: string, @Param("itemId") itemId: string, @Body() dto: UpdateChecklistItemDto, @CurrentUser() user: Viewer) {
    await this.assertTask(user, id);
    return this.checklists.updateItem(id, itemId, dto, user.userId);
  }

  @Delete(":itemId")
  async remove(@Param("id") id: string, @Param("itemId") itemId: string, @CurrentUser() user: Viewer) {
    await this.assertTask(user, id);
    return this.checklists.removeItem(id, itemId);
  }
}
