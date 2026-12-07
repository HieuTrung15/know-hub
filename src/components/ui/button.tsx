
import { Slot } from "@radix-ui/react-slot";
import { cva } from "class-variance-authority";
import type { ComponentProps } from "react";
import type { VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const buttonVariants = cva(
  "button inline-flex shrink-0 items-center justify-center gap-2 rounded-lg text-sm font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:pointer-events-none disabled:opacity-50 [&_svg]:size-[17px]",
  { variants: {
    variant: { default: "button-primary", outline: "button-outline", ghost: "button-ghost", destructive: "button-danger" },
    size: { default: "h-10 px-3.5", lg: "h-11 px-4", sm: "h-8 px-2.5 text-xs", icon: "size-9" },
  }, defaultVariants: { variant: "default", size: "default" } },
);
export function Button({ className, variant, size, asChild, ...props }:
  ComponentProps<"button"> & VariantProps<typeof buttonVariants> & { asChild?: boolean }) {
  const Component = asChild ? Slot : "button";
  return <Component className={cn(buttonVariants({ variant, size }), className)} {...props} />;
}
