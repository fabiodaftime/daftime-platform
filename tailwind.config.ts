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
        // Dashboard specific colors
        dashboard: {
          bg: "hsl(var(--dashboard-bg))",
          card: "hsl(var(--dashboard-card))",
          "card-hover": "hsl(var(--dashboard-card-hover))",
          border: "hsl(var(--dashboard-border))",
          text: "hsl(var(--dashboard-text))",
          "text-muted": "hsl(var(--dashboard-text-muted))",
        },
        kpi: {
          positive: "hsl(var(--kpi-positive))",
          negative: "hsl(var(--kpi-negative))",
          neutral: "hsl(var(--kpi-neutral))",
        },
        chart: {
          blue: "hsl(var(--chart-blue))",
          gold: "hsl(var(--chart-gold))",
          gray: "hsl(var(--chart-gray))",
          green: "hsl(var(--chart-green))",
          red: "hsl(var(--chart-red))",
        },
        // Bocuse theme colors
        bocuse: {
          blue: "hsl(var(--bocuse-blue))",
          dark: "hsl(var(--bocuse-dark))",
          darker: "hsl(var(--bocuse-darker))",
          light: "hsl(var(--bocuse-light))",
          medium: "hsl(var(--bocuse-medium))",
          card: "hsl(var(--bocuse-card))",
          red: "hsl(var(--bocuse-red))",
          gray: "hsl(var(--bocuse-gray))",
        },
        // Labarile theme colors
        labarile: {
          primary: "hsl(var(--labarile-primary))",
          "primary-dark": "hsl(var(--labarile-primary-dark))",
          "primary-light": "hsl(var(--labarile-primary-light))",
          ice1: "hsl(var(--labarile-ice1))",
          ice2: "hsl(var(--labarile-ice2))",
          text: "hsl(var(--labarile-text))",
          "text-secondary": "hsl(var(--labarile-text-secondary))",
          muted: "hsl(var(--labarile-muted))",
          "light-gray": "hsl(var(--labarile-light-gray))",
          border: "hsl(var(--labarile-border))",
          success: "hsl(var(--labarile-success))",
          warning: "hsl(var(--labarile-warning))",
          white: "hsl(var(--labarile-white))",
        },
        // Richissime theme colors
        richissime: {
          gold: "hsl(var(--richissime-gold))",
          "gold-dark": "hsl(var(--richissime-gold-dark))",
          "gold-light": "hsl(var(--richissime-gold-light))",
          "gold-pale": "hsl(var(--richissime-gold-pale))",
          navy: "hsl(var(--richissime-navy))",
          "navy-dark": "hsl(var(--richissime-navy-dark))",
          "navy-light": "hsl(var(--richissime-navy-light))",
          cream: "hsl(var(--richissime-cream))",
          text: "hsl(var(--richissime-text))",
          muted: "hsl(var(--richissime-muted))",
          border: "hsl(var(--richissime-border))",
          success: "hsl(var(--richissime-success))",
          "success-light": "hsl(var(--richissime-success-light))",
          warning: "hsl(var(--richissime-warning))",
          "warning-light": "hsl(var(--richissime-warning-light))",
          danger: "hsl(var(--richissime-danger))",
          "danger-light": "hsl(var(--richissime-danger-light))",
          info: "hsl(var(--richissime-info))",
          "info-light": "hsl(var(--richissime-info-light))",
        },
      },
      borderRadius: {
        lg: "var(--radius)",
        md: "calc(var(--radius) - 2px)",
        sm: "calc(var(--radius) - 4px)",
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
      fontFamily: {
        sans: ['Poppins', 'Inter', '-apple-system', 'BlinkMacSystemFont', 'Segoe UI', 'Roboto', 'sans-serif'],
        poppins: ['Poppins', 'sans-serif'],
        mono: ['Roboto Mono', 'monospace'],
        playfair: ['Playfair Display', 'serif'],
        bebas: ['Bebas Neue', 'sans-serif'],
        montserrat: ['Montserrat', 'sans-serif'],
      },
    },
  },
  plugins: [require("tailwindcss-animate")],
} satisfies Config;
