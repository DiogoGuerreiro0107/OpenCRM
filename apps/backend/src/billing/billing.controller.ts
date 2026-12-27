import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post, Query, UseGuards } from "@nestjs/common";
import { JwtAuthGuard } from "../auth/guards/jwt-auth.guard";
import { RolesGuard } from "../auth/guards/roles.guard";
import { WriteArea } from "../auth/decorators/roles.decorator";
import { CurrentUser } from "../auth/decorators/current-user.decorator";
import { Audit } from "../audit/audit.decorator";
import { ModuleGuard } from "../modules/module.guard";
import { RequireModule } from "../modules/require-module.decorator";
import { BillingService } from "./billing.service";
import { CreateBillingRequestDto, QueryBillingRequestsDto } from "./dto/billing.dto";

type Actor = { userId: string };

/**
 * Pedidos de fatura ao programa de faturação (módulo `faturacao`, Fase 7a). Ver o estado é para todos; pedir, repetir
 * e testar a ligação usam a área «Faturação». Pedir e repetir ficam na auditoria.
 */
@UseGuards(JwtAuthGuard, RolesGuard, ModuleGuard)
@RequireModule("faturacao")
@WriteArea("billing")
@Controller("billing")
export class BillingController {
  constructor(private readonly billing: BillingService) {}

  @Get("requests")
  list(@Query() query: QueryBillingRequestsDto) {
    return this.billing.list(query);
  }

  @Get("requests/:id")
  one(@Param("id") id: string) {
    return this.billing.view(id);
  }

  /** O pedido de fatura de uma encomenda (ou null se ainda não foi pedido). */
  @Get("orders/:orderId")
  forOrder(@Param("orderId") orderId: string) {
    return this.billing.forOrder(orderId);
  }

  @Audit("billing.requested", { target: "billing_request", fields: ["orderId"] })
  @Post("requests")
  request(@Body() dto: CreateBillingRequestDto, @CurrentUser() user: Actor) {
    return this.billing.request(dto.orderId, user.userId);
  }

  /** O pedido da nota de crédito de uma devolução (ou null), Fase 9j1. */
  @Get("returns/:returnId")
  forReturn(@Param("returnId") returnId: string) {
    return this.billing.forReturn(returnId);
  }

  @Audit("billing.credit_note_requested", { target: "customer_return", param: "returnId" })
  @Post("returns/:returnId/credit-note")
  creditNote(@Param("returnId") returnId: string, @CurrentUser() user: Actor) {
    return this.billing.requestCreditNote(returnId, user.userId);
  }

  @Audit("billing.retried", { target: "billing_request" })
  @HttpCode(HttpStatus.OK)
  @Post("requests/:id/retry")
  retry(@Param("id") id: string, @CurrentUser() user: Actor) {
    return this.billing.retry(id, user.userId);
  }

  @HttpCode(HttpStatus.OK)
  @Post("test")
  test() {
    return this.billing.testConnection();
  }
}
