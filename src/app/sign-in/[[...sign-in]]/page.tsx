import { SignIn } from "@clerk/nextjs";
import { BRAND, INK } from "@/lib/brandColors";

// Clerk appearance tuned to the Velolead design system. The colours come from
// brandColors because Clerk takes strings, so Tailwind cannot keep them in step.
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

export default function SignInPage() {
  return (
    <div className="min-h-screen bg-canvas font-sans flex flex-col items-center justify-center px-4 py-10 gap-6">
      <span className="text-2xl font-bold text-brand tracking-tight">Velolead</span>
      <SignIn appearance={appearance} />
    </div>
  );
}
