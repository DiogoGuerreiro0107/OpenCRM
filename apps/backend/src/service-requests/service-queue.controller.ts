import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Patch, Post, Query, UseGuards } from "@nestjs/common";
import { JwtAuthGuard } from "../auth/guards/jwt-auth.guard";
import { RolesGuard } from "../auth/guards/roles.guard";
import { Roles } from "../auth/decorators/roles.decorator";
import { ADMIN_ONLY } from "../auth/permissions";
import { Audit } from "../audit/audit.decorator";
import { ModuleGuard } from "../modules/module.guard";
import { RequireModule } from "../modules/require-module.decorator";
import { ServiceQueueService } from "./service-queue.service";
import { AddServiceAgentDto, CreateServiceTagDto, QueryServiceTagsDto, UpdateServiceTagDto } from "./dto/service-queue.dto";

/**
 * A equipa do atendimento (Fase 10h3): configuração, só o Administrador (também para ver: só ele a gere).
 */
@UseGuards(JwtAuthGuard, RolesGuard, ModuleGuard)
@RequireModule("atendimento")
@Roles(...ADMIN_ONLY)
@Controller("service-agents")
export class ServiceAgentsController {
  constructor(private readonly queue: ServiceQueueService) {}

  @Get()
  list() {
    return this.queue.agents();
  }

  @Post()
  @Audit("service_agent.added", { target: "user", fields: ["userId"] })
  add(@Body() dto: AddServiceAgentDto) {
    return this.queue.addAgent(dto.userId.toLowerCase());
  }

  @Delete(":userId")
  @HttpCode(HttpStatus.NO_CONTENT)
  @Audit("service_agent.removed", { target: "user", param: "userId" })
  remove(@Param("userId", ParseUUIDPipe) userId: string) {
    return this.queue.removeAgent(userId);
  }
}

const TAG_FIELDS = ["name", "color", "active"];

/**
 * As etiquetas dos pedidos (Fase 10h3): ver é para quem usa o atendimento (os seletores); criar, mudar e apagar são
 * configuração, só o Administrador.
 */
@UseGuards(JwtAuthGuard, RolesGuard, ModuleGuard)
@RequireModule("atendimento")
@Controller("service-request-tags")
export class ServiceTagsController {
  constructor(private readonly queue: ServiceQueueService) {}

  @Get()
  list(@Query() q: QueryServiceTagsDto) {
    return this.queue.tags(q);
  }

  @Get(":id")
  findOne(@Param("id", ParseUUIDPipe) id: string) {
    return this.queue.tag(id);
  }

  @Post()
  @Roles(...ADMIN_ONLY)
  @Audit("service_tag.created", { target: "service_tag", fields: TAG_FIELDS })
  create(@Body() dto: CreateServiceTagDto) {
    return this.queue.createTag(dto);
  }

  @Patch(":id")
  @Roles(...ADMIN_ONLY)
  @Audit("service_tag.updated", { target: "service_tag", fields: TAG_FIELDS })
  update(@Param("id", ParseUUIDPipe) id: string, @Body() dto: UpdateServiceTagDto) {
    return this.queue.updateTag(id, dto);
  }

  @Delete(":id")
  @HttpCode(HttpStatus.NO_CONTENT)
  @Roles(...ADMIN_ONLY)
  @Audit("service_tag.deleted", { target: "service_tag" })
  remove(@Param("id", ParseUUIDPipe) id: string) {
    return this.queue.removeTag(id);
  }
}
