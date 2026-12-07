// Un seul système de messages éphémères sur la plateforme : sonner (charte, règle 11).
// Cet adaptateur garde l'ancienne écriture shadcn — toast({ title, description, variant }) et useToast() — pour les
// écrans qui l'utilisent encore, mais tout s'affiche dans le même coin et le même style que toast.success / toast.error.
import type { ReactNode } from "react";
import { toast as sonner } from "sonner";

type ToastInput = {
  title?: ReactNode;
  description?: ReactNode;
  variant?: "default" | "destructive" | null;
  duration?: number;
};

function toast({ title, description, variant, duration }: ToastInput) {
  const message = title ?? description ?? "";
  const options = { description: title ? description : undefined, duration };
  const id = variant === "destructive" ? sonner.error(message, options) : sonner.success(message, options);
  return {
    id: String(id),
    dismiss: () => sonner.dismiss(id),
    update: (next: ToastInput) => toast({ ...next }),
  };
}

function useToast() {
  return { toast, dismiss: (id?: string | number) => sonner.dismiss(id) };
}

export { useToast, toast };
