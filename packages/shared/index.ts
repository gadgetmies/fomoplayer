import resolveServiceURL = require('./resolveServiceURL')
import config = require('./config')
import * as bandcamp from './interceptors/bandcampInterceptor'
import * as beatport from './interceptors/beatportInterceptor'
import * as googleOAuth from './interceptors/googleOAuthInterceptor'
import * as spotify from './interceptors/spotifyInterceptor'
import pg = require('./db/pg')
import logger = require('./logger')

export = {
  config,
  interceptors: { bandcamp, beatport, googleOAuth, spotify },
  db: { pg },
  logger,
  resolveServiceURL,
}
