-- Import documents are optional by default: no document has to be complete before a GRN (Imported)
-- is posted. Admins can tick the ones they want again under Stock → Settings → Import documents.
ALTER TABLE "InventorySettings" ALTER COLUMN "importDocsRequiredToPost" SET DEFAULT ARRAY[]::"ImportDocType"[];
UPDATE "InventorySettings" SET "importDocsRequiredToPost" = ARRAY[]::"ImportDocType"[];
