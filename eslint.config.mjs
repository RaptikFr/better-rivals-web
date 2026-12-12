import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    rules: {
      // Tout le site charge ses données côté client (fetch dans useEffect →
      // setState) : ce pattern est volontaire. Une vraie correction passerait
      // par des Server Components ou React Query — chantier séparé.
      "react-hooks/set-state-in-effect": "warn",
    },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // Maquettes statiques du projet design claude.ai (design_handoff_skins) :
    // pas du code de l'app, jamais buildé — hors périmètre du lint.
    "Modernisation du site/**",
    // Tesseract.js minifié, copié depuis node_modules (scripts/copier-tesseract.mjs).
    "public/tesseract/**",
  ]),
]);

export default eslintConfig;
