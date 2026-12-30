import { Module } from "@nestjs/common";
import { PermissionsModule } from "../auth/permissions.module";
import { ChatController } from "./chat.controller";
import { ChatService } from "./chat.service";

/** O chat (Fase 10f1): conversas e mensagens entre colaboradores. */
@Module({
  imports: [PermissionsModule],
  controllers: [ChatController],
  providers: [ChatService],
})
export class ChatModule {}
