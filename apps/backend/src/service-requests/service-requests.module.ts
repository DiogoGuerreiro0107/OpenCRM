import { Module } from "@nestjs/common";
import { EmailModule } from "../email/email.module";
import { TasksModule } from "../tasks/tasks.module";
import { ServiceCasesModule } from "../service-cases/service-cases.module";
import { ServiceRequestsController } from "./service-requests.controller";
import { ServiceRequestsService } from "./service-requests.service";
import { EmailChannel } from "./channels/email-channel";
import { WhatsAppChannel } from "./channels/whatsapp-channel";

/** Módulo opcional «Atendimento» (Fases 10h1 e 10h2): os pedidos dos clientes por email, WhatsApp, formulário, telefone e balcão. */
@Module({
  imports: [EmailModule, TasksModule, ServiceCasesModule],
  controllers: [ServiceRequestsController],
  providers: [ServiceRequestsService, EmailChannel, WhatsAppChannel],
  exports: [ServiceRequestsService],
})
export class ServiceRequestsModule {}
