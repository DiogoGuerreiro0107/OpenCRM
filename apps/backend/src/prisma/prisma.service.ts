import { Injectable, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import { PrismaClient } from "@prisma/client";

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  constructor() {
    // Colunas internas de pesquisa (mantidas por triggers) nunca saem: nem nas listas, nem em includes de outras
    // entidades. Quem precisar delas pede-as explicitamente com `omit: { searchText: false }`.
    super({
      omit: {
        company: { searchText: true },
        contact: { searchText: true },
        workItem: { searchText: true, dueSort: true, agendaAt: true },
        deal: { searchText: true },
        emailMessage: { searchText: true },
        product: { searchText: true },
        salesOrder: { searchText: true },
        purchaseOrder: { searchText: true },
        proposal: { searchText: true },
        equipment: { searchText: true, serialKey: true },
        contract: { searchText: true },
        receivable: { searchText: true },
        chatChannel: { searchText: true },
      },
    });
  }

  async onModuleInit() {
    await this.$connect();
  }

  async onModuleDestroy() {
    await this.$disconnect();
  }
}
