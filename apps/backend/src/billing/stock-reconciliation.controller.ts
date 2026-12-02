import { Controller, Get, Param, Post, Query, UseGuards } from "@nestjs/common";
import { JwtAuthGuard } from "../auth/guards/jwt-auth.guard";
import { RolesGuard } from "../auth/guards/roles.guard";
import { WriteArea } from "../auth/decorators/roles.decorator";
import { CurrentUser } from "../auth/decorators/current-user.decorator";
import { Audit } from "../audit/audit.decorator";
import { ModuleGuard } from "../modules/module.guard";
import { RequireModule } from "../modules/require-module.decorator";
import { StockReconciliationService } from "./stock-reconciliation.service";
import { QueryStockLinesDto, QueryStockReconciliationsDto } from "./dto/stock-reconciliation.dto";

/**
 * Comparação do stock do CRM com o do programa de faturação (módulo `faturacao`, Fase 7c). Ver os relatórios é para
 * todos; «Comparar agora» usa a área «Faturação» e fica na auditoria. Nada aqui altera o stock.
 */
@UseGuards(JwtAuthGuard, RolesGuard, ModuleGuard)
@RequireModule("faturacao")
@WriteArea("billing")
@Controller("billing/stock/reconciliations")
export class StockReconciliationController {
  constructor(private readonly reconciliation: StockReconciliationService) {}

  @Get()
  list(@Query() query: QueryStockReconciliationsDto) {
    return this.reconciliation.list(query);
  }

  @Get(":id")
  one(@Param("id") id: string) {
    return this.reconciliation.view(id);
  }

  @Get(":id/lines")
  lines(@Param("id") id: string, @Query() query: QueryStockLinesDto) {
    return this.reconciliation.lines(id, query);
  }

  @Audit("billing.stock_compared", { target: "stock_reconciliation" })
  @Post()
  compare(@CurrentUser() user: { userId: string }) {
    return this.reconciliation.compareNow(user.userId);
  }
}
