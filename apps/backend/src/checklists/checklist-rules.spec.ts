import { cleanLabel, staysOnTypeChange, uncheckedAfter } from "./checklist-rules";

// Fase 9e (docs/plano-fase-9-extras.md): regras das checklists.
describe("checklist-rules", () => {
  const item = (fromTemplate: boolean, checked: boolean) => ({ fromTemplate, checked });

  it("ao mudar o tipo, só saem os itens do modelo por marcar", () => {
    expect(staysOnTypeChange(item(true, false))).toBe(false);
    expect(staysOnTypeChange(item(true, true))).toBe(true);
    expect(staysOnTypeChange(item(false, false))).toBe(true);
    expect(staysOnTypeChange(item(false, true))).toBe(true);
  });

  it("por marcar ao concluir, sem mudar o tipo: todos os itens contam", () => {
    expect(uncheckedAfter([], null)).toBe(0);
    expect(uncheckedAfter([item(true, true), item(false, true)], null)).toBe(0);
    expect(uncheckedAfter([item(true, false), item(false, false), item(true, true)], null)).toBe(2);
  });

  it("por marcar ao concluir, mudando o tipo: saem os do modelo por marcar, entram os do modelo novo", () => {
    const items = [item(true, false), item(true, true), item(false, false)];
    expect(uncheckedAfter(items, { newTemplateItems: 0 })).toBe(1);
    expect(uncheckedAfter(items, { newTemplateItems: 3 })).toBe(4);
    expect(uncheckedAfter([item(true, false)], { newTemplateItems: 0 })).toBe(0);
  });

  it("o texto grava-se sem espaços à volta", () => {
    expect(cleanLabel("  Testar impressão \n")).toBe("Testar impressão");
  });
});
