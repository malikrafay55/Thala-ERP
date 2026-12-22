import { LoaderCircle, ShieldOff } from "lucide-react";
import { Brand } from "../../features/administration/components/Brand";
import { Button } from "../ui/button";
import { EmptyState } from "../ui/states";

/**
 * Shown on start-up while a saved session is checked with the server. If the check fails
 * the person can try again or sign out; nothing else is shown until the session is known.
 */
export function BootScreen({
  failed,
  retry,
  signOut,
}: {
  failed: boolean;
  retry: () => void;
  signOut: () => void;
}) {
  return (
    <main
      className="grid min-h-svh place-items-center bg-background p-4 text-foreground"
      aria-busy={!failed || undefined}
      data-boot
    >
      <div className="w-full max-w-sm rounded-lg border bg-card p-6 text-card-foreground shadow-sm">
        <Brand />
        {failed ? (
          <div role="alert" className="mt-5">
            <h1 className="text-title font-semibold">
              Your session could not be checked
            </h1>
            <p className="mt-2 text-body text-muted-foreground">
              Thalas could not reach its local service. Try again, or sign out
              and sign in again.
            </p>
          </div>
        ) : (
          <div role="status" className="mt-5">
            <h1 className="flex items-center gap-2 text-title font-semibold">
              <LoaderCircle
                className="size-5 animate-spin text-muted-foreground motion-reduce:animate-none"
                aria-hidden
              />
              Checking your session
            </h1>
            <p className="mt-2 text-body text-muted-foreground">
              This takes a moment after Thalas starts.
            </p>
          </div>
        )}
        <div className="mt-5 grid gap-2">
          {failed && (
            <Button className="h-10" onClick={retry}>
              Try again
            </Button>
          )}
          <Button
            variant={failed ? "outline" : "ghost"}
            className={failed ? "h-10" : "h-10 text-muted-foreground"}
            onClick={signOut}
          >
            Sign out
          </Button>
        </div>
      </div>
    </main>
  );
}

/** Signed in, but the account may open no screen yet. */
export function NoScreens({
  username,
  signOut,
}: {
  username: string;
  signOut: () => void;
}) {
  return (
    <div className="mx-auto grid max-w-2xl gap-6 pt-8" data-no-screens>
      <h1 className="text-display font-semibold tracking-tight text-foreground">
        Nothing to open yet
      </h1>
      <EmptyState
        icon={ShieldOff}
        title="This account has no access yet"
        action={
          <Button variant="outline" onClick={signOut}>
            Sign out
          </Button>
        }
      >
        The account {username} is signed in but may not open any screen. Ask
        your administrator to give it access under Users and permissions.
      </EmptyState>
    </div>
  );
}
