import { mkdir, rm, stat, utimes } from "node:fs/promises";
import { dirname, join } from "node:path";

const WAIT_MS = 25;
const TIMEOUT_MS = 30_000;
const STALE_MS = 120_000;
const HEARTBEAT_MS = 5_000;

export async function withNovelProcessLock(projectRoot, operation) {
	const lockPath = join(projectRoot, ".novel-artifact-write.lock");
	await mkdir(dirname(lockPath), { recursive: true });
	const startedAt = Date.now();
	while (true) {
		try {
			await mkdir(lockPath);
			break;
		} catch (error) {
			const code = error && typeof error === "object" && "code" in error ? String(error.code) : "";
			if (code !== "EEXIST") throw error;
			try {
				if (Date.now() - (await stat(lockPath)).mtimeMs > STALE_MS) {
					await rm(lockPath, { recursive: true, force: true });
					continue;
				}
			} catch {
				// The owner may have released the lock between stat and retry.
			}
			if (Date.now() - startedAt >= TIMEOUT_MS) throw new Error(`timed out waiting for novel artifact process lock: ${lockPath}`);
			await new Promise((done) => setTimeout(done, WAIT_MS));
		}
	}
	const heartbeat = setInterval(() => {
		const now = new Date();
		void utimes(lockPath, now, now).catch(() => undefined);
	}, HEARTBEAT_MS);
	heartbeat.unref?.();
	try {
		return await operation();
	} finally {
		clearInterval(heartbeat);
		await rm(lockPath, { recursive: true, force: true });
	}
}
