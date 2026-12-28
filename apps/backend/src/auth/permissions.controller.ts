import { Body, Controller, Delete, Get, Param, Patch, UseGuards } from "@nestjs/common";
import { ReadScope, Role } from "@prisma/client";
import { ArrayUnique, IsArray, IsEnum } from "class-validator";
import { JwtAuthGuard } from "./guards/jwt-auth.guard";
import { RolesGuard } from "./guards/roles.guard";
import { Roles, WriteRoles } from "./decorators/roles.decorator";
import { CurrentUser } from "./decorators/current-user.decorator";
import { ADMIN_ONLY } from "./permissions";
import { PermissionsService } from "./permissions.service";
import { ScopesService } from "./scopes.service";
import { Audit } from "../audit/audit.decorator";

class SetReadScopeDto {
  @IsEnum(Role)
  role!: Role;

  @IsEnum(ReadScope)
  scope!: ReadScope;
}

class SetPermissionDto {
  @IsArray()
  @ArrayUnique()
  @IsEnum(Role, { each: true })
  roles!: Role[];
}

/**
 * Permissões de escrita configuráveis (Fase 0d). Ler as PRÓPRIAS permissões: qualquer utilizador autenticado (o
 * frontend usa-as para mostrar/esconder botões). Ver e alterar a matriz: só o Administrador, auditado.
 */
@UseGuards(JwtAuthGuard, RolesGuard)
@WriteRoles(...ADMIN_ONLY)
@Controller()
export class PermissionsController {
  constructor(
    private readonly permissions: PermissionsService,
    private readonly scopes: ScopesService,
  ) {}

  /** `hasTeam` (Fase 10b2): se há alguém abaixo da pessoa, para a interface só oferecer «Da minha equipa» a quem a tem. */
  @Get("me/permissions")
  async mine(@CurrentUser() user: { userId: string; role: Role }) {
    return {
      role: user.role,
      writeAreas: this.permissions.writeAreasFor(user.role),
      readScopes: this.scopes.readScopesFor(user.role),
      hasTeam: (await this.scopes.team(user.userId)).length > 0,
    };
  }

  /** O que cada papel vê (Fase 10b1). Declarada antes de `permissions/:area` para não ser apanhada por ela. */
  @Roles(...ADMIN_ONLY)
  @Get("permissions/read-scopes")
  readScopes() {
    return this.scopes.list();
  }

  @Audit("read_scope.updated", { target: "read_scope_area", param: "area", fields: ["role", "scope"] })
  @Patch("permissions/read-scopes/:area")
  setReadScope(@Param("area") area: string, @Body() dto: SetReadScopeDto) {
    return this.scopes.set(area, dto.role, dto.scope);
  }

  @Audit("read_scope.reset", { target: "read_scope_area", param: "area" })
  @Delete("permissions/read-scopes/:area")
  resetReadScope(@Param("area") area: string) {
    return this.scopes.reset(area);
  }

  @Roles(...ADMIN_ONLY)
  @Get("permissions")
  list() {
    return this.permissions.list();
  }

  @Audit("permission.updated", { target: "permission_area", param: "area", fields: ["roles"] })
  @Patch("permissions/:area")
  set(@Param("area") area: string, @Body() dto: SetPermissionDto) {
    return this.permissions.set(area, dto.roles);
  }

  @Audit("permission.reset", { target: "permission_area", param: "area" })
  @Delete("permissions/:area")
  reset(@Param("area") area: string) {
    return this.permissions.reset(area);
  }
}
