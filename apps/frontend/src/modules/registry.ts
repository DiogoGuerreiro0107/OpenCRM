import { coreModule } from "./core";
import { approvalsModule, chatModule, mapsModule, serviceRequestsModule, leaveModule, timeclockModule, priceListsModule, returnsModule, supplierReturnsModule, automationsModule, billingModule, checklistsModule, collectionsModule, contractsModule, dealsModule, emailIntakeModule, emailModule, equipmentModule, leadsModule, ordersModule, productsModule, proposalsModule, purchasesModule, recurrencesModule, servicesModule, slaModule, zadarmaModule } from "./optional-modules";
import type { AgendaSourceContribution, BackgroundContribution, FrontendModule, NavContribution, RecordEntity, RecordPanelContribution, RouteContribution } from "./types";

/** Todos os módulos do frontend. Um módulo novo junta-se aqui. */
export const FRONTEND_MODULES: FrontendModule[] = [coreModule, recurrencesModule, checklistsModule, leadsModule, dealsModule, emailModule, emailIntakeModule, servicesModule, equipmentModule, contractsModule, slaModule, productsModule, proposalsModule, ordersModule, returnsModule, approvalsModule, priceListsModule, purchasesModule, supplierReturnsModule, billingModule, collectionsModule, leaveModule, timeclockModule, serviceRequestsModule, chatModule, mapsModule, zadarmaModule, automationsModule];

/** As contribuições herdam o módulo que as declara (o núcleo não tem), salvo se indicarem outro. */
function withModule<T extends { module?: FrontendModule["id"] }>(mod: FrontendModule, items: T[] | undefined) {
  return (items ?? []).map((item) => ({ ...item, module: item.module ?? (mod.id === "core" ? undefined : mod.id) }));
}

export const NAV_CONTRIBUTIONS: NavContribution[] = FRONTEND_MODULES.flatMap((m) => withModule(m, m.nav)).sort((a, b) => a.order - b.order);

export const ROUTE_CONTRIBUTIONS: RouteContribution[] = FRONTEND_MODULES.flatMap((m) => withModule(m, m.routes));

export const RECORD_PANELS: RecordPanelContribution[] = FRONTEND_MODULES.flatMap((m) => withModule(m, m.recordPanels)).sort((a, b) => a.order - b.order);

export const recordPanelsFor = (entity: RecordEntity) => RECORD_PANELS.filter((p) => p.entities.includes(entity));

export const AGENDA_SOURCES: AgendaSourceContribution[] = FRONTEND_MODULES.flatMap((m) => withModule(m, m.agendaSources));

export const BACKGROUND: BackgroundContribution[] = FRONTEND_MODULES.flatMap((m) => withModule(m, m.background));
