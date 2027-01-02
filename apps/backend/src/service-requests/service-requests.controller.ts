import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Put, Query, UseGuards } from "@nestjs/common";
import { JwtAuthGuard } from "../auth/guards/jwt-auth.guard";
import { RolesGuard } from "../auth/guards/roles.guard";
import { WriteArea } from "../auth/decorators/roles.decorator";
import { CurrentUser } from "../auth/decorators/current-user.decorator";
import { ModuleGuard } from "../modules/module.guard";
import { RequireModule } from "../modules/require-module.decorator";
import { Viewer } from "../auth/read-scopes";
import { ConvertServiceRequestDto, CreateServiceRequestDto, ServiceRequestIndicatorsQueryDto, NoteServiceRequestDto, QueryServiceRequestsDto, ReplyServiceRequestDto } from "./dto/service-requests.dto";
import { ServiceRequestsService } from "./service-requests.service";
import { ServiceRequestIndicatorsService } from "./service-request-indicators.service";
import { SetServiceRequestTagsDto } from "./dto/service-queue.dto";

/**
 * Atendimento (Fase 10h1, docs/plano-fase-10-modulos-adicionais.md). Ver segue o âmbito das tarefas; registar um pedido
 * à mão (10h2), responder, escrever notas e converter é da área de escrita «Trabalho do dia» (a das tarefas), sobre um
 * pedido que se vê. As entradas do WhatsApp e do formulário são da API pública (public-api/v1-service-requests.controller.ts).
 */
@UseGuards(JwtAuthGuard, RolesGuard, ModuleGuard)
@RequireModule("atendimento")
@WriteArea("dailyWork")
@Controller("service-requests")
export class ServiceRequestsController {
  constructor(
    private readonly requests: ServiceRequestsService,
    private readonly indicatorsService: ServiceRequestIndicatorsService,
  ) {}

  @Get()
  list(@Query() q: QueryServiceRequestsDto, @CurrentUser() user: Viewer) {
    return this.requests.list(q, user);
  }

  @Post()
  create(@Body() dto: CreateServiceRequestDto, @CurrentUser() user: Viewer) {
    return this.requests.createManual(dto, user);
  }

  @Get("counts")
  counts(@CurrentUser() user: Viewer) {
    return this.requests.counts(user);
  }

  /** Indicadores (Fase 10h4). Antes de `:id`, senão «indicators» seria lido como um id. */
  @Get("indicators")
  indicators(@Query() q: ServiceRequestIndicatorsQueryDto, @CurrentUser() user: Viewer) {
    return this.indicatorsService.indicators(q, user);
  }

  @Get(":id")
  findOne(@Param("id", ParseUUIDPipe) id: string, @CurrentUser() user: Viewer) {
    return this.requests.findOne(id, user);
  }

  @Get(":id/messages")
  messages(@Param("id", ParseUUIDPipe) id: string, @Query() q: QueryServiceRequestsDto, @CurrentUser() user: Viewer) {
    return this.requests.messages(id, q, user);
  }

  @Post(":id/reply")
  reply(@Param("id", ParseUUIDPipe) id: string, @Body() dto: ReplyServiceRequestDto, @CurrentUser() user: Viewer) {
    return this.requests.reply(id, dto, user);
  }

  @Post(":id/notes")
  note(@Param("id", ParseUUIDPipe) id: string, @Body() dto: NoteServiceRequestDto, @CurrentUser() user: Viewer) {
    return this.requests.note(id, dto, user);
  }

  @Post(":id/messages/:messageId/retry")
  retry(@Param("id", ParseUUIDPipe) id: string, @Param("messageId", ParseUUIDPipe) messageId: string, @CurrentUser() user: Viewer) {
    return this.requests.retry(id, messageId, user);
  }

  /** «Ficar com ele»: um pedido por atribuir passa para quem carrega (Fase 10h3). */
  @Post(":id/claim")
  claim(@Param("id", ParseUUIDPipe) id: string, @CurrentUser() user: Viewer) {
    return this.requests.claim(id, user);
  }

  @Put(":id/tags")
  setTags(@Param("id", ParseUUIDPipe) id: string, @Body() dto: SetServiceRequestTagsDto, @CurrentUser() user: Viewer) {
    return this.requests.setTags(id, dto, user);
  }

  @Post(":id/convert")
  convert(@Param("id", ParseUUIDPipe) id: string, @Body() dto: ConvertServiceRequestDto, @CurrentUser() user: Viewer) {
    return this.requests.convert(id, dto, user);
  }

  /** Converter em lead e em encomenda (Fase 10h4): também de quem escreve nas leads, ou nas encomendas (no serviço). */
  @Post(":id/convert-lead")
  convertLead(@Param("id", ParseUUIDPipe) id: string, @Body() dto: ConvertServiceRequestDto, @CurrentUser() user: Viewer) {
    return this.requests.convertLead(id, dto, user);
  }

  @Post(":id/convert-order")
  convertOrder(@Param("id", ParseUUIDPipe) id: string, @Body() dto: ConvertServiceRequestDto, @CurrentUser() user: Viewer) {
    return this.requests.convertOrder(id, dto, user);
  }
}
