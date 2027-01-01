import { Module } from "@nestjs/common";
import { MapsController } from "./maps.controller";
import { MapsService } from "./maps.service";
import { RouteService } from "./route.service";

/** Mapas e rotas (Fases 10g1 e 10g2): a posição de cada empresa, a fila que a localiza, o mapa e a rota do dia. */
@Module({
  controllers: [MapsController],
  providers: [MapsService, RouteService],
  exports: [MapsService],
})
export class MapsModule {}
