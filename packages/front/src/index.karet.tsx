// import React from 'react';
// import ReactDOM from 'react-dom';
// import './index.css';
// import App from './App';
// import registerServiceWorker from './registerServiceWorker';

// ReactDOM.render(<App />, document.getElementById('root'));
// registerServiceWorker();

import * as React from 'karet'
import * as U from 'karet.util'
import { createRoot } from 'react-dom/client'
import mybp from './mybp'
import * as L from 'partial.lenses'
import * as R from 'ramda'
import * as K from 'kefir'
import './App.css'

// Karet props are observables or plain values, and the libraries have no types, so the props here are `any`.

const state = U.atom({ tracks: mybp.tracks, playing: false, currentTrack: mybp.tracks[0], selectedTrack: null })

const TrackDetails = ({ track }: { track: any }) => (
  <span>
    {U.lift(L.join)(', ', ['artists', L.elems, 'name'], track)} - {U.view(['title'], track)}
  </span>
)

const Track = ({ track, currentTrack }: { track: any; currentTrack: any; i?: number }) => (
  <div onClick={() => U.set(currentTrack, track)} className={U.ift(U.equals(currentTrack, track), 'selected')}>
    {U.view('id', currentTrack)}
    <TrackDetails track={track} />
  </div>
)

const Tracks = ({ tracks, selectedTrack, currentTrack }: { tracks: any; selectedTrack: any; currentTrack: any }) => (
  <div style={{ height: 400, overflow: 'scroll' }}>
    {U.mapElems(
      (track: any, i: number) => (
        <Track key={U.view('id', track)} i={i} track={track} currentTrack={currentTrack} />
      ),
      tracks,
    )}
  </div>
)

const Preview = ({ preloadTracks, currentTrack }: { preloadTracks: any; currentTrack: any }) => (
  <div>
    <TrackDetails track={U.view([0], preloadTracks)} />
    {U.seq(
      preloadTracks,
      U.lift(U.show),
      U.mapElems((track: any, i: number) => (
        <source
          key={`preview-${U.view('id', track)}`}
          src={U.view(['preview', 'mp3', 'url'], track)}
          data-controls={U.ifte(currentTrack.map(U.equals(i)), 'selected', '')}
          // `controls` is not an attribute of <source>; kept as it was, passed through a spread.
          {...{ controls: 'true' }}
        />
      )),
    )}
    <br />
    <button onClick={() => currentTrack.modify(U.dec)}>Previous</button>
    <button onClick={() => {}}>Play / pause</button>
    <button onClick={() => currentTrack.modify(U.inc)}>Next</button>
  </div>
)

const App = ({ state }: { state: any }) => {
  const tracks = U.view('tracks', state)
  const currentTrack = U.view('currentTrack', state)

  return (
    <div>
      <Tracks tracks={tracks} currentTrack={currentTrack} selectedTrack={U.view('selectedTrack', state)} />
      <Preview
        preloadTracks={K.combine([U.view('currentTrack', state), tracks], (current: number, tracks: any[]) =>
          tracks.slice(current, current + 4),
        )}
        currentTrack={currentTrack}
      />
    </div>
  )
}

createRoot(document.getElementById('root') as HTMLElement).render(<App state={state} />)
