/**
 * Transformações dos DTOs (class-transformer). Um texto vazio (ou só espaços) num campo opcional conta como «sem
 * valor»: `null`, que ao criar fica vazio e ao alterar apaga. Usa-se com `@ValidateIf((_, v) => v !== null)` antes das
 * validações de formato (ex.: `@IsEmail`), que de outro modo recusariam o vazio.
 */
export const emptyToNull = ({ value }: { value: unknown }) => (typeof value === "string" && value.trim() === "" ? null : value);
