import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, Patch, Post, Query, UseGuards } from "@nestjs/common";
import { Role } from "@prisma/client";
import { JwtAuthGuard } from "../auth/guards/jwt-auth.guard";
import { RolesGuard } from "../auth/guards/roles.guard";
import { WriteArea } from "../auth/decorators/roles.decorator";
import { CurrentUser } from "../auth/decorators/current-user.decorator";
import { Audit } from "../audit/audit.decorator";
import { ModuleGuard } from "../modules/module.guard";
import { RequireModule } from "../modules/require-module.decorator";
import { ProposalsService } from "./proposals.service";
import { CreateProposalDto, CreateProposalLineDto, QueryProposalsDto, RejectProposalDto, UpdateProposalDto, UpdateProposalLineDto } from "./dto/proposal.dto";

type Actor = { userId: string; role: Role };

/**
 * Propostas internas (módulo `propostas`, Fase 8a). Ver é para todos (sem custos nem margens, exceto quem tem a área
 * «Propostas» ou «Catálogo de produtos»); escrever usa a área «Propostas». Cada mudança fica na timeline da proposta
 * (e na do negócio); aceitar, rejeitar e apagar também na auditoria.
 */
@UseGuards(JwtAuthGuard, RolesGuard, ModuleGuard)
@RequireModule("propostas")
@WriteArea("proposals")
@Controller("proposals")
export class ProposalsController {
  constructor(private readonly proposals: ProposalsService) {}

  @Get()
  findPage(@Query() query: QueryProposalsDto, @CurrentUser() user: Actor) {
    return this.proposals.findPage(query, user.role);
  }

  @Get(":id")
  findOne(@Param("id") id: string, @CurrentUser() user: Actor) {
    return this.proposals.findOne(id, user.role);
  }

  @Post()
  create(@Body() dto: CreateProposalDto, @CurrentUser() user: Actor) {
    return this.proposals.create(dto, user.userId, user.role);
  }

  @Patch(":id")
  update(@Param("id") id: string, @Body() dto: UpdateProposalDto, @CurrentUser() user: Actor) {
    return this.proposals.update(id, dto, user.userId, user.role);
  }

  @Delete(":id")
  @HttpCode(HttpStatus.NO_CONTENT)
  @Audit("proposal.deleted", { target: "proposal" })
  remove(@Param("id") id: string, @CurrentUser() user: Actor) {
    return this.proposals.remove(id, user.userId);
  }

  @Post(":id/lines")
  addLine(@Param("id") id: string, @Body() dto: CreateProposalLineDto, @CurrentUser() user: Actor) {
    return this.proposals.addLine(id, dto, user.userId, user.role);
  }

  @Patch(":id/lines/:lineId")
  updateLine(@Param("id") id: string, @Param("lineId") lineId: string, @Body() dto: UpdateProposalLineDto, @CurrentUser() user: Actor) {
    return this.proposals.updateLine(id, lineId, dto, user.userId, user.role);
  }

  @Delete(":id/lines/:lineId")
  removeLine(@Param("id") id: string, @Param("lineId") lineId: string, @CurrentUser() user: Actor) {
    return this.proposals.removeLine(id, lineId, user.userId, user.role);
  }

  @Post(":id/prepare")
  @HttpCode(HttpStatus.OK)
  prepare(@Param("id") id: string, @CurrentUser() user: Actor) {
    return this.proposals.prepare(id, user.userId, user.role);
  }

  @Post(":id/reopen")
  @HttpCode(HttpStatus.OK)
  reopen(@Param("id") id: string, @CurrentUser() user: Actor) {
    return this.proposals.reopen(id, user.userId, user.role);
  }

  @Post(":id/send")
  @HttpCode(HttpStatus.OK)
  send(@Param("id") id: string, @CurrentUser() user: Actor) {
    return this.proposals.send(id, user.userId, user.role);
  }

  @Post(":id/accept")
  @HttpCode(HttpStatus.OK)
  @Audit("proposal.accepted", { target: "proposal" })
  accept(@Param("id") id: string, @CurrentUser() user: Actor) {
    return this.proposals.accept(id, user.userId, user.role);
  }

  @Post(":id/reject")
  @HttpCode(HttpStatus.OK)
  @Audit("proposal.rejected", { target: "proposal", fields: ["reason"] })
  reject(@Param("id") id: string, @Body() dto: RejectProposalDto, @CurrentUser() user: Actor) {
    return this.proposals.reject(id, dto, user.userId, user.role);
  }
}
