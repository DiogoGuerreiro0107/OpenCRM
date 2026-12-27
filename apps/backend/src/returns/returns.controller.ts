import { Body, Controller, Get, HttpCode, HttpStatus, Param, Patch, Post, Query, UseGuards } from "@nestjs/common";
import { JwtAuthGuard } from "../auth/guards/jwt-auth.guard";
import { RolesGuard } from "../auth/guards/roles.guard";
import { WriteArea } from "../auth/decorators/roles.decorator";
import { CurrentUser } from "../auth/decorators/current-user.decorator";
import { Audit } from "../audit/audit.decorator";
import { ModuleGuard } from "../modules/module.guard";
import { RequireModule } from "../modules/require-module.decorator";
import { RETURNS_MODULE, ReturnsService } from "./returns.service";
import { CancelReturnDto, CreateReturnDto, QueryReturnsDto, ReceiveReturnDto, UpdateReturnDto } from "./dto/return.dto";

type Actor = { userId: string };

/**
 * Devoluções de clientes (módulo `devolucoes`, Fase 9j1). Ver é para todos; criar, alterar, receber e cancelar usam a
 * área «Devoluções de clientes». A nota de crédito pede-se em `/billing/returns/:id/credit-note` (área «Faturação»).
 */
@UseGuards(JwtAuthGuard, RolesGuard, ModuleGuard)
@RequireModule(RETURNS_MODULE)
@WriteArea("returns")
@Controller("returns")
export class ReturnsController {
  constructor(private readonly returns: ReturnsService) {}

  @Get()
  list(@Query() query: QueryReturnsDto) {
    return this.returns.list(query);
  }

  @Get(":id")
  one(@Param("id") id: string) {
    return this.returns.findOne(id);
  }

  @Audit("return.created", { target: "customer_return", fields: ["orderId", "reason"] })
  @Post()
  create(@Body() dto: CreateReturnDto, @CurrentUser() user: Actor) {
    return this.returns.create(dto, user.userId);
  }

  @Audit("return.updated", { target: "customer_return", fields: ["reason", "notes"] })
  @Patch(":id")
  update(@Param("id") id: string, @Body() dto: UpdateReturnDto) {
    return this.returns.update(id, dto);
  }

  @Audit("return.received", { target: "customer_return" })
  @HttpCode(HttpStatus.OK)
  @Post(":id/receive")
  receive(@Param("id") id: string, @Body() dto: ReceiveReturnDto, @CurrentUser() user: Actor) {
    return this.returns.receive(id, dto, user.userId);
  }

  @Audit("return.cancelled", { target: "customer_return", fields: ["reason"] })
  @HttpCode(HttpStatus.OK)
  @Post(":id/cancel")
  cancel(@Param("id") id: string, @Body() dto: CancelReturnDto, @CurrentUser() user: Actor) {
    return this.returns.cancel(id, dto, user.userId);
  }
}
