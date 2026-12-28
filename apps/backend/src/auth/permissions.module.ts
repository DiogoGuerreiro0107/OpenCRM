import { Global, Module } from "@nestjs/common";
import { PermissionsController } from "./permissions.controller";
import { PermissionsService } from "./permissions.service";
import { ScopesService } from "./scopes.service";

/**
 * Global: o RolesGuard (usado em todos os controllers) e os serviços consultam as permissões configuráveis; os serviços
 * das áreas com âmbito de leitura (Fase 10b1) consultam o `ScopesService`.
 */
@Global()
@Module({
  controllers: [PermissionsController],
  providers: [PermissionsService, ScopesService],
  exports: [PermissionsService, ScopesService],
})
export class PermissionsModule {}
