import { Module } from "@nestjs/common";
import { EmailModule } from "../email/email.module";
import { TasksModule } from "../tasks/tasks.module";
import { ServiceCasesModule } from "../service-cases/service-cases.module";
import { ServiceRequestsController } from "./service-requests.controller";
import { ServiceRequestsService } from "./service-requests.service";

/** Módulo opcional «Atendimento» (Fase 10h1): os pedidos dos clientes por email, com a conversa. */
@Module({
  imports: [EmailModule, TasksModule, ServiceCasesModule],
  controllers: [ServiceRequestsController],
  providers: [ServiceRequestsService],
  exports: [ServiceRequestsService],
})
export class ServiceRequestsModule {}
