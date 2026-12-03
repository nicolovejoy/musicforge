import { Link } from "react-router-dom";
import { groundProps } from "@/utils/theme";
import copy from "@/content/signIn.json";
import { AuthMethods } from "./AuthMethods";

export function SignIn() {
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
        {/* Title, what the app is, then the prompt to sign in */}
        <div className="text-center">
          <h1 className="text-3xl font-bold text-ink-strong">{copy.title}</h1>
          <p className="text-ink-strong mt-3">{copy.what}</p>
          <p className="text-ink mt-3 text-sm">{copy.prompt}</p>
        </div>
        <AuthMethods />
        <p className="text-center text-sm">
          <Link to="/how-it-works" className="text-ink-strong underline underline-offset-2 hover:text-ink">
            {copy.howItWorks}
          </Link>
        </p>
      </div>
    </div>
  );
}
