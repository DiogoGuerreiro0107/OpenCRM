import { Body, Controller, Get, HttpCode, HttpStatus, Param, Patch, Post, Query, UseGuards } from "@nestjs/common";
import { JwtAuthGuard } from "../auth/guards/jwt-auth.guard";
import { RolesGuard } from "../auth/guards/roles.guard";
import { WriteArea } from "../auth/decorators/roles.decorator";
import { CurrentUser } from "../auth/decorators/current-user.decorator";
import { Audit } from "../audit/audit.decorator";
import { ModuleGuard } from "../modules/module.guard";
import { RequireModule } from "../modules/require-module.decorator";
import { SUPPLIER_RETURNS_MODULE, SupplierReturnsService } from "./supplier-returns.service";
import { CancelSupplierReturnDto, CloseSupplierReturnDto, CreateSupplierReturnDto, QuerySupplierReturnsDto, SendSupplierReturnDto, UpdateSupplierReturnDto } from "./dto/supplier-return.dto";

type Actor = { userId: string };

/**
 * Devoluções ao fornecedor (módulo `devolucoes-fornecedor`, Fase 9j2). Ver é para todos; escrever usa a área
 * «Compras a fornecedor», a de quem trata com os fornecedores e lança as entradas no stock.
 */
@UseGuards(JwtAuthGuard, RolesGuard, ModuleGuard)
@RequireModule(SUPPLIER_RETURNS_MODULE)
@WriteArea("purchases")
@Controller("supplier-returns")
export class SupplierReturnsController {
  constructor(private readonly returns: SupplierReturnsService) {}

  @Get()
  list(@Query() query: QuerySupplierReturnsDto) {
    return this.returns.list(query);
  }

  @Get(":id")
  one(@Param("id") id: string) {
    return this.returns.findOne(id);
  }

  @Audit("supplier_return.created", { target: "supplier_return", fields: ["supplierId", "kind", "reason", "rmaNumber"] })
  @Post()
  create(@Body() dto: CreateSupplierReturnDto, @CurrentUser() user: Actor) {
    return this.returns.create(dto, user.userId);
  }

  @Audit("supplier_return.updated", { target: "supplier_return", fields: ["kind", "reason", "rmaNumber", "notes"] })
  @Patch(":id")
  update(@Param("id") id: string, @Body() dto: UpdateSupplierReturnDto) {
    return this.returns.update(id, dto);
  }

  @Audit("supplier_return.sent", { target: "supplier_return" })
  @HttpCode(HttpStatus.OK)
  @Post(":id/send")
  send(@Param("id") id: string, @Body() dto: SendSupplierReturnDto, @CurrentUser() user: Actor) {
    return this.returns.send(id, dto, user.userId);
  }

  @Audit("supplier_return.closed", { target: "supplier_return", fields: ["supplierDocument"] })
  @HttpCode(HttpStatus.OK)
  @Post(":id/close")
  close(@Param("id") id: string, @Body() dto: CloseSupplierReturnDto, @CurrentUser() user: Actor) {
    return this.returns.close(id, dto, user.userId);
  }

  @Audit("supplier_return.cancelled", { target: "supplier_return", fields: ["reason"] })
  @HttpCode(HttpStatus.OK)
  @Post(":id/cancel")
  cancel(@Param("id") id: string, @Body() dto: CancelSupplierReturnDto, @CurrentUser() user: Actor) {
    return this.returns.cancel(id, dto, user.userId);
  }
}
