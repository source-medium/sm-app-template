import { CommercePage } from "@/features/commerce/page";
import type { SearchParams } from "@/lib/filters";
export const metadata = { title: "Fulfillment" };
export default async function Page({ searchParams }: { searchParams: Promise<SearchParams> }) {
  return <CommercePage module="fulfillment" params={await searchParams} />;
}
