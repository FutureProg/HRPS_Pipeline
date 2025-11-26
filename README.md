# HRPS Pipeline - Deno Deploy Version

This is a Deno TypeScript conversion of the HRPS Crime Data Pipeline. It fetches and stores HRPS traffic-related incident data.

## Requirements

- Deno 1.37 or later
- PostgreSQL database
- DATABASE_URL environment variable set

## Installation

No installation required - Deno will automatically fetch dependencies on first run.

## Usage

Set your database URL:
```bash
export DATABASE_URL="postgresql://user:password@host:port/database"
```

Run the pipeline:
```bash
deno task start
```

### Command Line Options

- `--force-backfill`: Force backfill mode
- `--start-date=YYYY-MM-DD`: Start date for data fetch
- `--end-date=YYYY-MM-DD`: End date for data fetch
- `--days=N`: Number of days to fetch (default: 7)
- `--backfill-date=YYYY-MM-DD`: Minimum backfill date (default: 2023-12-01)

### Examples

Fetch last 14 days:
```bash
deno run --allow-net --allow-env main.ts --days=14
```

Fetch specific date range:
```bash
deno run --allow-net --allow-env main.ts --start-date=2024-01-01 --end-date=2024-01-31
```

Force backfill:
```bash
deno run --allow-net --allow-env main.ts --force-backfill --start-date=2024-01-01
```

## Deno Deploy

### Option 1: HTTP Server (Recommended for Deno Deploy)

The `server.ts` file provides an HTTP API for triggering the pipeline:

```bash
deno run --allow-net --allow-env server.ts
```

Endpoints:
- `GET /health` - Health check
- `POST /run` - Execute the pipeline

To deploy to Deno Deploy:

1. Create a project at https://dash.deno.com
2. Connect your GitHub repository
3. Set the entry point to `server.ts`
4. Add the `DATABASE_URL` environment variable in project settings
5. Deploy!

Alternatively, use the `deployctl` CLI:
```bash
deployctl deploy --project=your-project-name --env=DATABASE_URL=your-database-url server.ts
```

### Option 2: Direct CLI Execution

For scheduled execution or local use:
```bash
deno run --allow-net --allow-env main.ts
```

## Database Schema

The pipeline creates a `hrps_data` table with the following structure:
- DATE (TIMESTAMP)
- DESCRIPTION (VARCHAR)
- CITY (VARCHAR)
- ADDRESS (VARCHAR)
- NEIGHBOURHOOD (VARCHAR)

Primary key: (DATE, DESCRIPTION, CITY, ADDRESS, NEIGHBOURHOOD)

## Development

Watch mode for development:
```bash
deno task dev
```

Format code:
```bash
deno fmt
```

Lint code:
```bash
deno lint
```

## Migration from Python

This Deno version provides equivalent functionality to the original Python pipeline:
- Fetches data from HRPS ArcGIS API
- Handles pagination for large result sets
- Upserts data to PostgreSQL with conflict handling
- Supports backfilling and incremental updates
- Command-line argument parsing

Key differences:
- Uses Deno's built-in fetch API instead of urllib
- Uses deno-postgres instead of SQLAlchemy
- TypeScript for type safety
- No virtual environment needed - dependencies are URLs
