import { Module } from "@nestjs/common";
import { ProposalsController } from "./proposals.controller";
import { ProposalsService } from "./proposals.service";
import { AutomationsModule } from "../automations/automations.module";
import { ApprovalsModule } from "../approvals/approvals.module";

/** Módulo opcional «Propostas internas» (Fase 8a, docs/plano-fase-8-propostas.md). */
@Module({
  imports: [AutomationsModule, ApprovalsModule],
  controllers: [ProposalsController],
  providers: [ProposalsService],
})
export class ProposalsModule {}
