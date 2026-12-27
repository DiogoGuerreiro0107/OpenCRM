import { CustomerList, listPrice, PriceRule, sourceText } from "./price-rules";

const product = { id: "p1", salePrice: 100, categoryId: "c1" };
const rule = (r: Partial<PriceRule>): PriceRule => ({ productId: null, categoryId: null, fixedPrice: null, discountPct: null, ...r });
const list = (items: PriceRule[], active = true): CustomerList => ({ id: "l1", name: "Revendedores", active, items });

describe("listPrice (Fase 9i)", () => {
  it("sem lista, lista inativa ou sem regra: o preço de venda, sem desconto", () => {
    expect(listPrice(product, null)).toEqual({ unitPrice: 100, discountPct: 0, source: null });
    expect(listPrice(product, list([rule({ productId: "p1", fixedPrice: 80 })], false))).toEqual({ unitPrice: 100, discountPct: 0, source: null });
    expect(listPrice(product, list([rule({ productId: "p2", fixedPrice: 80 }), rule({ categoryId: "c2", discountPct: 5 })]))).toEqual({ unitPrice: 100, discountPct: 0, source: null });
  });

  it("preço fixo do produto, sem desconto", () => {
    const r = listPrice(product, list([rule({ productId: "p1", fixedPrice: 80 })]));
    expect(r).toEqual({ unitPrice: 80, discountPct: 0, source: { priceListId: "l1", priceListName: "Revendedores", kind: "product_price" } });
    expect(sourceText(r)).toBe("preço da lista «Revendedores»");
  });

  it("desconto do produto sobre o preço de venda", () => {
    const r = listPrice(product, list([rule({ productId: "p1", discountPct: 12.5 })]));
    expect(r).toMatchObject({ unitPrice: 100, discountPct: 12.5, source: { kind: "product_discount" } });
    expect(sourceText(r)).toBe("desconto da lista «Revendedores» (−12,5 %)");
  });

  it("desconto da categoria; a regra do produto ganha à da categoria", () => {
    const cat = listPrice(product, list([rule({ categoryId: "c1", discountPct: 10 })]));
    expect(cat).toMatchObject({ unitPrice: 100, discountPct: 10, source: { kind: "category_discount" } });
    expect(sourceText(cat)).toBe("desconto da lista «Revendedores» na categoria (−10 %)");
    const both = list([rule({ categoryId: "c1", discountPct: 10 }), rule({ productId: "p1", fixedPrice: 70 })]);
    expect(listPrice(product, both)).toMatchObject({ unitPrice: 70, discountPct: 0, source: { kind: "product_price" } });
  });

  it("produto sem categoria não apanha regras de categoria", () => {
    expect(listPrice({ ...product, categoryId: null }, list([rule({ categoryId: "c1", discountPct: 10 })])).source).toBeNull();
  });

  it("produto sob consulta: o desconto não inventa um preço; o preço fixo sim", () => {
    const askPrice = { ...product, salePrice: null };
    expect(listPrice(askPrice, list([rule({ categoryId: "c1", discountPct: 10 })]))).toMatchObject({ unitPrice: null, discountPct: 10 });
    expect(listPrice(askPrice, list([rule({ productId: "p1", fixedPrice: 55 })]))).toMatchObject({ unitPrice: 55, discountPct: 0 });
  });

  it("sem lista não há texto", () => {
    expect(sourceText(listPrice(product, null))).toBeNull();
  });
});
