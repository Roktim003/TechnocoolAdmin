import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { AccessDenied } from "@/components/shell/PageStates";
import { catalog } from "@/modules/catalog/interface/container";
import { toProductDto } from "@/modules/catalog/interface/mappers";
import { filterSensitiveFields } from "@/shared/rbac/sensitive-fields";
import { NotFoundError } from "@/shared/errors/app-error";
import { UuidSchema } from "@/shared/validation/zod";
import { catalogAccess } from "../_lib/access";
import { ProductDetail } from "../_components/ProductDetail";

export const metadata: Metadata = { title: "Product" };

export default async function ProductPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ saved?: string; photoError?: string; stockPosted?: string; stockError?: string }> }) {
  const caps = await catalogAccess();
  if (!caps) return <AccessDenied what="Product catalog" />;
  const { id } = await params;
  if (!UuidSchema.safeParse(id).success) notFound();
  // Only a missing product is a 404; other errors go to the error page.
  const product = await catalog().products.get(id).catch((err) => {
    if (err instanceof NotFoundError) return null;
    throw err;
  });
  if (!product) notFound();
  const { saved, photoError, stockPosted, stockError } = await searchParams;
  const dto = filterSensitiveFields(toProductDto(product), { flags: { seeCost: caps.seeCost, seeProfit: false, seeMargin: false } });
  return <ProductDetail caps={caps} initial={dto} saved={saved === "1"} photoError={photoError ?? null} stockPosted={stockPosted ?? null} stockError={stockError ?? null} />;
}
