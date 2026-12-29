import { Module } from "@nestjs/common";
import { UsersModule } from "../users/users.module";
import { EmailModule } from "../email/email.module";
import { PersonalDataController } from "./personal-data.controller";
import { PersonalDataService } from "./personal-data.service";
import { ClientDataService } from "./client-data.service";
import { RetentionService } from "./retention.service";
import { ContactDataController, LeadDataController, RetentionController } from "./client-data.controller";

/** Núcleo: dados pessoais dos colaboradores (Fase 10c1) e dos clientes, com os prazos de conservação (Fase 10c2). */
@Module({
  imports: [UsersModule, EmailModule],
  controllers: [PersonalDataController, ContactDataController, LeadDataController, RetentionController],
  providers: [PersonalDataService, ClientDataService, RetentionService],
  exports: [PersonalDataService, ClientDataService],
})
export class PersonalDataModule {}
