import { PayloadTooLargeException } from "@nestjs/common";
import type { Request } from "express";

/**
 * Lê o corpo de um pedido como bytes (um ficheiro enviado tal como está, p. ex. o Excel do catálogo — Fase 8b), até
 * `limit` bytes. Os leitores de JSON e de formulários do Express não tocam nestes pedidos (outro `Content-Type`).
 * Passado o limite, deixa de guardar o que chega e responde 413 no fim: o resto do corpo é escoado (responder antes
 * de o ler fecha a ligação a meio do envio e o browser não chega a ver a resposta).
 */
export function readRawBody(req: Request, limit: number): Promise<Buffer> {
  const tooLarge = () => new PayloadTooLargeException(`O ficheiro é grande demais (no máximo ${Math.round(limit / 1024 / 1024)} MB)`);
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let over = false;
    req.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > limit) over = true;
      if (!over) chunks.push(chunk);
    });
    req.on("end", () => (over ? reject(tooLarge()) : resolve(Buffer.concat(chunks))));
    req.on("error", reject);
  });
}
