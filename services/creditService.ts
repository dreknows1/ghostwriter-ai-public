import { authorizedFetch } from "./authService";

const FREE_MONTHLY_CREDITS = 25;

export const COSTS = {
  GENERATE_SONG: 10,
  EDIT_SONG: 1,
  GENERATE_ART: 8,
  SOCIAL_PACK: 1,
  CREATE_AVATAR: 100,
};

// Owner accounts carry a very large sentinel balance — show it as "∞" not "9999999".
export const formatCredits = (n: number | null | undefined): string =>
  typeof n === "number" && n >= 1_000_000 ? "∞" : String(n ?? 0);

async function callDb(action: string, payload: any) {
  const res = await authorizedFetch("/api/auth", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "db", dbAction: action, payload }),
  });
  const json = await res.json();
  if (!res.ok) throw new Error(json?.error || "DB call failed");
  return json.data;
}

export const getUserCredits = async (email: string): Promise<number> => {
  try {
    const credits = await callDb("getCreditsByEmail", { email });
    return Number(credits ?? FREE_MONTHLY_CREDITS);
  } catch (e) {
    console.error("Failed to fetch credits:", e);
    return 0;
  }
};

export const hasEnoughCredits = async (email: string, cost: number = 1): Promise<boolean> => {
  const credits = await getUserCredits(email);
  return credits >= cost;
};

// There is no client-side "deduct": the server charges for paid work itself. The
// browser only reads the balance, and must never charge on top of the server.
