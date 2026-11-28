// AGPL-3.0 §13: every user interacting over the network must be offered the
// source. Keep this visible on the login screens and in the app shell.
export const SOURCE_URL = "https://github.com/pinaka-solutions";

export function SourceNotice({ className = "" }: { className?: string }) {
  return (
    <p className={`text-[11px] leading-4 text-muted-foreground ${className}`}>
      Pinaka HR is built on{" "}
      <a href="https://github.com/EmpCloud" target="_blank" rel="noreferrer" className="underline hover:text-foreground">
        EmpCloud
      </a>{" "}
      (AGPL-3.0) ·{" "}
      <a href={SOURCE_URL} target="_blank" rel="noreferrer" className="underline hover:text-foreground">
        Source code
      </a>
    </p>
  );
}
