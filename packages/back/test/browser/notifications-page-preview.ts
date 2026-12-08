// Preview demo (demo-preview workflow): runs against the deployed Railway PR preview with no direct DB access.
// The Notifications page: the top-bar link, Activity, the subscription controls locked until the email is verified
// (verifying needs the emailed link, so the local demo records subscribing), and Settings › Email. Tracks and the follow are seeded through the API. Notification events can
// only come from the notification jobs, so the unread badge and A/B playback are recorded by the local demo, as is
// playing an uploaded sample (uploading needs a verified email).
import { test } from 'cascade-test'
import { getSharedContext, teardownSharedContext } from '../lib/setup'
import { seedOnePlayerTracksViaApi } from '../lib/one-player-seed'
import { seedFollowViaApi } from '../lib/follow-popup-seed'
import {
  openNotificationsFromTopBar,
  assertActivityTabOpens,
  assertSubscribingNeedsVerifiedEmail,
  assertSettingsEmailTab,
  assertCartButtonWorksForTrackFromOtherView,
} from '../lib/notifications-page-steps'

test({
  teardown: teardownSharedContext,
  setup: async () => {
    const { page } = await getSharedContext()
    await seedOnePlayerTracksViaApi(page)
    await seedFollowViaApi(page)
    await openNotificationsFromTopBar(page)
    return { page, timeout: 45000 }
  },

  'the top bar opens Notifications › Activity': assertActivityTabOpens,
  'subscribing needs a verified email': assertSubscribingNeedsVerifiedEmail,
  'Settings › Notifications is now Settings › Email': assertSettingsEmailTab,
  'the cart button works for a track started in another view': assertCartButtonWorksForTrackFromOtherView,
})
