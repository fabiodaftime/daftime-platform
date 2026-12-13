import type { Config } from "tailwindcss";

export default {
  darkMode: ["class"],
  content: ["./pages/**/*.{ts,tsx}", "./components/**/*.{ts,tsx}", "./app/**/*.{ts,tsx}", "./src/**/*.{ts,tsx}"],
  prefix: "",
  theme: {
    container: {
      center: true,
      padding: "2rem",
      screens: {
        "2xl": "1400px",
      },
    },
    extend: {
      colors: {
        border: "hsl(var(--border))",
        input: "hsl(var(--input))",
        ring: "hsl(var(--ring))",
        background: "hsl(var(--background))",
        foreground: "hsl(var(--foreground))",
        primary: {
          DEFAULT: "hsl(var(--primary))",
          foreground: "hsl(var(--primary-foreground))",
        },
        secondary: {
          DEFAULT: "hsl(var(--secondary))",
          foreground: "hsl(var(--secondary-foreground))",
        },
        // Tons d'état de la charte v2 : text-good, bg-warn/10, border-bad/30, text-info…
        good: "hsl(var(--good) / <alpha-value>)",
        warn: "hsl(var(--warn) / <alpha-value>)",
        bad: "hsl(var(--bad) / <alpha-value>)",
        info: "hsl(var(--info) / <alpha-value>)",
        destructive: {
          DEFAULT: "hsl(var(--destructive))",
          foreground: "hsl(var(--destructive-foreground))",
        },
        muted: {
          DEFAULT: "hsl(var(--muted))",
          foreground: "hsl(var(--muted-foreground))",
        },
        accent: {
          DEFAULT: "hsl(var(--accent))",
          foreground: "hsl(var(--accent-foreground))",
        },
        popover: {
          DEFAULT: "hsl(var(--popover))",
          foreground: "hsl(var(--popover-foreground))",
        },
        card: {
          DEFAULT: "hsl(var(--card))",
          foreground: "hsl(var(--card-foreground))",
        },
        sidebar: {
          DEFAULT: "hsl(var(--sidebar-background))",
          foreground: "hsl(var(--sidebar-foreground))",
          primary: "hsl(var(--sidebar-primary))",
          "primary-foreground": "hsl(var(--sidebar-primary-foreground))",
          accent: "hsl(var(--sidebar-accent))",
          "accent-foreground": "hsl(var(--sidebar-accent-foreground))",
          border: "hsl(var(--sidebar-border))",
          ring: "hsl(var(--sidebar-ring))",
        },
        // Palette de la charte Daftime (octobre 2026) : bg-nuit, text-ciel/70, border-marine…
        nuit: "hsl(var(--nuit) / <alpha-value>)",
        marine: "hsl(var(--marine) / <alpha-value>)",
        ciel: "hsl(var(--ciel) / <alpha-value>)",
        coton: "hsl(var(--coton) / <alpha-value>)",
        beige: "hsl(var(--beige) / <alpha-value>)",
        creme: "hsl(var(--creme) / <alpha-value>)",
        sable: "hsl(var(--sable) / <alpha-value>)",
        rouille: "hsl(var(--rouille) / <alpha-value>)",
        chart: {
          blue: "hsl(var(--chart-blue))",
          gold: "hsl(var(--chart-gold))",
          gray: "hsl(var(--chart-gray))",
          green: "hsl(var(--chart-green))",
          red: "hsl(var(--chart-red))",
        },
      },
      // Charte : pas de cartes arrondies. Toute l'échelle est ramenée à 4 px au plus (rounded-full reste pour les
      // pastilles et les avatars), pour que les écrans existants suivent sans être réécrits un par un.
      borderRadius: {
        sm: "2px",
        DEFAULT: "3px",
        md: "3px",
        lg: "var(--radius)",
        xl: "var(--radius)",
        "2xl": "var(--radius)",
        "3xl": "6px",
      },
      // Charte : pas d'ombres sur les blocs (la structure se lit par les filets). Seules les fenêtres posées
      // au-dessus de la page (menus, dialogues) gardent une ombre légère pour se détacher.
      boxShadow: {
        sm: "none",
        DEFAULT: "none",
        md: "0 10px 28px -16px rgb(3 14 21 / 0.35)",
        lg: "0 14px 34px -18px rgb(3 14 21 / 0.4)",
        xl: "0 18px 40px -20px rgb(3 14 21 / 0.45)",
        "2xl": "0 24px 50px -24px rgb(3 14 21 / 0.5)",
      },
      keyframes: {
        "accordion-down": {
          from: { height: "0" },
          to: { height: "var(--radix-accordion-content-height)" },
        },
        "accordion-up": {
          from: { height: "var(--radix-accordion-content-height)" },
          to: { height: "0" },
        },
        "fade-in": {
          from: { opacity: "0", transform: "translateY(10px)" },
          to: { opacity: "1", transform: "translateY(0)" },
        },
        "slide-in-right": {
          from: { opacity: "0", transform: "translateX(20px)" },
          to: { opacity: "1", transform: "translateX(0)" },
        },
      },
      animation: {
        "accordion-down": "accordion-down 0.2s ease-out",
        "accordion-up": "accordion-up 0.2s ease-out",
        "fade-in": "fade-in 0.3s ease-out",
        "slide-in-right": "slide-in-right 0.3s ease-out",
      },
      // Charte : le texte vit en 400 et 500. Les anciennes classes « semibold » et « bold » sont ramenées d'un cran.
      fontWeight: { semibold: '500', bold: '600' },
      fontFamily: {
        // Les piles vivent dans index.css (--font-*) : la police de la charte d'abord, son équivalent libre ensuite.
        sans: ['var(--font-sans)'],
        display: ['var(--font-display)'],
        mono: ['var(--font-mono)'],
        poppins: ['var(--font-sans)'],
      },
    },
  },
  plugins: [require("tailwindcss-animate")],
} satisfies Config;
