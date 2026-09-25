import { SignUp } from "@clerk/nextjs";
import { BRAND, INK } from "@/lib/brandColors";

const appearance = {
  variables: {
    colorPrimary:    BRAND,
    colorText:       INK,
    colorBackground: "#FFFFFF",
    borderRadius:    "0.75rem",
    fontFamily:      "var(--font-inter), sans-serif",
  },
  elements: {
    card:           "shadow-card border border-border",
    headerTitle:    "text-ink",
    formButtonPrimary:
      "bg-brand hover:bg-brand-dark text-sm normal-case font-bold",
    footerActionLink: "text-brand hover:text-brand-dark",
  },
} as const;

export default function SignUpPage() {
  return (
    <div className="min-h-screen bg-canvas font-sans flex flex-col items-center justify-center px-4 py-10 gap-6">
      <span className="text-2xl font-bold text-brand tracking-tight">Velolead</span>
      <SignUp appearance={appearance} />
      <p className="text-xs text-gray-400 text-center">
        By signing up you agree to our{" "}
        <a href="/terms" className="text-brand hover:underline">Terms</a> and{" "}
        <a href="/privacy" className="text-brand hover:underline">Privacy Policy</a>.
      </p>
    </div>
  );
}
