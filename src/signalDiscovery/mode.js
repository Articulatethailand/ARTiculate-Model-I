// Signal Discovery runs in one of two ways:
// - local: the npm run dev / npm run preview server runs Model 1 in the background;
// - hosted: on a deployment (e.g. Vercel) this browser tab runs Model 1 step by step and
//   each AI call goes through the signed-in relay in api/signal-discovery.
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1'])

export function signalDiscoveryMode({ location = globalThis.location, env = import.meta.env, override = globalThis.__ARTICULATE_SIGNAL_MODE__ } = {}) {
  const forced = override || env?.VITE_SIGNAL_DISCOVERY_MODE
  if (forced === 'hosted' || forced === 'local') return forced
  return LOCAL_HOSTS.has(location?.hostname) ? 'local' : 'hosted'
}

export const isHosted = () => signalDiscoveryMode() === 'hosted'
