import { Global, Module } from "@nestjs/common";
import { EmailModule } from "../email/email.module";
import { PermissionsModule } from "../auth/permissions.module";
import { RealtimeModule } from "../realtime/realtime.module";
import { NotificationsController } from "./notifications.controller";
import { NotificationsService } from "./notifications.service";

/** Núcleo: notificações (Fase 10a). Global: as tarefas, as aprovações e as automações notificam. */
@Global()
@Module({
  imports: [EmailModule, PermissionsModule, RealtimeModule],
  controllers: [NotificationsController],
  providers: [NotificationsService],
  exports: [NotificationsService],
})
export class NotificationsModule {}
