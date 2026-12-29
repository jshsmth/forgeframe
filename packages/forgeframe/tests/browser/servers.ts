import type { Server } from "node:http";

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
