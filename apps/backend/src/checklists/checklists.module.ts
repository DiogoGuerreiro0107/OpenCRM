import { Module } from "@nestjs/common";
import { TasksModule } from "../tasks/tasks.module";
import { ChecklistTemplatesController, TaskChecklistsController } from "./checklists.controller";
import { ChecklistsService } from "./checklists.service";

/** Módulo opcional «Checklists» (Fase 9e, docs/plano-fase-9-extras.md). */
@Module({
  imports: [TasksModule],
  controllers: [ChecklistTemplatesController, TaskChecklistsController],
  providers: [ChecklistsService],
})
export class ChecklistsModule {}
