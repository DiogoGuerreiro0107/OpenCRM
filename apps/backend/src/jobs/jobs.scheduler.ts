import { Injectable } from "@nestjs/common";
import { Cron } from "@nestjs/schedule";
import { JOBS } from "./job-catalog";
import { JobsService } from "./jobs.service";

/**
 * O ÚNICO sítio com `@Cron` (Fase E1.2): marca a hora de cada tarefa do catálogo e passa-a ao registo, que decide se
 * corre e guarda o resultado. Teste estrutural: jobs-structure.spec.ts.
 */
@Injectable()
export class JobsScheduler {
  constructor(private readonly jobs: JobsService) {}

  @Cron(JOBS["webhooks.deliver"].cron)
  webhooksDeliver() {
    return this.jobs.trigger("webhooks.deliver");
  }

  @Cron(JOBS["zadarma.sync"].cron)
  zadarmaSync() {
    return this.jobs.trigger("zadarma.sync");
  }

  @Cron(JOBS["automations.scheduled"].cron)
  automationsScheduled() {
    return this.jobs.trigger("automations.scheduled");
  }

  @Cron(JOBS["automations.sla"].cron)
  automationsSla() {
    return this.jobs.trigger("automations.sla");
  }

  @Cron(JOBS["automations.purge-runs"].cron)
  automationsPurgeRuns() {
    return this.jobs.trigger("automations.purge-runs");
  }

  @Cron(JOBS["api.idempotency-purge"].cron)
  apiIdempotencyPurge() {
    return this.jobs.trigger("api.idempotency-purge");
  }

  @Cron(JOBS["billing.deliver"].cron)
  billingDeliver() {
    return this.jobs.trigger("billing.deliver");
  }

  @Cron(JOBS["billing.stock-compare"].cron)
  billingStockCompare() {
    return this.jobs.trigger("billing.stock-compare");
  }

  @Cron(JOBS["billing.receivables-sync"].cron)
  billingReceivablesSync() {
    return this.jobs.trigger("billing.receivables-sync");
  }

  @Cron(JOBS["tasks.recurrence"].cron)
  tasksRecurrence() {
    return this.jobs.trigger("tasks.recurrence");
  }

  @Cron(JOBS["jobs.purge-runs"].cron)
  jobsPurgeRuns() {
    return this.jobs.trigger("jobs.purge-runs");
  }

  @Cron(JOBS["fields.recompute-today"].cron)
  fieldsRecomputeToday() {
    return this.jobs.trigger("fields.recompute-today");
  }

  @Cron(JOBS["notifications.deliver"].cron)
  notificationsDeliver() {
    return this.jobs.trigger("notifications.deliver");
  }

  @Cron(JOBS["notifications.purge"].cron)
  notificationsPurge() {
    return this.jobs.trigger("notifications.purge");
  }

  @Cron(JOBS["leave.expire"].cron)
  leaveExpire() {
    return this.jobs.trigger("leave.expire");
  }

  @Cron(JOBS["timeclock.close-forgotten"].cron)
  timeclockCloseForgotten() {
    return this.jobs.trigger("timeclock.close-forgotten");
  }

  @Cron(JOBS["chat.attachments-cleanup"].cron)
  chatAttachmentsCleanup() {
    return this.jobs.trigger("chat.attachments-cleanup");
  }

  @Cron(JOBS["maps.geocode"].cron)
  mapsGeocode() {
    return this.jobs.trigger("maps.geocode");
  }

  @Cron(JOBS["privacy.retention"].cron)
  privacyRetention() {
    return this.jobs.trigger("privacy.retention");
  }
}
