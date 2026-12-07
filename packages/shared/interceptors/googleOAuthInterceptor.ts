import * as interceptor from './interceptor'

export const init = () => {
  return interceptor.init({
    proxies: [],
    mocks: [],
    name: 'GoogleOAuth',
    regex: /google-oauth-dummy-regex/,
  })
}
