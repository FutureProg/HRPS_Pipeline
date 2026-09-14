export interface ArcgisPage {
  features: { attributes: Record<string, unknown> }[];
  exceededTransferLimit?: boolean;
}

export type FetchPage = (offset: number) => Promise<ArcgisPage>;
export type Sleep = (ms: number) => Promise<void>;

export async function fetchAllFeatures(
  fetchPage: FetchPage,
  sleep: Sleep,
): Promise<Record<string, unknown>[]> {
  const results: Record<string, unknown>[] = [];
  let offset = 0;

  while (true) {
    const page = await fetchPage(offset);
    results.push(...page.features.map((f) => f.attributes));

    if (!page.exceededTransferLimit) {
      return results;
    }

    await sleep(2000);
    offset += page.features.length;
  }
}
