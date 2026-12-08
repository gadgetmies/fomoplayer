// Search subscriptions grouped the way the Notifications page shows them: one entry per subscription text (a text can
// have several stores), split into searches, artists (`artist:<id>`) and labels (`label:<id>`).
export interface SubscriptionEntry {
  text: string
  displayName: string
  storeNames: string[]
}

export interface SubscriptionGroups {
  searches: SubscriptionEntry[]
  artists: SubscriptionEntry[]
  labels: SubscriptionEntry[]
}

// The part of a search notification the grouping reads.
export interface SubscriptionNotification {
  text: string
  displayName?: string
  storeName?: string
}

export const groupSubscriptions = (notifications: SubscriptionNotification[] = []): SubscriptionGroups => {
  const byText = new Map<string, SubscriptionEntry>()
  for (const { text, displayName, storeName } of notifications) {
    const entry = byText.get(text) ?? { text, displayName: displayName || text, storeNames: [] }
    if (storeName && !entry.storeNames.includes(storeName)) entry.storeNames.push(storeName)
    byText.set(text, entry)
  }
  const groups: SubscriptionGroups = { searches: [], artists: [], labels: [] }
  for (const entry of byText.values()) {
    if (/^artist:\d+$/.test(entry.text)) groups.artists.push(entry)
    else if (/^label:\d+$/.test(entry.text)) groups.labels.push(entry)
    else groups.searches.push(entry)
  }
  for (const list of Object.values(groups) as SubscriptionEntry[][])
    list.sort((a, b) => a.displayName.localeCompare(b.displayName))
  return groups
}

// The subscription text for a followed artist or label.
export const entitySubscriptionText = (type: string, id: number | string): string => `${type}:${id}`

export const isSubscribed = (
  notifications: SubscriptionNotification[] = [],
  text: string,
  storeName: string | undefined,
): boolean => notifications.some((n) => n.text === text && n.storeName?.toLowerCase() === storeName?.toLowerCase())

// How many subscriptions a group shows before its "Show all" button
export const SUBSCRIPTIONS_SHOWN = 12

// The part of a group to show: the subscriptions matching the filter (by name, case-insensitively), cut to `limit`
// unless the group is expanded or a filter is set, plus the counts the heading and the "Show all" button need.
export const visibleSubscriptions = <T extends { displayName: string }>(
  items: T[] = [],
  {
    filter = '',
    expanded = false,
    limit = SUBSCRIPTIONS_SHOWN,
  }: { filter?: string; expanded?: boolean; limit?: number } = {},
) => {
  const needle = filter.trim().toLocaleLowerCase()
  const matching = needle ? items.filter(({ displayName }) => displayName.toLocaleLowerCase().includes(needle)) : items
  const shown = needle || expanded ? matching : matching.slice(0, limit)
  return {
    shown,
    matchingCount: matching.length,
    totalCount: items.length,
    canExpand: !needle && matching.length > limit,
  }
}
