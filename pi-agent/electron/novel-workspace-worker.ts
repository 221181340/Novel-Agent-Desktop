import { parentPort, workerData } from "node:worker_threads";
import { preparePackagedNovelWorkspace } from "./novel-workspace";

try {
  const result = preparePackagedNovelWorkspace(workerData);
  parentPort?.postMessage({ result });
} catch (error) {
  parentPort?.postMessage({ error: error instanceof Error ? error.message : String(error) });
}
