-- Stock counts: whoever submits a count can review and post its adjustment, unless this is
-- switched on (then another user with inventory APPROVE has to approve it).
ALTER TABLE "InventorySettings" ADD COLUMN "countsNeedApproval" BOOLEAN NOT NULL DEFAULT false;
