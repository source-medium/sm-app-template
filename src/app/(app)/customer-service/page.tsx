import { CommercePage } from "@/features/commerce/page";
import type { SearchParams } from "@/lib/filters";
export const metadata = { title: "Customer service" };
export default async function Page({ searchParams }: { searchParams: Promise<SearchParams> }) {
  return <CommercePage module="customer-service" params={await searchParams} />;
}
