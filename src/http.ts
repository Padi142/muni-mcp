import { createServer, type IncomingMessage } from "node:http";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream as NodeReadableStream } from "node:stream/web";
import { createMcpHandler, hostHeaderValidationResponse, type McpServer } from "@modelcontextprotocol/server";

function toRequest(req: IncomingMessage) {
  const headers = new Headers();
  for (const [name, value] of Object.entries(req.headers)) {
    if (value !== undefined) headers.set(name, Array.isArray(value) ? value.join(", ") : value);
  }
  const hasBody = req.method !== "GET" && req.method !== "HEAD";
  return new Request(new URL(req.url ?? "/", "http://localhost"), {
    method: req.method,
    headers,
    ...(hasBody ? { body: Readable.toWeb(req) as ReadableStream, duplex: "half" } : {}),
  });
}

/**
 * Serve MCP over Streamable HTTP at /mcp, without sessions. It has no authentication of its own, so it must only be
 * reachable through something that has, such as a Cloudflare Tunnel behind Access. Only requests whose `Host` is
 * local are answered, which stops web pages from reaching it by DNS rebinding.
 */
export function serveHttp(createMcpServer: () => McpServer, { host, port }: { host: string; port: number }) {
  const handler = createMcpHandler(createMcpServer, { onerror: (error) => console.error(`mcp: ${error.message}`) });
  const server = createServer(async (req, res) => {
    try {
      const request = toRequest(req);
      const response = hostHeaderValidationResponse(request, ["localhost", "127.0.0.1"])
        ?? (new URL(request.url).pathname === "/mcp" ? await handler.fetch(request) : new Response(null, { status: 404 }));
      res.writeHead(response.status, Object.fromEntries(response.headers));
      if (response.body) await pipeline(Readable.fromWeb(response.body as NodeReadableStream), res);
      else res.end();
    } catch (error) {
      console.error(`http: ${error instanceof Error ? error.message : String(error)}`);
      if (res.headersSent) res.destroy();
      else res.writeHead(500).end();
    }
  });
  return server.listen(port, host, () => console.error(`muni-mcp listening on ${host}:${port}`));
}
