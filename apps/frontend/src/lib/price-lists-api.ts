import type { Page, PriceList, PriceListCompany, PriceListItem, PriceQuote } from "@opencrm/shared-types";
import type { PageParams } from "./pagination";
import { api } from "./api";

/**
 * Listas de preços (módulo listas-precos, Fase 9i). Ver é para todos; criar e alterar as listas e escolher a lista de
 * cada cliente é da área «Listas de preços».
 */

export async function listPriceLists(params: { search?: string; active?: "true" | "false" | "all" } & PageParams) {
  const { data } = await api.get<Page<PriceList>>("/price-lists", { params });
  return data;
}

export async function getPriceList(id: string) {
  const { data } = await api.get<PriceList>(`/price-lists/${id}`);
  return data;
}

export interface PriceListInput {
  name?: string;
  active?: boolean;
  notes?: string | null;
}

export async function createPriceList(input: PriceListInput) {
  const { data } = await api.post<PriceList>("/price-lists", input);
  return data;
}

export async function updatePriceList(id: string, input: PriceListInput) {
  const { data } = await api.patch<PriceList>(`/price-lists/${id}`, input);
  return data;
}

export async function deletePriceList(id: string) {
  const { data } = await api.delete<{ companies: number }>(`/price-lists/${id}`);
  return data;
}

export async function listPriceListItems(id: string, params: { search?: string; kind?: "product" | "category" } & PageParams) {
  const { data } = await api.get<Page<PriceListItem>>(`/price-lists/${id}/items`, { params });
  return data;
}

export interface PriceListItemInput {
  productId?: string;
  categoryId?: string;
  fixedPrice?: number | null;
  discountPct?: number | null;
}

export async function addPriceListItem(id: string, input: PriceListItemInput) {
  const { data } = await api.post<PriceListItem>(`/price-lists/${id}/items`, input);
  return data;
}

export async function updatePriceListItem(id: string, itemId: string, input: Pick<PriceListItemInput, "fixedPrice" | "discountPct">) {
  const { data } = await api.patch<PriceListItem>(`/price-lists/${id}/items/${itemId}`, input);
  return data;
}

export async function removePriceListItem(id: string, itemId: string) {
  await api.delete(`/price-lists/${id}/items/${itemId}`);
}

export async function listPriceListCompanies(id: string, params: { search?: string } & PageParams) {
  const { data } = await api.get<Page<PriceListCompany>>(`/price-lists/${id}/companies`, { params });
  return data;
}

export async function getCompanyPriceList(companyId: string) {
  const { data } = await api.get<{ priceList: Pick<PriceList, "id" | "name" | "active"> | null }>(`/price-lists/company/${companyId}`);
  return data;
}

export async function setCompanyPriceList(companyId: string, priceListId: string | null) {
  const { data } = await api.put<{ priceList: Pick<PriceList, "id" | "name" | "active"> | null }>(`/price-lists/company/${companyId}`, { priceListId });
  return data;
}

/** O preço de um produto para o cliente da proposta ou encomenda (empresa; sem ela, o contacto). */
export async function getPriceQuote(params: { productId: string; companyId?: string | null; contactId?: string | null }) {
  const { data } = await api.get<PriceQuote>("/price-lists/price", {
    params: { productId: params.productId, ...(params.companyId ? { companyId: params.companyId } : {}), ...(params.contactId ? { contactId: params.contactId } : {}) },
  });
  return data;
}
