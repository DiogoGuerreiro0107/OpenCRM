import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post, UseGuards } from "@nestjs/common";
import { IsUUID } from "class-validator";
import { JwtAuthGuard } from "../auth/guards/jwt-auth.guard";
import { RolesGuard } from "../auth/guards/roles.guard";
import { Roles, WriteRoles } from "../auth/decorators/roles.decorator";
import { CurrentUser } from "../auth/decorators/current-user.decorator";
import { ADMIN_ONLY } from "../auth/permissions";
import { Audit } from "../audit/audit.decorator";
import { PersonalDataService } from "./personal-data.service";

export class OffboardDto {
  @IsUUID()
  reassignToId!: string;
}

/** Dados pessoais dos colaboradores (Fase 10c1): saída, exportação e anonimização. Só o Administrador. */
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(...ADMIN_ONLY)
@WriteRoles(...ADMIN_ONLY)
@Controller("users")
export class PersonalDataController {
  constructor(private readonly personalData: PersonalDataService) {}

  /** O que passaria para outra pessoa na saída, e as regras que a referem. */
  @Get(":id/offboarding")
  offboarding(@Param("id") id: string) {
    return this.personalData.offboardingPreview(id);
  }

  @Audit("user.offboarded", { target: "user", recordedByService: true })
  @Post(":id/offboard")
  @HttpCode(HttpStatus.OK)
  offboard(@CurrentUser() user: { userId: string }, @Param("id") id: string, @Body() dto: OffboardDto) {
    return this.personalData.offboard(user.userId, id, dto.reassignToId);
  }

  @Get(":id/personal-data")
  exportUser(@CurrentUser() user: { userId: string }, @Param("id") id: string) {
    return this.personalData.exportUser(user.userId, id);
  }

  @Audit("user.anonymized", { target: "user", recordedByService: true })
  @Post(":id/anonymize")
  @HttpCode(HttpStatus.OK)
  anonymize(@CurrentUser() user: { userId: string }, @Param("id") id: string) {
    return this.personalData.anonymize(user.userId, id);
  }
}
