import js from "@eslint/js";
import globals from "globals";
export default [
  { ignores: ["node_modules/**", "playwright-report/**", "test-results/**"] },
  {
    ...js.configs.recommended,
    files: ["**/*.js"],
    languageOptions: { globals: { ...globals.browser, ...globals.node } },
    rules: {
      ...js.configs.recommended.rules,
      "no-unused-vars": ["warn", { args: "none", caughtErrors: "none" }],
      "no-empty": ["error", { allowEmptyCatch: true }],
    },
  },
];
