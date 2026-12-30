import { Module } from "@nestjs/common";
import { PermissionsModule } from "../auth/permissions.module";
import { NotificationsModule } from "../notifications/notifications.module";
import { TimeClockController, TimeClockKiosksController, TimeClockSchedulesController, TimeClockSettingsController } from "./timeclock.controller";
import { KioskController } from "./kiosk.controller";
import { KioskGuard } from "./kiosk.guard";
import { TimeClockService } from "./timeclock.service";
import { TimeClockSchedulesService } from "./timeclock-schedules.service";
import { TimeClockKioskService } from "./timeclock-kiosk.service";

/** O ponto (Fases 10e1, 10e2 e 10e3, módulo opcional `ponto`). */
@Module({
  imports: [PermissionsModule, NotificationsModule],
  controllers: [TimeClockController, TimeClockSettingsController, TimeClockSchedulesController, TimeClockKiosksController, KioskController],
  providers: [TimeClockService, TimeClockSchedulesService, TimeClockKioskService, KioskGuard],
  exports: [TimeClockService, TimeClockSchedulesService],
})
export class TimeClockModule {}
