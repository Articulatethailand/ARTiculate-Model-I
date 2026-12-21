// Vercel Function: relays one Signal Discovery AI step for a signed-in researcher.
import { createRelayHandler } from '../../server/cloudRelay.js'

export default createRelayHandler('chat')
