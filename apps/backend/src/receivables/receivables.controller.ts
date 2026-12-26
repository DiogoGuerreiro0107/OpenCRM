import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, Patch, Post, Query, UseGuards } from "@nestjs/common";
import { JwtAuthGuard } from "../auth/guards/jwt-auth.guard";
import { RolesGuard } from "../auth/guards/roles.guard";
import { WriteArea } from "../auth/decorators/roles.decorator";
import { CurrentUser } from "../auth/decorators/current-user.decorator";
import { Audit } from "../audit/audit.decorator";
import { ModuleGuard } from "../modules/module.guard";
import { RequireModule } from "../modules/require-module.decorator";
import { ReceivablesService } from "./receivables.service";
import { ReceivablesSyncService } from "./receivables-sync.service";
import { CreateCollectionEntryDto, QueryReceivablesDto, QueryReceivableSyncsDto, ReceivableSummaryQueryDto, UpdateReceivableDto } from "./dto/receivable.dto";

type Actor = { userId: string };

/** Cobranças (módulo `cobrancas`, Fase 9g). Ver é para todos; escrever usa a área «Cobranças». */
@UseGuards(JwtAuthGuard, RolesGuard, ModuleGuard)
@RequireModule("cobrancas")
@WriteArea("collections")
@Controller("receivables")
export class ReceivablesController {
  constructor(
    private readonly receivables: ReceivablesService,
    private readonly sync: ReceivablesSyncService,
  ) {}

  @Get()
  findPage(@Query() query: QueryReceivablesDto) {
    return this.receivables.findPage(query);
  }

  @Get("summary")
  summary(@Query() query: ReceivableSummaryQueryDto) {
    return this.receivables.summary(query);
  }

  @Get("syncs")
  syncs(@Query() query: QueryReceivableSyncsDto) {
    return this.sync.list(query);
  }

  /** «Atualizar agora». */
  @Post("syncs")
  @HttpCode(HttpStatus.OK)
  @Audit("receivables.synced", { target: "receivable_sync" })
  syncNow(@CurrentUser() user: Actor) {
    return this.sync.syncNow(user.userId);
  }

  @Get(":id")
  findOne(@Param("id") id: string) {
    return this.receivables.findOne(id);
  }

  @Patch(":id")
  update(@Param("id") id: string, @Body() dto: UpdateReceivableDto) {
    return this.receivables.update(id, dto);
  }

  @Post(":id/entries")
  addEntry(@Param("id") id: string, @Body() dto: CreateCollectionEntryDto, @CurrentUser() user: Actor) {
    return this.receivables.addEntry(id, dto, user.userId);
  }

  @Delete(":id/entries/:entryId")
  @HttpCode(HttpStatus.NO_CONTENT)
  @Audit("receivables.entry_deleted", { target: "receivable" })
  removeEntry(@Param("id") id: string, @Param("entryId") entryId: string) {
    return this.receivables.removeEntry(id, entryId);
  }
}
