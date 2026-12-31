import { Module } from "@nestjs/common";
import { ConfigModule } from "@nestjs/config";
import { ScheduleModule } from "@nestjs/schedule";
import { APP_GUARD, APP_INTERCEPTOR } from "@nestjs/core";
import { ThrottlerGuard, ThrottlerModule } from "@nestjs/throttler";
import { PrismaModule } from "./prisma/prisma.module";
import { SecretsModule } from "./common/secrets.module";
import { AuditModule } from "./audit/audit.module";
import { ApiKeysModule } from "./api-keys/api-keys.module";
import { PublicApiModule } from "./public-api/public-api.module";
import { AuthModule } from "./auth/auth.module";
import { PermissionsModule } from "./auth/permissions.module";
import { UsersModule } from "./users/users.module";
import { PersonalDataModule } from "./personal-data/personal-data.module";
import { CompaniesModule } from "./companies/companies.module";
import { ContactsModule } from "./contacts/contacts.module";
import { TimelineModule } from "./timeline/timeline.module";
import { PipelinesModule } from "./pipelines/pipelines.module";
import { WorkflowsModule } from "./workflows/workflows.module";
import { DealsModule } from "./deals/deals.module";
import { TasksModule } from "./tasks/tasks.module";
import { WorkItemTypesModule } from "./work-item-types/work-item-types.module";
import { MenuSettingsModule } from "./menu-settings/menu-settings.module";
import { AgendaModule } from "./agenda/agenda.module";
import { ServiceCasesModule } from "./service-cases/service-cases.module";
import { TimeEntriesModule } from "./time-entries/time-entries.module";
import { ProductsModule } from "./products/products.module";
import { StockModule } from "./stock/stock.module";
import { OrdersModule } from "./orders/orders.module";
import { PurchasesModule } from "./purchases/purchases.module";
import { ProposalsModule } from "./proposals/proposals.module";
import { EquipmentModule } from "./equipment/equipment.module";
import { ContractsModule } from "./contracts/contracts.module";
import { ReceivablesModule } from "./receivables/receivables.module";
import { ApprovalsModule } from "./approvals/approvals.module";
import { LeaveModule } from "./leave/leave.module";
import { TimeClockModule } from "./timeclock/timeclock.module";
import { ChatModule } from "./chat/chat.module";
import { MapsModule } from "./maps/maps.module";
import { PriceListsModule } from "./price-lists/price-lists.module";
import { ReturnsModule } from "./returns/returns.module";
import { SupplierReturnsModule } from "./supplier-returns/supplier-returns.module";
import { ImportsModule } from "./imports/imports.module";
import { DuplicatesModule } from "./duplicates/duplicates.module";
import { NotificationsModule } from "./notifications/notifications.module";
import { SlaModule } from "./sla/sla.module";
import { RecurrencesModule } from "./recurrences/recurrences.module";
import { ChecklistsModule } from "./checklists/checklists.module";
import { EmailIntakeModule } from "./email-intake/email-intake.module";
import { FieldRulesModule } from "./field-rules/field-rules.module";
import { FormulaFunctionsModule } from "./formulas/formula-functions.module";
import { EmailModule } from "./email/email.module";
import { EmailTemplatesModule } from "./email-templates/email-templates.module";
import { LeadsModule } from "./leads/leads.module";
import { CustomFieldsModule } from "./custom-fields/custom-fields.module";
import { WebhooksModule } from "./webhooks/webhooks.module";
import { DashboardModule } from "./dashboard/dashboard.module";
import { AutomationsModule } from "./automations/automations.module";
import { ZadarmaModule } from "./zadarma/zadarma.module";
import { RealtimeModule } from "./realtime/realtime.module";
import { ModulesModule } from "./modules/modules.module";
import { ExtensionsModule } from "./extensions/extensions.module";
import { JobsModule } from "./jobs/jobs.module";
import { BillingModule } from "./billing/billing.module";
import { RealtimeInterceptor } from "./realtime/realtime.interceptor";

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    ScheduleModule.forRoot(),
    // Limite global generoso (uso normal da UI faz dezenas de pedidos por minuto);
    // login e recuperação de password têm um limite estrito próprio (ver AuthController).
    ThrottlerModule.forRoot([{ name: "default", ttl: 60_000, limit: 300 }]),
    PrismaModule,
    SecretsModule,
    AuditModule,
    ApiKeysModule,
    PublicApiModule,
    WebhooksModule,
    UsersModule,
    PersonalDataModule,
    PermissionsModule,
    AuthModule,
    CompaniesModule,
    ContactsModule,
    TimelineModule,
    WorkflowsModule,
    PipelinesModule,
    DealsModule,
    TasksModule,
    WorkItemTypesModule,
    MenuSettingsModule,
    AgendaModule,
    ServiceCasesModule,
    TimeEntriesModule,
    ProductsModule,
    StockModule,
    OrdersModule,
    PurchasesModule,
    ProposalsModule,
    EquipmentModule,
    ContractsModule,
    ReceivablesModule,
    ApprovalsModule,
    PriceListsModule,
    ReturnsModule,
    SupplierReturnsModule,
    ImportsModule,
    DuplicatesModule,
    NotificationsModule,
    LeaveModule,
    TimeClockModule,
    ChatModule,
    MapsModule,
    SlaModule,
    RecurrencesModule,
    ChecklistsModule,
    EmailIntakeModule,
    FieldRulesModule,
    FormulaFunctionsModule,
    EmailModule,
    EmailTemplatesModule,
    LeadsModule,
    CustomFieldsModule,
    DashboardModule,
    AutomationsModule,
    ZadarmaModule,
    RealtimeModule,
    ModulesModule,
    ExtensionsModule,
    JobsModule,
    BillingModule,
  ],
  providers: [
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    // Avisa os browsers ligados depois de qualquer escrita bem-sucedida (ver realtime/).
    { provide: APP_INTERCEPTOR, useClass: RealtimeInterceptor },
  ],
})
export class AppModule {}
