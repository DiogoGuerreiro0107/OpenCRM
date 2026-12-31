import { Module } from "@nestjs/common";
import { MapsController } from "./maps.controller";
import { MapsService } from "./maps.service";

/** Mapas e rotas (Fase 10g1): a posição de cada empresa, a fila que a localiza e o mapa. */
@Module({
  controllers: [MapsController],
  providers: [MapsService],
  exports: [MapsService],
})
export class MapsModule {}
