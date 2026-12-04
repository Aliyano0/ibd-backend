/** Keeps the test process away from the real email provider (spec 062 §4.1). Installed by `tests/setup.ts`. */

const blocked: string[] = [];

export function blockBrevo(): void {
  const realFetch = globalThis.fetch;
  globalThis.fetch = (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = input instanceof Request ? input.url : String(input);
    if (url.startsWith("https://api.brevo.com")) {
      blocked.push(url);
      return Promise.reject(new Error("A test tried to reach api.brevo.com"));
    }
    return realFetch(input, init);
  };
}

/** The requests refused since the last call */
export const takeBlockedBrevoCalls = (): string[] => blocked.splice(0);
