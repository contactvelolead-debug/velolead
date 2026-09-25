"use client";

import { useEffect } from "react";
import { reportError } from "@/lib/reportError";

/**
 * Last-resort boundary — catches errors thrown in the ROOT layout itself.
 * It replaces <html>/<body>, so the app's CSS may not be loaded here; we use
 * inline styles so this page always renders, even in a broken environment.
 */
export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    reportError(error, { boundary: "global", digest: error.digest });
  }, [error]);

  return (
    <html lang="en">
      <body
        style={{
          margin: 0,
          minHeight: "100vh",
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif",
          background: "#F7F8FA",
          color: "#1A1A1A",
          textAlign: "center",
          padding: "1rem",
        }}
      >
        <div style={{ fontSize: "3rem", marginBottom: "1rem" }}>⚠️</div>
        <h1 style={{ fontSize: "1.5rem", fontWeight: 800, margin: 0 }}>Something went wrong</h1>
        <p style={{ marginTop: "0.5rem", fontSize: "0.875rem", color: "#6B7280", maxWidth: 320 }}>
          A critical error occurred. Please reload the page.
        </p>
        <button
          onClick={reset}
          style={{
            marginTop: "1.5rem",
            minHeight: 44,
            padding: "0 1.25rem",
            borderRadius: 8,
            border: "none",
            background: "#6D28D9", // brandColors.BRAND — inlined: the root layout has failed, nothing is imported safely here
            color: "#fff",
            fontSize: "0.875rem",
            fontWeight: 700,
            cursor: "pointer",
          }}
        >
          Reload
        </button>
      </body>
    </html>
  );
}
