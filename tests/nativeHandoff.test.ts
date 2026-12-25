import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ sunoInstalled: true, launched: [] as string[], opened: [] as string[], copied: [] as string[] }));
vi.mock("@revenuecat/purchases-capacitor", () => ({ Purchases: {} }));
vi.mock("@capacitor/app-launcher", () => ({
  AppLauncher: { openUrl: async ({ url }: any) => { h.launched.push(url); return { completed: h.sunoInstalled }; } },
}));
vi.mock("@capacitor/browser", () => ({ Browser: { open: async ({ url }: any) => { h.opened.push(url); } } }));
vi.mock("@capacitor/clipboard", () => ({ Clipboard: { write: async ({ string }: any) => { h.copied.push(string); } } }));
vi.mock("../lib/platform", () => ({ isNative: () => true }));

import { isShareCancelled, openInSuno } from "../lib/nativeBridge";

beforeEach(() => {
  h.launched = [];
  h.opened = [];
  h.copied = [];
});

describe("Open in Suno on the iPhone", () => {
  it.each([
    [true, []],
    [false, ["https://suno.com/create"]],
  ])("Suno app installed: %s", async (installed, websites) => {
    h.sunoInstalled = installed;
    await openInSuno("[Verse] hi");
    expect(h.copied).toEqual(["[Verse] hi"]);
    expect(h.launched).toEqual(["suno://create"]);
    expect(h.opened).toEqual(websites);
  });
});

describe("closing the share box", () => {
  it("is not an error, but a real failure is", () => {
    expect(isShareCancelled(new Error("Share canceled"))).toBe(true);
    expect(isShareCancelled(new Error("Error sharing item"))).toBe(false);
    expect(isShareCancelled(undefined)).toBe(false);
  });
});
