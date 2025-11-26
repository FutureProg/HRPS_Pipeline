# Dependencies

This project uses Deno and fetches dependencies directly from URLs.

## Main Dependencies

- **std@0.208.0** - Deno standard library
  - `flags` - Command-line argument parsing

- **postgres@v0.17.0** - PostgreSQL client for Deno
  - Database connectivity and query execution

## Python Dependencies (Original - No Longer Needed)

The following Python packages were used in the original version:
- pandas
- geopandas
- sqlalchemy
- urllib (built-in)
- json (built-in)
- argparse (built-in)

These are no longer required as Deno provides built-in functionality or alternative packages.

## Usage

No installation step required. Dependencies are automatically fetched when running:

```bash
deno run --allow-net --allow-env main.ts
```

Deno caches dependencies after the first fetch.
