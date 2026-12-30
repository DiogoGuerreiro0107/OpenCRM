import { CallHandler, ExecutionContext, Injectable, PayloadTooLargeException } from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import { ATTACHMENT_MAX_BYTES } from "./chat-rules";

const Base = FileInterceptor("file", { limits: { fileSize: ATTACHMENT_MAX_BYTES, files: 1 } });

/**
 * O ficheiro de um anexo do chat (Fase 10f2): um por pedido, em memória, até 25 MB. O multer pára de ler logo que
 * passa o limite; a mensagem do erro passa a português.
 */
@Injectable()
export class ChatUploadInterceptor extends Base {
  async intercept(context: ExecutionContext, next: CallHandler) {
    try {
      return await super.intercept(context, next);
    } catch (err) {
      if (err instanceof PayloadTooLargeException) throw new PayloadTooLargeException("O ficheiro tem mais de 25 MB");
      throw err;
    }
  }
}
