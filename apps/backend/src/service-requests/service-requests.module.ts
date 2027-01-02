import { Module } from "@nestjs/common";
import { EmailModule } from "../email/email.module";
import { TasksModule } from "../tasks/tasks.module";
import { ServiceCasesModule } from "../service-cases/service-cases.module";
import { SlaModule } from "../sla/sla.module";
import { LeadsModule } from "../leads/leads.module";
import { OrdersModule } from "../orders/orders.module";
import { ServiceRequestsController } from "./service-requests.controller";
import { ServiceRequestsService } from "./service-requests.service";
import { ServiceRequestIndicatorsService } from "./service-request-indicators.service";
import { ServiceQueueService } from "./service-queue.service";
import { ServiceAgentsController, ServiceTagsController } from "./service-queue.controller";
import { EmailChannel } from "./channels/email-channel";
import { WhatsAppChannel } from "./channels/whatsapp-channel";

/**
 * Módulo opcional «Atendimento» (Fases 10h1 a 10h3): os pedidos dos clientes por email, WhatsApp, formulário, telefone e
 * balcão, com a equipa, a fila, as etiquetas e os prazos.
 */
@Module({
  imports: [EmailModule, TasksModule, ServiceCasesModule, SlaModule, LeadsModule, OrdersModule],
  controllers: [ServiceRequestsController, ServiceAgentsController, ServiceTagsController],
  providers: [ServiceRequestsService, ServiceRequestIndicatorsService, ServiceQueueService, EmailChannel, WhatsAppChannel],
  exports: [ServiceRequestsService],
})
export class ServiceRequestsModule {}
