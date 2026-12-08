import { Router } from 'express'
import { search } from './logic'
import { getUserPlaylists, getUserFollowedArtists, followArtists } from './logic'
import { getPreviewDetails } from '../bandcamp/logic'

const router = Router()

router.get('/search', ({ query: { q, type } }, res) => search(q as string, type as string | undefined).then((results) => res.send(results)))

router.get('/my-playlists', async ({ user }, res) => {
  const { id: userId } = user!
  const playlists = await getUserPlaylists(userId)
  res.send(playlists)
})

router.get('/my-followed-artists', async ({ user }, res) => {
  const { id: userId } = user!
  const followedArtists = await getUserFollowedArtists(userId)
  res.send(followedArtists)
})

router.post('/my-followed-artists', async ({ user, body: artistUrls }, res) => {
  const { id: userId } = user!
  await followArtists(userId, artistUrls)
  res.status(204).send()
})

router.get('/previews/:previewId', ({ params: { previewId } }, res) => {
  res.status(404).send('Not found')
})

export = router
