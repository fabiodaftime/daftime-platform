import { configDefaults, defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react-swc";
import path from "path";

// Anciens tableaux sur mesure (Digit, PC Group…, src/components/dashboard) : hors de `npm test` et des portes de la CI.
// Leurs tests se rejouent à part, dans le job non bloquant « Anciens tableaux » : ANCIENS_TABLEAUX=1 npx vitest run.
const ANCIENS_TABLEAUX = "src/components/dashboard/**";
const anciensSeuls = process.env.ANCIENS_TABLEAUX === "1";

export default defineConfig({
  plugins: [react()],
  test: {
    environment: "jsdom",
    globals: true,
    setupFiles: ["./src/test/setup.ts"],
    // + tests purs du moteur (edge functions) : parsers / cœur, sans I/O Deno.
    include: anciensSeuls
      ? [`${ANCIENS_TABLEAUX}/*.{test,spec}.{ts,tsx}`]
      : ["src/**/*.{test,spec}.{ts,tsx}", "supabase/functions/_shared/**/*.test.ts"],
    exclude: anciensSeuls ? configDefaults.exclude : [...configDefaults.exclude, ANCIENS_TABLEAUX],
  },
  resolve: {
    alias: { "@": path.resolve(__dirname, "./src") },
  },
});
