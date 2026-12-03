import { useState } from "react";
import { useAuth } from "../contexts/AuthContext";
import { signInErrorMessage } from "./signInFlowLogic";

/** Apple/Google/email sign-in and sign-up UI — shared by the plain sign-in
 *  screen (SignIn) and the join-link landing screen (JoinLandingScreen) so
 *  a signed-out visitor gets the same auth options either way (#252). */
export function AuthMethods() {
  const {
    signInWithGoogle,
    signInWithApple,
    signInWithEmail,
    signUpWithEmail,
    signInError,
  } = useAuth();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [isSignUp, setIsSignUp] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const handleEmailSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);

    try {
      if (isSignUp) {
        await signUpWithEmail(email, password);
      } else {
        await signInWithEmail(email, password);
      }
    } catch (err) {
      setError(signInErrorMessage(err));
    } finally {
      setLoading(false);
    }
  };

  const handleSocialSignIn = async (provider: "google" | "apple") => {
    setError(null);
    setLoading(true);

    try {
      if (provider === "google") {
        await signInWithGoogle();
      } else {
        await signInWithApple();
      }
    } catch (err) {
      setError(signInErrorMessage(err));
    } finally {
      setLoading(false);
    }
  };

  // A failed attempt in this screen, or the redirect the installed app came
  // back from with an error (#372) — one line, same place.
  const shownError = error ?? signInError;

  return (
    <div className="w-full space-y-6">
      {/* Apple Sign In - Primary */}
      <button
        onClick={() => handleSocialSignIn("apple")}
        disabled={loading}
        className="w-full flex items-center justify-center gap-3 px-4 py-3 bg-white text-black font-medium rounded-none hover:bg-gray-100 transition-colors disabled:opacity-50"
      >
        <svg className="w-5 h-5" viewBox="0 0 24 24" fill="currentColor">
          <path d="M17.05 20.28c-.98.95-2.05.8-3.08.35-1.09-.46-2.09-.48-3.24 0-1.44.62-2.2.44-3.06-.35C2.79 15.25 3.51 7.59 9.05 7.31c1.35.07 2.29.74 3.08.8 1.18-.24 2.31-.93 3.57-.84 1.51.12 2.65.72 3.4 1.8-3.12 1.87-2.38 5.98.48 7.13-.57 1.5-1.31 2.99-2.54 4.09l.01-.01zM12.03 7.25c-.15-2.23 1.66-4.07 3.74-4.25.29 2.58-2.34 4.5-3.74 4.25z" />
        </svg>
        Continue with Apple
      </button>
      {/* Tip for iPad users */}
      <p className="text-center text-xs text-ink">
        Using an iPad? Sign in with Apple for seamless sync.
      </p>
      {/* Divider */}
      <div className="relative">
        <div className="absolute inset-0 flex items-center">
          <div className="w-full border-t border-gray-700"></div>
        </div>
        <div className="relative flex justify-center text-sm">
          <span className="px-2 bg-panel text-ink-dim">or</span>
        </div>
      </div>
      {/* Google Sign In */}
      <button
        onClick={() => handleSocialSignIn("google")}
        disabled={loading}
        className="w-full flex items-center justify-center gap-3 px-4 py-3 bg-surface-raised text-ink-strong font-medium rounded-none border-2 border-line-strong hover:bg-surface-active transition-colors disabled:opacity-50"
      >
        <svg className="w-5 h-5" viewBox="0 0 24 24">
          <path
            fill="#4285F4"
            d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
          />
          <path
            fill="#34A853"
            d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
          />
          <path
            fill="#FBBC05"
            d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
          />
          <path
            fill="#EA4335"
            d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
          />
        </svg>
        Continue with Google
      </button>
      {/* Email/Password Form */}
      <form onSubmit={handleEmailSubmit} className="space-y-4">
        <input
          type="email"
          placeholder="Email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          required
          className="w-full px-4 py-3 bg-surface border-2 border-line rounded-none text-ink-strong placeholder-ink-dim focus:outline-none focus:border-accent-strong"
        />
        <input
          type="password"
          placeholder="Password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          required
          minLength={6}
          className="w-full px-4 py-3 bg-surface border-2 border-line rounded-none text-ink-strong placeholder-ink-dim focus:outline-none focus:border-accent-strong"
        />
        <button
          type="submit"
          disabled={loading}
          className="w-full px-4 py-3 bg-accent-press text-on-accent font-medium rounded-none hover:bg-accent-strong transition-colors disabled:opacity-50"
        >
          {loading ? "Loading..." : isSignUp ? "Sign Up" : "Sign In"}
        </button>
      </form>
      {/* Toggle Sign In / Sign Up */}
      <p className="text-center text-ink">
        {isSignUp ? "Already have an account?" : "Don't have an account?"}{" "}
        <button
          onClick={() => setIsSignUp(!isSignUp)}
          className="text-ink-strong underline hover:no-underline"
        >
          {isSignUp ? "Sign In" : "Sign Up"}
        </button>
      </p>
      {/* Error Display */}
      {shownError && (
        <div role="alert" className="p-3 bg-red-500/20 border-2 border-red-500/50 rounded-none text-ink-strong text-sm">
          {shownError}
        </div>
      )}
    </div>
  );
}
