import coreWebVitals from "eslint-config-next/core-web-vitals";
import typescript from "eslint-config-next/typescript";

const eslintConfig = [
  {
    ignores: [
      ".claude/worktrees/**",
      ".next/**",
      "electron/dist/**",
      "release/**",
      "out/**",
      "coverage/**",
      ".runtime*/**",
      ".ui*/**",
      "audit-exports/**",
      "tmp/**",
      // Frozen rollback and patch snapshots are evidence, not maintained source.
      "reports/**/deployment-backup/**",
      "reports/**/runtime-patch/**",
    ],
  },
  ...coreWebVitals,
  ...typescript,
  {
    files: ["scripts/**/*.cjs"],
    rules: { "@typescript-eslint/no-require-imports": "off" },
  },
  {
    rules: {
      // Omitted fields in object-rest projections are intentional exclusions.
      "@typescript-eslint/no-unused-vars": ["warn", { ignoreRestSiblings: true }],
      "react-hooks/immutability": "off",
      "react-hooks/refs": "off",
      "react-hooks/set-state-in-effect": "off",
    },
  },
];

export default eslintConfig;
