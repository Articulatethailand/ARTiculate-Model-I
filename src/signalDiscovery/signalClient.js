// The AI client for the current mode. Hosted calls carry the researcher's session token.
import { supabase } from '../lib/supabaseClient.js'
import { createSoclaasClient } from '../../model1/src/soclaas.js'
import { isHosted } from './mode.js'

async function sessionToken() {
  if (!supabase) return null
  const { data } = await supabase.auth.getSession()
  return data.session?.access_token || null
}

export function signalClient() {
  return isHosted()
    ? createSoclaasClient({ getToken: sessionToken, unavailable: 'Check that the deployment has the SOCLAAS settings.' })
    : createSoclaasClient()
}
