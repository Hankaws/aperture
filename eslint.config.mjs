import js from "@eslint/js";
import prettier from "eslint-config-prettier";
import reactHooks from "eslint-plugin-react-hooks";
import reactRefresh from "eslint-plugin-react-refresh";
import globals from "globals";
import tseslint from "typescript-eslint";

/** Flat ESLint config for the TanStack Start app-builder template. */
export default tseslint.config(
  {
    ignores: [
      "dist/**",
      ".output/**",
      ".vercel/**",
      ".nitro/**",
      "node_modules/**",
      "src/routeTree.gen.ts",
      "packages/*/dist/**",
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ["**/*.{ts,tsx,js,jsx,mjs,cjs}"],
    languageOptions: {
      ecmaVersion: 2022,
      globals: { ...globals.browser, ...globals.node },
    },
    plugins: {
      "react-hooks": reactHooks,
      "react-refresh": reactRefresh,
    },
    rules: {
      ...reactHooks.configs.recommended.rules,
      "react-refresh/only-export-components": [
        "warn",
        { allowConstantExport: true },
      ],
      "@typescript-eslint/no-unused-vars": [
        "warn",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_" },
      ],
      "@typescript-eslint/no-explicit-any": "off",
    },
  },
  // One owner for each tiny helper that kept being copied. A fourth copy of
  // `isRecord` and a sixth of `plural` were each written by someone who did not
  // see the others, so the error names the module to import instead.
  {
    files: ["src/**/*.{ts,tsx}"],
    ignores: ["src/lib/guards.ts", "src/lib/plural.ts"],
    rules: {
      "no-restricted-syntax": [
        "error",
        ...[
          ["isRecord", "import { isRecord } from \"<relative path to>/lib/guards.ts\""],
          ["plural", "import { plural } from \"<relative path to>/lib/plural.ts\""],
        ].flatMap(([name, use]) =>
          ["FunctionDeclaration", "VariableDeclarator"].map((type) => ({
            selector: `${type}[id.name='${name}']`,
            message: `Do not define \`${name}\` here: ${use} (src/lib/${name === "isRecord" ? "guards" : "plural"}.ts is its one home; use a relative path with .ts so tests can load it).`,
          })),
        ),
      ],
    },
  },
  // Disable rules that conflict with Prettier formatting.
  prettier,
);
