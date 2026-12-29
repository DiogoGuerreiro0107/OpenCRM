import { Module } from "@nestjs/common";
import { PermissionsModule } from "../auth/permissions.module";
import { NotificationsModule } from "../notifications/notifications.module";
import { LeaveController, LeaveSettingsController } from "./leave.controller";
import { LeaveService } from "./leave.service";
import { LeaveSettingsService } from "./leave-settings.service";
import { LeaveYearService } from "./leave-year.service";

/** Férias e ausências (Fase 10d1, módulo opcional `ferias`). */
@Module({
  imports: [PermissionsModule, NotificationsModule],
  controllers: [LeaveController, LeaveSettingsController],
  providers: [LeaveService, LeaveSettingsService, LeaveYearService],
  exports: [LeaveService],
})
export class LeaveModule {}
