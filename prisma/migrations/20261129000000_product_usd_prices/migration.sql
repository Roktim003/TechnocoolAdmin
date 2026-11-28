-- Product prices can be entered in USD. purchaseCost / sellingPrice stay in BDT (USD × usdRate);
-- the USD amounts and the rate are kept as entered. Existing products stay BDT.
ALTER TABLE "Product"
  ADD COLUMN "priceCurrency" "CurrencyCode" NOT NULL DEFAULT 'BDT',
  ADD COLUMN "usdRate" DECIMAL(14,4),
  ADD COLUMN "purchaseCostUsd" DECIMAL(14,2),
  ADD COLUMN "sellingPriceUsd" DECIMAL(14,2);

ALTER TABLE "Product"
  ADD CONSTRAINT "Product_price_currency_check" CHECK (
    ("priceCurrency" = 'BDT' AND "usdRate" IS NULL AND "purchaseCostUsd" IS NULL AND "sellingPriceUsd" IS NULL)
    OR ("priceCurrency" = 'USD' AND "usdRate" > 0)
  );
