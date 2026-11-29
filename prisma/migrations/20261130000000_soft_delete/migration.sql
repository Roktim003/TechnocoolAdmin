-- Delete for products and stock entries. A product never used is removed; one with history is
-- hidden (deletedAt). A draft entry without a number is removed; any other entry is hidden, a
-- posted one after it has been reversed (the reversal is hidden too). Nothing in the stock ledger
-- is ever removed.
ALTER TABLE "Product" ADD COLUMN "deletedAt" TIMESTAMP(3), ADD COLUMN "deletedById" UUID;
ALTER TABLE "Product" ADD CONSTRAINT "Product_deletedById_fkey" FOREIGN KEY ("deletedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "StockEntry" ADD COLUMN "deletedAt" TIMESTAMP(3), ADD COLUMN "deletedById" UUID, ADD COLUMN "deleteReason" TEXT;
ALTER TABLE "StockEntry" ADD CONSTRAINT "StockEntry_deletedById_fkey" FOREIGN KEY ("deletedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
