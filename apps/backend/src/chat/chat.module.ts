import { Module } from "@nestjs/common";
import { PermissionsModule } from "../auth/permissions.module";
import { EmailModule } from "../email/email.module";
import { NotificationsModule } from "../notifications/notifications.module";
import { ChatController } from "./chat.controller";
import { ChatService } from "./chat.service";

/** O chat (Fase 10f1): conversas e mensagens entre colaboradores; anexos (MinIO), menções e ligação ao CRM (10f2). */
@Module({
  imports: [PermissionsModule, EmailModule, NotificationsModule],
  controllers: [ChatController],
  providers: [ChatService],
})
export class ChatModule {}
