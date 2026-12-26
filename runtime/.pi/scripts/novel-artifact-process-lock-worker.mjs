import { appendFile, readFile, writeFile } from "node:fs/promises";
import { withNovelProseProfileLock } from "./novel-prose-profile.mjs";

const [projectPath, logPath, workerId, holdMsText, counterPath] = process.argv.slice(2);
const holdMs = Number.parseInt(holdMsText ?? "0", 10);
await withNovelProseProfileLock(projectPath, async () => {
	await appendFile(logPath, `${workerId}:start\n`, "utf8");
	const counter = Number(await readFile(counterPath, "utf8"));
	await new Promise((resolve) => setTimeout(resolve, holdMs));
	await writeFile(counterPath, String(counter + 1), "utf8");
	await appendFile(logPath, `${workerId}:end\n`, "utf8");
});
