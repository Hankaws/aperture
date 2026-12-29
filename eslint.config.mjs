import js from "@eslint/js";
import prettier from "eslint-config-prettier";
import reactHooks from "eslint-plugin-react-hooks";
import reactRefresh from "eslint-plugin-react-refresh";
import globals from "globals";
import tseslint from "typescript-eslint";

const helperHome = (name, module, use = name) =>
  ["FunctionDeclaration", "VariableDeclarator"].map((type) => ({
    selector: `${type}[id.name='${name}']`,
    message: `Do not define \`${name}\` here: import { ${use} } from "<relative path to>/lib/${module}.ts" (src/lib/${module}.ts is its one home; use a relative path with .ts so tests can load it).`,
  }));
// [name nobody should define here, module that owns it, what to import from it]
const HELPER_HOMES = [
  ...helperHome("isRecord", "guards"),
  ...helperHome("plural", "plural"),
  ...helperHome("dirOf", "path-parts", "dirname"),
  ...helperHome("dirname", "path-parts"),
];

const SKELETON_PATTERN = "animate-pulse.*bg-elevated|bg-elevated.*animate-pulse";
const SKELETON_HOME = ["Literal", "TemplateElement"].map((type) => ({
  selector:
    type === "Literal"
      ? `Literal[value=/${SKELETON_PATTERN}/]`
      : `TemplateElement[value.raw=/${SKELETON_PATTERN}/]`,
  message:
    'A loading placeholder is <Skeleton className="h-40 rounded-2xl" />, imported from "@/components/ui/skeleton": do not spell out animate-pulse and bg-elevated again.',
}));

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
      // By name: the plugin's own list also holds the React Compiler's rules since version 7.
      "react-hooks/rules-of-hooks": "error",
      "react-hooks/exhaustive-deps": "warn",
      // A route counts as a component: the router's own plugin refreshes it.
      "react-refresh/only-export-components": [
        "warn",
        { allowConstantExport: true, extraHOCs: ["createFileRoute", "createRootRoute"] },
      ],
      "@typescript-eslint/no-unused-vars": [
        "warn",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_" },
      ],
      "@typescript-eslint/no-explicit-any": "off",
    },
  },
  // One owner for each tiny helper that kept being copied: `isRecord` four
  // times, `plural` six, a folder-of-a-path function four (while an unused
  // `dirname` sat in utils.ts). The error names the module to import instead.
  {
    files: ["src/**/*.{ts,tsx}"],
    ignores: ["src/lib/guards.ts", "src/lib/plural.ts", "src/lib/path-parts.ts"],
    rules: { "no-restricted-syntax": ["error", ...HELPER_HOMES] },
  },
  // The loading placeholder was pasted into 22 places across 16 files
  // (`animate-pulse` + `bg-elevated`); `Skeleton` is its one home. This block
  // replaces the one above for these files, so it lists the helper rules too.
  {
    files: ["src/**/*.tsx"],
    ignores: ["src/components/ui/skeleton.tsx"],
    rules: { "no-restricted-syntax": ["error", ...HELPER_HOMES, ...SKELETON_HOME] },
  },
  // Disable rules that conflict with Prettier formatting.
  prettier,
);
