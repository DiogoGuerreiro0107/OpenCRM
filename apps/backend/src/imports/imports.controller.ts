import { Controller, HttpCode, HttpStatus, Post, Query, Req, UnsupportedMediaTypeException, UseGuards } from "@nestjs/common";
import type { Request } from "express";
import { JwtAuthGuard } from "../auth/guards/jwt-auth.guard";
import { RolesGuard } from "../auth/guards/roles.guard";
import { WriteArea } from "../auth/decorators/roles.decorator";
import { CurrentUser } from "../auth/decorators/current-user.decorator";
import { Audit } from "../audit/audit.decorator";
import { ModuleGuard } from "../modules/module.guard";
import { RequireModule } from "../modules/require-module.decorator";
import { readRawBody } from "../common/raw-body";
import { ImportQueryDto } from "./dto/import.dto";
import { ImportEntity } from "./import-fields";
import { ImportsService, MAX_IMPORT_BYTES } from "./imports.service";
import { Role } from "@prisma/client";

type Actor = { userId: string; role: Role };
const CSV_TYPES = new Set(["text/csv", "text/plain", "application/csv", "application/vnd.ms-excel", "application/octet-stream"]);

/** Lê o pedido (o corpo é o ficheiro tal como está) e corre a importação. */
async function runImport(imports: ImportsService, entity: ImportEntity, req: Request, query: ImportQueryDto, user: Actor) {
  const type = String(req.headers["content-type"] ?? "").split(";")[0].trim().toLowerCase();
  if (!CSV_TYPES.has(type)) {
    req.resume();
    throw new UnsupportedMediaTypeException("Envia o ficheiro CSV");
  }
  const config = ImportsService.parseConfig(query.config);
  const data = await readRawBody(req, MAX_IMPORT_BYTES);
  return imports.run(entity, new Uint8Array(data), {
    dryRun: query.dryRun !== "false",
    fileName: query.fileName?.trim() || null,
    config,
    actor: user,
    ip: req.ip ?? null,
  });
}

/**
 * Importar de CSV (Fase 9k1), empresas e contactos (núcleo). `dryRun=true` (por omissão) só pré-visualiza; com
 * `dryRun=false` grava tudo ou nada (com erros, 400 e o mesmo resultado). A auditoria regista-a o serviço.
 */
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller("imports")
export class ImportsController {
  constructor(private readonly imports: ImportsService) {}

  @Post("companies")
  @HttpCode(HttpStatus.OK)
  @WriteArea("companies")
  @Audit("company.imported", { recordedByService: true })
  companies(@Req() req: Request, @Query() query: ImportQueryDto, @CurrentUser() user: Actor) {
    return runImport(this.imports, "companies", req, query, user);
  }

  @Post("contacts")
  @HttpCode(HttpStatus.OK)
  @WriteArea("contacts")
  @Audit("contact.imported", { recordedByService: true })
  contacts(@Req() req: Request, @Query() query: ImportQueryDto, @CurrentUser() user: Actor) {
    return runImport(this.imports, "contacts", req, query, user);
  }
}

/** Importar leads de CSV (Fase 9k1): pede o módulo das leads. */
@UseGuards(JwtAuthGuard, RolesGuard, ModuleGuard)
@RequireModule("leads")
@Controller("imports")
export class LeadImportsController {
  constructor(private readonly imports: ImportsService) {}

  @Post("leads")
  @HttpCode(HttpStatus.OK)
  @WriteArea("leads")
  @Audit("lead.imported", { recordedByService: true })
  leads(@Req() req: Request, @Query() query: ImportQueryDto, @CurrentUser() user: Actor) {
    return runImport(this.imports, "leads", req, query, user);
  }
}
