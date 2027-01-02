import { foldersError } from "../billing/providers/files";
import { SettingValue } from "../extensions/settings";
import { ModuleId } from "./module-manifest";
import { mapsSettingsError } from "../maps/maps-rules";
import { requestSettingsError } from "../service-requests/request-rules";

/**
 * Regras das definições de um módulo que o formato genérico (extensions/settings.ts) não exprime, verificadas ao
 * gravar sobre os valores como ficam depois da alteração. Devolvem o erro, ou null.
 */
export const MODULE_SETTINGS_RULES: Partial<Record<ModuleId, (values: Record<string, SettingValue>) => string | null>> = {
  // Fase 7b (7c, a do stock; 9g, a das dívidas): as pastas do programa por ficheiros ficam dentro da pasta da faturação.
  faturacao: (v) => foldersError(String(v.filesExportFolder ?? ""), String(v.filesImportFolder ?? ""), String(v.filesStockFolder ?? ""), String(v.filesReceivablesFolder ?? "")),
  // Fase 10g1: o Nominatim próprio precisa do endereço, e os endereços têm de servir.
  mapas: mapsSettingsError,
  // Fase 10h2: as chamadas perdidas só criam pedidos com um responsável.
  atendimento: requestSettingsError,
};
