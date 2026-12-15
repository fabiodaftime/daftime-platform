import { defineConfig, type Plugin } from "vite";
import { readFileSync } from "fs";
import react from "@vitejs/plugin-react-swc";
import path from "path";

// En dev, Vite ignore vercel.json : /portugal ou /hong-kong/emirats tomberaient sur le SPA
// (index.html) au lieu de leur entrée autonome. On rejoue ici les rewrites « exacts » de
// vercel.json (ceux sans regex), pour que les entrées répondent aux mêmes URLs qu'en production.
function vercelRewritesInDev(): Plugin {
  const { rewrites } = JSON.parse(readFileSync(path.resolve(__dirname, "vercel.json"), "utf8")) as {
    rewrites: { source: string; destination: string }[];
  };
  const exact = new Map(rewrites.filter((r) => !/[()?*+]/.test(r.source)).map((r) => [r.source, r.destination]));
  return {
    name: "daftime-vercel-rewrites-dev",
    apply: "serve",
    configureServer(server) {
      server.middlewares.use((req, _res, next) => {
        const url = req.url ?? "";
        const q = url.indexOf("?");
        const pathname = (q === -1 ? url : url.slice(0, q)).replace(/\/+$/, "") || "/";
        const dest = exact.get(pathname);
        if (dest) req.url = dest + (q === -1 ? "" : url.slice(q));
        next();
      });
    },
  };
}

// https://vitejs.dev/config/
export default defineConfig(() => ({
  server: {
    host: "::",
    port: 8080,
  },
  plugins: [react(), vercelRewritesInDev()],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
  build: {
    rollupOptions: {
      input: {
        // Application (landings e-commerce, dashboards, admin, espace client) — SPA react-router.
        main: path.resolve(__dirname, "index.html"),
        // Landing publicitaire Portugal — entrée autonome, hors SPA : elle doit tenir
        // un FCP < 2 s sur mobile et porter ses propres meta (lang fr, Open Graph).
        // Voir src/portugal.tsx.
        portugal: path.resolve(__dirname, "portugal/index.html"),
        // Landing « consultation e-commerce » + sa page /merci. Voir src/consultation.tsx.
        consultation: path.resolve(__dirname, "consultation-ecommerce/index.html"),
        // Landings Hong Kong (3 angles, un gabarit) — entrées autonomes, même principe que Portugal.
        // Une entrée HTML par URL (meta et Open Graph propres), le même script src/hong-kong.tsx.
        hongkong: path.resolve(__dirname, "hong-kong/index.html"),
        hongkongEmirats: path.resolve(__dirname, "hong-kong/emirats/index.html"),
        hongkongPortugal: path.resolve(__dirname, "hong-kong/portugal/index.html"),
        // Landing « restauration » (pubs hospitality : RDV ou envoi de documents). Voir src/restauration.tsx.
        restauration: path.resolve(__dirname, "restauration/index.html"),
        // La même landing en anglais (/restauration-en, flyers imprimés) : même script, c'est le lang de l'entrée
        // HTML qui choisit les textes. Voir src/landing-restauration/locale.ts.
        restaurationEn: path.resolve(__dirname, "restauration-en/index.html"),
        // Landings « e-book » restaurateurs (campagne Meta Émirats, Hong Kong, Portugal). Voir src/ebook.tsx.
        ebook10: path.resolve(__dirname, "ebook/10-chiffres/index.html"),
        ebookTreso: path.resolve(__dirname, "ebook/tresorerie/index.html"),
      },
    },
  },
}));
