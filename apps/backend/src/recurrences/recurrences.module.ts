import { Module } from "@nestjs/common";
import { TasksModule } from "../tasks/tasks.module";
import { RecurrencesController } from "./recurrences.controller";
import { RecurrencesService } from "./recurrences.service";

/** Módulo opcional «Tarefas recorrentes» (Fase 9d, docs/plano-fase-9-extras.md). */
@Module({
  imports: [TasksModule],
  controllers: [RecurrencesController],
  providers: [RecurrencesService],
})
export class RecurrencesModule {}
