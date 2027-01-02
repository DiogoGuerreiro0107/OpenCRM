import { Module } from "@nestjs/common";
import { ZadarmaService } from "./zadarma.service";
import { ZadarmaController } from "./zadarma.controller";
import { ServiceRequestsModule } from "../service-requests/service-requests.module";

@Module({
  // Fase 10h2: as chamadas perdidas podem abrir pedidos de atendimento.
  imports: [ServiceRequestsModule],
  controllers: [ZadarmaController],
  providers: [ZadarmaService],
})
export class ZadarmaModule {}
