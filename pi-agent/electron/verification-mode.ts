import path from "node:path";

/** Explicit installer verification gets a fresh home, profile and account store. */
export function resolveDesktopVerification(root: string | undefined) {
  if (root === undefined) return null;
  if (!root.trim() || !path.isAbsolute(root) || /[\u0000-\u001f]/u.test(root)) {
    throw new Error("Hidden verification requires an absolute isolated directory");
  }
  const absolute = path.resolve(root);
  if (absolute === path.parse(absolute).root) throw new Error("Hidden verification cannot use a drive root");
  return {
    root: absolute,
    home: path.join(absolute, "home"),
    userData: path.join(absolute, "desktop-profile"),
    agentDirectory: path.join(absolute, "agent"),
    logs: path.join(absolute, "logs"),
  };
}
