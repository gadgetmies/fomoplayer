export interface ScoreWeightDetail {
  label: string
  min: number
  max: number
  step: number
  unit: string
  isPenalty?: boolean
}

const scoreWeights: Record<string, ScoreWeightDetail> = {
  artist: {
    label: 'Artist purchases',
    min: 0,
    max: 10,
    step: 0.1,
    unit: 'points added  per purchased tracks by artist',
  },
  label: { label: 'Label purchases', min: 0, max: 10, step: 0.1, unit: 'points added per purchased tracks by label' },
  artist_follow: { label: 'Artist follow', min: 0, max: 10, step: 0.1, unit: 'points added per followed artists' },
  artist_collaboration: {
    label: 'Artist collaboration',
    min: 0,
    max: 10,
    step: 0.1,
    unit: 'points added per weighted collaboration with followed/starred artists',
  },
  label_affinity: {
    label: 'Label affinity',
    min: 0,
    max: 5,
    step: 0.05,
    unit: 'points added per track an artist has on labels shared with followed/starred artists',
  },
  label_follow: { label: 'Label follow', min: 0, max: 10, step: 0.1, unit: 'points added per followed labels' },
  date_released: {
    label: 'Date released',
    min: 0,
    max: 5,
    step: 0.1,
    isPenalty: true,
    unit: 'points subtracted per day since release',
  },
  date_published: {
    label: 'Date published',
    min: 0,
    max: 5,
    step: 0.1,
    isPenalty: true,
    unit: 'points subtracted per day since publish',
  },
  date_added: {
    label: 'Date added',
    min: 0,
    max: 5,
    step: 0.1,
    isPenalty: true,
    unit: 'points subtracted per day since added',
  },
}
export default scoreWeights
