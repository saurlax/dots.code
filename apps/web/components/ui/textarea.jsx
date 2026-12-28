import { cn } from "@/lib/utils";

export function Textarea({ className, ...props }) {
  return <textarea data-slot="textarea" className={cn(
    "flex w-full resize-none bg-transparent text-base placeholder:text-muted-foreground focus-visible:outline-none disabled:cursor-not-allowed",
    className,
  )} {...props} />;
}
