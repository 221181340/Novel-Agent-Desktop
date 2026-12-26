import { streamSimple } from "@earendil-works/pi-ai/compat";

const FAST_SERVICE_TIER = "priority";

export default function registerNovelFastMode(pi) {
	pi.registerProvider("openai-codex", {
		api: "openai-codex-responses",
		streamSimple(model, context, options = {}) {
			return streamSimple(model, context, { ...options, serviceTier: FAST_SERVICE_TIER });
		},
	});
}
