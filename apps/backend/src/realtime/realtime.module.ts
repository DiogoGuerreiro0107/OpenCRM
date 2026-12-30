import { Global, Module } from "@nestjs/common";
import { JwtModule } from "@nestjs/jwt";
import { UsersModule } from "../users/users.module";
import { RealtimeGateway } from "./realtime.gateway";
import { RealtimeInterceptor } from "./realtime.interceptor";
import { RealtimeService } from "./realtime.service";
import { RtGateway } from "./rt.gateway";
import { RtService } from "./rt.service";

/**
 * Global: qualquer serviço pode injetar o RealtimeService para avisar os browsers ligados, e o RtService para registar
 * salas do `/rt` (Fase 10f3).
 */
@Global()
@Module({
  imports: [UsersModule, JwtModule.register({})],
  providers: [RealtimeService, RealtimeGateway, RealtimeInterceptor, RtService, RtGateway],
  exports: [RealtimeService, RtService],
})
export class RealtimeModule {}
