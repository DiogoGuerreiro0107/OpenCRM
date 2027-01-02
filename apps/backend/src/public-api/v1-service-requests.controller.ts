import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, Req, UseFilters, UseGuards, UseInterceptors } from "@nestjs/common";
import { ModuleGuard } from "../modules/module.guard";
import { RequireModule } from "../modules/require-module.decorator";
import { PageQueryDto } from "../common/pagination";
import { requestCode } from "../service-requests/request-rules";
import { ServiceRequestsService } from "../service-requests/service-requests.service";
import { ApiKeyGuard, AuthenticatedApiKey } from "./api-key.guard";
import { Idempotent } from "./idempotency";
import { IdempotencyInterceptor } from "./idempotency.interceptor";
import { Scopes } from "./scopes.decorator";
import { V1ExceptionFilter } from "./v1-error.filter";
import { V1CreateServiceRequestDto, V1DeliveryResultDto, V1WhatsAppMessageDto } from "./dto/v1-service-requests.dto";

type OutboxRow = Awaited<ReturnType<ServiceRequestsService["outboxMessage"]>>;

/** Uma resposta por WhatsApp da fila, para o n8n a enviar. */
const publicOutbox = (m: OutboxRow) => ({
  id: m.id,
  request_id: m.requestId,
  request_code: requestCode(m.request.number),
  to: m.request.customerAddress,
  text: m.body,
  status: (m.delivery ?? "PENDING").toLowerCase(),
  error: m.deliveryError,
  external_id: m.externalId,
  created_at: m.createdAt.toISOString(),
});

/**
 * API PÚBLICA v1 do atendimento (Fase 10h2). O formulário do site cria pedidos; o n8n (com o WAHA) entrega as mensagens
 * de WhatsApp e envia as respostas da fila. Os pedidos novos ficam para quem criou a chave (uma chave não é uma pessoa).
 * Cada rota tem de declarar @Scopes(...) (teste estrutural). Dentro da v1 só se acrescenta.
 */
@UseGuards(ApiKeyGuard, ModuleGuard)
@RequireModule("atendimento")
@UseInterceptors(IdempotencyInterceptor)
@UseFilters(V1ExceptionFilter)
@Controller("api/v1")
export class V1ServiceRequestsController {
  constructor(private readonly requests: ServiceRequestsService) {}

  @Scopes("service-requests:write")
  @Idempotent({ required: true })
  @Post("service-requests")
  async create(@Body() dto: V1CreateServiceRequestDto, @Req() request: { apiKey: AuthenticatedApiKey }) {
    const r = await this.requests.fromForm(dto, request.apiKey.createdById);
    return {
      data: { id: r.workItemId, code: requestCode(r.number), channel: r.channel, status: r.workItem.status, created_at: r.createdAt.toISOString() },
    };
  }

  @Scopes("whatsapp:relay")
  @Idempotent()
  @Post("whatsapp/messages")
  async receive(@Body() dto: V1WhatsAppMessageDto, @Req() request: { apiKey: AuthenticatedApiKey }) {
    const r = await this.requests.receiveWhatsApp({ externalId: dto.external_id, from: dto.from, name: dto.name, text: dto.text }, request.apiKey.createdById);
    return { data: { message_id: r.messageId, request_id: r.requestId, request_code: r.code, created_request: r.createdRequest, duplicate: r.duplicate } };
  }

  @Scopes("whatsapp:relay")
  @Get("whatsapp/outbox")
  async outbox(@Query() q: PageQueryDto) {
    const page = await this.requests.outbox(q);
    return { data: page.items.map(publicOutbox), next_cursor: page.nextCursor };
  }

  @Scopes("whatsapp:relay")
  @Get("whatsapp/outbox/:id")
  async outboxMessage(@Param("id", ParseUUIDPipe) id: string) {
    return { data: publicOutbox(await this.requests.outboxMessage(id)) };
  }

  @Scopes("whatsapp:relay")
  @Idempotent()
  @HttpCode(200)
  @Post("whatsapp/outbox/:id/result")
  async result(@Param("id", ParseUUIDPipe) id: string, @Body() dto: V1DeliveryResultDto) {
    const row = await this.requests.deliveryResult(id, { status: dto.status === "sent" ? "SENT" : "FAILED", externalId: dto.external_id, error: dto.error });
    return { data: publicOutbox(row) };
  }
}
