import { Module } from "@nestjs/common";
import { PermissionsModule } from "../auth/permissions.module";
import { NotificationsModule } from "../notifications/notifications.module";
import { TimeClockController, TimeClockSchedulesController, TimeClockSettingsController } from "./timeclock.controller";
import { TimeClockService } from "./timeclock.service";
import { TimeClockSchedulesService } from "./timeclock-schedules.service";

/** O ponto (Fases 10e1 e 10e2, módulo opcional `ponto`). */
@Module({
  imports: [PermissionsModule, NotificationsModule],
  controllers: [TimeClockController, TimeClockSettingsController, TimeClockSchedulesController],
  providers: [TimeClockService, TimeClockSchedulesService],
  exports: [TimeClockService, TimeClockSchedulesService],
})
export class TimeClockModule {}
