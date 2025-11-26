import { run } from "./main.ts";

/**
 * HTTP handler for Deno Deploy
 * This allows the pipeline to be triggered via HTTP requests
 */
async function handler(req: Request): Promise<Response> {
  const url = new URL(req.url);

  // Health check endpoint
  if (url.pathname === "/health") {
    return new Response(JSON.stringify({ status: "ok" }), {
      headers: { "content-type": "application/json" },
    });
  }

  // Main pipeline endpoint
  if (url.pathname === "/run" && req.method === "POST") {
    try {
      // Run the pipeline
      await run();
      
      return new Response(
        JSON.stringify({ 
          success: true, 
          message: "Pipeline executed successfully" 
        }),
        {
          status: 200,
          headers: { "content-type": "application/json" },
        }
      );
    } catch (error) {
      console.error("Pipeline error:", error);
      
      return new Response(
        JSON.stringify({ 
          success: false, 
          error: error instanceof Error ? error.message : "Unknown error" 
        }),
        {
          status: 500,
          headers: { "content-type": "application/json" },
        }
      );
    }
  }

  // Default response for unknown routes
  return new Response(
    JSON.stringify({
      message: "HRPS Pipeline API",
      endpoints: {
        "/health": "GET - Health check",
        "/run": "POST - Execute pipeline",
      },
    }),
    {
      status: 404,
      headers: { "content-type": "application/json" },
    }
  );
}

// Start the HTTP server for Deno Deploy
Deno.serve(handler);
