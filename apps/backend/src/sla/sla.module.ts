import { Module } from "@nestjs/common";
import { TasksModule } from "../tasks/tasks.module";
import { SlaPoliciesController } from "./sla.controller";
import { SlaPoliciesService } from "./sla-policies.service";
import { SlaService } from "./sla.service";

/** Módulo opcional «SLA das assistências» (Fase 9c, docs/plano-fase-9-extras.md): políticas e prazos. */
@Module({
  imports: [TasksModule],
  controllers: [SlaPoliciesController],
  providers: [SlaPoliciesService, SlaService],
  exports: [SlaService],
})
export class SlaModule {}
