import { Module } from "@nestjs/common";
import { EmailModule } from "../email/email.module";
import { TasksModule } from "../tasks/tasks.module";
import { LeadsModule } from "../leads/leads.module";
import { ServiceCasesModule } from "../service-cases/service-cases.module";
import { WorkItemTypesModule } from "../work-item-types/work-item-types.module";
import { ServiceRequestsModule } from "../service-requests/service-requests.module";
import { EmailIntakeController } from "./email-intake.controller";
import { EmailIntakeService } from "./email-intake.service";

/** Módulo opcional «Entrada por email» (Fase 9f, docs/plano-fase-9-extras.md). */
@Module({
  imports: [EmailModule, TasksModule, LeadsModule, ServiceCasesModule, WorkItemTypesModule, ServiceRequestsModule],
  controllers: [EmailIntakeController],
  providers: [EmailIntakeService],
})
export class EmailIntakeModule {}
