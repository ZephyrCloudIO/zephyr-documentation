import type { RspressPlugin } from '@rspress/core';

/**
 * Pages for features in early access: built and reachable by direct link (the dashboard
 * links to them only for organizations that have the feature), but left out of the
 * sidebar, sitemap.xml and llms.txt, and marked noindex in their frontmatter.
 * When the feature is available to everyone, remove the route here, add it to the
 * sidebar and drop the robots meta from the page.
 */
export const unlistedRoutes: ReadonlySet<string> = new Set([
  '/features/permission-profiles',
]);

export const isUnlistedRoute = (routePath: string) =>
  unlistedRoutes.has(routePath);

/** Skips unlisted pages in a plugin that collects pages through extendPageData. */
export function withoutUnlistedPages(plugin: RspressPlugin): RspressPlugin {
  const { extendPageData } = plugin;
  if (!extendPageData) {
    return plugin;
  }
  return {
    ...plugin,
    extendPageData: (pageData, isProd) =>
      isUnlistedRoute(pageData.routePath)
        ? undefined
        : extendPageData(pageData, isProd),
  };
}
