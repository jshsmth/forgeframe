import {
	createServer,
	type IncomingMessage,
	type Server,
	type ServerResponse,
} from "node:http";

const servers: Server[] = [];

/** Starts `server` on a free loopback port and returns its origin. */
export async function listen(server: Server): Promise<string> {
	servers.push(server);
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	const address = server.address();
	if (!address || typeof address === "string")
		throw new Error("Missing server port");
	return `http://127.0.0.1:${address.port}`;
}

/** Serves the library's files, and `page` at every other path, on a new origin. */
export function serveLibrary(
	library: ReadonlyMap<string, string>,
	page: string | ((req: IncomingMessage, res: ServerResponse) => string),
): Promise<string> {
	return listen(
		createServer((req, res) => {
			const script = library.get(req.url ?? "/");
			res.setHeader("Content-Type", script ? "text/javascript" : "text/html");
			res.end(script ?? (typeof page === "string" ? page : page(req, res)));
		}),
	);
}

/** Like {@link serveLibrary}, and adds the JSON that a page posts to `reports`. */
export function serveReportingPages(
	library: ReadonlyMap<string, string>,
	reports: unknown[],
	page: (path: string) => string,
): Promise<string> {
	return listen(
		createServer(async (req, res) => {
			if (req.method === "POST") {
				let body = "";
				for await (const chunk of req) body += chunk;
				reports.push(JSON.parse(body));
				res.end();
				return;
			}
			const path = (req.url ?? "/").split("?")[0] ?? "/";
			const script = library.get(path);
			res.setHeader("Content-Type", script ? "text/javascript" : "text/html");
			res.end(script ?? `<!doctype html>${page(path)}`);
		}),
	);
}

/** Closes every server {@link listen} started. Pass it to `test.afterAll`. */
export async function closeServers(): Promise<void> {
	// One worker runs several spec files, so the list must empty.
	await Promise.all(
		servers.splice(0).map(
			(server) =>
				new Promise<void>((resolve, reject) => {
					server.close((error) => (error ? reject(error) : resolve()));
					// close() waits for a connection that a browser opened ahead of time
					// and never used.
					server.closeAllConnections();
				}),
		),
	);
}
