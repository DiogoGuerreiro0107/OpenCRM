import { Module } from "@nestjs/common";
import { UsersModule } from "../users/users.module";
import { PersonalDataController } from "./personal-data.controller";
import { PersonalDataService } from "./personal-data.service";

/** Núcleo (Fase 10c1): dados pessoais dos colaboradores. */
@Module({
  imports: [UsersModule],
  controllers: [PersonalDataController],
  providers: [PersonalDataService],
  exports: [PersonalDataService],
})
export class PersonalDataModule {}
