import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Post, Put, Query, UploadedFile, UseGuards, UseInterceptors } from "@nestjs/common";
import { Role } from "@prisma/client";
import { JwtAuthGuard } from "../auth/guards/jwt-auth.guard";
import { RolesGuard } from "../auth/guards/roles.guard";
import { OwnDataWrite, WriteRoles } from "../auth/decorators/roles.decorator";
import { CurrentUser } from "../auth/decorators/current-user.decorator";
import { ModuleGuard } from "../modules/module.guard";
import { RequireModule } from "../modules/require-module.decorator";
import { AddMembersDto, ChatSearchQueryDto, CreateChannelDto, DirectDto, EditMessageDto, LinkedQueryDto, MessagesQueryDto, ReadDto, SendMessageDto, UpdateChannelDto } from "./dto/chat.dto";
import { ChatService, ChatViewer, UploadedChatFile } from "./chat.service";
import { ChatUploadInterceptor } from "./chat-upload.interceptor";

/**
 * O chat (Fase 10f1, docs/plano-fase-10-modulos-adicionais.md). Todos os papéis escrevem (também Leitura apenas:
 * conversar não altera dados do CRM); o serviço decide quem lê, escreve, gere e modera cada conversa.
 */
@UseGuards(JwtAuthGuard, RolesGuard, ModuleGuard)
@RequireModule("chat")
@WriteRoles(...Object.values(Role))
@OwnDataWrite()
@Controller("chat")
export class ChatController {
  constructor(private readonly chat: ChatService) {}

  @Get("conversations")
  conversations(@CurrentUser() user: ChatViewer, @Query() q: ChatSearchQueryDto) {
    return this.chat.conversations(user, q);
  }

  @Get("unread")
  unread(@CurrentUser() user: ChatViewer) {
    return this.chat.unreadTotal(user);
  }

  @Get("conversations/:id")
  conversation(@CurrentUser() user: ChatViewer, @Param("id", ParseUUIDPipe) id: string) {
    return this.chat.conversation(user, id);
  }

  @Get("conversations/:id/messages")
  messages(@CurrentUser() user: ChatViewer, @Param("id", ParseUUIDPipe) id: string, @Query() q: MessagesQueryDto) {
    return this.chat.messages(user, id, q);
  }

  @Post("conversations/:id/messages")
  send(@CurrentUser() user: ChatViewer, @Param("id", ParseUUIDPipe) id: string, @Body() dto: SendMessageDto) {
    return this.chat.send(user, id, dto);
  }

  /** Carregar um anexo (Fase 10f2): fica por enviar até entrar numa mensagem. */
  @Post("conversations/:id/attachments")
  @UseInterceptors(ChatUploadInterceptor)
  upload(@CurrentUser() user: ChatViewer, @Param("id", ParseUUIDPipe) id: string, @UploadedFile() file: UploadedChatFile | undefined) {
    return this.chat.upload(user, id, file);
  }

  @Delete("attachments/:id")
  @HttpCode(HttpStatus.NO_CONTENT)
  async discardAttachment(@CurrentUser() user: ChatViewer, @Param("id", ParseUUIDPipe) id: string) {
    await this.chat.discardAttachment(user, id);
  }

  @Get("attachments/:id/url")
  attachmentUrl(@CurrentUser() user: ChatViewer, @Param("id", ParseUUIDPipe) id: string) {
    return this.chat.attachmentUrl(user, id);
  }

  /** O cartão «Conversas» nas fichas da empresa e do negócio (Fase 10f2). */
  @Get("linked")
  linked(@CurrentUser() user: ChatViewer, @Query() q: LinkedQueryDto) {
    return this.chat.linked(user, q);
  }

  @Post("conversations/:id/read")
  @HttpCode(HttpStatus.OK)
  read(@CurrentUser() user: ChatViewer, @Param("id", ParseUUIDPipe) id: string, @Body() dto: ReadDto) {
    return this.chat.markRead(user, id, dto);
  }

  @Get("conversations/:id/members")
  members(@CurrentUser() user: ChatViewer, @Param("id", ParseUUIDPipe) id: string, @Query() q: ChatSearchQueryDto) {
    return this.chat.members(user, id, q);
  }

  @Get("channels")
  browse(@CurrentUser() user: ChatViewer, @Query() q: ChatSearchQueryDto) {
    return this.chat.browse(user, q);
  }

  @Post("channels")
  createChannel(@CurrentUser() user: ChatViewer, @Body() dto: CreateChannelDto) {
    return this.chat.createChannel(user, dto);
  }

  @Put("channels/:id")
  updateChannel(@CurrentUser() user: ChatViewer, @Param("id", ParseUUIDPipe) id: string, @Body() dto: UpdateChannelDto) {
    return this.chat.updateChannel(user, id, dto);
  }

  @Post("channels/:id/archive")
  @HttpCode(HttpStatus.OK)
  archive(@CurrentUser() user: ChatViewer, @Param("id", ParseUUIDPipe) id: string) {
    return this.chat.archiveChannel(user, id);
  }

  @Post("channels/:id/join")
  @HttpCode(HttpStatus.OK)
  join(@CurrentUser() user: ChatViewer, @Param("id", ParseUUIDPipe) id: string) {
    return this.chat.join(user, id);
  }

  @Post("channels/:id/leave")
  @HttpCode(HttpStatus.NO_CONTENT)
  async leave(@CurrentUser() user: ChatViewer, @Param("id", ParseUUIDPipe) id: string) {
    await this.chat.leave(user, id);
  }

  @Post("channels/:id/members")
  @HttpCode(HttpStatus.OK)
  addMembers(@CurrentUser() user: ChatViewer, @Param("id", ParseUUIDPipe) id: string, @Body() dto: AddMembersDto) {
    return this.chat.addMembers(user, id, dto);
  }

  @Delete("channels/:id/members/:userId")
  @HttpCode(HttpStatus.NO_CONTENT)
  async removeMember(@CurrentUser() user: ChatViewer, @Param("id", ParseUUIDPipe) id: string, @Param("userId", ParseUUIDPipe) userId: string) {
    await this.chat.removeMemberBy(user, id, userId);
  }

  @Post("direct")
  @HttpCode(HttpStatus.OK)
  direct(@CurrentUser() user: ChatViewer, @Body() dto: DirectDto) {
    return this.chat.direct(user, dto);
  }

  @Put("messages/:id")
  edit(@CurrentUser() user: ChatViewer, @Param("id", ParseUUIDPipe) id: string, @Body() dto: EditMessageDto) {
    return this.chat.edit(user, id, dto);
  }

  @Delete("messages/:id")
  @HttpCode(HttpStatus.NO_CONTENT)
  async remove(@CurrentUser() user: ChatViewer, @Param("id", ParseUUIDPipe) id: string) {
    await this.chat.remove(user, id);
  }
}
