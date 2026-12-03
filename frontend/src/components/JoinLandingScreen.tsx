import { groundProps } from "@/utils/theme";
import { AuthMethods } from "./AuthMethods";

interface JoinLandingScreenProps {
  code: string;
}

/** Signed-out landing for `/join/:code` (#252). Replaces the bare sign-in
 *  wall with context about what the link does — the band name isn't
 *  available pre-auth (Firestore reads require a signed-in user), so this
 *  shows the code and the promise that joining resumes automatically once
 *  sign-in and onboarding finish. Used to beacon a `page_view` for the
 *  dashboard's camp funnel; #542 pruned the funnel and the beacon with it. */
export function JoinLandingScreen({ code }: JoinLandingScreenProps) {
  return (
    <div
      {...groundProps("studio")}
      className="min-h-screen flex items-center justify-center p-4 bg-cover bg-center bg-no-repeat"
      style={{
        backgroundImage:
          "linear-gradient(to bottom right, rgba(17, 24, 39, 0.85), rgba(31, 41, 55, 0.8), rgba(17, 24, 39, 0.85)), url(/images/hero.jpg)",
      }}
    >
      <div className="w-full max-w-sm space-y-6">
        <div className="text-center">
          <h1 className="text-3xl font-bold text-ink-strong">MusicForge</h1>
          <p className="text-ink mt-2">
            You've been invited to join a band
          </p>
          <p className="mt-3 inline-block px-3 py-1.5 bg-surface-raised border-2 border-line-strong rounded-none text-accent font-mono text-sm">
            {code}
          </p>
          <p className="text-ink mt-3 text-sm">
            Sign in to continue — you'll join the band automatically.
          </p>
        </div>
        <AuthMethods />
      </div>
    </div>
  );
}
