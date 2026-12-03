import { groundProps } from "@/utils/theme";
import { choiceClasses } from './ui/choiceClasses';
import { useState } from "react";
import { useAuth } from "@/contexts/AuthContext";
import { useUserProfile } from "@/contexts/UserProfileContext";
import { INSTRUMENTS, type Instrument } from "@/types/catalog";

const instrumentGroups = [
  {
    label: "Concert Pitch (C)",
    instruments: INSTRUMENTS.filter(
      (i) => i.transposition === "C" && i.clef === "treble",
    ),
  },
  {
    label: "Bb Instruments",
    instruments: INSTRUMENTS.filter((i) => i.transposition === "Bb"),
  },
  {
    label: "Eb Instruments",
    instruments: INSTRUMENTS.filter((i) => i.transposition === "Eb"),
  },
  {
    label: "Bass Clef",
    instruments: INSTRUMENTS.filter((i) => i.clef === "bass"),
  },
];

export function OnboardingModal() {
  const { user } = useAuth();
  const { profile, createProfile } = useUserProfile();
  // #999: onboarding also shows for a profile that exists (no usable
  // instrument). Its name is the person's own choice, so it comes first.
  const [displayName, setDisplayName] = useState(
    profile?.displayName || user?.displayName || "",
  );
  const [selectedInstrument, setSelectedInstrument] =
    useState<Instrument | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const canSubmit =
    displayName.trim().length > 0 && selectedInstrument !== null && !saving;

  const handleSubmit = async () => {
    if (!canSubmit || !selectedInstrument) return;

    setSaving(true);
    setError(null);

    try {
      await createProfile({
        instrument: selectedInstrument.id,
        displayName: displayName.trim(),
      });
    } catch (err) {
      console.error("Failed to create profile:", err);
      setError("Failed to save profile. Please try again.");
      setSaving(false);
    }
  };

  return (
    <div {...groundProps("studio")} className="fixed inset-0 bg-gradient-to-br from-gray-900 via-gray-800 to-gray-900 flex items-center justify-center p-6 z-50 overflow-y-auto">
      <div className="max-w-lg w-full py-8">
        <div className="text-center mb-8">
          <h1 className="text-3xl font-bold text-ink-strong mb-2">
            Welcome to MusicForge
          </h1>
          <p className="text-ink-muted">
            Please tell us your name and main instrument — both are editable in
            Settings.
          </p>
        </div>

        <div className="space-y-6">
          {/* Display Name */}
          <div>
            <label
              htmlFor="displayName"
              className="block text-sm font-medium text-ink-hover mb-2"
            >
              Display Name
            </label>
            <input
              id="displayName"
              type="text"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              placeholder="Your name"
              className="w-full px-4 py-3 bg-surface-raised border-2 border-line-strong rounded-none text-ink-strong placeholder-ink-dim focus:outline-none focus:border-accent focus:ring-1 focus:ring-blue-400"
            />
          </div>

          {/* Instrument Selection */}
          <div>
            <p className="text-sm font-medium text-ink-hover mb-3">
              Which instrument transposition should we default to?
            </p>

            <div className="space-y-3">
              {instrumentGroups.map((group) => (
                <div
                  key={group.label}
                  className="bg-surface rounded-none p-3 border-2 border-line"
                >
                  <h3 className="text-xs font-medium text-ink-muted uppercase tracking-wide mb-2">
                    {group.label}
                  </h3>
                  <div className="flex flex-wrap gap-2">
                    {group.instruments.map((inst) => (
                      <button
                        key={inst.id}
                        onClick={() => setSelectedInstrument(inst)}
                        className={`px-3 py-1.5 rounded-none border-2 text-sm transition-all ${
                          choiceClasses(selectedInstrument?.id === inst.id)
                        }`}
                      >
                        {inst.label}
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>

          {error && <p className="text-danger text-sm text-center">{error}</p>}

          {/* Continue Button */}
          <button
            onClick={handleSubmit}
            disabled={!canSubmit}
            className={`w-full py-3 rounded-none font-medium transition-all ${
              canSubmit
                ? "bg-accent-strong hover:bg-accent-press text-on-accent"
                : "bg-gray-700 text-ink-dim cursor-not-allowed"
            }`}
          >
            {saving ? "Saving..." : "Continue"}
          </button>
        </div>
      </div>
    </div>
  );
}
