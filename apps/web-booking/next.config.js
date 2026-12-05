const path = require("path");

/** @type {import('next').NextConfig} */
module.exports = {
  reactStrictMode: true,
  output: "standalone",
  outputFileTracingRoot: path.join(__dirname, "../../"),
  // Page de suivi : le lien contient un jeton secret, il ne doit pas fuiter par l'en-tête Referer ni être indexé.
  async headers() {
    return [{ source: "/candidature", headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow" }] },
      // Espace chauffeur : page de connexion, ni indexée ni intégrable dans un autre site (vol de clics).
      { source: "/chauffeur", headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow" }, { key: "X-Frame-Options", value: "DENY" }, { key: "Referrer-Policy", value: "no-referrer" }, { key: "Cache-Control", value: "no-store" }] }, { source: "/suivi/:token*", headers: [{ key: "Referrer-Policy", value: "no-referrer" }, { key: "X-Robots-Tag", value: "noindex, nofollow" }, { key: "Cache-Control", value: "no-store" }] }];
  },
};
