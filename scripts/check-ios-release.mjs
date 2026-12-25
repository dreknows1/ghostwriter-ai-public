// Stops an iPhone build that would ship without working purchases. The RevenueCat
// key is a public SDK key read at build time; without it the app builds fine but
// every purchase fails. Prints only whether it is there, never the key.
import { loadEnv } from "vite";

const key = loadEnv("production", ".", "").VITE_REVENUECAT_IOS_KEY || "";
if (!key.startsWith("appl_")) {
  console.error(
    key
      ? "VITE_REVENUECAT_IOS_KEY is not an App Store key (it should start with appl_)."
      : "VITE_REVENUECAT_IOS_KEY is missing. Add it to .env.local in this folder (RevenueCat > Project settings > API keys > App Store)."
  );
  process.exit(1);
}
console.log("Purchase key found.");
