import type { SVGProps } from "react";

export function Logo(props: SVGProps<SVGSVGElement>) {
  return (
    <div className="flex items-center gap-2.5" {...(props as any)}>
      <div className="relative h-7 w-7 overflow-hidden rounded-md border border-neutral-200/50 dark:border-neutral-800 shadow-sm bg-neutral-50 dark:bg-neutral-900 flex items-center justify-center p-0.5">
        <img
          src="/logo.png"
          alt="Declara IA Logo"
          className="h-full w-full object-contain"
        />
      </div>
      <span className="text-lg font-bold tracking-tight text-foreground">
        Declara <span className="text-primary font-black">IA</span>
      </span>
    </div>
  );
}
