import { parse } from "https://deno.land/std@0.208.0/flags/mod.ts";
import { Client } from "https://deno.land/x/postgres@v0.17.0/mod.ts";

interface QueryParams {
  f: string;
  cacheHint: string;
  resultOffset: number;
  resultRecordCount: number;
  where: string;
  orderByFields: string;
  outFields: string;
  returnGeometry: string;
  spatialRel: string;
}

interface Feature {
  attributes: Record<string, any>;
}

interface ArcGISResponse {
  features: Feature[];
  exceededTransferLimit?: boolean;
}

interface DataRow {
  DATE: Date;
  DESCRIPTION: string;
  CITY?: string;
  ADDRESS?: string;
  NEIGHBOURHOOD?: string;
  [key: string]: any;
}

async function insertOnDuplicate(
  client: Client,
  tableName: string,
  data: DataRow[]
): Promise<void> {
  if (data.length === 0) return;

  const columns = Object.keys(data[0]);
  const placeholders = data.map((_, rowIdx) => {
    const rowPlaceholders = columns.map(
      (_, colIdx) => `$${rowIdx * columns.length + colIdx + 1}`
    );
    return `(${rowPlaceholders.join(", ")})`;
  });

  const values = data.flatMap((row) => columns.map((col) => row[col]));

  const updateClause = columns
    .map((col) => `${col} = EXCLUDED.${col}`)
    .join(", ");

  const query = `
    INSERT INTO ${tableName} (${columns.join(", ")})
    VALUES ${placeholders.join(", ")}
    ON CONFLICT (DATE, DESCRIPTION, CITY, ADDRESS, NEIGHBOURHOOD)
    DO UPDATE SET ${updateClause}
  `;

  await client.queryArray(query, values);
}

async function getData(
  startDate?: Date,
  endDate?: Date,
  days: number = 7
): Promise<DataRow[]> {
  const baseUrl =
    "https://services2.arcgis.com/o1LYr96CpFkfsDJS/arcgis/rest/services/Crime_Map/FeatureServer/0/query?";

  const descriptions = [
    " MVC - PI",
    " THEFT OF BICYCLE",
    " ROADSIDE TEST",
    " MVC - HIT & RUN",
    " DANGEROUS OPERATION - TRAFFIC",
    " MVC - FATALITY",
    " MVC - FATALITY",
    " IMPAIRED DRIVING",
  ];

  const allDescriptions = [
    ...descriptions,
    ...descriptions.map((d) => d.trim()),
  ];
  const descriptionsStr = allDescriptions.map((d) => `'${d}'`).join(",");

  const startDateStr = startDate
    ? `timestamp '${startDate.toISOString().split("T")[0]}'`
    : `current_timestamp - ${days}`;
  const endDateStr = endDate
    ? `timestamp '${endDate.toISOString().split("T")[0]}'`
    : `current_timestamp`;

  const where = `((date between ${startDateStr} and ${endDateStr}) and (description in (${descriptionsStr}) or description like '%MVC%'))`;

  const queryParams: QueryParams = {
    f: "json",
    cacheHint: "true",
    resultOffset: 0,
    resultRecordCount: 100,
    where: where,
    orderByFields: "DATE DESC",
    outFields: "*",
    returnGeometry: "false",
    spatialRel: "esriSpatialRelIntersects",
  };

  const allData: DataRow[] = [];

  while (true) {
    const params = new URLSearchParams(queryParams as any);
    const url = baseUrl + params.toString();
    console.log(url);

    const response = await fetch(url);
    const result: ArcGISResponse = await response.json();

    const items = result.features.map((x) => x.attributes);
    allData.push(...items);

    if (result.exceededTransferLimit === true) {
      await new Promise((resolve) =>
        setTimeout(
          resolve,
          2000 + (queryParams.resultOffset / queryParams.resultRecordCount) * 1000
        )
      );
      queryParams.resultOffset =
        queryParams.resultOffset + result.features.length;
    } else {
      break;
    }
  }

  return allData;
}

async function writeData(client: Client, data: any[]): Promise<void> {
  if (data.length === 0) {
    console.log("No data to write");
    return;
  }

  const processedData: DataRow[] = data.map((row) => {
    const epochMs = row.DATE || row.EPOCH;
    const date = new Date(epochMs);
    const description = row.DESCRIPTION?.trim() || "";

    const processed: DataRow = {
      DATE: date,
      DESCRIPTION: description,
    };

    // Copy other fields
    for (const [key, value] of Object.entries(row)) {
      if (key !== "OBJECTID" && key !== "DATE" && key !== "EPOCH" && key !== "DESCRIPTION") {
        processed[key] = value;
      }
    }

    return processed;
  });

  const chunkSize = 100;
  for (let i = 0; i < processedData.length; i += chunkSize) {
    const chunk = processedData.slice(i, i + chunkSize);
    await insertOnDuplicate(client, "hrps_data", chunk);
    console.log(`Inserted chunk ${i / chunkSize + 1} of ${Math.ceil(processedData.length / chunkSize)}`);
  }
}

async function getLatestDate(client: Client): Promise<Date | null> {
  try {
    const result = await client.queryObject<{ max: Date }>(
      "SELECT MAX(date) as max FROM hrps_data"
    );
    return result.rows[0]?.max || null;
  } catch (error) {
    console.error("Error getting latest date:", error);
    return null;
  }
}

async function createTable(client: Client): Promise<void> {
  const createTableQuery = `
    CREATE TABLE IF NOT EXISTS hrps_data (
      DATE TIMESTAMP NOT NULL,
      DESCRIPTION VARCHAR(255) NOT NULL,
      CITY VARCHAR(100),
      ADDRESS VARCHAR(255),
      NEIGHBOURHOOD VARCHAR(100),
      PRIMARY KEY (DATE, DESCRIPTION, CITY, ADDRESS, NEIGHBOURHOOD)
    );
  `;

  await client.queryArray(createTableQuery);
  console.log("Table created or already exists");
}

interface Args {
  forceBackfill: boolean;
  startDate?: Date;
  endDate?: Date;
  days: number;
  backfillDate: Date;
}

function getArgs(): Args {
  const args = parse(Deno.args, {
    boolean: ["force-backfill"],
    string: ["start-date", "end-date", "backfill-date"],
    default: {
      days: 7,
      "backfill-date": "2023-12-01",
    },
  });

  return {
    forceBackfill: args["force-backfill"] || false,
    startDate: args["start-date"] ? new Date(args["start-date"]) : undefined,
    endDate: args["end-date"] ? new Date(args["end-date"]) : undefined,
    days: typeof args.days === "number" ? args.days : 7,
    backfillDate: new Date(args["backfill-date"]),
  };
}

async function run(): Promise<void> {
  const args = getArgs();

  const databaseUrl = Deno.env.get("DATABASE_URL");
  if (!databaseUrl) {
    throw new Error("DATABASE_URL environment variable is not set");
  }

  const client = new Client(databaseUrl);
  await client.connect();

  try {
    // Ensure table exists
    await createTable(client);

    const latestDate = await getLatestDate(client);
    console.log(`Latest date in database: ${latestDate}`);

    let data: any[];

    if (args.forceBackfill) {
      console.log("Forcing backfill");
      data = await getData(args.startDate, args.endDate);
    } else {
      const today = new Date();
      today.setHours(0, 0, 0, 0);

      let startDate: Date | undefined = undefined;

      if (latestDate) {
        const daysDiff = Math.floor(
          (today.getTime() - latestDate.getTime()) / (1000 * 60 * 60 * 24)
        );

        if (daysDiff > args.days) {
          startDate = new Date(latestDate);

          // Check if more than 1 year
          const yearAgo = new Date(today);
          yearAgo.setFullYear(yearAgo.getFullYear() - 1);
          yearAgo.setDate(yearAgo.getDate() + 1);

          if (startDate < yearAgo) {
            startDate = yearAgo;
          }

          if (startDate < args.backfillDate) {
            startDate = args.backfillDate;
          }
        }
      }

      const effectiveStartDate = startDate || new Date(today.getTime() - args.days * 24 * 60 * 60 * 1000);
      console.log(
        `Getting data. start_date=${effectiveStartDate.toISOString().split("T")[0]}, end_date=${today.toISOString().split("T")[0]}, days=${args.days}`
      );
      data = await getData(startDate, undefined, args.days);
    }

    console.log(`Retrieved ${data.length} records`);
    console.log("Writing to SQL");
    await writeData(client, data);
    console.log("Done.");
  } finally {
    await client.end();
  }
}

// Run if this is the main module
if (import.meta.main) {
  run().catch((error) => {
    console.error("Error:", error);
    Deno.exit(1);
  });
}

// Export for Deno Deploy
export { run };
