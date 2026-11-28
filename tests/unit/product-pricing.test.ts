import { describe, expect, it } from "vitest";
import { CreateProductSchema } from "@/modules/catalog/application/dto";
import { resolvePrices, usdToBdt, ZERO_PRICES, type ProductPrices } from "@/modules/catalog/domain/pricing";
import { filterSensitiveFields } from "@/shared/rbac/sensitive-fields";

const path = (fn: () => unknown) => {
  try {
    fn();
  } catch (err) {
    return (err as { details: { path?: string }[] }).details[0]?.path;
  }
  return "no error";
};
const usdProduct: ProductPrices = { priceCurrency: "USD", usdRate: "120.0000", purchaseCost: "60000.00", sellingPrice: "78000.00", purchaseCostUsd: "500.00", sellingPriceUsd: "650.00" };

describe("usdToBdt", () => {
  it("multiplies exactly and rounds half-up to 2 decimals", () => {
    expect(usdToBdt("500.00", "122.50")).toBe("61250.00");
    expect(usdToBdt("0.10", "122.35")).toBe("12.24"); // 12.235
    expect(usdToBdt("1234567.89", "121.9876")).toBe("150601973.94"); // 150601973.938164
  });
  it("returns null when the BDT amount doesn't fit the column", () => {
    expect(usdToBdt("999999999999.99", "122")).toBeNull();
  });
});

describe("resolvePrices", () => {
  it("keeps BDT prices as given, with no USD data", () => {
    expect(resolvePrices(ZERO_PRICES, { purchaseCost: "100.00", sellingPrice: "150.00" })).toEqual({ ...ZERO_PRICES, purchaseCost: "100.00", sellingPrice: "150.00" });
  });
  it("calculates the BDT prices of a USD product", () => {
    expect(resolvePrices(ZERO_PRICES, { priceCurrency: "USD", usdRate: "122.5", purchaseCostUsd: "500.00", sellingPriceUsd: "650.00" })).toEqual({
      priceCurrency: "USD",
      usdRate: "122.5",
      purchaseCostUsd: "500.00",
      sellingPriceUsd: "650.00",
      purchaseCost: "61250.00",
      sellingPrice: "79625.00",
    });
  });
  it("recalculates both BDT prices when only the rate changes", () => {
    expect(resolvePrices(usdProduct, { usdRate: "125" })).toMatchObject({ purchaseCost: "62500.00", sellingPrice: "81250.00" });
  });
  it("drops the USD data when switched back to BDT", () => {
    expect(resolvePrices(usdProduct, { priceCurrency: "BDT", purchaseCost: "1.00", sellingPrice: "2.00" })).toEqual({ ...ZERO_PRICES, purchaseCost: "1.00", sellingPrice: "2.00" });
  });
  it("leaves a BDT cost alone when a role without seeCost switches to USD", () => {
    const bdt = { ...ZERO_PRICES, purchaseCost: "900.00", sellingPrice: "1000.00" };
    expect(resolvePrices(bdt, { priceCurrency: "USD", usdRate: "100", sellingPriceUsd: "12.00" })).toMatchObject({ purchaseCost: "900.00", purchaseCostUsd: null, sellingPrice: "1200.00" });
  });
  it("refuses USD without a rate, and amounts of the other currency", () => {
    expect(path(() => resolvePrices(ZERO_PRICES, { priceCurrency: "USD", sellingPriceUsd: "5.00" }))).toBe("usdRate");
    expect(path(() => resolvePrices(usdProduct, { sellingPrice: "5.00" }))).toBe("sellingPrice");
    expect(path(() => resolvePrices(ZERO_PRICES, { sellingPriceUsd: "5.00" }))).toBe("sellingPriceUsd");
    expect(path(() => resolvePrices(ZERO_PRICES, { priceCurrency: "USD", usdRate: "122", sellingPriceUsd: "999999999999.99" }))).toBe("sellingPriceUsd");
  });
});

describe("USD price input and visibility", () => {
  it("parses the request and refuses a zero rate", () => {
    const p = CreateProductSchema.parse({ name: "X", model: "M-1", priceCurrency: "usd", usdRate: "122.5", purchaseCostUsd: "", sellingPriceUsd: "650" });
    expect(p).toMatchObject({ priceCurrency: "USD", usdRate: "122.5", purchaseCostUsd: "0.00", sellingPriceUsd: "650.00" });
    expect(CreateProductSchema.safeParse({ name: "X", model: "M-1", priceCurrency: "USD", usdRate: "0" }).success).toBe(false);
    expect(CreateProductSchema.safeParse({ name: "X", model: "M-1", priceCurrency: "EUR" }).success).toBe(false);
  });
  it("hides the USD purchase cost without seeCost", () => {
    const out = filterSensitiveFields({ purchaseCostUsd: "500.00", sellingPriceUsd: "650.00" }, { flags: { seeCost: false, seeProfit: false, seeMargin: false } });
    expect(out).toEqual({ sellingPriceUsd: "650.00" });
  });
});
