import type { MetadataRoute } from "next";

// Velolead is a private B2B app — no part of it should be search-indexed.
// This also keeps token-protected /report/[token] links out of search engines.
export default function robots(): MetadataRoute.Robots {
  return {
    rules: { userAgent: "*", disallow: "/" },
  };
}
