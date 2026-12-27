import { Module } from "@nestjs/common";
import { PriceListsController } from "./price-lists.controller";
import { PriceListsService } from "./price-lists.service";

/** Listas de preços (Fase 9i). As propostas e as encomendas importam-no para o preço das linhas. */
@Module({
  controllers: [PriceListsController],
  providers: [PriceListsService],
  exports: [PriceListsService],
})
export class PriceListsModule {}
