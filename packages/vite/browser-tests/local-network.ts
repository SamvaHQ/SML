import type { Page } from "@playwright/test";

/**
 * Refuse every request that leaves the test's own server, and list them as they come. A message's
 * links and images name real sites, and no test may reach one.
 */
export const keepLocal = async (page: Page, origin: string): Promise<readonly string[]> => {
  const outside: string[] = [];
  await page.context().route(
    (url) => /^https?:$/.test(url.protocol) && url.origin !== origin,
    (route) => {
      outside.push(route.request().url());
      return route.abort();
    },
  );
  return outside;
};
