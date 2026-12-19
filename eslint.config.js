import js from "@eslint/js";
import tseslint from "typescript-eslint";

export default tseslint.config(
  { ignores: ["**/dist/**", "**/node_modules/**", "examples/**/.loom/**", "examples/*/export/**", "bench/results/**", "docs/.vitepress/cache/**", "docs/.vitepress/dist/**"] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    rules: {
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_", varsIgnorePattern: "^_" }],
      "@typescript-eslint/no-unsafe-function-type": "off",
      "@typescript-eslint/no-explicit-any": "error",
      // Walking up/down the tree from `this` is idiomatic here.
      "@typescript-eslint/no-this-alias": "off",
    },
  },
);
