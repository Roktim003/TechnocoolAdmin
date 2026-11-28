-- Stock entries post directly for everyone who can create them, unless this is switched on
-- (then only inventory FULL posts directly and the others submit for verification).
ALTER TABLE "InventorySettings" ADD COLUMN "entriesNeedApproval" BOOLEAN NOT NULL DEFAULT false;
