import { Body, Controller, Get, HttpCode, HttpStatus, Post, Query, Req, UseGuards } from "@nestjs/common";
import type { Request } from "express";
import { JwtAuthGuard } from "../auth/guards/jwt-auth.guard";
import { RolesGuard } from "../auth/guards/roles.guard";
import { WriteArea } from "../auth/decorators/roles.decorator";
import { CurrentUser } from "../auth/decorators/current-user.decorator";
import { Audit } from "../audit/audit.decorator";
import { ModuleGuard } from "../modules/module.guard";
import { RequireModule } from "../modules/require-module.decorator";
import { CompareDuplicatesQueryDto, DismissDuplicatesDto, DuplicatesQueryDto, MergeDuplicatesDto } from "./dto/duplicates.dto";
import { DuplicatesService } from "./duplicates.service";
import { Viewer } from "../auth/read-scopes";

type Actor = { userId: string };
const idsOf = (q: CompareDuplicatesQueryDto) => q.ids.split(",").map((s) => s.trim()).filter(Boolean);

/**
 * Duplicados de empresas e contactos (Fase 9k2, núcleo). Ver e comparar: quem vê os registos; juntar e «não são
 * duplicados»: a área de escrita de cada tipo. A junção regista-a o serviço (sabe o que passou para onde).
 */
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller("duplicates")
export class DuplicatesController {
  constructor(private readonly duplicates: DuplicatesService) {}

  @Get("companies")
  companies(@Query() query: DuplicatesQueryDto) {
    return this.duplicates.list("companies", query);
  }

  @Get("companies/compare")
  compareCompanies(@Query() query: CompareDuplicatesQueryDto) {
    return this.duplicates.compare("companies", idsOf(query));
  }

  @Post("companies/merge")
  @HttpCode(HttpStatus.OK)
  @WriteArea("companies")
  @Audit("company.merged", { recordedByService: true })
  mergeCompanies(@Body() dto: MergeDuplicatesDto, @CurrentUser() user: Actor, @Req() req: Request) {
    return this.duplicates.merge("companies", dto, { actorId: user.userId, ip: req.ip ?? null });
  }

  @Post("companies/dismiss")
  @HttpCode(HttpStatus.OK)
  @WriteArea("companies")
  @Audit("company.not_duplicates", { target: "company", fields: ["ids"] })
  dismissCompanies(@Body() dto: DismissDuplicatesDto, @CurrentUser() user: Actor) {
    return this.duplicates.dismiss("companies", dto.ids, user.userId);
  }

  @Get("contacts")
  contacts(@Query() query: DuplicatesQueryDto) {
    return this.duplicates.list("contacts", query);
  }

  @Get("contacts/compare")
  compareContacts(@Query() query: CompareDuplicatesQueryDto) {
    return this.duplicates.compare("contacts", idsOf(query));
  }

  @Post("contacts/merge")
  @HttpCode(HttpStatus.OK)
  @WriteArea("contacts")
  @Audit("contact.merged", { recordedByService: true })
  mergeContacts(@Body() dto: MergeDuplicatesDto, @CurrentUser() user: Actor, @Req() req: Request) {
    return this.duplicates.merge("contacts", dto, { actorId: user.userId, ip: req.ip ?? null });
  }

  @Post("contacts/dismiss")
  @HttpCode(HttpStatus.OK)
  @WriteArea("contacts")
  @Audit("contact.not_duplicates", { target: "contact", fields: ["ids"] })
  dismissContacts(@Body() dto: DismissDuplicatesDto, @CurrentUser() user: Actor) {
    return this.duplicates.dismiss("contacts", dto.ids, user.userId);
  }
}

/** Duplicados de leads (Fase 9k2): pedem o módulo das leads. */
@UseGuards(JwtAuthGuard, RolesGuard, ModuleGuard)
@RequireModule("leads")
@Controller("duplicates")
export class LeadDuplicatesController {
  constructor(private readonly duplicates: DuplicatesService) {}

  @Get("leads")
  leads(@Query() query: DuplicatesQueryDto, @CurrentUser() user: Viewer) {
    return this.duplicates.list("leads", query, user);
  }

  @Get("leads/compare")
  compareLeads(@Query() query: CompareDuplicatesQueryDto, @CurrentUser() user: Viewer) {
    return this.duplicates.compare("leads", idsOf(query), user);
  }

  @Post("leads/merge")
  @HttpCode(HttpStatus.OK)
  @WriteArea("leads")
  @Audit("lead.merged", { recordedByService: true })
  mergeLeads(@Body() dto: MergeDuplicatesDto, @CurrentUser() user: Viewer, @Req() req: Request) {
    return this.duplicates.merge("leads", dto, { actorId: user.userId, ip: req.ip ?? null, viewer: user });
  }

  @Post("leads/dismiss")
  @HttpCode(HttpStatus.OK)
  @WriteArea("leads")
  @Audit("lead.not_duplicates", { target: "lead", fields: ["ids"] })
  dismissLeads(@Body() dto: DismissDuplicatesDto, @CurrentUser() user: Viewer) {
    return this.duplicates.dismiss("leads", dto.ids, user.userId, user);
  }
}
