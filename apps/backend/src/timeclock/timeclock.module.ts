import { Module } from "@nestjs/common";
import { PermissionsModule } from "../auth/permissions.module";
import { NotificationsModule } from "../notifications/notifications.module";
import { TimeClockController, TimeClockSettingsController } from "./timeclock.controller";
import { TimeClockService } from "./timeclock.service";

/** O ponto (Fase 10e1, módulo opcional `ponto`). */
@Module({
  imports: [PermissionsModule, NotificationsModule],
  controllers: [TimeClockController, TimeClockSettingsController],
  providers: [TimeClockService],
  exports: [TimeClockService],
})
export class TimeClockModule {}
