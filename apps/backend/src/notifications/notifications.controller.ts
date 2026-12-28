import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query, UseGuards } from "@nestjs/common";
import { Role } from "@prisma/client";
import { JwtAuthGuard } from "../auth/guards/jwt-auth.guard";
import { RolesGuard } from "../auth/guards/roles.guard";
import { OwnDataWrite, WriteRoles } from "../auth/decorators/roles.decorator";
import { CurrentUser } from "../auth/decorators/current-user.decorator";
import { NotificationsService } from "./notifications.service";
import { NotificationsQueryDto, SaveNotificationPreferencesDto } from "./dto/notifications.dto";

/**
 * As notificações de quem está autenticado (Fase 10a). Cada pessoa só vê e marca as suas (mesmo o Administrador), e
 * todos os papéis as marcam como lidas e mudam as preferências: não são dados do negócio.
 */
@Controller("notifications")
@UseGuards(JwtAuthGuard, RolesGuard)
@WriteRoles(...Object.values(Role))
@OwnDataWrite()
export class NotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

  @Get()
  list(@CurrentUser() user: { userId: string }, @Query() query: NotificationsQueryDto) {
    return this.notifications.list(user.userId, query);
  }

  @Get("unread-count")
  unreadCount(@CurrentUser() user: { userId: string }) {
    return this.notifications.unreadCount(user.userId);
  }

  @Get("preferences")
  preferences(@CurrentUser() user: { userId: string }) {
    return this.notifications.preferences(user.userId);
  }

  @Put("preferences")
  savePreferences(@CurrentUser() user: { userId: string }, @Body() dto: SaveNotificationPreferencesDto) {
    return this.notifications.savePreferences(user.userId, dto.items);
  }

  @Post("read-all")
  @HttpCode(200)
  markAllRead(@CurrentUser() user: { userId: string }) {
    return this.notifications.markAllRead(user.userId);
  }

  @Post(":id/read")
  @HttpCode(200)
  markRead(@CurrentUser() user: { userId: string }, @Param("id", ParseUUIDPipe) id: string) {
    return this.notifications.markRead(user.userId, id);
  }
}
