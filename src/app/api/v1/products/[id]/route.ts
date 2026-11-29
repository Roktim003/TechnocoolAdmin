import { productHandlers } from "@/modules/catalog/interface/http";

export const GET = productHandlers.get;
export const PATCH = productHandlers.update;
export const DELETE = productHandlers.remove;
