import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post, Put, UseGuards } from "@nestjs/common";
import { Type } from "class-transformer";
import { ArrayMaxSize, IsArray, IsInt, IsString, ValidateIf, ValidateNested } from "class-validator";
import { JwtAuthGuard } from "../auth/guards/jwt-auth.guard";
import { RolesGuard } from "../auth/guards/roles.guard";
import { Roles, WriteRoles } from "../auth/decorators/roles.decorator";
import { CurrentUser } from "../auth/decorators/current-user.decorator";
import { ADMIN_ONLY } from "../auth/permissions";
import { Audit } from "../audit/audit.decorator";
import { ModuleGuard } from "../modules/module.guard";
import { RequireModule } from "../modules/require-module.decorator";
import { ClientDataService } from "./client-data.service";
import { RetentionService } from "./retention.service";

/** Dados pessoais de um contacto (Fase 10c2): exportar e anonimizar. Só o Administrador. */
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(...ADMIN_ONLY)
@WriteRoles(...ADMIN_ONLY)
@Controller("contacts")
export class ContactDataController {
  constructor(private readonly clientData: ClientDataService) {}

  @Get(":id/personal-data")
  exportContact(@CurrentUser() user: { userId: string }, @Param("id") id: string) {
    return this.clientData.exportContact(user.userId, id);
  }

  @Audit("contact.anonymized", { target: "contact", recordedByService: true })
  @Post(":id/anonymize")
  @HttpCode(HttpStatus.OK)
  anonymize(@CurrentUser() user: { userId: string }, @Param("id") id: string) {
    return this.clientData.anonymizeContact(user.userId, id);
  }
}

/** Dados pessoais de uma lead (Fase 10c2): exportar e anonimizar. Só o Administrador, com o módulo das leads ligado. */
@UseGuards(JwtAuthGuard, RolesGuard, ModuleGuard)
@RequireModule("leads")
@Roles(...ADMIN_ONLY)
@WriteRoles(...ADMIN_ONLY)
@Controller("leads")
export class LeadDataController {
  constructor(private readonly clientData: ClientDataService) {}

  @Get(":id/personal-data")
  exportLead(@CurrentUser() user: { userId: string }, @Param("id") id: string) {
    return this.clientData.exportLead(user.userId, id);
  }

  @Audit("lead.anonymized", { target: "lead", recordedByService: true })
  @Post(":id/anonymize")
  @HttpCode(HttpStatus.OK)
  anonymize(@CurrentUser() user: { userId: string }, @Param("id") id: string) {
    return this.clientData.anonymizeLead(user.userId, id);
  }
}

export class RetentionItemDto {
  @IsString()
  category!: string;

  /** Dias; null = nunca. */
  @ValidateIf((o: RetentionItemDto) => o.days !== null)
  @IsInt()
  days!: number | null;
}

export class UpdateRetentionDto {
  @IsArray()
  @ArrayMaxSize(20)
  @ValidateNested({ each: true })
  @Type(() => RetentionItemDto)
  settings!: RetentionItemDto[];
}

/** Prazos de conservação (Fase 10c2). Só o Administrador. */
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(...ADMIN_ONLY)
@WriteRoles(...ADMIN_ONLY)
@Controller("privacy/retention")
export class RetentionController {
  constructor(private readonly retention: RetentionService) {}

  @Get()
  list() {
    return this.retention.list();
  }

  @Audit("retention.updated", { target: "retention", recordedByService: true })
  @Put()
  update(@CurrentUser() user: { userId: string }, @Body() dto: UpdateRetentionDto) {
    return this.retention.update(user.userId, dto.settings);
  }
}
