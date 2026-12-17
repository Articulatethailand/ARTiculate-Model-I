// Vercel Function: reports the configured model to signed-in researchers.
import { createRelayHandler } from '../../server/cloudRelay.js'

export default createRelayHandler('status')
