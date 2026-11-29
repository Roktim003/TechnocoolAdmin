import { BusinessRuleError, ConflictError, ForbiddenError, ValidationError } from "@/shared/errors/app-error";

export const CatalogErrors = {
  codeTaken: (code: string) => new ConflictError(`Code '${code}' is already used by another product.`, [{ path: "code", message: "This code is already in use." }]),
  barcodeTaken: (barcode: string) =>
    new ConflictError(`Barcode '${barcode}' is already used by another product.`, [{ path: "barcode", message: "This barcode is already in use." }]),
  codeImmutable: () => new BusinessRuleError("A product's code can't be changed after it is created.", "CODE_IMMUTABLE"),
  catalogNameTaken: (name: string) => new ConflictError(`A catalog named '${name}' already exists.`, [{ path: "name", message: "Catalog name is already taken." }]),
  categoryNameTaken: (name: string) => new ConflictError(`A category named '${name}' already exists.`, [{ path: "name", message: "Category name is already taken." }]),
  unitCodeTaken: (code: string) => new ConflictError(`A unit with code '${code}' already exists.`, [{ path: "code", message: "Unit code is already taken." }]),
  unknownCatalog: () => new BusinessRuleError("The selected catalog does not exist.", "UNKNOWN_CATALOG"),
  unknownCategory: () => new BusinessRuleError("The selected category does not exist.", "UNKNOWN_CATEGORY"),
  unknownUnit: () => new BusinessRuleError("The selected unit does not exist.", "UNKNOWN_UNIT"),
  /** A default (brand / category "Other", unit "pcs") is missing or inactive: the seed creates them. */
  defaultMissing: (what: string) => new BusinessRuleError(`Choose a ${what}: the default ${what} is missing or inactive.`, "DEFAULT_REFERENCE_MISSING", { path: what === "brand" ? "catalogId" : what === "category" ? "categoryId" : "unitId" }),
  usdRateRequired: () => new ValidationError("Enter the exchange rate (BDT per 1 USD).", [{ path: "usdRate", message: "Enter the exchange rate (BDT per 1 USD)." }]),
  priceCurrencyMismatch: (path: string, currency: "BDT" | "USD") => {
    const message = currency === "USD" ? "This product is priced in USD: send the USD amounts and usdRate, or priceCurrency BDT." : "USD amounts and usdRate need priceCurrency USD.";
    return new ValidationError(message, [{ path, message }]);
  },
  priceTooLarge: (path: string) => new ValidationError("The price in BDT is too large.", [{ path, message: "Too large once converted to BDT." }]),
  codeNotGenerated: () => new BusinessRuleError("Could not make a free code from the model number. Enter a code.", "CODE_NOT_GENERATED", { path: "code" }),
  unknownSupplier: () => new BusinessRuleError("The selected default supplier does not exist.", "UNKNOWN_SUPPLIER"),
  inactiveSupplier: (name: string) => new BusinessRuleError(`Supplier '${name}' is inactive.`, "INACTIVE_SUPPLIER"),
  inactiveCatalog: (name: string) => new BusinessRuleError(`Catalog '${name}' is inactive. Choose an active catalog.`, "INACTIVE_CATALOG"),
  inactiveCategory: (name: string) => new BusinessRuleError(`Category '${name}' is inactive. Choose an active category.`, "INACTIVE_CATEGORY"),
  inactiveUnit: (code: string) => new BusinessRuleError(`Unit '${code}' is inactive. Choose an active unit.`, "INACTIVE_UNIT"),
  purchaseUnitIncomplete: () =>
    new BusinessRuleError("Set both the purchase unit and its conversion factor, or neither.", "PURCHASE_UNIT_INCOMPLETE"),
  purchaseFactorInvalid: () => new BusinessRuleError("The purchase unit conversion factor must be greater than 0.", "PURCHASE_FACTOR_INVALID"),
  catalogInUse: (count: number) =>
    new BusinessRuleError(`This catalog has ${count} product${count === 1 ? "" : "s"}. Deactivate it instead of deleting.`, "CATALOG_IN_USE"),
  categoryInUse: (count: number) =>
    new BusinessRuleError(`This category is used by ${count} product${count === 1 ? "" : "s"}. Deactivate it instead of deleting.`, "CATEGORY_IN_USE"),
  usedByDeleted: (kind: "catalog" | "category", count: number) =>
    new BusinessRuleError(
      `${count} deleted product${count === 1 ? " still belongs" : "s still belong"} to this ${kind === "catalog" ? "brand" : "category"}, so it can't be removed. Deactivate it instead.`,
      kind === "catalog" ? "CATALOG_IN_USE" : "CATEGORY_IN_USE",
    ),
  photoLimit: (max: number) => new BusinessRuleError(`A product can have at most ${max} photos.`, "PHOTO_LIMIT"),
  alreadyDiscontinued: () => new BusinessRuleError("This product is already discontinued.", "ALREADY_DISCONTINUED"),
  alreadyActive: () => new BusinessRuleError("This product is already active.", "ALREADY_ACTIVE"),
  productDeleted: () => new BusinessRuleError("This product is deleted. Restore it first.", "PRODUCT_DELETED"),
  alreadyDeleted: () => new BusinessRuleError("This product is already deleted.", "ALREADY_DELETED"),
  fullOnly: () => new ForbiddenError("Only roles with full Catalog access can delete or restore products."),
  productNotDeleted: () => new BusinessRuleError("This product is not deleted.", "PRODUCT_NOT_DELETED"),
  productHasStock: (what: string) =>
    new BusinessRuleError(`This product still has ${what}. Move it out (Stock Out, Adjustment or a transfer) before deleting the product.`, "PRODUCT_HAS_STOCK"),
};
