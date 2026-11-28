import Decimal from "decimal.js";
import { CatalogErrors } from "./errors";

const D = Decimal.clone({ precision: 40, rounding: Decimal.ROUND_HALF_UP });
/** Decimal(14,2): at most 12 integer digits. */
const MAX_BDT = new D("999999999999.99");

export const PRICE_CURRENCIES = ["BDT", "USD"] as const;
export type PriceCurrency = (typeof PRICE_CURRENCIES)[number];

/**
 * A product's prices. `purchaseCost` / `sellingPrice` are always BDT: stock, sales and reports
 * use them. For a product priced in USD they are the USD amounts × `usdRate` (BDT per 1 USD).
 */
export interface ProductPrices {
  priceCurrency: PriceCurrency;
  usdRate: string | null;
  purchaseCost: string;
  sellingPrice: string;
  purchaseCostUsd: string | null;
  sellingPriceUsd: string | null;
}

export const ZERO_PRICES: ProductPrices = { priceCurrency: "BDT", usdRate: null, purchaseCost: "0.00", sellingPrice: "0.00", purchaseCostUsd: null, sellingPriceUsd: null };

/** USD × rate in BDT, 2 decimals, half-up. Null when it doesn't fit the column. */
export function usdToBdt(usd: string, rate: string): string | null {
  const bdt = new D(usd).times(rate).toDecimalPlaces(2, D.ROUND_HALF_UP);
  return bdt.gt(MAX_BDT) ? null : bdt.toFixed(2);
}

/**
 * The prices after a create / update request. BDT: the BDT amounts as given, no USD data.
 * USD: the BDT amounts are calculated from the USD amounts and the rate, never taken from the
 * request; a USD amount that was never entered leaves its BDT amount as it is.
 */
export function resolvePrices(current: ProductPrices, input: Partial<ProductPrices>): ProductPrices {
  const given = (k: keyof ProductPrices) => input[k] !== undefined && input[k] !== null;
  if ((input.priceCurrency ?? current.priceCurrency) === "BDT") {
    for (const k of ["usdRate", "purchaseCostUsd", "sellingPriceUsd"] as const) if (given(k)) throw CatalogErrors.priceCurrencyMismatch(k, "BDT");
    return { ...ZERO_PRICES, purchaseCost: input.purchaseCost ?? current.purchaseCost, sellingPrice: input.sellingPrice ?? current.sellingPrice };
  }
  for (const k of ["purchaseCost", "sellingPrice"] as const) if (given(k)) throw CatalogErrors.priceCurrencyMismatch(k, "USD");
  const usdRate = input.usdRate ?? current.usdRate;
  if (!usdRate) throw CatalogErrors.usdRateRequired();
  const bdt = (usd: string | null, keep: string, path: string) => {
    if (usd === null) return keep;
    const v = usdToBdt(usd, usdRate);
    if (v === null) throw CatalogErrors.priceTooLarge(path);
    return v;
  };
  const purchaseCostUsd = input.purchaseCostUsd ?? current.purchaseCostUsd;
  const sellingPriceUsd = input.sellingPriceUsd ?? current.sellingPriceUsd;
  return {
    priceCurrency: "USD",
    usdRate,
    purchaseCostUsd,
    sellingPriceUsd,
    purchaseCost: bdt(purchaseCostUsd, current.purchaseCost, "purchaseCostUsd"),
    sellingPrice: bdt(sellingPriceUsd, current.sellingPrice, "sellingPriceUsd"),
  };
}
