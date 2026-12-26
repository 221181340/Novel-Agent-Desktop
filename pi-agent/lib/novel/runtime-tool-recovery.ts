import type { InlineExtension } from "@earendil-works/pi-coding-agent";
import type { NovelModuleType } from "./project-types.ts";
import { novelExtensionToolNamesForModule } from "./runtime-isolation.ts";

/** Recheck historical lookup failures against this run's actual, scoped loadout. */
export function novelToolRecoveryExtension(moduleType: NovelModuleType): InlineExtension {
  return {
    name: "novel-tool-recovery",
    hidden: true,
    factory(pi) {
      pi.on("before_agent_start", (_event, context) => {
        const active = new Set(novelExtensionToolNamesForModule(pi.getActiveTools(), moduleType));
        const recovered = new Set<string>();
        for (const entry of context.sessionManager.getBranch()) {
          if (entry.type !== "message" || entry.message.role !== "toolResult") continue;
          const message = entry.message;
          if (!message.isError || !active.has(message.toolName)) continue;
          const text = message.content.filter((block) => block.type === "text").map((block) => block.text).join("\n");
          if (/\bTool (?:[\w.-]+ )?not found\b/iu.test(text)) recovered.add(message.toolName);
        }
        if (recovered.size === 0) return;
        return {
          message: {
            customType: "novel-tool-recovery",
            display: false,
            content: [
              "[Application runtime capability update]",
              `Previously missing tools are registered and active for this run: ${[...recovered].sort().join(", ")}.`,
              "Their current parameter schemas are included in this request. Historical 'Tool not found' results, including summaries recalled from memory, describe earlier calls, not this run's tool availability.",
              "For an already requested and authorized pending step, use the current tool and its schema rather than repeating the old missing-tool blocker. Report a current failure only from its actual new result.",
              "This notice does not record a choice, confirm an artifact, authorize a new phase, or guarantee execution success. Preserve the original user choice, project binding, confirmation gates, and all tool validation. Never fabricate a record or bypass a failed call.",
            ].join("\n"),
          },
        };
      });
    },
  };
}
