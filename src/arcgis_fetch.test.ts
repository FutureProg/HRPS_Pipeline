import { assertEquals } from "@std/assert";
import { describe, it } from "@std/testing/bdd";
import { fetchAllFeatures } from "./arcgis_fetch.ts";

describe("fetchAllFeatures", () => {
  it("returns all attributes from a single page when the limit isn't exceeded", async () => {
    const fetchPage = (_offset: number) =>
      Promise.resolve({
        features: [
          { attributes: { OBJECTID: 1 } },
          { attributes: { OBJECTID: 2 } },
        ],
        exceededTransferLimit: false,
      });

    const results = await fetchAllFeatures(fetchPage, () => Promise.resolve());

    assertEquals(results, [{ OBJECTID: 1 }, { OBJECTID: 2 }]);
  });

  it("follows exceededTransferLimit by requesting the next offset", async () => {
    const offsetsRequested: number[] = [];
    const fetchPage = (offset: number) => {
      offsetsRequested.push(offset);
      if (offset === 0) {
        return Promise.resolve({
          features: [
            { attributes: { OBJECTID: 1 } },
            { attributes: { OBJECTID: 2 } },
          ],
          exceededTransferLimit: true,
        });
      }
      return Promise.resolve({
        features: [{ attributes: { OBJECTID: 3 } }],
        exceededTransferLimit: false,
      });
    };

    const results = await fetchAllFeatures(fetchPage, () => Promise.resolve());

    assertEquals(offsetsRequested, [0, 2]);
    assertEquals(results, [
      { OBJECTID: 1 },
      { OBJECTID: 2 },
      { OBJECTID: 3 },
    ]);
  });

  it("throttles between pages by awaiting sleep before the next request", async () => {
    const calls: string[] = [];
    const fetchPage = (offset: number) => {
      calls.push(`fetch:${offset}`);
      if (offset === 0) {
        return Promise.resolve({
          features: [{ attributes: { OBJECTID: 1 } }],
          exceededTransferLimit: true,
        });
      }
      return Promise.resolve({
        features: [],
        exceededTransferLimit: false,
      });
    };
    const sleep = (_ms: number) => {
      calls.push("sleep");
      return Promise.resolve();
    };

    await fetchAllFeatures(fetchPage, sleep);

    assertEquals(calls, ["fetch:0", "sleep", "fetch:1"]);
  });
});
