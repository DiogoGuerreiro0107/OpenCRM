import { Transform, Type } from "class-transformer";
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsOptional, ValidateNested } from "class-validator";
import { PageQueryDto } from "../../common/pagination";
import { NOTIFICATION_TYPE_IDS, NotificationType } from "../notification-types";

export class NotificationsQueryDto extends PageQueryDto {
  /** `unread=1`: só as não lidas. */
  @IsOptional()
  @Transform(({ value }) => value === true || value === "1" || value === "true")
  @IsBoolean()
  unread?: boolean;
}

export class NotificationPreferenceDto {
  @IsIn(NOTIFICATION_TYPE_IDS)
  type!: NotificationType;

  @IsBoolean()
  inApp!: boolean;

  @IsBoolean()
  email!: boolean;
}

export class SaveNotificationPreferencesDto {
  @IsArray()
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => NotificationPreferenceDto)
  items!: NotificationPreferenceDto[];
}
